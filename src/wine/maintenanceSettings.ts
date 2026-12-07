/**
 * F25：視窗練功的遇敵方式、戰前維護、藥水耗盡保護與回合節流設定（橋接 `/config` 與 `/status`）。
 * 這裡只有使用者輸入的熱鍵與通用門檻；預設值是橋接工具自己的操作參數，不是遊戲數值。
 */
import { UPKEEP_STEP_LABELS } from './combatSettings';
import { isQuickKey, type WineQuickKey } from './quickKeys';
import type { WineBgConfig } from './wineBridgeClient';

export type WineEncounterTrigger = 'patrol' | 'summon_hotkey';
export type PotionDryAction = 'stop' | 'resupply';

const POTION_DRY_STORAGE_KEY = 'fairyland_family:wine_potion_dry_action:v1';

export function loadPotionDryAction(storage?: Pick<Storage, 'getItem'> | null): PotionDryAction {
  try {
    const target = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
    return target?.getItem(POTION_DRY_STORAGE_KEY) === 'resupply' ? 'resupply' : 'stop';
  } catch {
    return 'stop';
  }
}

export function savePotionDryAction(action: PotionDryAction, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage ?? (typeof localStorage === 'undefined' ? null : localStorage);
    target?.setItem(POTION_DRY_STORAGE_KEY, action === 'resupply' ? 'resupply' : 'stop');
  } catch {
    /* 儲存失敗時保留記憶體狀態 */
  }
}

export interface WineMaintenanceConfig {
  turnPacingAt?: number;
  maintGate?: boolean;
  maintHoldTimeoutMs?: number;
  foodKey?: WineQuickKey | null;
  foodIntervalMs?: number;
  foodHoldMs?: number;
  restKey?: WineQuickKey | null;
  restIntervalMs?: number;
  restHoldMs?: number;
  potionDryLimit?: number;
  potionVerifyMs?: number;
  encounterTrigger?: WineEncounterTrigger;
  summonKey?: WineQuickKey | null;
  summonCooldownMs?: number;
}

export const MAINTENANCE_DEFAULTS: Required<WineMaintenanceConfig> = {
  turnPacingAt: 0,
  maintGate: false,
  maintHoldTimeoutMs: 120_000,
  foodKey: null,
  foodIntervalMs: 0,
  foodHoldMs: 3000,
  restKey: null,
  restIntervalMs: 0,
  restHoldMs: 10_000,
  potionDryLimit: 3,
  potionVerifyMs: 2000,
  encounterTrigger: 'patrol',
  summonKey: null,
  summonCooldownMs: 5000,
};

type NumberKey = { [K in keyof Required<WineMaintenanceConfig>]: Required<WineMaintenanceConfig>[K] extends number ? K : never }[keyof WineMaintenanceConfig];

/** 橋接接受的範圍。`offZero`：0 表示關閉，也接受。 */
export const MAINTENANCE_RANGES: Record<NumberKey, { min: number; max: number; offZero?: boolean; label: string; unit: number }> = {
  turnPacingAt: { min: 0, max: 600, label: '回合出手節流（剩餘秒數）', unit: 1 },
  maintHoldTimeoutMs: { min: 5000, max: 600_000, label: '維護等待上限（秒）', unit: 1000 },
  foodIntervalMs: { min: 10_000, max: 3_600_000, offZero: true, label: '食物間隔（秒）', unit: 1000 },
  foodHoldMs: { min: 0, max: 120_000, label: '食物後等待（秒）', unit: 1000 },
  restIntervalMs: { min: 10_000, max: 3_600_000, offZero: true, label: '休息／祈禱間隔（秒）', unit: 1000 },
  restHoldMs: { min: 0, max: 120_000, label: '休息／祈禱後等待（秒）', unit: 1000 },
  potionDryLimit: { min: 1, max: 10, offZero: true, label: '藥水耗盡判定（連續無效次數）', unit: 1 },
  potionVerifyMs: { min: 500, max: 30_000, label: '補藥確認時間（秒）', unit: 1000 },
  summonCooldownMs: { min: 1000, max: 600_000, label: '召怪冷卻（秒）', unit: 1000 },
};

const KEY_FIELDS = ['foodKey', 'restKey', 'summonKey'] as const;

/** 只保留使用者實際存過、型別正確的欄位；沒存過的不補預設，避免蓋掉橋接端的設定。 */
export function pickMaintenanceConfig(raw: unknown): WineMaintenanceConfig {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(MAINTENANCE_RANGES)) {
    const v = r[key];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[key] = v;
  }
  for (const key of KEY_FIELDS) {
    const v = r[key];
    // 舊設定裡不在快捷列的鍵（F1–F4）當成未選。
    if (v === null || typeof v === 'string') out[key] = isQuickKey(v) ? v : null;
  }
  if (typeof r.maintGate === 'boolean') out.maintGate = r.maintGate;
  if (r.encounterTrigger === 'patrol' || r.encounterTrigger === 'summon_hotkey') out.encounterTrigger = r.encounterTrigger;
  return out as WineMaintenanceConfig;
}

/** 能力偵測：`/status.config` 有 `maintGate` 才支援整組維護設定；`turnPacingAt` 另外判斷。 */
export function bridgeSupportsMaintenance(config: unknown): boolean {
  return !!config && typeof config === 'object' && 'maintGate' in config;
}

export function bridgeSupportsTurnPacing(config: unknown): boolean {
  return !!config && typeof config === 'object' && 'turnPacingAt' in config;
}

/** 舊橋接不送它不認得的欄位。還沒有任何 `/status.config` 時原樣送出。 */
export function stripUnsupported(patch: Record<string, unknown>, bridgeConfig: unknown): Record<string, unknown> {
  if (!bridgeConfig) return patch;
  const out = { ...patch };
  for (const key of Object.keys(MAINTENANCE_DEFAULTS)) {
    const ok = key === 'turnPacingAt' ? bridgeSupportsTurnPacing(bridgeConfig) : bridgeSupportsMaintenance(bridgeConfig);
    if (!ok) delete out[key];
  }
  return out;
}

/** 橋接會整筆拒絕的設定，先在面板說清楚。沒問題回 null。 */
export function maintenanceProblem(draft: WineBgConfig, bridgeConfig: unknown): string | null {
  const maint = bridgeSupportsMaintenance(bridgeConfig);
  const merged = { ...MAINTENANCE_DEFAULTS, ...pickMaintenanceConfig(bridgeConfig), ...pickMaintenanceConfig(draft) };
  for (const [key, range] of Object.entries(MAINTENANCE_RANGES) as [NumberKey, (typeof MAINTENANCE_RANGES)[NumberKey]][]) {
    if (key === 'turnPacingAt' ? !bridgeSupportsTurnPacing(bridgeConfig) : !maint) continue;
    const v = merged[key];
    if ((range.offZero && v === 0) || (v >= range.min && v <= range.max)) continue;
    return `${range.label}要在 ${range.min / range.unit}～${range.max / range.unit}${range.offZero ? '，或 0（關閉）' : ''}`;
  }
  if (!maint) return null;
  if (merged.encounterTrigger === 'summon_hotkey' && !merged.summonKey) return '召怪熱鍵模式要先選召怪熱鍵';
  if (merged.foodIntervalMs && !merged.foodKey) return '食物間隔要先選食物熱鍵';
  if (merged.restIntervalMs && !merged.restKey) return '休息／祈禱間隔要先選熱鍵';
  return null;
}

export interface WineMaintenanceStatus {
  gate: boolean;
  holding: boolean;
  step: string | null;
  heldMs: number | null;
  potionDry: { limit: number; hpMisses: number; mpMisses: number; dry: 'hp' | 'mp' | null } | null;
  encounterTrigger: string | null;
  summons: number | null;
  summonCooldownLeftMs: number | null;
  hotkeyDelivery: string | null;
}

const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null => typeof v === 'string' && v ? v : null;

export function parseMaintenanceStatus(raw: unknown): WineMaintenanceStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const dry = r.potionDry && typeof r.potionDry === 'object' ? r.potionDry as Record<string, unknown> : null;
  return {
    gate: r.gate === true,
    holding: r.holding === true,
    step: str(r.step),
    heldMs: num(r.heldMs),
    potionDry: dry ? {
      limit: num(dry.limit) ?? 0,
      hpMisses: num(dry.hpMisses) ?? 0,
      mpMisses: num(dry.mpMisses) ?? 0,
      dry: dry.dry === 'hp' || dry.dry === 'mp' ? dry.dry : null,
    } : null,
    encounterTrigger: str(r.encounterTrigger),
    summons: num(r.summons),
    summonCooldownLeftMs: num(r.summonCooldownLeftMs),
    hotkeyDelivery: str(r.hotkeyDelivery),
  };
}

export const MAINTENANCE_STEP_LABELS: Record<string, string> = {
  ...UPKEEP_STEP_LABELS,
  hp: '補血', mp: '補魔', food: '食物', rest: '休息／祈禱', summon: '召怪',
};
