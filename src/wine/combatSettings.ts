/**
 * F26：視窗練功的帶寵、戰後照顧、戰鬥模式、特殊怪例外與抓寵設定（橋接 `/config` 與 `/status`）。
 * 只有使用者輸入的熱鍵、門檻與怪物編號；預設值是橋接工具自己的操作參數，不是遊戲數值。
 */
import { isQuickKey, type WineQuickKey } from './quickKeys';
import type { BattlePolicy } from '../automation/battlePolicy';
import type { BattleStrategy } from '../battler';

export type WineBattleMode = 'attack' | 'first_defend' | 'buff_every' | 'skill_train' | 'capture';
export type WineMonsterAction = 'defend' | 'flee';
export interface WineMonsterId { group: number; number: number }
export interface WineMonsterRule extends WineMonsterId { action: WineMonsterAction }

export interface WinePetConfig {
  petCommand?: 'attack' | 'defend' | null;
  petTarget?: string;
  petStepGapMs?: number;
  petHealKey?: WineQuickKey | null;
  petHealAtPct?: number;
  transferKey?: WineQuickKey | null;
  transferAtPct?: number;
  rebeastKey?: WineQuickKey | null;
  beastState?: number | null;
  satietyAt?: number;
  detoxKey?: WineQuickKey | null;
  toxicityAt?: number;
  prayKey?: WineQuickKey | null;
  toxicityTo?: number;
  prayAtMpPct?: number;
  prayUntilMpPct?: number;
  prayState?: number | null;
  prayTimeoutMs?: number;
  potionRestEvery?: number;
  potionRestMs?: number;
  upkeepHoldMs?: number;
  upkeepRetryLimit?: number;
  upkeepTimeoutMs?: number;
}

export interface WineBattleConfig {
  battleMode?: WineBattleMode;
  buffHotkey?: WineQuickKey | null;
  buffEveryTurns?: number;
  trainHotkey?: WineQuickKey | null;
  trainMaxEnemies?: number;
  trainMpFloorPct?: number;
  monsterRules?: WineMonsterRule[];
}

export interface WineCaptureConfig {
  captureTargets?: WineMonsterId[];
  sealHotkey?: WineQuickKey | null;
  weakenHotkey?: WineQuickKey | null;
  captureAtHp?: number;
  captureMaxAttempts?: number;
  captureElse?: 'attack' | 'flee';
}

export type WineCombatConfig = WinePetConfig & WineBattleConfig & WineCaptureConfig;

export const PET_DEFAULTS: Required<WinePetConfig> = {
  petCommand: null, petTarget: 'same', petStepGapMs: 800,
  petHealKey: null, petHealAtPct: 0, transferKey: null, transferAtPct: 0, rebeastKey: null, beastState: null,
  satietyAt: 0, detoxKey: null, toxicityAt: 0, prayKey: null, toxicityTo: 0, prayAtMpPct: 0, prayUntilMpPct: 0,
  prayState: null, prayTimeoutMs: 600_000, potionRestEvery: 0, potionRestMs: 60_000,
  upkeepHoldMs: 3000, upkeepRetryLimit: 3, upkeepTimeoutMs: 60_000,
};
export const BATTLE_DEFAULTS: Required<WineBattleConfig> = {
  battleMode: 'attack', buffHotkey: null, buffEveryTurns: 0, trainHotkey: null,
  trainMaxEnemies: 0, trainMpFloorPct: 0, monsterRules: [],
};
export const CAPTURE_DEFAULTS: Required<WineCaptureConfig> = {
  captureTargets: [], sealHotkey: null, weakenHotkey: null, captureAtHp: 0, captureMaxAttempts: 0, captureElse: 'attack',
};
export const COMBAT_DEFAULTS: Required<WineCombatConfig> = { ...PET_DEFAULTS, ...BATTLE_DEFAULTS, ...CAPTURE_DEFAULTS };

export const MONSTER_LIST_MAX = 50;

/** 橋接接受的整數範圍。`unit`：面板顯示值＝橋接值／unit。 */
export const COMBAT_RANGES = {
  petStepGapMs: { min: 100, max: 10_000, unit: 1000, label: '人物指令後多久看寵物指令（秒）' },
  petHealAtPct: { min: 0, max: 100, unit: 1, label: '寵物血量低於等於 (%) 就回春（0＝關）' },
  transferAtPct: { min: 0, max: 100, unit: 1, label: '人物血量低於等於 (%) 就轉換（0＝關）' },
  satietyAt: { min: 0, max: 100, unit: 1, label: '飽食度低於等於就吃食物（0＝關）' },
  toxicityAt: { min: 0, max: 100, unit: 1, label: '藥性高於等於就解毒／祈禱（0＝關）' },
  toxicityTo: { min: 0, max: 100, unit: 1, label: '藥性祈禱降到' },
  prayAtMpPct: { min: 0, max: 99, unit: 1, label: '魔力低於等於 (%) 就祈禱（0＝關）' },
  prayUntilMpPct: { min: 0, max: 100, unit: 1, label: '祈禱到魔力 (%)' },
  prayTimeoutMs: { min: 10_000, max: 3_600_000, unit: 1000, label: '祈禱上限（秒）' },
  potionRestEvery: { min: 0, max: 999, unit: 1, label: '讀不到藥性時，每用幾瓶藥休息（0＝關）' },
  potionRestMs: { min: 1000, max: 3_600_000, unit: 1000, label: '瓶數休息時間（秒）' },
  upkeepHoldMs: { min: 500, max: 120_000, unit: 1000, label: '戰後照顧送鍵後等待（秒）' },
  upkeepRetryLimit: { min: 1, max: 10, unit: 1, label: '連續幾次沒改善就停機' },
  upkeepTimeoutMs: { min: 5000, max: 600_000, unit: 1000, label: '單一步驟沒進展上限（秒）' },
  buffEveryTurns: { min: 0, max: 99, unit: 1, label: '每幾回合強化（0＝關）' },
  trainMaxEnemies: { min: 0, max: 10, unit: 1, label: '敵人剩幾隻以下開始練技（0＝關）' },
  trainMpFloorPct: { min: 0, max: 100, unit: 1, label: '練技魔力底限 (%)' },
  captureAtHp: { min: 0, max: 10_000_000, unit: 1, label: '目標血量低於等於就丟封印石（血量數值）' },
  captureMaxAttempts: { min: 0, max: 999, unit: 1, label: '最多按幾次封印石鍵' },
} as const;
export type CombatNumberKey = keyof typeof COMBAT_RANGES;

export const BATTLE_MODE_LABELS: Record<WineBattleMode, string> = {
  attack: '攻擊（預設）', first_defend: '首回合防禦', buff_every: '每 N 回合強化', skill_train: '練技', capture: '抓寵',
};

const KEY_FIELDS = ['petHealKey', 'transferKey', 'rebeastKey', 'detoxKey', 'prayKey', 'buffHotkey', 'trainHotkey', 'sealHotkey', 'weakenHotkey'] as const;
const STATE_FIELDS = ['beastState', 'prayState'] as const;
const PET_TARGET = /^(same|other|enemy:([1-9]|10))$/;

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function monsterIds(raw: unknown): WineMonsterId[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(r => r && isId(r.group) && isId(r.number)).slice(0, MONSTER_LIST_MAX)
    .map(r => ({ group: r.group as number, number: r.number as number }));
}

/** 只保留使用者實際存過、型別正確的欄位；沒存過的不補預設，避免蓋掉橋接端的設定。 */
export function pickCombatConfig(raw: unknown): WineCombatConfig {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(COMBAT_RANGES)) if (isId(r[key])) out[key] = r[key];
  // 不在快捷列的鍵當成未選。
  for (const key of KEY_FIELDS) if (r[key] === null || typeof r[key] === 'string') out[key] = isQuickKey(r[key]) ? r[key] : null;
  for (const key of STATE_FIELDS) if (r[key] === null || isId(r[key])) out[key] = r[key];
  if (r.petCommand === null || r.petCommand === 'attack' || r.petCommand === 'defend') out.petCommand = r.petCommand;
  if (typeof r.petTarget === 'string' && PET_TARGET.test(r.petTarget)) out.petTarget = r.petTarget;
  if (typeof r.battleMode === 'string' && r.battleMode in BATTLE_MODE_LABELS) out.battleMode = r.battleMode;
  if (r.captureElse === 'attack' || r.captureElse === 'flee') out.captureElse = r.captureElse;
  const targets = monsterIds(r.captureTargets);
  if (targets) out.captureTargets = targets;
  if (Array.isArray(r.monsterRules)) {
    out.monsterRules = r.monsterRules
      .filter(x => x && isId(x.group) && isId(x.number) && (x.action === 'defend' || x.action === 'flee'))
      .slice(0, MONSTER_LIST_MAX)
      .map(x => ({ group: x.group, number: x.number, action: x.action }));
  }
  return out as WineCombatConfig;
}

type StatusLike = { config?: unknown; battleModes?: unknown } | null | undefined;

/** `/status.config` 有 `petCommand` 才支援寵物指令與戰後照顧。 */
export function bridgeSupportsPet(status: StatusLike): boolean {
  const config = status?.config;
  return !!config && typeof config === 'object' && 'petCommand' in config;
}

/** `/status.battleModes.supported`；舊橋接是空陣列。 */
export function bridgeBattleModes(status: StatusLike): WineBattleMode[] {
  const supported = (status?.battleModes as { supported?: unknown } | null | undefined)?.supported;
  return Array.isArray(supported) ? supported.filter((m): m is WineBattleMode => typeof m === 'string' && m in BATTLE_MODE_LABELS) : [];
}

export const bridgeSupportsCapture = (status: StatusLike): boolean => bridgeBattleModes(status).includes('capture');

/** 舊橋接不送它不認得的欄位。還沒有任何 `/status` 時原樣送出。 */
export function stripUnsupportedCombat(patch: Record<string, unknown>, status: StatusLike): Record<string, unknown> {
  if (!status) return patch;
  const out = { ...patch };
  const drop = (defaults: object) => { for (const key of Object.keys(defaults)) delete out[key]; };
  const modes = bridgeBattleModes(status);
  if (!bridgeSupportsPet(status)) drop(PET_DEFAULTS);
  if (!modes.length) drop(BATTLE_DEFAULTS);
  if (!modes.includes('capture')) drop(CAPTURE_DEFAULTS);
  if ('battleMode' in out && !modes.includes(out.battleMode as WineBattleMode)) delete out.battleMode;
  return out;
}

const merged = (draft: object, status: StatusLike): Required<WineCombatConfig> =>
  ({ ...COMBAT_DEFAULTS, ...pickCombatConfig(status?.config), ...pickCombatConfig(draft) });
export const mergedCombatConfig = merged;

/** 橋接會整筆拒絕的設定，先在面板說清楚。沒問題回 null。 */
export function combatProblem(draft: object, status: StatusLike): string | null {
  const v = merged(draft, status);
  const sent = stripUnsupportedCombat({ ...v }, status ?? {});
  for (const [key, range] of Object.entries(COMBAT_RANGES) as [CombatNumberKey, (typeof COMBAT_RANGES)[CombatNumberKey]][]) {
    if (!(key in sent) || (v[key] >= range.min && v[key] <= range.max)) continue;
    return `${range.label}要在 ${range.min / range.unit}～${range.max / range.unit}`;
  }
  if (bridgeSupportsPet(status) && v.prayAtMpPct && v.prayUntilMpPct <= v.prayAtMpPct) return '祈禱到魔力 (%) 要大於開始祈禱的值';
  return null;
}

/** 抓寵缺設定時橋接會在第一回合防禦後停機；面板只提醒。 */
export function captureMissing(draft: object, status: StatusLike): string[] {
  const v = merged(draft, status);
  return [
    !v.captureTargets.length && '目標編號',
    !v.sealHotkey && '封印石熱鍵',
    !v.captureAtHp && '丟封印石血量',
    !v.captureMaxAttempts && '封印石次數上限',
  ].filter((x): x is string => !!x);
}

const rec = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const text = (v: unknown): string => typeof v === 'string' || typeof v === 'number' ? String(v) : '—';

/** 敵人表最近讀到的編號，供使用者填規則與目標。 */
export function enemiesSeen(status: { battleMode?: unknown } | null | undefined): WineMonsterId[] {
  return monsterIds(rec(status?.battleMode)?.enemiesSeen) ?? [];
}

const INERT_LABELS: Record<string, string> = {
  self_slot_ambiguous_pet: '有帶寵指令，無法判斷自己的格位', self_slot_ambiguous: '我方不只一格，無法判斷自己',
  self_slot_not_found: '找不到我方格位', buff_not_configured: '強化未設定完整', train_not_configured: '練技未設定完整',
  buff_not_accepted: '強化鍵沒有生效', train_not_accepted: '練技鍵沒有生效', train_mp_floor: '魔力低於底限，改普攻',
  not_configured: '抓寵設定不完整', enemy_table_unavailable: '讀不到敵人表', ring_not_in_table: '畫面與敵人表對不上',
  ring_missing: '目標被遮住', no_flee_button: '找不到逃跑鈕', seal_not_accepted: '封印石鍵沒有生效',
  weaken_not_accepted: '削血鍵沒有生效', max_attempts: '已達封印石次數上限',
};
const inertText = (v: unknown) => typeof v === 'string' && v ? INERT_LABELS[v] ?? v : null;

/** `/status` 的戰鬥模式、寵物、戰後照顧與抓寵狀態，各一行。 */
export function combatStatusLines(status: object | null | undefined): string[] {
  const s = rec(status);
  if (!s) return [];
  const lines: string[] = [];
  const battle = rec(s.battleMode);
  if (battle) {
    const rules = rec(battle.monsterRules);
    lines.push([
      `戰鬥模式 ${BATTLE_MODE_LABELS[battle.mode as WineBattleMode] ?? text(battle.mode)}，回合 ${text(battle.round)}，最近 ${text(battle.effective)}`,
      inertText(battle.inert),
      rules && rules.active === false ? `特殊怪規則未生效（${inertText(rules.reason) ?? '—'}）` : null,
    ].filter(Boolean).join('；'));
  }
  const pet = rec(s.pet);
  if (pet) lines.push(`寵物指令 ${text(pet.command)}，目標 ${text(pet.target)}，已送 ${text(pet.steps)} 次`);
  const upkeep = rec(rec(s.maintenance)?.upkeep);
  if (upkeep) {
    const presses = Object.entries(rec(upkeep.presses) ?? {}).map(([k, n]) => `${UPKEEP_STEP_LABELS[k] ?? k} ${text(n)}`).join('、');
    const unread = Object.entries(rec(upkeep.readable) ?? {}).filter(([, ok]) => ok === false).map(([k]) => k);
    lines.push([
      `戰後照顧 ${typeof upkeep.active === 'string' ? UPKEEP_STEP_LABELS[upkeep.active] ?? upkeep.active : '無進行中步驟'}`,
      presses ? `送鍵 ${presses}` : null,
      unread.length ? `目前未讀取：${unread.join('、')}` : null,
    ].filter(Boolean).join('；'));
  }
  const capture = rec(rec(s.capture)?.petCapture);
  if (capture) {
    lines.push([
      `抓寵步驟 ${text(capture.step)}，目標 ${text(capture.target)}，封印石鍵 ${text(capture.attempts)}／${text(capture.maxAttempts)} 次`,
      inertText(capture.inert),
      '成功、封印石存量與寵物欄：未知',
    ].filter(Boolean).join('；'));
  }
  return lines;
}

export const UPKEEP_STEP_LABELS: Record<string, string> = {
  rebeast: '重新獸化', pet_heal: '寵物回春', transfer: '轉換補血', detox: '解毒', pray: '祈禱', food: '食物',
};

/** UA2：將 F24 統一戰鬥策略轉為相容的 Wine 戰鬥欄位補丁（保留既有用戶選鍵）。 */
export function wineCombatPatchFromBattlePolicy(
  strategy: BattleStrategy,
  policy: BattlePolicy,
  current: WineCombatConfig = {},
): WineCombatConfig {
  const patch: WineCombatConfig = {};
  if (strategy === 'DEFEND') {
    patch.battleMode = 'first_defend';
  } else if (strategy === 'BUFF_ROTATION') {
    if (current.buffHotkey) {
      patch.battleMode = 'buff_every';
      patch.buffEveryTurns = Math.max(1, Math.min(99, policy.rotation.everyRounds || 1));
    } else {
      patch.battleMode = policy.rotation.openWithDefend ? 'first_defend' : 'attack';
    }
  } else if (strategy === 'SKILL_GRIND') {
    patch.trainMpFloorPct = Math.max(0, Math.min(100, policy.grind.mpFloor));
    if (current.trainHotkey) {
      patch.battleMode = 'skill_train';
      patch.trainMaxEnemies = Math.max(1, Math.min(10, current.trainMaxEnemies || 1));
    } else {
      patch.battleMode = 'attack';
    }
  } else if (strategy === 'CAPTURE_FILTER') {
    patch.captureAtHp = Math.max(0, policy.capture.hpPct);
    patch.battleMode = current.sealHotkey ? 'capture' : 'attack';
  } else {
    patch.battleMode = 'attack';
  }
  return patch;
}
