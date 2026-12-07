import { isCommandResultMessage, isEventMessage, type BattleActionSpec, type BattleEnemyState, type PluginCommand, type PluginMessage, type StaticSkillSummary } from './protocol/index';
import { DEFAULT_BATTLE_POLICY, matchRule, type BattlePolicy } from './automation/battlePolicy';
import { isBridgeLoopHost } from './automation/bridgeBattlePolicy';
import type { SkillPolicy } from './automation/strategyStore';
import type { FamilyState } from './state';

/** 自動戰鬥策略：手動＝外掛什麼都不做（預設），由人在面板或文字輸入操作。 */
export type BattleStrategy = 'MANUAL' | 'ATTACK' | 'FLEE' | 'DEFEND' | 'BUFF_ROTATION' | 'SKILL_GRIND' | 'CAPTURE_FILTER';
export const STRATEGIES: ReadonlyArray<{ id: BattleStrategy; label: string }> = [
  { id: 'MANUAL', label: '手動' }, { id: 'ATTACK', label: '普通攻擊' }, { id: 'FLEE', label: '逃跑' },
  { id: 'DEFEND', label: '防禦' }, { id: 'BUFF_ROTATION', label: '強化循環' },
  { id: 'SKILL_GRIND', label: '練技' }, { id: 'CAPTURE_FILTER', label: '目標抓寵' },
];
export const isBattleStrategy = (v: unknown): v is BattleStrategy => STRATEGIES.some(s => s.id === v);
export const strategyLabel = (s: BattleStrategy) => STRATEGIES.find(x => x.id === s)?.label ?? s;

interface KvStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }
const KEY = 'family.strategy.v1';

export interface BattlerHost {
  state(): FamilyState;
  send(command: PluginCommand, label: string, expect?: string): string | null;
  log(text: string, level?: 'info' | 'warn' | 'error'): void;
  after(ms: number, fn: () => void): unknown;
  onChange(): void;
  /** 例外規則停機：停掉這位角色的其他自動化並通知使用者。 */
  halt?(reason: string): void;
}

export const skillKey = (s: { kind: string; id: number }) => `${s.kind}:${s.id}`;
export const isAllySkill = (s: { targetScope: string }) => ['SELF', 'ALLY_SINGLE'].includes(s.targetScope);

const RETRY_MS = 400;
const MAX_RETRY = 6;

/** 主人血量低於比例時先用恢復道具。捕捉再附加封印條件。 */
interface HealFields {
  healBelowHpRatio?: number;
  healItemId?: number;
}

export interface CaptureTurnOverride extends HealFields {
  mode: 'CAPTURE';
  sealStoneId: number;
  captureBelowHpRatio: number;
  /** 有給時只收服這些名稱的怪：沒有目標就逃跑，先清其他敵人，只剩目標時依血量壓血／封印。 */
  targetNames?: readonly string[];
}

export interface HealTurnOverride extends HealFields {
  mode: 'HEAL';
  healItemId: number;
  healBelowHpRatio: number;
}

export type TurnOverride = CaptureTurnOverride | HealTurnOverride;

/**
 * 外掛端自動戰鬥：只在 BATTLE_TURN_READY 才出手，每個（場次，回合）最多送一次；
 * 預設「手動」＝完全不動。非手動策略在戰鬥結束後也會把勝敗視窗關掉（RETURN_TO_MAP／DEFEAT_RESCUE），
 * 否則宿主畫面會停在結算視窗。
 */
export class AutoBattler {
  private strategy: BattleStrategy = 'MANUAL';
  private turnOverride: TurnOverride | null = null;
  private done = new Set<string>();
  private haltedBattle: number | null = null;
  private warned = new Set<string>();
  private mine = new Map<string, { kind: 'TURN' | 'RESULT'; key: string; battleId: number; round: number; tries: number; outcome?: 'WIN' | 'LOSE' }>();

  constructor(
    private host: BattlerHost,
    private storage: KvStorage | null = null,
    private skillPolicy?: () => SkillPolicy | undefined,
    private battlePolicy?: () => BattlePolicy | undefined,
  ) {
    try {
      const v = storage?.getItem(KEY);
      if (isBattleStrategy(v)) this.strategy = v;
    } catch { /* 沿用預設 */ }
  }

  getStrategy(): BattleStrategy { return this.strategy; }

  /** 這一場是否已由例外規則停機。 */
  isHalted(battleId: number): boolean { return this.haltedBattle === battleId; }

  setTurnOverride(override: TurnOverride | null): void {
    this.turnOverride = override;
  }

  setStrategy(s: BattleStrategy): void {
    this.strategy = s;
    try { this.storage?.setItem(KEY, s); } catch { /* 不影響功能 */ }
    this.host.log(`戰鬥策略：${strategyLabel(s)}`);
    this.host.onChange();
    if (isBridgeLoopHost(this.host.state().capabilities)) return;
    // 切到自動時，若此刻正好輪到我方，立刻出手。
    const b = this.host.state().battle;
    if (s !== 'MANUAL' && b?.ready && b.round !== null) this.turn(b.battleId, b.round);
  }

  onMessage(m: PluginMessage): void {
    if (isBridgeLoopHost(this.host.state().capabilities)) return;
    if (isEventMessage(m)) {
      const e = m.event;
      if (e.type === 'BATTLE_TURN_READY') this.turn(e.battleId, e.round);
      else if (e.type === 'BATTLE_ENDED' && this.strategy !== 'MANUAL' && (e.outcome === 'WIN' || e.outcome === 'LOSE')) {
        this.host.after(500, () => this.result(e.battleId, e.outcome as 'WIN' | 'LOSE', 0));
      }
      return;
    }
    if (isCommandResultMessage(m) && m.status === 'REJECTED') {
      const t = this.mine.get(m.commandId);
      if (!t) return;
      this.mine.delete(m.commandId);
      const retryable = m.reasonCode === 'BATTLE_NOT_READY' || m.reasonCode === 'GAME_BUSY' || m.reasonCode === 'GAME_NOT_READY';
      if (retryable && t.tries < MAX_RETRY) {
        this.done.delete(t.key);
        this.host.after(RETRY_MS, () => (t.kind === 'TURN' ? this.turn(t.battleId, t.round, t.tries + 1) : this.result(t.battleId, t.outcome!, t.tries + 1)));
      } else if (t.kind === 'TURN') {
        this.host.log(`自動戰鬥：被拒絕 ${m.reasonCode ?? ''}，放棄這一回合（改手動處理）`, 'warn');
      }
    }
  }

  private turn(battleId: number, round: number, tries = 0): void {
    if (this.strategy === 'MANUAL') return;
    const key = `T${battleId}:${round}`;
    if (this.done.has(key)) return;
    const b = this.host.state().battle;
    if (!b || b.battleId !== battleId) return;
    this.done.add(key);
    const state = this.host.state();
    const modes = this.battlePolicy?.() ?? DEFAULT_BATTLE_POLICY;
    const living = b.enemyStates.filter(e => !e.isDead && e.hp > 0);
    const self = b.player;
    const selfRatio = self && self.maxHp > 0 ? self.hp / self.maxHp : 1;
    const mp = self?.mp ?? state.character?.mp;

    const rule = matchRule(modes.rules, living.map(e => e.name));
    if (rule?.action === 'STOP') {
      this.halt(battleId, `例外規則「${rule.name || `敵人 ${rule.minEnemies} 隻以上`}」：停機，請手動處理`);
      return;
    }

    let override = this.turnOverride;
    if (this.strategy === 'CAPTURE_FILTER' && !rule) {
      const { targets, sealItemId, hpPct } = modes.capture;
      if (targets.length === 0) {
        this.warnOnce('NO_TARGETS', '目標抓寵：還沒設定目標怪名單，這場請手動處理');
        this.done.delete(key);
        return;
      }
      override = { mode: 'CAPTURE', targetNames: targets, sealStoneId: sealItemId ?? -1, captureBelowHpRatio: hpPct / 100 };
    }
    const capture = override?.mode === 'CAPTURE' ? override : null;
    const names = capture?.targetNames;
    const wanted = names ? living.filter(e => names.includes(e.name)) : [];
    const others = names ? living.filter(e => !names.includes(e.name)) : [];
    const target = names
      ? (others[0] ?? this.pickTarget(wanted, true))
      : this.pickTarget(b.enemyStates, capture !== null);
    const hpRatio = target && target.maxHp > 0 ? target.hp / target.maxHp : 1;
    const hurt = override?.healBelowHpRatio !== undefined && selfRatio <= override.healBelowHpRatio;

    let cmd: PluginCommand;
    let label: string;
    let expect: string | undefined = 'TURN_SUBMITTED';
    const act = (action: BattleActionSpec, what: string) => {
      cmd = { type: 'BATTLE_ACTION', battleId, action };
      label = `自動戰鬥：${what}（第 ${round} 回合）`;
    };
    const defend = () => act({ kind: 'DEFEND' }, '防禦');
    const flee = () => {
      cmd = { type: 'BATTLE_FLEE', battleId }; label = `自動戰鬥：逃跑（第 ${round} 回合）`; expect = 'FLED';
    };
    const basic = () => act({ kind: 'ATTACK', ...(target ? { targetSlot: target.slot } : {}) }, '攻擊');
    const policy = this.skillPolicy?.();
    const skills = state.staticData?.skills ?? [];
    const usable = (k: string | null | undefined) => skills.find(s => skillKey(s) === k
      && (s.mpCost === 0 || (mp ?? -1) >= s.mpCost)
      && (s.reqLevel == null || (state.character?.level ?? 0) >= s.reqLevel));
    const cast = (s: StaticSkillSummary) => act({
      ...(s.kind === 'SKILL' ? { kind: 'SKILL' as const, skillId: s.id } : { kind: 'SPELL' as const, spellId: s.id }),
      ...(target && !isAllySkill(s) ? { targetSlot: target.slot } : {}),
    }, s.name);
    const heal = policy && self && selfRatio * 100 < policy.healThreshold
      ? usable(policy.heal) : undefined;
    const healSkill = heal && isAllySkill(heal) ? heal : undefined;
    /** 主攻：低血輔助優先，再用主攻技能，最後普攻。singleOnly 時不用多目標技能。 */
    const attack = (singleOnly = false) => {
      if (healSkill) return cast(healSkill);
      const main = usable(policy?.attack);
      if (main && !isAllySkill(main) && !(singleOnly && (main.maxTargets ?? 1) > 1)) cast(main);
      else basic();
    };

    if (override?.healItemId !== undefined && hurt) {
      act({ kind: 'ITEM', itemId: override.healItemId }, '使用恢復道具');
      label = `自動戰鬥：使用恢復道具（第 ${round} 回合）`;
    } else if (rule) {
      // 不可逃跑的場次改為防禦。
      if (rule.action === 'FLEE' && b.canFlee) flee(); else defend();
    } else if (this.strategy === 'FLEE') {
      flee();
    } else if (this.strategy === 'DEFEND') {
      defend();
    } else if (names) {
      if (wanted.length === 0) {
        if (b.canFlee) flee(); else attack();
      } else if (others.length > 0) {
        // 場上還有目標怪：多目標技能可能誤殺，只用單體。
        attack(true);
      } else if (healSkill) {
        cast(healSkill);
      } else if (target && hpRatio <= capture!.captureBelowHpRatio) {
        if (!state.inventory.some(it => it.itemId === capture!.sealStoneId && it.count > 0)) {
          this.halt(battleId, '目標抓寵：沒有可用的封印石，停機請手動處理');
          return;
        }
        act({ kind: 'CAPTURE', targetSlot: target.slot, sealStoneId: capture!.sealStoneId }, `捕捉 ${target.name}`);
      } else {
        basic(); // 壓血一律普攻，避免主攻技能直接打死目標。
      }
    } else if (capture && target && (hpRatio <= capture.captureBelowHpRatio || hurt)) {
      act({ kind: 'CAPTURE', targetSlot: target.slot, sealStoneId: capture.sealStoneId }, `捕捉 ${target.name}`);
    } else if (this.strategy === 'BUFF_ROTATION') {
      const { buff, everyRounds, openWithDefend } = modes.rotation;
      const first = round <= 1;
      const due = first || (everyRounds > 0 && (round - 1) % everyRounds === 0);
      const skill = due ? usable(buff) : undefined;
      if (healSkill) cast(healSkill);
      else if (first && openWithDefend) defend();
      else if (skill && isAllySkill(skill)) cast(skill);
      else attack();
    } else if (this.strategy === 'SKILL_GRIND') {
      const { skill: key, mpFloor } = modes.grind;
      const skill = living.length === 1 && mp != null && mp > mpFloor ? usable(key) : undefined;
      if (!healSkill && skill) cast(skill); else attack();
    } else {
      attack();
    }

    const id = this.host.send(cmd!, label!, expect);
    if (id) this.mine.set(id, { kind: 'TURN', key, battleId, round, tries });
    else this.done.delete(key);
  }

  private warnOnce(key: string, text: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.host.log(text, 'warn');
  }

  /** 停機：這回合不送指令，先停其他自動化，再切回手動。 */
  private halt(battleId: number, reason: string): void {
    this.haltedBattle = battleId;
    this.host.log(reason, 'warn');
    this.host.halt?.(reason);
    this.setStrategy('MANUAL');
  }

  /** 捕捉時打最接近可收服的那隻；一般攻擊仍打清單上的第一隻。 */
  private pickTarget(enemies: readonly BattleEnemyState[], weakest: boolean): BattleEnemyState | undefined {
    const list = enemies;
    const living = list.filter(e => !e.isDead && e.hp > 0);
    const pool = living.length > 0 ? living : list;
    if (!weakest) return pool[0];
    return [...pool].sort((a, b) => {
      const ra = a.maxHp > 0 ? a.hp / a.maxHp : 1;
      const rb = b.maxHp > 0 ? b.hp / b.maxHp : 1;
      if (ra !== rb) return ra - rb;
      if (a.maxHp !== b.maxHp) return a.maxHp - b.maxHp;
      return a.slot - b.slot;
    })[0];
  }

  private result(battleId: number, outcome: 'WIN' | 'LOSE', tries: number): void {
    if (this.strategy === 'MANUAL') return;
    const key = `R${battleId}`;
    if (this.done.has(key)) return;
    this.done.add(key);
    const optionId = outcome === 'WIN' ? 'RETURN_TO_MAP' : 'DEFEAT_RESCUE';
    const id = this.host.send({ type: 'CHOOSE_DIALOG_OPTION', optionId }, `自動戰鬥：關閉${outcome === 'WIN' ? '勝利' : '敗北'}視窗`, 'DONE');
    if (id) this.mine.set(id, { kind: 'RESULT', key, battleId, round: 0, tries, outcome });
    else this.done.delete(key);
  }
}
