import {
  PROTOCOL_VERSION,
  isCommandMessage,
  isCompatibleVersion,
  isPluginMessage,
  isStaticDataMessage,
  type CommandMessage,
  type PluginCommand,
  type PluginMessage,
} from './protocol/index';
import {
  createBattleModule,
  createNavigationModule,
  createWorkQueueModule,
} from './automation/modules/coreModules';
import { InventoryModule } from './automation/modules/inventoryModule';
import { ExampleRestMonitorModule } from './automation/modules/exampleRestModule';
import { QuestChainModule } from './automation/modules/questChainModule';
import { QuestBehaviorModule } from './automation/modules/questModule';
import { stepProgressLabel } from './automation/questStep';
import { DEFAULT_BATTLE_POLICY } from './automation/battlePolicy';
import { buildBridgeBattlePolicyCommand, hostSupportsCommand, isBridgeLoopHost } from './automation/bridgeBattlePolicy';
import { AutomationRegistry } from './automation/registry';
import {
  CharacterStrategyStore,
  type CharacterStrategyConfig,
} from './automation/strategyStore';
import type { AutomationHostContext, BehaviorModule, CoordinatorMode } from './automation/types';
import { AutoBattler, type BattleStrategy } from './battler';
import { Directory } from './directory';
import { CharacterDispatcher, DispatchStore, type DispatchRecap, type DispatchRecord, type DispatchStop, type GatherSpec } from './dispatch';
import { CharacterLane, LANE_SNAPSHOT_REFRESH_MS, type LaneSummary } from './lanes';
import { AutoNavigator, type NavStatus } from './navigator';
import { WorkNotifier, type NotificationAdapter, notifyWhenHidden } from './notify';
import { parseInput, type UiAction } from './parse';
import { RecapTracker, type WelcomeRecapSummary } from './dv7_recap';
import { WorkQueue, type QueueHost, type QueueStatus } from './queue';
import { CharacterAppearanceStore } from './render/appearanceStore';
import { tileSnapshotPollMs } from './render/multiViewport';
import { CharacterViewModeStore, parseViewMode } from './render/viewMode';
import { addLog, applyMessage, applySent, connectionStatus, initialState, type FamilyState } from './state';
import type { Transport } from './transport/types';

const PRIMARY_KEY = 'family.queue.primary:v1';

interface KvStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }

/** F9c：派給非視角角色時，最多等這麼久取得背景角色快照。 */
const PENDING_QUEST_TIMEOUT_MS = 15_000;
/** F14：背景地圖尚未載入完成（GAME_NOT_READY）時的重試延遲。 */
const MULTI_VIEW_NOT_READY_RETRY_MS = 600;
/** F14：事件觸發背景快照更新的最短節流間隔。 */
const MULTI_VIEW_EVENT_SNAPSHOT_THROTTLE_MS = 300;
const OBSERVED_BG_EVENTS = new Set<string>([
  'MOVED',
  'LOCATION_CHANGED',
  'BATTLE_STARTED',
  'BATTLE_TURN_READY',
  'BATTLE_TIMELINE',
  'BATTLE_ENDED',
]);

export interface ControllerOptions {
  now?: () => number;
  onChange?: (s: FamilyState) => void;
  /** 持久化（目錄、單角策略）；沒有就只存在記憶體。 */
  storage?: KvStorage | null;
  /** 可替換的計時器（測試用）。 */
  after?: (ms: number, fn: () => void) => unknown;
  /** DV5：可替換的瀏覽器通知介面（測試用）。 */
  notification?: NotificationAdapter;
  /** FM-A：額外註冊的自訂行為模組（示範：新增行為只需傳入新模組）。 */
  extraModules?: BehaviorModule[];
}

/**
 * 把傳輸層、狀態與可組合行為模組接在一起。指令一律先過協定守衛再送出；
 * 宿主的接受／拒絕／完成事件原樣顯示在日誌（預期 vs 實際）。
 */
export class FamilyController {
  state: FamilyState = initialState();
  readonly directory: Directory;
  readonly navigator: AutoNavigator;
  readonly battler: AutoBattler;
  readonly queue: WorkQueue;
  readonly strategyStore: CharacterStrategyStore;
  readonly appearanceStore: CharacterAppearanceStore;
  readonly viewModeStore: CharacterViewModeStore;
  readonly recapTracker: RecapTracker;
  readonly automation = new AutomationRegistry();
  readonly dispatchStore: DispatchStore;
  readonly dispatcher: CharacterDispatcher;
  /** 前景任務鏈目前屬於哪個角色（開始時的視角角色）。單一任務鏈模組一次只服務一個角色。 */
  private chainOwner: string | null = null;
  private latestRecap: WelcomeRecapSummary | null = null;
  private readonly questModule: QuestBehaviorModule;
  private readonly questChain: QuestChainModule;
  private queues = new Map<string, WorkQueue>();
  /** F8：每位角色的派工通道（任務鏈在背景跑，指令直接送給該角色）。 */
  private lanes = new Map<string, CharacterLane>();
  /** F14：並排觀察的多角色快照池與輪詢狀態。 */
  private multiViewCharIds: string[] = [];
  private multiViewFocusId: string | null = null;
  private watchedStates = new Map<string, FamilyState>();
  private observerSnapshotRequests = new Map<string, string>();
  private observerRequestTimes = new Map<string, number>();
  private observerLastPollAt = new Map<string, number>();
  private observerPendingRetry = new Set<string>();
  private notifier: WorkNotifier;
  private primaryCharacterId: string | null = null;
  private seq = 0;
  private readonly tag = Math.random().toString(36).slice(2, 7);
  private readonly now: () => number;
  private readonly after: (ms: number, fn: () => void) => unknown;
  private lastStatus: 'RUNNING' | 'STOPPED' = 'STOPPED';
  private lastRequestedSession: string | null = null;
  private lastTrackedCharacterId: string | null = null;
  private sendDepth = 0;
  private agentQueue: PluginMessage[] = [];

  private suspended = false;

  constructor(private transport: Transport, private opts: ControllerOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.after = opts.after ?? ((ms, fn) => setTimeout(fn, ms));
    this.directory = new Directory(opts.storage ?? null);
    this.strategyStore = new CharacterStrategyStore(opts.storage ?? null);
    this.appearanceStore = new CharacterAppearanceStore(opts.storage ?? null);
    this.viewModeStore = new CharacterViewModeStore(opts.storage ?? null);
    this.recapTracker = new RecapTracker(opts.storage ?? null);
    this.notifier = new WorkNotifier(opts.notification);
    this.primaryCharacterId = this.readPrimary();

    const host = {
      state: () => this.state,
      send: (c: PluginCommand, l: string, e?: string) => this.send(c, l, e),
      log: (t: string, level: 'info' | 'warn' | 'error' = 'info') => {
        this.state = addLog(this.state, '系統', t, this.now(), { level });
        this.emit();
      },
      after: (ms: number, fn: () => void) => this.after(ms, fn),
      now: () => this.now(),
      onChange: () => this.emit(),
    };

    this.navigator = new AutoNavigator({
      ...host,
      dir: this.directory,
      onChange: () => {
        this.emit();
        if (this.navigator.getStatus().phase === 'DONE') {
          this.questModule.onNavigatorDone();
        }
      },
    });
    this.battler = new AutoBattler(
      { ...host, halt: reason => this.haltCharacter(this.state.characterId, reason) },
      opts.storage ?? null,
      () => this.strategyStore.get(this.state.characterId).skillPolicy,
      () => this.strategyStore.get(this.state.characterId).battlePolicy,
    );
    const self = this;
    this.queue = new WorkQueue(
      this.makeQueueHost(() => self.primaryCharacterId ?? self.state.characterId ?? undefined),
      opts.storage ?? null,
    );

    const modHost = this.moduleContext();
    this.questModule = new QuestBehaviorModule({
      ...modHost,
      navigator: this.navigator,
      battler: this.battler,
      getQueueFor: cid => (cid ? this.getOrCreateQueue(cid) : this.queue),
      knownNpcNames: () => this.directory.allNpcs().map(n => n.name),
      knownMaps: () => this.directory.allMaps(),
    });
    this.questChain = new QuestChainModule({
      ...modHost,
      navigator: this.navigator,
      battler: this.battler,
      quest: this.questModule,
      getQueue: () => this.getOrCreateQueue(this.chainOwner ?? this.state.characterId ?? this.primaryCharacterId ?? ''),
      knownNpcs: () => this.directory.allNpcs(),
      knownMaps: () => this.directory.allMaps(),
      showRecap: summary => {
        this.latestRecap = summary;
        this.emit();
      },
    });

    // 註冊四大核心模組 ＋ 示範擴充模組 ＋ 使用端附加模組
    this.automation.register(createBattleModule(this.battler));
    this.automation.register(createNavigationModule(this.navigator));
    this.automation.register(createWorkQueueModule(cid => (cid ? this.getOrCreateQueue(cid) : this.queue)));
    this.automation.register(this.questModule);
    this.automation.register(this.questChain);
    this.automation.register(new InventoryModule());
    this.automation.register(new ExampleRestMonitorModule());
    for (const extra of opts.extraModules ?? []) {
      this.automation.register(extra);
    }

    this.dispatchStore = new DispatchStore(opts.storage ?? null);
    this.dispatcher = new CharacterDispatcher(this.dispatchHost(), this.dispatchStore);
  }

  private dispatchHost(): import('./dispatch').DispatchHost {
    const nameOf = (id: string) => this.memberName(id);
    const viewChainOn = (id: string) => this.questChain.isActive() && this.chainOwner === id;
    return {
      now: () => this.now(),
      running: () => this.status() === 'RUNNING',
      snapshotReady: (id, since) => {
        const lane = this.laneFor(id);
        return lane.ready() && (since === undefined || (lane.state.snapshotAt ?? -Infinity) >= since);
      },
      nameOf,
      knownCharacterIds: () => this.state.members.map(m => m.characterId),
      queueStatus: id => this.getOrCreateQueue(id).getStatus(),
      queueActive: id => this.getOrCreateQueue(id).isActive(),
      startGather: (id, g: GatherSpec, stop: DispatchStop) => {
        const q = this.getOrCreateQueue(id);
        q.setStopConditions({ stopOnBagFull: stop.stopOnBagFull, minSatiety: stop.minSatiety });
        if (id !== this.state.characterId) this.laneFor(id).requestSnapshot('背景採集啟動');
        q.enqueue({
          kind: 'GATHER',
          skillId: g.skillId,
          skillName: g.skillName,
          ...(g.targetItemId !== undefined ? { targetItemId: g.targetItemId } : {}),
          targetName: g.targetName,
          targetCount: g.count,
          ...(g.requiredToolItemId !== undefined ? { requiredToolItemId: g.requiredToolItemId } : {}),
          ...(g.requiredToolName ? { requiredToolName: g.requiredToolName } : {}),
        });
      },
      stopQueue: (id, reason, text) => this.getOrCreateQueue(id).stop(reason, text),
      chainActive: id => Boolean(this.lanes.get(id)?.chain.isActive()) || viewChainOn(id),
      chainStatus: id => {
        const lane = this.lanes.get(id);
        return viewChainOn(id) || !lane ? this.questChain.getStatus() : lane.chainStatus();
      },
      startChain: (id, loopOnly, stop, remainingMs, regionId) => {
        // 視角角色若正被玩家手動的導航／任務占著，先收掉，避免兩邊同時送指令給同一位。
        if (viewChainOn(id)) this.questChain.stop('改由派工接手');
        if (this.state.characterId === id) {
          if (this.navigator.isActive()) this.navigator.cancel();
          if (this.questModule.isActive()) this.questModule.stop();
        }
        const lane = this.laneFor(id);
        lane.stop('重新開始任務鏈');
        lane.chain.handleAction({
          kind: 'QUEST_CHAIN_CONFIG',
          label: '派工設定任務鏈',
          patch: {
            stop: {
              maxDurationMs: remainingMs,
              targetLevel: stop.targetLevel ?? null,
              stopOnBagFull: stop.stopOnBagFull,
            },
            newbieLoop: true,
            loopOnly,
            regionId,
          },
        });
        return lane.chain.handleAction({ kind: 'QUEST_CHAIN_START', label: '派工開始任務鏈' }).error;
      },
      stopChain: (id, text) => {
        this.lanes.get(id)?.stop(text);
        if (viewChainOn(id)) {
          this.questChain.stop(text);
          if (this.navigator.isActive()) this.navigator.cancel();
          if (this.questModule.isActive()) this.questModule.stop();
        }
      },
      stopSingleQuest: (id, text) => {
        this.pendingLaneQuests.delete(id);
        const lane = this.lanes.get(id);
        if (lane?.quest.isActive()) lane.stop(text);
      },
      viewChainOwner: () => (this.questChain.isActive() ? this.chainOwner : null),
      viewedId: () => this.state.characterId,
      requestSnapshot: id => this.laneFor(id).requestSnapshot('派工恢復'),
      log: (text, level, characterId) => {
        this.state = addLog(this.state, '系統', text, this.now(), { level, characterId });
        this.emit();
      },
      onChange: () => this.emit(),
    };
  }

  private memberName(id: string): string {
    return this.state.members.find(m => m.characterId === id)?.name ?? id;
  }

  /** F24：例外規則停機。停掉這位角色的派工、任務、導航與工作佇列，並依通知設定送桌面通知。 */
  private haltCharacter(characterId: string | null, reason: string): void {
    if (characterId) {
      this.pendingLaneQuests.delete(characterId);
      this.dispatcher.stop(characterId, 'RULE_STOP', reason);
      this.lanes.get(characterId)?.stop(reason);
      this.queues.get(characterId)?.stop('USER_STOPPED', reason);
    }
    if (characterId === this.state.characterId) {
      this.questChain.stop(reason);
      this.questModule.stop(reason);
      this.navigator.cancel();
      if (!characterId || !this.queues.has(characterId)) this.queue.stop('USER_STOPPED', reason);
    }
    const who = characterId ? this.memberName(characterId) : '角色';
    notifyWhenHidden('童話家族：戰鬥停機', `${who}：${reason}`, this.opts.notification);
  }

  /** F8：取得（必要時建立）這位角色的派工通道。 */
  private laneFor(id: string): CharacterLane {
    let lane = this.lanes.get(id);
    if (!lane) {
      lane = new CharacterLane(id, {
        now: () => this.now(),
        after: (ms, fn) => this.after(ms, fn),
        status: () => this.status(),
        sendFor: (cid, c, l, e) => this.sendFor(cid, c, l, e),
        log: (cid, text, level) => {
          this.state = addLog(this.state, '系統', text, this.now(), { level, characterId: cid });
          this.emit();
        },
        onChange: () => this.emit(),
        directory: this.directory,
        queueFor: cid => this.getOrCreateQueue(cid),
        strategyFor: cid => this.strategyStore.get(cid),
        nameOf: cid => this.memberName(cid),
        viewedId: () => this.state.characterId,
        staticData: () => this.state.staticData,
        questHeldElsewhere: (questId, cid) => this.questHolder(questId, cid),
        queueActive: cid => Boolean(this.queues.get(cid)?.isActive()),
        halt: (cid, reason) => this.haltCharacter(cid, reason),
      });
      // 視角角色的畫面狀態就是它自己的快照：直接拿來當起點，不用再等一份。
      if (id === this.state.characterId && this.state.snapshot) lane.state = { ...this.state, pending: {}, inflight: {} };
      this.lanes.set(id, lane);
    }
    return lane;
  }

  /** F8／F9c：這件任務是不是別人正在做（派工通道、待啟動的背景派任務，或視角角色手動的單筆任務／任務鏈）；回傳那位角色的 id。 */
  questHolder(questId: number, exceptId: string | null = null): string | null {
    for (const [id, lane] of this.lanes) {
      if (id !== exceptId && lane.heldQuestId() === questId) return id;
    }
    for (const [id, p] of this.pendingLaneQuests) {
      if (id !== exceptId && p.questId === questId) return id;
    }
    const viewed = this.state.characterId;
    const viewOwner = this.questChain.isActive() ? this.chainOwner : viewed;
    const viewHeld = this.questChain.getDrivingQuestId() ?? this.questModule.getActiveQuestId();
    if (viewOwner && viewOwner !== exceptId && viewHeld === questId) return viewOwner;
    return null;
  }

  /** F8：每位角色的派工通道摘要（家族總覽用）。 */
  laneSummaries(): LaneSummary[] {
    const out: LaneSummary[] = [];
    for (const [id, lane] of this.lanes) {
      const questId = lane.heldQuestId();
      const q = questId !== null ? lane.state.snapshot?.quests?.find(x => x.questId === questId) : undefined;
      const objs = q?.objectives ?? [];
      out.push({
        characterId: id,
        active: lane.active(),
        questId,
        questTitle: q ? q.title || null : null,
        progress: q?.step
          ? stepProgressLabel(q.step)
          : q && objs.length ? `${objs.filter(o => o.met).length}/${objs.length} 項目標` : null,
        text: lane.chain.isActive() ? lane.chainStatus().text : lane.quest.getSummary(),
      });
    }
    return out;
  }

  private readPrimary(): string | null {
    try {
      return this.opts.storage?.getItem(PRIMARY_KEY) ?? null;
    } catch {
      return null;
    }
  }

  private moduleContext(): AutomationHostContext {
    return {
      state: () => this.state,
      status: () => this.status(),
      now: () => this.now(),
      getStrategyConfig: cid => this.strategyStore.get(cid ?? this.state.characterId),
      send: (c, l, e, targetCharId) => this.sendFor(targetCharId ?? this.state.characterId, c, l, e) ?? '',
      log: (t, level = 'info') => {
        this.state = addLog(this.state, '系統', t, this.now(), { level });
        this.emit();
      },
      onChange: () => this.emit(),
    };
  }

  /** 視角借用：背景採集需要走近時暫時把視角切給它，走近開工後還給原本的角色。 */
  private static readonly viewSwitchTimeoutMs = 20_000;
  private viewLoan: {
    borrower: string;
    returnTo: string;
    since: number;
    manualChoice?: { commandId: string; deadline: number };
  } | null = null;

  private requestViewFor(id: string): void {
    if (this.state.characterId === id || this.viewLoan?.manualChoice) return;
    if (!this.viewLoan) {
      const back = this.state.characterId;
      if (back) this.viewLoan = { borrower: id, returnTo: back, since: this.now() };
    }
    const name = this.state.members.find(m => m.characterId === id)?.name ?? id;
    this.sendFor(id, { type: 'SWITCH_VIEW_CHARACTER', characterId: id }, `採集需要走近，切換視角 ${name}`);
  }

  private settleManualViewChoice(m: PluginMessage): void {
    const loan = this.viewLoan;
    const choice = loan?.manualChoice;
    if (!choice || m.kind !== 'command-result' || m.commandId !== choice.commandId) return;
    // 宿主先完成切換才回 ACCEPTED；別把相同角色的借用快照當成手動切換已成功。
    if (m.status === 'ACCEPTED') this.viewLoan = null;
    else delete loan.manualChoice;
  }

  private settleViewLoan(): void {
    const loan = this.viewLoan;
    if (!loan) return;
    if (loan.manualChoice) {
      if (this.now() < loan.manualChoice.deadline) return;
      delete loan.manualChoice;
    }
    if (this.state.characterId !== loan.borrower) {
      if (this.now() - loan.since > FamilyController.viewSwitchTimeoutMs) this.viewLoan = null; // 一直切不過去：放棄，不要卡住
      return;
    }
    const q = this.getOrCreateQueue(loan.borrower).getStatus();
    const approaching = q.phase === 'WALKING_TO_POINT' || q.phase === 'WAITING_TOOL_BUY' || this.navigator.isActive();
    const expired = this.now() - loan.since > 120_000;
    if (approaching && !expired) return;
    this.viewLoan = null;
    const name = this.state.members.find(m => m.characterId === loan.returnTo)?.name ?? loan.returnTo;
    this.sendFor(loan.returnTo, { type: 'SWITCH_VIEW_CHARACTER', characterId: loan.returnTo }, `走近完成，視角還給 ${name}`);
  }

  private activeLaneFor(charId: string | null | undefined): CharacterLane | undefined {
    if (!charId) return undefined;
    const lane = this.lanes.get(charId);
    return lane?.active() ? lane : undefined;
  }

  private backgroundQueueLaneFor(charId: string | null | undefined): CharacterLane | undefined {
    if (!charId || charId === this.state.characterId) return undefined;
    if (!this.queues.get(charId)?.isActive()) return undefined;
    const lane = this.lanes.get(charId);
    return lane?.ready() ? lane : undefined;
  }

  private makeQueueHost(getCharId: () => string | undefined): QueueHost {
    const self = this;
    const activeLane = () => {
      const id = getCharId();
      return self.activeLaneFor(id) ?? self.backgroundQueueLaneFor(id);
    };
    return {
      get characterId() {
        return getCharId();
      },
      state: () => {
        const lane = activeLane();
        return lane ? { ...lane.state, phase: self.state.phase } : self.state;
      },
      send: (c: PluginCommand, l: string, e?: string) => {
        const lane = activeLane();
        return lane ? lane.sendCommand(c, l, e) : self.sendFor(getCharId() ?? null, c, l, e);
      },
      log: (t: string, level: 'info' | 'warn' | 'error' = 'info') => {
        const cid = getCharId();
        self.state = addLog(self.state, '系統', t, self.now(), { level, ...(cid ? { characterId: cid } : {}) });
        self.emit();
      },
      after: (ms: number, fn: () => void) => self.after(ms, fn),
      now: () => self.now(),
      get navigator() {
        return activeLane()?.navigator ?? self.navigator;
      },
      onChange: () => self.emit(),
      requestSnapshot: (id: string) => {
        if (id === self.state.characterId) {
          self.send({ type: 'REQUEST_SNAPSHOT' }, '要求快照（背景採集）');
          return;
        }
        self.laneFor(id).requestSnapshot('背景採集');
      },
      requestView: (id: string) => {
        // F8 / #63：有派工通道在跑的角色（含 FX17+ 已取得獨立通道快照的背景採集）不借用也不搶主視角；
        // 僅在舊版宿主回傳 WRONG_CHARACTER（不支援背景走路／開商店）時才退回借視角。
        if (self.activeLaneFor(id) || self.backgroundQueueLaneFor(id)) return;
        self.requestViewFor(id);
      },
    };
  }

  private getOrCreateQueue(charId: string): WorkQueue {
    if (!this.primaryCharacterId) {
      this.primaryCharacterId = charId;
      // 預設佇列的存檔屬於第一個角色；記下來，重開後不管先看到誰都接回同一位。
      try { this.opts.storage?.setItem(PRIMARY_KEY, charId); } catch { /* ignore */ }
    }
    if (charId === this.primaryCharacterId) {
      this.queues.set(charId, this.queue);
      return this.queue;
    }
    let q = this.queues.get(charId);
    if (!q) {
      const storage = this.opts.storage ?? null;
      q = new WorkQueue(
        this.makeQueueHost(() => charId),
        storage,
        `family.queue.v1:${charId}`,
      );
      this.queues.set(charId, q);
    }
    return q;
  }

  start(): void {
    this.state = addLog(this.state, '系統', `傳輸：${this.transport.name}`, this.now());
    this.suspended = false;
    this.transport.start(raw => this.receive(raw), () => { if (!this.suspended) this.disconnected(); });
    this.emit();
  }

  stop(): void {
    this.automation.stopAll();
    this.transport.stop();
  }

  /**
   * F40 (#147)：頁面離開（pagehide，含進往返快取）。先照斷線處理（停工、清除角色與快照、把未回覆的操作記成「結果待確認」），
   * 再關傳輸通道；重複呼叫無效。回到頁面時用 `resume()`。
   */
  suspend(): void {
    if (this.suspended) return;
    this.disconnected('頁面離開，連線已停止；請核對角色與操作結果後再繼續');
    this.suspended = true;
    this.transport.stop();
  }

  /**
   * F40 (#147)：從往返快取回來（pageshow.persisted）。只重開傳輸通道，之後走一般重連流程（確認心跳、角色與新快照）。
   * 不重送任何指令、不恢復已停的工作；沒有先 `suspend()` 就什麼都不做。
   */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    this.state = addLog(this.state, '連線', '回到頁面：重新連線並核對角色與快照；先前未確認的操作不會重送', this.now());
    this.transport.start(raw => this.receive(raw), () => { if (!this.suspended) this.disconnected(); });
    this.emit();
  }

  isSuspended(): boolean { return this.suspended; }

  private disconnected(reason = '連線中斷，請核對角色與操作結果後再繼續'): void {
    const now = this.now();
    const previous = this.state;
    this.lastRequestedSession = null;
    this.lastStatus = 'STOPPED';
    this.lastViewedId = null;
    this.lastTrackedCharacterId = null;
    this.agentQueue.length = 0;
    this.pendingLaneQuests.clear();
    this.observerSnapshotRequests.clear();
    this.observerRequestTimes.clear();
    this.watchedStates.clear();
    this.viewLoan = null;
    this.state = { ...initialState(), log: previous.log, logSeq: previous.logSeq };
    for (const [commandId, entry] of Object.entries({ ...previous.inflight, ...previous.pending })) {
      this.state = addLog(this.state, '結果', `結果待確認：${entry.label}`, now, { commandId, level: 'warn' });
    }
    this.state = addLog(this.state, '連線', reason, now, { level: 'warn' });
    for (const rec of this.dispatchStore.all()) {
      if (rec.characterId === previous.characterId && (rec.phase === 'RUNNING' || rec.phase === 'PAUSED')) {
        this.dispatcher.stop(rec.characterId, 'DISCONNECTED', reason);
      }
    }
    // A standalone work queue is not necessarily owned by a dispatch.
    // Cancel its scheduled step as well as the pending navigation callbacks.
    if (previous.characterId) {
      this.lanes.get(previous.characterId)?.stop(reason);
      this.lanes.delete(previous.characterId);
      const queue = this.queues.get(previous.characterId) ?? this.queue;
      if (queue.isActive()) queue.stop('USER_STOPPED', reason);
    }
    this.automation.stopAll();
    this.emit();
  }

  status(): 'RUNNING' | 'STOPPED' {
    if (this.transport.ready?.() === false) return 'STOPPED';
    return connectionStatus(this.state, this.now());
  }

  navStatus(): NavStatus { return this.navigator.getStatus(); }
  strategy(): BattleStrategy { return this.battler.getStrategy(); }
  /** F29：視角角色與各派工通道裡停下或等待中的任務原因。 */
  questProblems(): Array<{ questId: number; text: string }> {
    return [this.questModule.getProblem(), ...[...this.lanes.values()].map(l => l.quest.getProblem())]
      .filter((p): p is { questId: number; text: string } => p !== null);
  }

  activeQuest(): number | null {
    const viewedLane = this.state.characterId ? this.lanes.get(this.state.characterId) : undefined;
    return viewedLane?.quest.getActiveQuestId() ?? this.questModule.getActiveQuestId();
  }
  /** F9c：已派給非視角角色、還在等背景快照的任務。 */
  pendingQuestAssign(): { questId: number; characterId: string } | null {
    const first = this.pendingLaneQuests.values().next().value;
    return first ? { questId: first.questId, characterId: first.characterId } : null;
  }
  pendingQuestAssigns(): Array<{ questId: number; characterId: string }> {
    return [...this.pendingLaneQuests.values()].map(p => ({ questId: p.questId, characterId: p.characterId }));
  }
  /** 視角角色的任務鏈狀態：派工通道在跑就回通道的，否則回手動任務鏈的。 */
  chainStatus() {
    const lane = this.state.characterId ? this.lanes.get(this.state.characterId) : undefined;
    return lane?.chain.isActive() ? lane.chainStatus() : this.questChain.getStatus();
  }
  coordinatorMode(): CoordinatorMode { return this.automation.getCoordinatorMode(); }
  charStrategies(): Record<string, CharacterStrategyConfig> { return this.strategyStore.snapshotAll(); }
  charAppearances(): Record<string, string> { return this.appearanceStore.snapshotAll(); }
  charViewModes(): Record<string, 'original' | 'modern'> { return this.viewModeStore.snapshotAll(); }
  welcomeRecap(): WelcomeRecapSummary | null { return this.latestRecap; }
  dispatches(): DispatchRecord[] { return this.dispatcher.records(); }
  dispatchRecaps(): DispatchRecap[] { return this.dispatcher.recaps(); }

  queueStatus(): QueueStatus {
    const cid = this.state.characterId;
    return (cid ? this.queues.get(cid) : undefined)?.getStatus() ?? this.queue.getStatus();
  }
  queueStatuses(): Record<string, QueueStatus> {
    const out: Record<string, QueueStatus> = {};
    for (const [cid, q] of this.queues) out[cid] = q.getStatus();
    return out;
  }

  /** F14：設定並排畫面目前正在觀看的角色與焦點角色，驅動 FX17 背景快照輪詢。 */
  setMultiViewWatch(charIds: string[], focusId: string | null): void {
    const nextIds = [...new Set(charIds.filter(Boolean))];
    const nextFocus = focusId && nextIds.includes(focusId) ? focusId : (nextIds[0] ?? null);
    const sameIds =
      nextIds.length === this.multiViewCharIds.length &&
      nextIds.every((id, i) => id === this.multiViewCharIds[i]);
    if (sameIds && nextFocus === this.multiViewFocusId) return;

    this.multiViewCharIds = nextIds;
    this.multiViewFocusId = nextFocus;
    const watchedSet = new Set(nextIds);
    for (const id of [...this.watchedStates.keys()]) {
      if (!watchedSet.has(id)) {
        this.watchedStates.delete(id);
        this.observerLastPollAt.delete(id);
      }
    }
    for (const id of nextIds) {
      if (id !== this.state.characterId && !this.watchedStates.has(id)) {
        this.watchedStates.set(id, this.seedWatchedState(id));
      }
    }
    this.pollMultiViewSnapshots();
  }

  /** F14：回傳每個角色（主視角＋背景觀察角色＋派工通道）的最新狀態快照。 */
  characterStates(): Record<string, FamilyState> {
    const out: Record<string, FamilyState> = {};
    if (this.state.characterId) {
      out[this.state.characterId] = this.state;
    }
    const candidates = new Set<string>([
      ...this.multiViewCharIds,
      ...this.watchedStates.keys(),
      ...this.lanes.keys(),
    ]);
    for (const cid of candidates) {
      if (!cid || cid === this.state.characterId) continue;
      const lane = this.lanes.get(cid);
      const watched = this.watchedStates.get(cid);
      const laneReady = Boolean(lane?.ready());
      const laneAt = laneReady ? (lane!.state.snapshotAt ?? 0) : -Infinity;
      const watchedAt = watched?.snapshot ? (watched.snapshotAt ?? 0) : -Infinity;
      if (laneReady && laneAt > watchedAt) {
        out[cid] = this.overlayHostFields(lane!.state, cid);
      } else if (watched) {
        out[cid] = this.overlayHostFields(watched, cid);
      }
    }
    return out;
  }

  private seedWatchedState(cid: string): FamilyState {
    return this.overlayHostFields({ ...initialState(), characterId: cid, activeCharacterId: cid }, cid);
  }

  private overlayHostFields(s: FamilyState, cid: string): FamilyState {
    const membersSource = this.state.members.length > 0 ? this.state.members : s.members;
    const members =
      s.snapshot
        ? membersSource.map(m =>
            m.characterId === cid
              ? {
                  ...m,
                  mapId: s.snapshot!.mapId,
                  mapName: s.snapshot!.mapName,
                  x: s.character?.x ?? s.snapshot!.character.x,
                  y: s.character?.y ?? s.snapshot!.character.y,
                  inBattle: s.character?.inBattle ?? (s.battle !== null),
                }
              : m,
          )
        : membersSource;
    return {
      ...s,
      characterId: cid,
      activeCharacterId: cid,
      lastHeartbeatAt: this.state.lastHeartbeatAt,
      sessionId: this.state.sessionId,
      stoppedSessionId: this.state.stoppedSessionId,
      phase: this.state.phase,
      staticData: this.state.staticData ?? s.staticData,
      clockOnly: this.state.clockOnly,
      members,
    };
  }

  private pollMultiViewSnapshots(): void {
    if (this.status() !== 'RUNNING' || this.multiViewCharIds.length === 0) return;
    const now = this.now();
    const known = new Set(this.state.members.map(m => m.characterId));
    for (const cid of this.multiViewCharIds) {
      if (!cid || cid === this.state.characterId) continue;
      if (known.size > 0 && !known.has(cid)) continue;
      const pollMs = tileSnapshotPollMs(cid, this.multiViewFocusId, false);
      if (pollMs <= 0) continue;
      if (this.observerPendingRetry.has(cid)) continue;
      const lane = this.lanes.get(cid);
      const watched = this.watchedStates.get(cid);
      const lastSnapAt = Math.max(
        lane?.ready() ? (lane.state.snapshotAt ?? -Infinity) : -Infinity,
        watched?.snapshot ? (watched.snapshotAt ?? -Infinity) : -Infinity,
      );
      const lastReqAt = this.observerLastPollAt.get(cid) ?? -Infinity;
      if (now - lastSnapAt >= pollMs && now - lastReqAt >= pollMs) {
        this.requestWatchedSnapshot(cid, '背景畫面更新');
      }
    }
  }

  private requestWatchedSnapshot(cid: string, why: string): void {
    const now = this.now();
    this.observerLastPollAt.set(cid, now);
    const cmdId = this.sendFor(cid, { type: 'REQUEST_SNAPSHOT' }, `要求快照（${why}）`);
    if (!cmdId) return;
    this.observerSnapshotRequests.set(cmdId, cid);
    this.observerRequestTimes.set(cmdId, now);
    for (const [id, at] of this.observerRequestTimes) {
      if (now - at > 30_000) {
        this.observerRequestTimes.delete(id);
        this.observerSnapshotRequests.delete(id);
      }
    }
  }

  private scheduleWatchedRetry(cid: string): void {
    if (this.observerPendingRetry.has(cid)) return;
    if (!this.multiViewCharIds.includes(cid) || cid === this.state.characterId) return;
    this.observerPendingRetry.add(cid);
    this.after(MULTI_VIEW_NOT_READY_RETRY_MS, () => {
      this.observerPendingRetry.delete(cid);
      if (this.status() === 'RUNNING' && this.multiViewCharIds.includes(cid) && cid !== this.state.characterId) {
        this.requestWatchedSnapshot(cid, '背景地圖重試快照');
      }
    });
  }

  private receive(raw: unknown): void {
    if (this.suspended) return;
    const now = this.now();
    // Reject before consuming observer replies or forwarding to queues and agents.
    const version = (raw as { v?: unknown } | null)?.v;
    if (typeof version === 'number' && !isCompatibleVersion(version)) {
      this.state = applyMessage(this.state, raw, now);
      this.emit();
      return;
    }
    if (isPluginMessage(raw) && raw.kind === 'snapshot' && raw.inReplyTo && this.observerSnapshotRequests.has(raw.inReplyTo)) {
      const expectedCid = this.observerSnapshotRequests.get(raw.inReplyTo)!;
      this.observerSnapshotRequests.delete(raw.inReplyTo);
      this.observerRequestTimes.delete(raw.inReplyTo);
      const cid = raw.characterId || expectedCid;
      this.directory.learn(raw.snapshot, this.state.staticData?.portalGraph);
      if (cid !== this.state.characterId) {
        const prev = this.watchedStates.get(cid) ?? this.seedWatchedState(cid);
        const nextWatched = this.overlayHostFields(applyMessage(prev, raw, now), cid);
        this.watchedStates.set(cid, nextWatched);
        const lane = this.lanes.get(cid);
        if (lane?.ownsSnapshotRequest(raw.inReplyTo)) lane.onMessage(raw);
        this.emit();
        return;
      }
    }
    if (isPluginMessage(raw) && raw.kind === 'command-result' && this.observerSnapshotRequests.has(raw.commandId)) {
      const cid = this.observerSnapshotRequests.get(raw.commandId)!;
      if (raw.status === 'REJECTED') {
        this.observerSnapshotRequests.delete(raw.commandId);
        this.observerRequestTimes.delete(raw.commandId);
        if (raw.reasonCode === 'GAME_NOT_READY') {
          this.scheduleWatchedRetry(cid);
        }
      }
    }
    if (isPluginMessage(raw) && raw.kind === 'event' && raw.event.type === 'COMMAND_REJECTED' && this.observerSnapshotRequests.has(raw.event.commandId)) {
      const cid = this.observerSnapshotRequests.get(raw.event.commandId)!;
      this.observerSnapshotRequests.delete(raw.event.commandId);
      this.observerRequestTimes.delete(raw.event.commandId);
      if (raw.event.reasonCode === 'GAME_NOT_READY') {
        this.scheduleWatchedRetry(cid);
      }
    }
    // F8：派工通道替背景角色要的快照只屬於那條通道，不能蓋掉視角角色的畫面狀態。
    if (isPluginMessage(raw) && raw.kind === 'snapshot' && raw.characterId !== this.state.characterId) {
      const lane = this.lanes.get(raw.characterId);
      if (lane?.ownsSnapshotRequest(raw.inReplyTo)) {
        this.directory.learn(raw.snapshot, this.state.staticData?.portalGraph);
        lane.onMessage(raw);
        if (this.multiViewCharIds.includes(raw.characterId)) {
          const prev = this.watchedStates.get(raw.characterId) ?? this.seedWatchedState(raw.characterId);
          this.watchedStates.set(raw.characterId, this.overlayHostFields(applyMessage(prev, raw, now), raw.characterId));
        }
        if (lane.active() || this.queues.get(raw.characterId)?.isActive()) this.getOrCreateQueue(raw.characterId).onMessage(raw);
        this.settlePendingLaneQuests();
        this.emit();
        return;
      }
    }
    const prevViewedId = this.state.characterId;
    const prevViewedState = this.state;
    this.state = applyMessage(this.state, raw, now);
    if (prevViewedId && this.state.characterId && this.state.characterId !== prevViewedId && this.multiViewCharIds.includes(prevViewedId) && prevViewedState.snapshot) {
      this.watchedStates.set(prevViewedId, this.overlayHostFields({ ...prevViewedState, pending: {}, inflight: {} }, prevViewedId));
    }
    if (
      isPluginMessage(raw) &&
      raw.kind === 'event' &&
      raw.characterId !== this.state.characterId &&
      OBSERVED_BG_EVENTS.has(raw.event.type) &&
      (this.multiViewCharIds.includes(raw.characterId) || this.watchedStates.has(raw.characterId))
    ) {
      const prevWatched = this.watchedStates.get(raw.characterId) ?? this.seedWatchedState(raw.characterId);
      const nextWatched = this.overlayHostFields(applyMessage(prevWatched, raw, now), raw.characterId);
      this.watchedStates.set(raw.characterId, nextWatched);
      if (
        (raw.event.type === 'LOCATION_CHANGED' || raw.event.type === 'BATTLE_ENDED') &&
        this.multiViewCharIds.includes(raw.characterId) &&
        now - (this.observerLastPollAt.get(raw.characterId) ?? -Infinity) >= MULTI_VIEW_EVENT_SNAPSHOT_THROTTLE_MS
      ) {
        this.requestWatchedSnapshot(raw.characterId, '背景換圖／戰後快照');
      }
    }
    const recap = this.recapTracker.evaluateOnState(this.state, now);
    if (recap) this.latestRecap = recap;
    if (this.state.characterId && this.state.characterId !== this.lastTrackedCharacterId) {
      this.lastTrackedCharacterId = this.state.characterId;
      const saved = this.transport.ready
        ? this.strategyStore.get(this.state.characterId)
        : this.strategyStore.snapshotAll()[this.state.characterId];
      if (saved) this.battler.setStrategy(saved.battleStrategy);
    }
    if (isPluginMessage(raw)) {
      if (isStaticDataMessage(raw)) {
        this.directory.learnPortalGraph(raw.staticData.portalGraph);
        if (!this.transport.ready) this.syncBridgeBattlePolicy();
      }
      if (raw.kind === 'snapshot') {
        this.directory.learn(raw.snapshot, this.state.staticData?.portalGraph);
        for (const m of raw.snapshot.family?.members ?? []) this.getOrCreateQueue(m.characterId);
      }
      if (this.sendDepth > 0 || this.agentQueue.length) {
        this.agentQueue.push(raw);
        this.after(0, () => this.flushAgents());
      } else {
        this.dispatchToAgents(raw);
      }
    }
    this.afterChange(now);
  }

  private flushAgents(): void {
    while (this.agentQueue.length && this.sendDepth === 0) {
      this.dispatchToAgents(this.agentQueue.shift() as PluginMessage);
    }
    this.emit();
  }

  private dispatchToAgents(m: PluginMessage): void {
    this.settleManualViewChoice(m);
    // 視角剛換掉：前景工作（走路、對話、任務鏈）都屬於舊視角角色，先收掉再處理訊息，避免指令送給別的角色。
    this.syncViewOwnership();
    const ctx = this.moduleContext();
    // F8：派工通道在跑的角色，它的事件與指令結果只交給通道，視角角色的自動化不跟著出手（避免重複送指令）。
    const lane = this.lanes.get(m.characterId);
    const laneOwned = Boolean(lane?.active()) && (m.kind === 'event' || m.kind === 'command-result');
    if (!laneOwned) this.automation.notifyPreMessage(m, ctx);
    if (m.characterId === this.state.characterId && !laneOwned) {
      this.navigator.onMessage(m);
      this.battler.onMessage(m);
    }
    if (m.kind === 'static-data') for (const l of this.lanes.values()) l.onMessage(m);
    else lane?.onMessage(m);
    if (this.queues.size === 0) {
      const owner = this.primaryCharacterId ?? this.state.characterId;
      const isolated = Boolean(this.activeLaneFor(owner) ?? this.backgroundQueueLaneFor(owner));
      if (m.kind !== 'snapshot' || !isolated || m.characterId === owner) {
        this.queue.onMessage(m);
      }
    } else if (m.kind === 'snapshot') {
      for (const [id, q] of this.queues) {
        const isolated = Boolean(this.activeLaneFor(id) ?? this.backgroundQueueLaneFor(id));
        if (!isolated || m.characterId === id) q.onMessage(m);
      }
    } else if (m.kind === 'heartbeat') {
      for (const q of this.queues.values()) q.onMessage(m);
    } else {
      const q = this.queues.get(m.characterId) ?? (m.characterId === this.state.characterId ? this.queue : undefined);
      q?.onMessage(m);
    }
    if (!laneOwned) this.automation.notifyMessage(m, ctx);
    this.settlePendingLaneQuests();
  }

  /** F9c 派給角色：視角中的角色直接自動推進；非視角角色直接走 F8 背景派工通道，不切視角。 */
  private assignQuest(action: Extract<UiAction, { kind: 'QUEST_ASSIGN' }>): string | null {
    const viewed = this.state.characterId;
    if (!viewed) return '尚未收到角色資料，無法派任務';
    // F8：同一件任務不同時派給兩人。
    const holder = this.questHolder(action.questId, action.characterId);
    if (holder) return `這件任務【${this.memberName(holder)}】正在做，先停下他的派工再改派`;
    if (action.characterId === viewed) {
      this.pendingLaneQuests.delete(action.characterId);
      return this.perform({ kind: 'QUEST_AUTO', questId: action.questId, label: action.label });
    }
    const member = this.state.members.find(m => m.characterId === action.characterId);
    if (!member) return `找不到角色 ${action.characterId}`;
    if (this.status() !== 'RUNNING') return '遊戲未執行，無法派任務';
    const name = member.name ?? member.characterId;
    this.pendingLaneQuests.delete(action.characterId);
    const prevRec = this.dispatcher.recordFor(action.characterId);
    if (
      (prevRec && (prevRec.phase === 'RUNNING' || prevRec.phase === 'PAUSED' || prevRec.phase === 'WAITING_VIEW')) ||
      this.lanes.get(action.characterId)?.active() ||
      this.queues.get(action.characterId)?.isActive()
    ) {
      this.dispatcher.stop(action.characterId, 'USER_STOPPED', '改為指派單筆任務');
    }
    const lane = this.laneFor(action.characterId);
    lane.stop('改為指派單筆任務');
    const fresh = lane.ready() && this.now() - (lane.state.snapshotAt ?? -Infinity) <= LANE_SNAPSHOT_REFRESH_MS;
    if (fresh) {
      return this.startLaneQuest(lane, action.questId, name);
    }
    this.pendingLaneQuests.set(action.characterId, {
      questId: action.questId,
      characterId: action.characterId,
      label: action.label,
      deadline: this.now() + PENDING_QUEST_TIMEOUT_MS,
      priorSnap: lane.state.snapshot,
    });
    lane.requestSnapshot('派單筆任務');
    this.state = addLog(this.state, '系統', `${action.label}（等待背景快照）`, this.now(), { characterId: action.characterId });
    this.emit();
    return null;
  }

  private startLaneQuest(lane: CharacterLane, questId: number, name: string): string | null {
    const quest = lane.state.snapshot?.quests?.find(q => q.questId === questId);
    if (!quest || quest.status === 'COMPLETED') {
      const msg = `${name} 的快照沒有這個任務（或已完成），沒有開始自動推進`;
      this.state = addLog(this.state, '系統', msg, this.now(), { level: 'warn', characterId: lane.characterId });
      this.emit();
      return msg;
    }
    const err = lane.quest.start(questId);
    if (err) {
      this.state = addLog(this.state, '系統', `派任務給 ${name} 失敗：${err}`, this.now(), { level: 'warn', characterId: lane.characterId });
      this.emit();
      return err;
    }
    this.emit();
    return null;
  }

  private settlePendingLaneQuests(): void {
    if (this.pendingLaneQuests.size === 0) return;
    const now = this.now();
    for (const [id, p] of [...this.pendingLaneQuests]) {
      const name = this.memberName(id);
      if (now > p.deadline) {
        this.pendingLaneQuests.delete(id);
        this.state = addLog(this.state, '系統', `派任務給 ${name} 逾時：未收到背景角色快照，沒有開始自動推進`, now, { level: 'warn', characterId: id });
        this.emit();
        continue;
      }
      const lane = this.lanes.get(id);
      if (!lane || !lane.ready() || lane.state.snapshot === p.priorSnap) continue;
      this.pendingLaneQuests.delete(id);
      this.startLaneQuest(lane, p.questId, name);
    }
  }

  private lastViewedId: string | null = null;
  /** F9c：派給非視角角色後，等待該角色自己的通道快照到位再啟動單筆任務。 */
  private pendingLaneQuests = new Map<string, {
    questId: number;
    characterId: string;
    label: string;
    deadline: number;
    priorSnap: unknown;
  }>();

  private syncViewOwnership(): void {
    const viewed = this.state.characterId;
    if (viewed !== this.lastViewedId) {
      const prev = this.lastViewedId;
      this.lastViewedId = viewed;
      if (prev !== null) {
        if (this.navigator.isActive()) this.navigator.cancel();
        if (this.questModule.isActive()) this.questModule.stop();
      }
    }
    this.dispatcher.enforceView();
  }

  /** 定時呼叫：心跳逾時要靠時間才會變成「遊戲未執行」，同時推動進行中的任務循環。 */
  tick(): void {
    if (this.suspended) return;
    this.transport.expireIfStale?.();
    this.afterChange(this.now());
    this.syncViewOwnership();
    this.settleViewLoan();
    this.settlePendingLaneQuests();
    this.dispatcher.tick();
    for (const [id, q] of this.queues) {
      if (id !== this.state.characterId && q.isActive()) {
        const lane = this.laneFor(id);
        if (!lane.active() && lane.ready()) {
          const configured = this.strategyStore.get(id).battleStrategy;
          const targetStrat = configured === 'MANUAL' ? 'FLEE' : configured;
          if (lane.battler.getStrategy() !== targetStrat) lane.battler.setStrategy(targetStrat);
        }
      }
    }
    for (const lane of this.lanes.values()) lane.tick();
    this.pollMultiViewSnapshots();
    if (this.questChain.isActive()) this.questChain.tick();
    if (this.questModule.isActive()) this.questModule.advance();
    this.automation.syncCoordinator(this.moduleContext());
  }

  private afterChange(now: number): void {
    const st = this.transport.ready?.() === false ? 'STOPPED' : connectionStatus(this.state, now);
    if (st !== this.lastStatus) {
      this.lastStatus = st;
      if (st === 'STOPPED') this.state = addLog(this.state, '連線', '遊戲未執行', now, { level: 'warn' });
    }
    if (st === 'RUNNING' && this.state.sessionId && this.lastRequestedSession !== this.state.sessionId && this.state.phase === 'PLAYING') {
      const needStatic = !this.state.staticData || (!this.transport.ready && this.lastRequestedSession === null);
      this.lastRequestedSession = this.state.sessionId;
      if (this.transport.ready) this.syncBridgeBattlePolicy();
      this.emit();
      this.send(needStatic ? { type: 'REQUEST_SNAPSHOT', includeStatic: true } : { type: 'REQUEST_SNAPSHOT' }, '要求快照（連線）');
      this.pollMultiViewSnapshots();
      return;
    }
    this.emit();
  }

  /** 送出指令；遊戲未執行時不送（藍圖：遊戲未執行不接受指令）。回傳 commandId 或 null。 */
  send(command: PluginCommand, label: string, expect?: string): string | null {
    return this.sendFor(this.state.characterId, command, label, expect);
  }

  sendFor(targetCharId: string | null, command: PluginCommand, label: string, expect?: string): string | null {
    const now = this.now();
    const characterId = targetCharId ?? this.state.characterId;
    if (!characterId || this.suspended || this.status() !== 'RUNNING') {
      this.state = addLog(this.state, '系統', `遊戲未執行，未送出：${label}`, now, { level: 'warn' });
      this.emit();
      return null;
    }
    const msg: CommandMessage = {
      v: PROTOCOL_VERSION,
      characterId,
      ts: now,
      kind: 'command',
      commandId: `fam-${this.tag}-${String(++this.seq).padStart(4, '0')}`,
      command,
    };
    if (!isCommandMessage(msg)) {
      this.state = addLog(this.state, '系統', `指令格式不正確，未送出：${label}`, now, { level: 'error' });
      this.emit();
      return null;
    }
    if (this.transport.canSend?.(msg) === false) {
      this.state = addLog(this.state, '系統', `角色或通道能力不符，未送出：${label}`, now, { level: 'warn' });
      this.emit();
      return null;
    }
    this.state = applySent(this.state, msg, label, now, expect);
    this.sendDepth++;
    try {
      this.transport.send(msg);
    } finally {
      this.sendDepth--;
    }
    this.emit();
    return msg.commandId;
  }

  private sendExplicitViewSwitch(targetCharacterId: string | null, characterId: string, label: string): string | null {
    const loan = this.viewLoan;
    const commandId = this.sendFor(targetCharacterId, { type: 'SWITCH_VIEW_CHARACTER', characterId }, label);
    if (loan && this.viewLoan === loan && commandId) {
      // sendFor 中同步收到的結果也會先排入佇列，等指令 id 已記錄後才交給代理處理。
      loan.manualChoice = { commandId, deadline: this.now() + FamilyController.viewSwitchTimeoutMs };
    }
    return commandId;
  }

  /** 選單按鈕與文字輸入共用的執行入口；回傳錯誤文字（無法執行）或 null。 */
  perform(action: UiAction): string | null {
    if (this.transport.ready && this.status() !== 'RUNNING' && [
      'COMMAND', 'NAV', 'QUEUE_GATHER', 'QUEUE_CRAFT', 'QUEST_AUTO', 'QUEST_ASSIGN',
      'QUEST_CHAIN_START', 'QUEST_CHAIN_RESUME', 'DISPATCH_ASSIGN',
    ].includes(action.kind)) return '連線尚未就緒，請確認角色與快照後再操作';
    if (action.kind === 'COMMAND') {
      const target = action.targetCharacterId ?? this.state.characterId;
      if (action.command.type === 'SWITCH_VIEW_CHARACTER') {
        this.sendExplicitViewSwitch(target, action.command.characterId, action.label);
      } else {
        this.sendFor(target, action.command, action.label);
      }
      return null;
    }
    if (action.kind === 'CHAR_STRATEGY_UPDATE') {
      const updated = this.strategyStore.update(action.characterId, action.patch);
      if (action.patch.inventoryPolicy && this.status() === 'RUNNING' && action.characterId === this.state.characterId) {
        this.send({ type: 'REQUEST_SNAPSHOT' }, '套用背包策略');
      }
      if (action.patch.battleStrategy && action.characterId === (this.state.characterId ?? this.state.activeCharacterId)) {
        this.battler.setStrategy(updated.battleStrategy);
      }
      if ((action.patch.battleStrategy || action.patch.battlePolicy) && action.characterId === (this.state.characterId ?? this.state.activeCharacterId)) {
        this.syncBridgeBattlePolicy(action.characterId);
      }
      this.state = addLog(this.state, '系統', action.label, this.now());
      this.emit();
      return null;
    }
    if (action.kind === 'CHAR_APPEARANCE_UPDATE') {
      this.appearanceStore.set(action.characterId, action.appearanceId);
      this.state = addLog(this.state, '系統', action.label, this.now());
      this.emit();
      return null;
    }
    if (action.kind === 'CHAR_VIEWMODE_UPDATE') {
      this.viewModeStore.set(action.characterId, parseViewMode(action.viewMode));
      this.emit();
      return null;
    }
    if (action.kind === 'DISMISS_RECAP') {
      this.latestRecap = null;
      this.emit();
      return null;
    }
    if (action.kind === 'STRATEGY') {
      const cid = this.state.characterId ?? this.state.activeCharacterId;
      if (cid) this.strategyStore.update(cid, { battleStrategy: action.strategy });
    }
    if (action.kind === 'QUEST_ASSIGN') return this.assignQuest(action);
    if (action.kind === 'DISPATCH_ASSIGN') {
      this.pendingLaneQuests.delete(action.characterId);
      const err = this.dispatcher.assign(action.characterId, action.spec);
      this.state = addLog(this.state, '系統', action.label, this.now(), { characterId: action.characterId });
      this.emit();
      return err;
    }
    if (action.kind === 'DISPATCH_STOP') {
      this.pendingLaneQuests.delete(action.characterId);
      this.dispatcher.stop(action.characterId);
      return null;
    }
    if (action.kind === 'QUEST_AUTO_STOP') {
      const target = action.targetCharacterId ?? this.state.characterId;
      if (target && this.pendingLaneQuests.delete(target)) {
        this.state = addLog(this.state, '系統', `已取消【${this.memberName(target)}】的背景派任務`, this.now(), { characterId: target });
      }
      if (action.targetCharacterId && action.targetCharacterId !== this.state.characterId) {
        const lane = this.lanes.get(action.targetCharacterId);
        if (lane?.active()) {
          this.dispatcher.stop(action.targetCharacterId, 'USER_STOPPED', '玩家取消任務自動推進');
          lane.stop('玩家取消任務自動推進');
        }
        this.emit();
        return null;
      }
    }
    const viewedLane = this.activeLaneFor(this.state.characterId);
    if (viewedLane && action.kind === 'QUEST_CHAIN_STOP') {
      this.dispatcher.stop(viewedLane.characterId);
      return null;
    }
    if (viewedLane && action.kind === 'QUEST_CHAIN_CONFIG') {
      return viewedLane.chain.handleAction(action).error;
    }
    if (action.kind === 'QUEST_CHAIN_START' || action.kind === 'QUEST_CHAIN_RESUME') {
      this.chainOwner = this.state.characterId;
      const viewed = this.state.characterId;
      if (viewed && this.lanes.get(viewed)?.active()) this.dispatcher.stop(viewed, 'USER_STOPPED', '玩家改為手動操作');
    }
    if (['NAV', 'NAV_CANCEL', 'QUEUE_GATHER', 'QUEUE_CRAFT', 'QUEUE_STOP', 'QUEST_AUTO', 'QUEST_AUTO_STOP'].includes(action.kind)) {
      // 只有動到「前景任務鏈擁有者」自己時才算手動接手；替別的角色排採集不會打斷它。
      const target = 'targetCharacterId' in action && action.targetCharacterId ? action.targetCharacterId : this.state.characterId;
      const touchesChainOwner = !this.chainOwner || target === this.chainOwner;
      const foregroundOnly = action.kind === 'NAV' || action.kind === 'NAV_CANCEL' || action.kind === 'QUEST_AUTO' || action.kind === 'QUEST_AUTO_STOP';
      if (touchesChainOwner || foregroundOnly) {
        this.questChain.stop('玩家改為手動操作');
        this.questModule.stop();
      }
      // F8：玩家手動操作派工通道正在跑的角色＝手動接手，停掉那位的派工與通道（別的角色照跑）。
      if (target && this.lanes.get(target)?.active()) {
        this.dispatcher.stop(target, 'USER_STOPPED', '玩家改為手動操作');
        this.lanes.get(target)?.stop('玩家改為手動操作');
      }
    }
    const res = this.automation.dispatchAction(action, this.moduleContext());
    if (action.kind === 'STRATEGY' && !res.error) {
      this.syncBridgeBattlePolicy(this.state.characterId ?? this.state.activeCharacterId);
    }
    if (res.handled) return res.error;
    return null;
  }

  /** UA2（fairyland#320）：當宿主採用 `bridge_loop` 且支援 `GAME_COMMAND` 時，下發 F24 戰鬥策略至橋接。 */
  private syncBridgeBattlePolicy(characterId?: string | null): void {
    const caps = this.state.capabilities;
    if (!isBridgeLoopHost(caps) || !hostSupportsCommand(caps, 'GAME_COMMAND')) return;
    const cid = characterId ?? this.state.characterId ?? this.state.activeCharacterId;
    const cfg = this.strategyStore.get(cid);
    this.send(
      buildBridgeBattlePolicyCommand(this.battler.getStrategy(), cfg.battlePolicy ?? DEFAULT_BATTLE_POLICY),
      '同步戰鬥策略至本機橋接',
      'DONE',
    );
  }

  /** 自由輸入：解析成與選單相同的動作再執行；解析失敗回傳錯誤文字（不送出）。 */
  parseAndSend(text: string): string | null {
    const s = this.state;
    const r = parseInput(text, s.snapshot, {
      mapId: s.location?.mapId,
      dialogOptions: s.dialog?.options,
      enemies: s.battle?.enemyStates,
      battleId: s.battle?.battleId ?? null,
      inventory: s.inventory,
      members: s.members,
      warehouse: s.warehouse,
      recipes: s.staticData?.recipes,
      findNpc: q => this.directory.findNpc(q),
      findMap: q => this.directory.findMap(q),
    });
    if (!r.ok) return r.error;
    return this.perform(r.action);
  }

  private emit(): void {
    this.notifier.check(this.state, this.queueStatuses(), this.queueStatus());
    this.opts.onChange?.(this.state);
  }
}
