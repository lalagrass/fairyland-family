// 補血線與停機線合成一條：舊設定轉換、轉換可重複套用、停機底線與預設值。
import { DEFAULT_WINE_CONFIG, STOP_FLOOR_PCT, WINE_SETTINGS_STORAGE_KEY, loadSavedWineBridgeSettings } from '../src/wine/wineBridgeClient';
import { MAINTENANCE_DEFAULTS } from '../src/wine/maintenanceSettings';

function assert(ok: boolean, msg: string) {
  if (!ok) { console.error('FAIL', msg); process.exit(1); }
}
function load(config: Record<string, unknown>) {
  const mem = new Map<string, string>([[WINE_SETTINGS_STORAGE_KEY, JSON.stringify({ baseUrl: 'http://127.0.0.1:4190', config })]]);
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  return loadSavedWineBridgeSettings(storage).settings.config!;
}

assert(DEFAULT_WINE_CONFIG.healAtPct === 40 && DEFAULT_WINE_CONFIG.mapHealHpPct === 40, '預設補血線 40%，戰中與戰後同一條');
assert(DEFAULT_WINE_CONFIG.stopHpPct === STOP_FLOOR_PCT && DEFAULT_WINE_CONFIG.stopMpPct === 0, '預設只有 5% 緊急底線');
assert(MAINTENANCE_DEFAULTS.potionDryLimit === 3, '預設補不起來 3 次就停');

// 舊預設：戰中 35、戰後 0（關）、停機 15 → 補血線 35，停機降到 5
const old = load({ ...DEFAULT_WINE_CONFIG, healAtPct: 35, mapHealHpPct: 0, stopHpPct: 15, stopMpPct: 0 });
assert(old.healAtPct === 35 && old.mapHealHpPct === 35 && old.stopHpPct === 5, '舊設定取最大值，停機剩底線');

// 停機線比補血線高：補血線拉高到停機線
const high = load({ ...DEFAULT_WINE_CONFIG, healAtPct: 10, mapHealHpPct: 0, stopHpPct: 20 });
assert(high.healAtPct === 20 && high.mapHealHpPct === 20, '停機線較高時補血線不低於它');

// 低魔停機轉成補魔線
const mp = load({ ...DEFAULT_WINE_CONFIG, mapHealMpPct: 0, stopMpPct: 30 });
assert(mp.mapHealMpPct === 30 && mp.stopMpPct === 0, '低魔停機轉成補魔線並關閉');

// 重複轉換結果不變
const again = load(old as unknown as Record<string, unknown>);
assert(JSON.stringify(again) === JSON.stringify(old), '轉換可重複套用');

// 底線以下的停機設定保留（0＝關）
assert(load({ ...DEFAULT_WINE_CONFIG, stopHpPct: 0 }).stopHpPct === 0, '停機 0 維持關閉');
console.log('f28 heal/stop line OK');
