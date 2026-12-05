/**
 * 遊戲快捷列只有 F5–F12。補血／補魔鍵沒有預設值：沒選就不用熱鍵補。
 * 新橋接在 `/status.quickKeys` 回報它接受的鍵（且補血／補魔鍵可為 null）；沒有這欄的是舊橋接（只收到 F8，補血／補魔鍵不能留空）。
 */
export const WINE_QUICK_KEYS = ['F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'] as const;
export type WineQuickKey = (typeof WINE_QUICK_KEYS)[number];

export const QUICK_KEY_HINT = '先在遊戲快捷列 F5–F12 放補品，再在這裡選';

const OLD_QUICK_KEYS: readonly WineQuickKey[] = ['F5', 'F6', 'F7', 'F8'];
const OLD_SKILL_KEYS: readonly WineQuickKey[] = ['F7', 'F8'];

export const isQuickKey = (v: unknown): v is WineQuickKey => (WINE_QUICK_KEYS as readonly unknown[]).includes(v);

type BridgeLike = { quickKeys?: unknown; config?: unknown } | null | undefined;

const isCurrent = (status: BridgeLike): boolean => !status || Array.isArray(status.quickKeys);

/** 選單可選的鍵；未連線時列出全部。 */
export function quickKeyChoices(status: BridgeLike): readonly WineQuickKey[] {
  return isCurrent(status) ? WINE_QUICK_KEYS : OLD_QUICK_KEYS;
}

export function skillKeyChoices(status: BridgeLike): readonly WineQuickKey[] {
  return isCurrent(status) ? WINE_QUICK_KEYS : OLD_SKILL_KEYS;
}

const MAP_HEAL = [['mapHealHpKey', 'mapHealHpPct'], ['mapHealMpKey', 'mapHealMpPct']] as const;

/**
 * 送給橋接前整理熱鍵欄位（只改送出的內容，不改本機存的設定）。
 * 舊橋接沒選補血／補魔鍵時它會沿用自己的舊鍵，所以改送該條待機補充線為 0，讓它不送鍵、也不會判定藥水耗盡。
 */
export function adaptQuickKeys(patch: Record<string, unknown>, status: BridgeLike): Record<string, unknown> {
  if (!status) return patch;
  const out = { ...patch };
  const current = isCurrent(status);
  const config = (status.config ?? {}) as Record<string, unknown>;
  const allowed: readonly unknown[] = quickKeyChoices(status);
  if (out.hotkey !== undefined && !(skillKeyChoices(status) as readonly unknown[]).includes(out.hotkey)) delete out.hotkey;
  for (const key of ['healHotkey', 'foodKey', 'restKey', 'summonKey'] as const) {
    const value = key in out ? out[key] : current ? null : config[key];
    if (value == null || allowed.includes(value)) continue;
    out[key] = null;
    if (key === 'foodKey') out.foodIntervalMs = 0;
    if (key === 'restKey') out.restIntervalMs = 0;
    if (key === 'summonKey') out.encounterTrigger = 'patrol';
  }
  for (const [key, pct] of MAP_HEAL) {
    if (current) {
      if (key in out && !allowed.includes(out[key])) out[key] = null;
    } else if (!allowed.includes(key in out ? out[key] : config[key])) {
      delete out[key];
      out[pct] = 0;
    }
  }
  return out;
}

/** 舊橋接且待機補血／補魔線開著卻沒有可用的鍵：送出的線被改成 0，面板要保留本機設定。 */
export function mapHealWithheld(draft: object, status: BridgeLike): boolean {
  if (isCurrent(status)) return false;
  const d = draft as Record<string, unknown>;
  return MAP_HEAL.some(([key, pct]) => Number(d[pct]) > 0 && !(OLD_QUICK_KEYS as readonly unknown[]).includes(d[key]));
}

/** 補血／補魔線開著但沒選鍵時要提醒。 */
export function needsQuickKeyHint(config: object, battleKeyAvailable: boolean): boolean {
  const c = config as Record<string, unknown>;
  const hpOn = Number(c.mapHealHpPct) > 0;
  return (hpOn && !isQuickKey(c.mapHealHpKey))
    || (Number(c.mapHealMpPct) > 0 && !isQuickKey(c.mapHealMpKey))
    || (battleKeyAvailable && Number(c.healAtPct) > 0 && !isQuickKey(c.healHotkey));
}
