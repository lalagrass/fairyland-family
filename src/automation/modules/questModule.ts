import {
  isCommandResultMessage,
  isEventMessage,
  isSnapshotMessage,
  type PluginMessage,
  type SceneSnapshot,
  type SnapshotQuestEntry,
  type SnapshotQuestStep,
} from '../../protocol/index';
import {
  areaCenter,
  encounterWaypoints,
  itemCount,
  questStepKey,
  sameNpc,
  stepProgressLabel,
  stepWaitingUntil,
  waitText,
} from '../questStep';
import type { AutoBattler } from '../../battler';
import type { AutoNavigator, NavGoal } from '../../navigator';
import type { UiAction } from '../../parse';
import type { WorkQueue } from '../../queue';
import { pickGatherPointFromHints, pickQuestGatherForObjective, planUnmetObjective } from '../questPlan';
import { questCommandUnsupportedReason, questStepUnsupportedReason } from '../questCapability';
import type { AutomationHostContext, BehaviorModule } from '../types';

export interface QuestRunnerHost extends AutomationHostContext {
  navigator: AutoNavigator;
  battler: AutoBattler;
  getQueueFor: (characterId: string | null) => WorkQueue;
  knownNpcNames?: () => string[];
  knownMaps?: () => Array<{ mapId: string; name: string }>;
}

/** 同一步做了這麼多次互動、宿主仍沒讓步驟前進就停下。 */
const MAX_STEP_ATTEMPTS = 3;
/** 區域遇敵走了這麼多趟都沒有戰鬥就停下。 */
export const MAX_DRY_PATROLS = 80;
const SNAPSHOT_RETRY_MS = 2_000;

/** 找沒見過的 NPC 時，只逛幾次換圖內到得了的地圖。 */
const EXPLORE_MAX_HOPS = 2;

export type QuestStopCode = 'INSUFFICIENT_GOLD' | 'MISSING_ITEM';

interface StepRun {
  key: string;
  /** 為這一步發出過對話導航。 */
  talked: boolean;
  /** 互動後等宿主快照確認。 */
  verifying: boolean;
  dirty: boolean;
  requestedAt: number;
  attempts: number;
  optionCommandId: string | null;
  optionChoice: number;
  rejectedChoices: Set<number>;
  dryPatrols: number;
  patrolIdx: number;
  spot: { x: number; y: number } | null;
}

/**
 * 任務自動推進模組（從 FamilyController 抽離的獨立狀態機行為模組）。
 */
export class QuestBehaviorModule implements BehaviorModule {
  readonly id = 'quest';
  readonly label = '自動任務';
  readonly priority = 30;
  readonly category = 'QUESTING' as const;

  private activeQuestId: number | null = null;
  private questPatrolCommandId: string | null = null;
  private questPatrolIdx = 0;
  private questCooldownUntil = 0;
  private questSnapshotPending = false;
  private lastQuestStatus: string | null = null;
  private advancingQuest = false;
  private lastStopReason: string | null = null;
  private issuedNav = false;
  /** 這次單筆任務自己送進 WorkQueue 的 jobId；避免上一件失敗任務殘留的 STOPPED 狀態誤殺下一件任務。 */
  private ownQueueJobId: string | null = null;
  /** 這次採集對應的目標進度。快照更新後若數量沒增加，就停下，避免改採到別的材料還一直重排。 */
  private gatherWatch: { questId: number; description: string; current: number; awaitingSnapshot: boolean; sawSnapshot: boolean } | null = null;

  private stepRun: StepRun | null = null;
  private lastStopCode: QuestStopCode | null = null;
  /** 停下或等待時的任務與原因，給任務卡顯示。 */
  private problem: { questId: number; text: string } | null = null;
  private completeRetried = false;
  /** 待過的地圖與走不到的地圖：找 NPC 時不再去。 */
  private seenMaps = new Set<string>();
  private exploring: string | null = null;
  private staleMapRetries = 0;

  constructor(private host: QuestRunnerHost) {}

  getLastStopCode(): QuestStopCode | null {
    return this.lastStopCode;
  }

  getProblem(): { questId: number; text: string } | null {
    return this.problem;
  }

  getActiveQuestId(): number | null {
    return this.activeQuestId;
  }

  getLastStopReason(): string | null {
    return this.lastStopReason;
  }

  /** 正在走路、等待對話、採集或冷卻時，任務鏈不要把它當成卡住。 */
  isBusy(): boolean {
    if (this.activeQuestId === null) return false;
    if (this.questPatrolCommandId) return true;
    if (this.stepRun?.verifying || this.stepRun?.dirty || this.stepRun?.optionCommandId) return true;
    if (this.host.navigator.isActive()) return true;
    if (this.host.now() < this.questCooldownUntil) return true;
    const st = this.host.state();
    if (st.battle || st.battleResult || st.dialog || st.shop) return true;
    const phase = this.host.getQueueFor(st.characterId).getStatus().phase;
    return ['RUNNING', 'PAUSED_BATTLE', 'WAITING_TOOL_BUY', 'WALKING_TO_POINT'].includes(phase);
  }

  isActive(): boolean {
    return this.activeQuestId !== null;
  }

  getSummary(): string {
    if (this.activeQuestId === null) return '自動任務：閒置';
    const quest = this.host.state().snapshot?.quests?.find(q => q.questId === this.activeQuestId);
    const step = quest?.step ? `｜${stepProgressLabel(quest.step)}：${quest.step.description}` : '';
    const note = this.problem?.questId === this.activeQuestId ? `（${this.problem.text}）` : '';
    return `任務自動推進中 (#${this.activeQuestId})${step}${note}`;
  }

  stop(reasonLog?: string): void {
    if (reasonLog) this.lastStopReason = reasonLog;
    if (this.activeQuestId === null) return;
    this.activeQuestId = null;
    this.questPatrolCommandId = null;
    this.questSnapshotPending = false;
    this.ownQueueJobId = null;
    this.gatherWatch = null;
    this.stepRun = null;
    if (reasonLog) {
      this.host.log(reasonLog);
      this.host.onChange();
    }
  }

  handleAction(action: UiAction): { handled: boolean; error: string | null } {
    if (action.kind === 'QUEST_AUTO') {
      return { handled: true, error: this.start(action.questId) };
    }
    if (action.kind === 'QUEST_AUTO_STOP') {
      this.stop('玩家取消任務自動推進');
      return { handled: true, error: null };
    }
    return { handled: false, error: null };
  }

  onPreMessage(msg: PluginMessage): void {
    if (isEventMessage(msg)) {
      if (msg.event.type === 'COMMAND_COMPLETED' && msg.event.code === 'DIALOG_OPENED' && !this.host.state().dialog) {
        this.questCooldownUntil = Math.max(this.questCooldownUntil, this.host.now() + 800);
      } else if (msg.event.type === 'DIALOG_OPENED' || msg.event.type === 'DIALOG_UPDATED') {
        this.questCooldownUntil = 0;
      }
      if (msg.event.type === 'COMMAND_COMPLETED' && msg.event.commandId === this.questPatrolCommandId) {
        this.questPatrolCommandId = null;
      }
    }
    if (isCommandResultMessage(msg) && msg.commandId === this.questPatrolCommandId && msg.status === 'REJECTED') {
      this.questPatrolCommandId = null;
    }
    const run = this.stepRun;
    if (run?.optionCommandId) {
      const rejected = (isCommandResultMessage(msg) && msg.commandId === run.optionCommandId && msg.status === 'REJECTED')
        || (isEventMessage(msg) && msg.event.type === 'COMMAND_REJECTED' && msg.event.commandId === run.optionCommandId);
      if (rejected) {
        run.optionCommandId = null;
        run.rejectedChoices.add(run.optionChoice);
        this.questCooldownUntil = 0;
      } else if (isEventMessage(msg) && msg.event.type === 'COMMAND_COMPLETED' && msg.event.commandId === run.optionCommandId) {
        run.optionCommandId = null;
        run.dirty = true;
        run.verifying = true;
        this.questCooldownUntil = 0;
      }
    }
    if (run && isEventMessage(msg) && msg.event.type === 'BATTLE_ENDED') {
      run.dryPatrols = 0;
      run.dirty = true;
    }
    if (msg.kind === 'snapshot') {
      if (this.stepRun) this.stepRun.dirty = false;
      this.questSnapshotPending = false;
      if (this.gatherWatch?.awaitingSnapshot) this.gatherWatch.sawSnapshot = true;
    }
  }

  onMessage(msg: PluginMessage): void {
    if (this.activeQuestId !== null && (isSnapshotMessage(msg) || isEventMessage(msg) || isCommandResultMessage(msg))) {
      this.advance();
    }
  }

  onNavigatorDone(): void {
    if (this.activeQuestId !== null) this.advance();
  }

  start(questId: number): string | null {
    const snap = this.host.state().snapshot;
    const quest = snap?.quests?.find(q => q.questId === questId);
    if (!quest) return '尚未收到任務資料';
    if (quest.status === 'COMPLETED') {
      this.stop();
      this.host.log(`任務【${quest.title}】已完成`);
      this.host.onChange();
      return null;
    }
    this.activeQuestId = questId;
    this.questPatrolCommandId = null;
    this.questPatrolIdx = 0;
    this.questCooldownUntil = 0;
    this.questSnapshotPending = false;
    this.lastQuestStatus = null;
    this.lastStopReason = null;
    this.issuedNav = false;
    this.ownQueueJobId = null;
    this.gatherWatch = null;
    this.stepRun = null;
    this.lastStopCode = null;
    this.problem = null;
    this.completeRetried = false;
    this.exploring = null;
    this.staleMapRetries = 0;
    this.host.log(`任務自動推進開始：【${quest.title}】`);
    const err = this.advance();
    this.host.onChange();
    return err;
  }

  advance(): string | null {
    if (this.advancingQuest || this.activeQuestId === null || this.host.status() !== 'RUNNING') {
      return null;
    }
    this.advancingQuest = true;
    try {
      return this.step();
    } finally {
      this.advancingQuest = false;
    }
  }

  private step(): string | null {
    if (this.activeQuestId === null || this.host.status() !== 'RUNNING') return null;
    const questId = this.activeQuestId;
    const st = this.host.state();
    const snap = st.snapshot;
    const quest = snap?.quests?.find(q => q.questId === questId);
    if (!snap || !quest) return null;
    if (st.location && snap.mapId !== st.location.mapId) return null;
    this.seenMaps.add(snap.mapId);

    if (quest.status === 'COMPLETED') {
      this.problem = null;
      this.stepRun = null;
      this.activeQuestId = null;
      this.questPatrolCommandId = null;
      this.ownQueueJobId = null;
      this.host.log(`任務【${quest.title}】已完成`);
      this.host.onChange();
      return null;
    }

    const baseCapErr = questCommandUnsupportedReason(st.capabilities);
    if (baseCapErr) {
      return this.stopWith(quest, baseCapErr);
    }

    if (st.battleResult === 'DEFEAT') {
      this.stop(`任務【${quest.title}】自動推進中止：戰鬥落敗`);
      return null;
    }
    if (st.battle) {
      if (this.stepRun && quest.step?.type === 'ENCOUNTER_IN_ZONE') {
        this.stepRun.dryPatrols = 0;
        if (st.character) this.stepRun.spot = { x: st.character.x, y: st.character.y };
      }
      const hasCombat = quest.step?.type === 'ENCOUNTER_IN_ZONE' || quest.objectives.some(
        o => !o.met && (o.type === 'KILL_MONSTERS' || o.type === 'CAPTURE_PETS' || o.type === 'DEFEAT_BOSS'),
      );
      if (hasCombat && this.host.battler.getStrategy() === 'MANUAL') {
        this.host.battler.setStrategy('ATTACK');
      }
      return null;
    }
    if (st.battleResult === 'VICTORY') {
      if (this.host.battler.getStrategy() === 'MANUAL') {
        this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: 'RETURN_TO_MAP' }, '關閉勝利視窗');
      }
      return null;
    }

    if (this.host.navigator.isActive()) return null;
    if (this.exploring && (this.exploring === snap.mapId || this.host.navigator.getStatus().phase === 'FAILED')) {
      // 到了，或走不到：都不再逛這張。
      this.seenMaps.add(this.exploring);
      this.exploring = null;
      this.issuedNav = false;
    }
    if (this.issuedNav && this.host.navigator.getStatus().phase === 'FAILED') {
      const why = this.host.navigator.getStatus().text;
      this.issuedNav = false;
      if (why.includes('WRONG_MAP') && this.staleMapRetries < 3) {
        // 剛被送回醫院之類的換圖：手上的快照是舊地圖，要新的再走。
        this.staleMapRetries += 1;
        this.questCooldownUntil = this.host.now() + 1500;
        this.host.send({ type: 'REQUEST_SNAPSHOT' }, '換圖後更新位置');
        return null;
      }
      this.stop(`任務【${quest.title}】${why}`);
      return why;
    }
    if (
      this.questPatrolCommandId &&
      (st.pending[this.questPatrolCommandId] || st.inflight[this.questPatrolCommandId])
    ) {
      return null;
    }

    const activeQ = this.host.getQueueFor(st.characterId);
    const qStat = activeQ.getStatus();
    if (['RUNNING', 'PAUSED_BATTLE', 'WAITING_TOOL_BUY', 'WALKING_TO_POINT'].includes(qStat.phase)) {
      return null;
    }
    const ownsJob = this.ownQueueJobId !== null && qStat.jobs.some(j => j.id === this.ownQueueJobId);
    if (
      ownsJob &&
      quest.status === 'IN_PROGRESS' &&
      qStat.phase === 'STOPPED' &&
      qStat.stopReason &&
      qStat.stopReason !== 'USER_STOPPED' &&
      qStat.stopReason !== 'DONE_TARGET'
    ) {
      this.ownQueueJobId = null;
      this.stop(`任務【${quest.title}】自動推進中止：工作停止（${qStat.stopReason}）`);
      return null;
    }
    if (ownsJob && this.gatherWatch && this.gatherWatch.questId === questId && (qStat.phase === 'DONE' || qStat.phase === 'STOPPED')) {
      const watched = quest.objectives.find(o => o.description === this.gatherWatch?.description);
      if (!watched || watched.met || watched.current > this.gatherWatch.current) {
        this.gatherWatch = null;
        this.ownQueueJobId = null;
      } else if (!this.gatherWatch.awaitingSnapshot) {
        this.gatherWatch = { ...this.gatherWatch, awaitingSnapshot: true, sawSnapshot: false };
        this.questSnapshotPending = true;
        this.host.send({ type: 'REQUEST_SNAPSHOT' }, '確認採集是否讓任務進度增加');
        return null;
      } else if (!this.gatherWatch.sawSnapshot) {
        return null;
      } else {
        this.ownQueueJobId = null;
        const why = `任務【${quest.title}】找不到下一步：採集沒有讓「${watched.description}」增加（${watched.current}/${watched.required}）`;
        this.stop(why);
        return why;
      }
    }

    const now = this.host.now();
    if (this.lastQuestStatus !== quest.status) {
      this.lastQuestStatus = quest.status;
      this.questCooldownUntil = 0;
      this.completeRetried = false;
    }
    if (now < this.questCooldownUntil) return null;

    const dialog = st.dialog;
    const dialogMatchesNpc =
      !!dialog && (dialog.npcId === quest.npcId || dialog.npcName === quest.npcName);

    if (quest.status === 'AVAILABLE') {
      if (quest.blocked) {
        return this.stopWith(quest, quest.blocked.message);
      }
      if (dialogMatchesNpc && dialog) {
        const demoOpt = dialog.options.find(o => o.id === 'ENABLE_DEMO_MODE');
        if (demoOpt) {
          this.questCooldownUntil = now + 700;
          this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: demoOpt.id }, '切換示範任務模式');
          return null;
        }
        const acceptOpt = dialog.options.find(o => o.id === `ACCEPT_QUEST:${questId}`);
        if (acceptOpt) {
          this.questCooldownUntil = now + 700;
          this.host.send(
            { type: 'CHOOSE_DIALOG_OPTION', optionId: acceptOpt.id },
            `接取任務：${quest.title}`,
          );
          return null;
        }
        this.questCooldownUntil = now + 700;
        this.host.send({ type: 'ACCEPT_QUEST', questId }, `接受任務 #${questId}`);
        return null;
      }
      if (dialog) {
        const closeOpt =
          dialog.options.find(o => o.id === 'CLOSE' || o.id === 'BYE') ??
          dialog.options[dialog.options.length - 1];
        if (closeOpt) {
          this.questCooldownUntil = now + 400;
          this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: closeOpt.id }, '關閉對話');
          return null;
        }
      }
      return this.goToNpc(quest, quest.npcName, snap);
    }

    if (quest.status === 'READY') {
      if (dialogMatchesNpc && dialog) {
        const completeOpt = dialog.options.find(o => o.id === `COMPLETE_QUEST:${questId}`);
        if (completeOpt) {
          this.questCooldownUntil = now + 700;
          this.host.send(
            { type: 'CHOOSE_DIALOG_OPTION', optionId: completeOpt.id },
            `回報任務：${quest.title}`,
          );
          return null;
        }
        const demoOpt = dialog.options.find(o => o.id === 'ENABLE_DEMO_MODE');
        if (demoOpt) {
          this.questCooldownUntil = now + 700;
          this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: demoOpt.id }, '切換示範任務模式');
          return null;
        }
        if (!this.completeRetried) {
          // 步驟剛做完時開著的對話可能是舊選項，關掉重開一次。
          this.completeRetried = true;
          this.closeDialogFor(dialog, now);
          return null;
        }
        this.stop('對話選項未含回報入口，請於主畫面確認前置步驟');
        return '對話選項未含回報入口，請於主畫面確認前置步驟';
      }
      if (dialog) {
        const closeOpt =
          dialog.options.find(o => o.id === 'CLOSE' || o.id === 'BYE') ??
          dialog.options[dialog.options.length - 1];
        if (closeOpt) {
          this.questCooldownUntil = now + 400;
          this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: closeOpt.id }, '關閉對話');
          return null;
        }
      }
      return this.goToNpc(quest, quest.npcName, snap);
    }

    if (quest.step) return this.runStep(quest, quest.step, snap, now);
    this.stepRun = null;

    if (dialog) {
      const closeOpt =
        dialog.options.find(o => o.id === 'CLOSE' || o.id === 'BYE') ??
        dialog.options[dialog.options.length - 1];
      if (closeOpt) {
        this.questCooldownUntil = now + 400;
        this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: closeOpt.id }, '關閉對話繼續推進任務');
        return null;
      }
    }

    const unmet = quest.objectives.filter(o => !o.met);
    if (unmet.length === 0) {
      if (!this.questSnapshotPending) {
        this.questSnapshotPending = true;
        this.questCooldownUntil = now + 600;
        this.host.send({ type: 'REQUEST_SNAPSHOT' }, '更新任務狀態');
      }
      return null;
    }

    const nextObj = unmet[0];
    const snapPoints = [...(snap.gatherPoints.points ?? []), ...(snap.nearbyGatherPoints ?? [])];
    const plan = planUnmetObjective(nextObj, {
      npcNames: this.npcNames(snap.npcs.map(n => n.name)),
      maps: this.knownMaps(snap),
      gatherPoints: snapPoints,
      recipes: (this.host.state().staticData?.recipes ?? snap.recipes ?? []).map(r => ({
        recipeId: r.recipeId,
        name: r.name,
      })),
    });
    if (plan.kind === 'STUCK') {
      this.stop(`任務【${quest.title}】找不到下一步：${plan.reason}`);
      return plan.reason;
    }
    if (plan.kind === 'TALK') {
      this.questCooldownUntil = now + 400;
      return this.goNav({ kind: 'NPC', query: plan.npcName, talk: true });
    }
    if (plan.kind === 'VISIT') {
      this.questCooldownUntil = now + 400;
      return this.goNav({ kind: 'MAP', mapId: plan.mapId, name: plan.mapName });
    }
    if (plan.kind === 'CRAFT') {
      const needed = Math.max(1, nextObj.required - nextObj.current);
      this.ownQueueJobId = activeQ.enqueue({
        kind: 'CRAFT',
        recipeId: plan.recipeId,
        recipeName: plan.recipeName,
        targetCount: needed,
      });
      return null;
    }

    if (plan.kind === 'GATHER') {
      const points = [...(snap.gatherPoints.points ?? []), ...(snap.nearbyGatherPoints ?? [])];
      const picked = pickQuestGatherForObjective(nextObj, points)
        ?? pickGatherPointFromHints(nextObj, points, st.location?.mapId ?? snap.mapId);
      if (!picked) {
        const here = st.location?.mapId ?? snap.mapId;
        const hint = (nextObj.targetMaps ?? []).find(h => h.mapId && h.mapId !== here)
          ?? (nextObj.targetMapId && nextObj.targetMapId !== here
            ? { mapId: nextObj.targetMapId, mapName: nextObj.targetMapId }
            : undefined);
        if (hint) {
          this.questCooldownUntil = now + 400;
          return this.goNav({ kind: 'MAP', mapId: hint.mapId, name: hint.mapName ?? hint.mapId });
        }
        this.stop(`任務【${quest.title}】找不到下一步：宿主採集清單對不上「${nextObj.description}」`);
        return '宿主採集清單對不上目標';
      }
      const matchPoint = picked.point;
      if (matchPoint.skillId == null) {
        this.stop(`任務【${quest.title}】找不到下一步：採集點沒有技能編號（${nextObj.description}）`);
        return '採集點沒有技能編號';
      }
      const needed = Math.max(1, nextObj.required - nextObj.current);
      this.questSnapshotPending = false;
      this.gatherWatch = {
        questId,
        description: nextObj.description,
        current: nextObj.current,
        awaitingSnapshot: false,
        sawSnapshot: false,
      };
      this.ownQueueJobId = activeQ.enqueue({
        kind: 'GATHER',
        skillId: matchPoint.skillId,
        skillName: matchPoint.skillName ?? '採集',
        ...(picked.itemId !== undefined ? { targetItemId: picked.itemId } : {}),
        targetName: picked.materialName,
        targetCount: needed,
        ...(matchPoint.requiredToolItemId ? { requiredToolItemId: matchPoint.requiredToolItemId } : {}),
        ...(matchPoint.requiredToolName ? { requiredToolName: matchPoint.requiredToolName } : {}),
      });
      return null;
    }

    const combatObj = unmet.find(
      o => o.type === 'KILL_MONSTERS' || o.type === 'CAPTURE_PETS' || o.type === 'DEFEAT_BOSS',
    );
    if (combatObj) {
      const hints = combatObj.targetMaps ?? [];
      if (hints.length === 0) {
        this.stop(`任務【${quest.title}】目標未提供目標地圖資訊（targetMaps）`);
        return '任務目標未提供目標地圖資訊';
      }
      const curMapId = st.location?.mapId ?? snap.mapId;
      const localHint = hints.find(h => h.mapId === curMapId);
      if (!localHint) {
        const hopOf = (id: string) => snap.nav.reachableMaps.find(r => r.mapId === id)?.hops ?? 999;
        const target = [...hints].sort((a, b) => hopOf(a.mapId) - hopOf(b.mapId))[0];
        return this.goNav({ kind: 'MAP', mapId: target.mapId, name: target.mapName ?? target.mapId });
      }
      if (this.host.battler.getStrategy() === 'MANUAL') {
        this.host.battler.setStrategy('ATTACK');
      }
      const pos = st.character ?? { x: snap.character.x, y: snap.character.y };
      const hx = localHint.x ?? pos.x;
      const hy = localHint.y ?? pos.y;
      const distToCenter = Math.hypot(pos.x - hx, pos.y - hy);
      const offsets: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [96, 0],
        [-96, 0],
        [0, 96],
        [0, -96],
        [64, 64],
        [-64, -64],
      ];
      let tx = hx;
      let ty = hy;
      if (distToCenter <= 160) {
        for (let tries = 0; tries < offsets.length; tries += 1) {
          const [dx, dy] = offsets[(this.questPatrolIdx + tries) % offsets.length];
          const cx = hx + dx;
          const cy = hy + dy;
          if (Math.hypot(pos.x - cx, pos.y - cy) >= 32) {
            tx = cx;
            ty = cy;
            this.questPatrolIdx = (this.questPatrolIdx + tries + 1) % offsets.length;
            break;
          }
        }
      } else {
        this.questPatrolIdx = 1;
      }
      this.questCooldownUntil = now + 250;
      const cmdId = this.host.send(
        { type: 'WALK_TO', mapId: curMapId, x: tx, y: ty },
        `巡邏目標區域：${localHint.mapName ?? localHint.mapId}`,
        'ARRIVED',
      );
      this.questPatrolCommandId = cmdId;
      return null;
    }

    this.stop(`任務【${quest.title}】找不到下一步：${unmet.map(o => `${o.description} (${o.current}/${o.required})`).join('、')}`);
    return '找不到下一步';
  }

  private stopWith(quest: SnapshotQuestEntry, why: string, code: QuestStopCode | null = null): string {
    const at = quest.step ? `卡在${stepProgressLabel(quest.step)}「${quest.step.description}」：` : '';
    this.lastStopCode = code;
    this.problem = { questId: quest.questId, text: `${at}${why}` };
    this.stop(`任務【${quest.title}】${at}${why}`);
    return `${at}${why}`;
  }

  private closeDialogFor(dialog: { options: Array<{ id: string }> }, now: number): void {
    const close = dialog.options.find(o => o.id === 'CLOSE' || o.id === 'BYE') ?? dialog.options[dialog.options.length - 1];
    if (!close) return;
    this.questCooldownUntil = now + 400;
    this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId: close.id }, '關閉對話');
  }

  private askSnapshot(run: StepRun, now: number, why: string): void {
    if (now - run.requestedAt < SNAPSHOT_RETRY_MS) return;
    run.requestedAt = now;
    this.host.send({ type: 'REQUEST_SNAPSHOT' }, why);
  }

  /** v10 依序步驟：每種步驟一個動作；做完以宿主快照的步驟有沒有前進為準。 */
  private runStep(quest: SnapshotQuestEntry, step: SnapshotQuestStep, snap: SceneSnapshot, now: number): string | null {
    const key = questStepKey(quest.questId, step);
    if (this.stepRun?.key !== key) {
      this.stepRun = {
        key, talked: false, verifying: false, dirty: false, requestedAt: -Infinity, attempts: 0,
        optionCommandId: null, optionChoice: 0, rejectedChoices: new Set(), dryPatrols: 0, patrolIdx: 0, spot: null,
      };
      this.problem = null;
      this.questCooldownUntil = 0;
    }
    const run = this.stepRun;
    const st = this.host.state();
    const stepCapErr = questStepUnsupportedReason(step, st.capabilities);
    if (stepCapErr) {
      return this.stopWith(quest, stepCapErr);
    }
    if (run.dirty) {
      this.askSnapshot(run, now, '確認任務步驟是否前進');
      return null;
    }
    if (run.verifying) {
      // 快照回來了而步驟沒變。
      run.verifying = false;
      run.talked = false;
      run.attempts += 1;
      if (run.attempts >= MAX_STEP_ATTEMPTS) return this.stopWith(quest, `互動 ${run.attempts} 次步驟仍沒有前進`);
      if (st.dialog) this.closeDialogFor(st.dialog, now);
      return null;
    }
    if (run.optionCommandId) {
      if (st.pending[run.optionCommandId] || st.inflight[run.optionCommandId]) return null;
      run.optionCommandId = null;
      run.dirty = true;
      run.verifying = true;
      return null;
    }

    switch (step.type) {
      case 'TALK_TO_NPC':
        return this.runNpcStep(quest, step, snap, run, now);
      case 'DELIVER_ITEM': {
        if (step.itemId !== undefined) {
          const have = itemCount(st.inventory, step.itemId);
          const need = step.count ?? 1;
          if (have < need) {
            return this.stopWith(quest, `背包的${step.itemName ?? '指定物品'}不足（${have}/${need}）`, 'MISSING_ITEM');
          }
        }
        return this.runNpcStep(quest, step, snap, run, now);
      }
      case 'PAY_COINS': {
        const gold = st.character?.gold;
        if (step.coins !== undefined && gold != null && gold < step.coins) {
          return this.stopWith(quest, `金錢不足（需要 ${step.coins}，目前 ${gold}）`, 'INSUFFICIENT_GOLD');
        }
        return this.runNpcStep(quest, step, snap, run, now);
      }
      case 'CHOOSE_OPTION':
        return this.runNpcStep(quest, step, snap, run, now);
      case 'WAIT_GAME_TIME': {
        const until = stepWaitingUntil(step, now);
        if (until !== null) {
          this.problem = { questId: quest.questId, text: waitText(until, now) };
          return null;
        }
        this.askSnapshot(run, now, '等待時間到，確認任務步驟');
        return null;
      }
      case 'ENCOUNTER_IN_ZONE':
        return this.runEncounterStep(quest, step, snap, run, now);
      case 'HAVE_ITEMS':
        return this.runHaveItemsStep(quest, step, snap, run, now);
      default:
        return this.stopWith(quest, `不認識的步驟類型 ${String(step.type)}`);
    }
  }

  /** 對話、交付、付錢、選項：走到步驟的 NPC，開對話，必要時送宿主給的步驟選項。 */
  private runNpcStep(quest: SnapshotQuestEntry, step: SnapshotQuestStep, snap: SceneSnapshot, run: StepRun, now: number): string | null {
    const st = this.host.state();
    const name = step.npcName;
    if (!name) return this.stopWith(quest, '宿主沒有提供這一步的對象');
    const dialog = st.dialog;
    if (dialog) {
      if (!sameNpc(dialog, step)) {
        this.closeDialogFor(dialog, now);
        return null;
      }
      if (step.type === 'TALK_TO_NPC') {
        if (!run.talked) {
          // 這個對話是在步驟開始前打開的，不算數。
          this.closeDialogFor(dialog, now);
          return null;
        }
        run.dirty = true;
        run.verifying = true;
        run.requestedAt = -Infinity;
        this.askSnapshot(run, now, '確認交談是否讓步驟前進');
        return null;
      }
      const prefix = `QUEST_STEP:${quest.questId}`;
      const options = dialog.options.filter(o => o.id === prefix || o.id.startsWith(`${prefix}:`));
      if (options.length === 0) {
        if (!run.talked) {
          this.closeDialogFor(dialog, now);
          return null;
        }
        run.talked = false;
        run.attempts += 1;
        if (run.attempts >= MAX_STEP_ATTEMPTS) return this.stopWith(quest, '對話裡沒有這一步的選項');
        this.closeDialogFor(dialog, now);
        return null;
      }
      // 選項步驟：依宿主給的序號由小到大選，被宿主拒絕才換下一個。
      const numbered = options
        .map(o => ({ id: o.id, n: o.id === prefix ? 0 : Number(o.id.slice(prefix.length + 1)) }))
        .sort((a, b) => a.n - b.n);
      const next = numbered.find(o => !run.rejectedChoices.has(o.n));
      if (!next) {
        return this.stopWith(quest, step.type === 'CHOOSE_OPTION' ? '每個選項宿主都沒有接受' : '宿主拒絕這一步');
      }
      run.optionChoice = next.n;
      this.questCooldownUntil = now + 400;
      run.optionCommandId = this.host.send(
        { type: 'CHOOSE_DIALOG_OPTION', optionId: next.id },
        `任務步驟：${step.description}`,
        'DONE',
      ) || null;
      return null;
    }
    if (step.mapId && (st.location?.mapId ?? snap.mapId) !== step.mapId) {
      return this.goNav(this.mapGoal(snap, step.mapId));
    }
    run.talked = true;
    this.questCooldownUntil = now + 400;
    return this.goToNpc(quest, name, snap);
  }

  private runEncounterStep(quest: SnapshotQuestEntry, step: SnapshotQuestStep, snap: SceneSnapshot, run: StepRun, now: number): string | null {
    const st = this.host.state();
    if (st.dialog) {
      this.closeDialogFor(st.dialog, now);
      return null;
    }
    const here = st.location?.mapId ?? snap.mapId;
    if (step.mapId && here !== step.mapId) return this.goNav(this.mapGoal(snap, step.mapId));
    if (this.host.battler.getStrategy() === 'MANUAL') this.host.battler.setStrategy('ATTACK');
    if (run.dryPatrols >= MAX_DRY_PATROLS) return this.stopWith(quest, `在指定區域走了 ${run.dryPatrols} 趟都沒有遇敵`);
    const pos = st.character ?? { x: snap.character.x, y: snap.character.y };
    let target: { x: number; y: number };
    if (run.spot && run.dryPatrols < 8) {
      // 剛遇過敵的地方附近繼續走。
      target = { x: run.spot.x + (run.patrolIdx % 2 === 0 ? 80 : -80), y: run.spot.y };
    } else {
      const from = step.area ? areaCenter(step.area) : pos;
      const points = encounterWaypoints(step.area, snap.nav.terrain, from);
      target = points[run.patrolIdx % points.length];
    }
    run.patrolIdx += 1;
    run.dryPatrols += 1;
    this.questCooldownUntil = now + 250;
    this.questPatrolCommandId = this.host.send(
      { type: 'WALK_TO', mapId: here, x: target.x, y: target.y },
      `任務步驟：${step.description}`,
      'ARRIVED',
    );
    return null;
  }

  private runHaveItemsStep(quest: SnapshotQuestEntry, step: SnapshotQuestStep, snap: SceneSnapshot, run: StepRun, now: number): string | null {
    const st = this.host.state();
    const need = step.count ?? 1;
    const have = step.itemId !== undefined ? itemCount(st.inventory, step.itemId) : 0;
    if (step.itemId === undefined || have >= need) {
      this.askSnapshot(run, now, '確認持有物品步驟');
      return null;
    }
    const label = step.itemName ?? '指定物品';
    const points = [...(snap.gatherPoints.points ?? []), ...(snap.nearbyGatherPoints ?? [])];
    const picked = pickQuestGatherForObjective({ description: step.description, itemId: step.itemId, itemName: step.itemName }, points);
    const queue = this.host.getQueueFor(st.characterId);
    if (picked && picked.point.skillId != null) {
      this.ownQueueJobId = queue.enqueue({
        kind: 'GATHER',
        skillId: picked.point.skillId,
        skillName: picked.point.skillName ?? '採集',
        targetItemId: step.itemId,
        targetName: picked.materialName,
        targetCount: need - have,
        ...(picked.point.requiredToolItemId ? { requiredToolItemId: picked.point.requiredToolItemId } : {}),
        ...(picked.point.requiredToolName ? { requiredToolName: picked.point.requiredToolName } : {}),
      });
      return null;
    }
    const recipe = (st.staticData?.recipes ?? snap.recipes ?? []).find(r => r.name === step.itemName);
    if (recipe) {
      this.ownQueueJobId = queue.enqueue({ kind: 'CRAFT', recipeId: recipe.recipeId, recipeName: recipe.name, targetCount: need - have });
      return null;
    }
    return this.stopWith(quest, `缺少${label}（${have}/${need}），宿主沒有可採集或製作的來源`, 'MISSING_ITEM');
  }

  /**
   * 走去對話。導航只認得看過的 NPC；沒看過時先逛任務所在區域裡附近還沒去過的地圖（例如村裡的屋子），看到了再走過去。
   */
  private goToNpc(quest: SnapshotQuestEntry, name: string, snap: SceneSnapshot): string | null {
    const known = this.host.knownNpcNames?.();
    const match = (n: string) => n === name || (name.length > 1 && n.includes(name));
    const area = this.host.state().staticData?.regions?.find(r => r.regionId === quest.regionId)?.mapIds;
    if (known && area && !known.some(match) && !snap.npcs.some(n => match(n.name))) {
      const next = (snap.nav.reachableMaps ?? [])
        .filter(m => area.includes(m.mapId) && m.mapId !== snap.mapId && !this.seenMaps.has(m.mapId) && m.hops <= EXPLORE_MAX_HOPS)
        .sort((a, b) => a.hops - b.hops)[0];
      if (next) {
        this.exploring = next.mapId;
        this.host.log(`還不知道「${name}」在哪，先到 ${next.name ?? next.mapId} 找找`);
        return this.goNav({ kind: 'MAP', mapId: next.mapId, name: next.name ?? next.mapId });
      }
    }
    return this.goNav({ kind: 'NPC', query: name, talk: true });
  }

  private mapGoal(snap: SceneSnapshot, mapId: string): NavGoal {
    return { kind: 'MAP', mapId, name: this.knownMaps(snap).find(m => m.mapId === mapId)?.name ?? mapId };
  }

  private goNav(goal: NavGoal): string | null {
    this.issuedNav = true;
    return this.host.navigator.go(goal);
  }

  private npcNames(here: string[]): string[] {
    return [...new Set([...(this.host.knownNpcNames?.() ?? []), ...here])];
  }

  private knownMaps(snap: { mapId: string; mapName: string | null; nav: { reachableMaps: Array<{ mapId: string; name: string | null }> } }): Array<{ mapId: string; name: string }> {
    const merged = new Map<string, string>();
    merged.set(snap.mapId, snap.mapName ?? snap.mapId);
    for (const m of snap.nav.reachableMaps) merged.set(m.mapId, m.name ?? m.mapId);
    for (const m of this.host.knownMaps?.() ?? []) merged.set(m.mapId, m.name);
    return [...merged.entries()].map(([mapId, name]) => ({ mapId, name }));
  }
}
