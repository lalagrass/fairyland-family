/**
 * F37 (#143)：練級儀表板的唯讀資料模型。來源只有橋接 `GET /status` 的 `leveling`、`hospitalTrip`（fairyland #384）。
 * 數字一律照宿主回的值顯示，這裡不換算、不估算：宿主回 `unavailable` 就顯示「無法取得」。
 */

export const UNAVAILABLE_TEXT = '無法取得';
export const UNKNOWN_TEXT = '未知';

export type LevelingFieldState = 'ok' | 'partial' | 'unavailable';

export interface LevelingField {
  state: LevelingFieldState;
  reason: string | null;
  sum: number | null;
  knownBattles: number | null;
  unknownBattles: number | null;
  perHour: number | null;
  perHourAtLeast: number | null;
}

export interface LevelingStatus {
  id: string | null;
  active: boolean;
  activeSeconds: number | null;
  battles: number | null;
  battlesPerHour: number | null;
  exp: LevelingField;
  gold: LevelingField;
  stopReasons: Record<string, number>;
  /** 宿主 `/status.leveling.rescues`（累計）；舊橋接沒有就是 null。 */
  rescues: LevelingRescues | null;
  /** 宿主 `/status.leveling.zoneTable`；舊橋接沒有就是 null。 */
  zoneTable: ZoneTableStatus | null;
}

export interface LevelingRescues {
  trips: number; ok: number; failed: number; lastStopReason: string | null; stopReasons: Record<string, number>;
}

export interface ZoneBand { minLevel: number; maxLevel: number; mapId: string; areaIndex: number; fallback: boolean }
export interface ZoneInfo { mapId: string; areaIndex: number; minMobLevel: number | null; maxMobLevel: number | null }
export type ZoneTableStatus =
  | { state: 'ok'; rule: string | null; levelRange: [number, number] | null; bands: ZoneBand[]; zones: ZoneInfo[] }
  | { state: 'unavailable'; reason: string | null };

export interface HospitalTripStatus {
  running: boolean;
  ok: boolean | null;
  stopReason: string | null;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

export function parseLevelingField(raw: unknown): LevelingField {
  const r = isRec(raw) ? raw : {};
  const state: LevelingFieldState = r.state === 'ok' || r.state === 'partial' ? r.state : 'unavailable';
  return {
    state, reason: str(r.reason), sum: num(r.sum), knownBattles: num(r.knownBattles), unknownBattles: num(r.unknownBattles),
    perHour: num(r.perHour), perHourAtLeast: num(r.perHourAtLeast),
  };
}

function parseCounts(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isRec(raw)) for (const [code, n] of Object.entries(raw)) { const v = num(n); if (v !== null && v > 0) out[code] = v; }
  return out;
}

/** 缺欄位或形狀不對（舊橋接）回 null；`state` 不是 ok 也當作沒有。 */
export function parseRescues(raw: unknown): LevelingRescues | null {
  if (!isRec(raw) || raw.state !== 'ok') return null;
  const trips = num(raw.trips), ok = num(raw.ok), failed = num(raw.failed);
  if (trips === null || ok === null || failed === null) return null;
  return { trips, ok, failed, lastStopReason: str(raw.lastStopReason), stopReasons: parseCounts(raw.stopReasons) };
}

/** 宿主 `zoneTable`：`ok` 原樣帶出等級帶與區的等級範圍；`unavailable` 帶宿主的 reason；其他形狀當作沒有。 */
export function parseZoneTable(raw: unknown): ZoneTableStatus | null {
  if (!isRec(raw)) return null;
  if (raw.state === 'unavailable') return { state: 'unavailable', reason: str(raw.reason) };
  if (raw.state !== 'ok' || !Array.isArray(raw.bands)) return null;
  const bands: ZoneBand[] = [];
  for (const b of raw.bands) {
    if (!isRec(b)) continue;
    const minLevel = num(b.minLevel), maxLevel = num(b.maxLevel), areaIndex = num(b.areaIndex), mapId = str(b.mapId);
    if (minLevel === null || maxLevel === null || areaIndex === null || !mapId) continue;
    bands.push({ minLevel, maxLevel, mapId, areaIndex, fallback: b.fallback === true });
  }
  const zones: ZoneInfo[] = [];
  if (Array.isArray(raw.zones)) {
    for (const z of raw.zones) {
      if (!isRec(z)) continue;
      const mapId = str(z.mapId), areaIndex = num(z.areaIndex);
      if (mapId && areaIndex !== null) zones.push({ mapId, areaIndex, minMobLevel: num(z.minMobLevel), maxMobLevel: num(z.maxMobLevel) });
    }
  }
  const lr = Array.isArray(raw.levelRange) && raw.levelRange.length === 2 ? raw.levelRange.map(num) : null;
  const levelRange = lr && lr[0] !== null && lr[1] !== null ? [lr[0], lr[1]] as [number, number] : null;
  return { state: 'ok', rule: str(raw.rule), levelRange, bands, zones };
}

/** `/status.leveling`；不是物件（宿主還沒開始統計是 null）就回 null。 */
export function parseLeveling(raw: unknown): LevelingStatus | null {
  if (!isRec(raw)) return null;
  const reasons = parseCounts(raw.stopReasons);
  return {
    id: str(raw.id), active: raw.active === true, activeSeconds: num(raw.activeSeconds), battles: num(raw.battles),
    battlesPerHour: num(raw.battlesPerHour), exp: parseLevelingField(raw.exp), gold: parseLevelingField(raw.gold), stopReasons: reasons,
    rescues: parseRescues(raw.rescues), zoneTable: parseZoneTable(raw.zoneTable),
  };
}

export function parseHospitalTrip(raw: unknown): HospitalTripStatus | null {
  if (!isRec(raw)) return null;
  return { running: raw.running === true, ok: typeof raw.ok === 'boolean' ? raw.ok : null, stopReason: str(raw.stopReason) };
}

/** 宿主的停手代碼（`stop_reason`）對照中文。代碼不在表內就原樣附上，不亂猜意思。 */
export const LEVELING_STOP_LABELS: Record<string, string> = {
  defeated: '角色倒地', defeat: '戰敗', hospital_or_dead: '死亡或進了醫院',
  input_error: '輸入送出失敗', capture_error: '畫面擷取失敗', window_closed: '遊戲視窗已關閉', bridge_error: '橋接執行錯誤',
  disconnected: '連線中斷', start_refused: '橋接拒絕開始',
  screen_frozen: '畫面長時間靜止', battle_frozen: '戰鬥畫面卡住', unrecognized_scene: '畫面無法辨識', unexpected_popup: '出現未知彈窗',
  unexpected_scene: '畫面不是預期的場景', patrol_drifted: '巡走偏離練功區', stalled: '巡走卡住', stuck: '角色卡住',
  hospital_heal_failed: '回診治療沒有成功', hospital_heal_not_verified: '回診治療無法確認', hospital_heal_unavailable: '回診功能目前不能用',
  hospital_heal_timeout: '回診治療逾時', hospital_trip_failed: '回診一趟失敗', hospital_trip_timeout: '回診一趟逾時',
  low_hp: 'HP 偏低', low_mp: 'MP 偏低', low_hp_critical: 'HP 低於停機門檻', low_mp_critical: 'MP 低於停機門檻',
  battle_timeout: '單場戰鬥逾時', command_not_accepted: '戰鬥指令沒有反應',
  walk_failed: '走路失敗', walk_blocked: '走路被擋住', path_blocked: '路徑被擋住',
  map_unknown: '讀不到目前地圖', map_changed: '地圖改變', map_name_unreadable: '地圖名稱讀不到', coord_unreadable: '座標讀不到',
  dialog_rect_uncalibrated: '對話框範圍尚未校準', dialog_option_uncalibrated: '對話選項座標尚未校準', dialog_not_open: '對話框沒有打開',
  dialog_stuck: '對話卡住', screen_blocked: '畫面被視窗擋住', timeout: '逾時', user_stopped: '手動停止', bridge_shutdown: '橋接服務已關閉',
};

export function describeLevelingStop(code: string | null | undefined): string {
  if (!code) return UNKNOWN_TEXT;
  const label = LEVELING_STOP_LABELS[code];
  return label ? `${label}（${code}）` : `其他停手原因（${code}）`;
}

/** 算「倒下」的代碼，與宿主 `DEATH_REASONS` 相同。 */
const DEATH_CODES = ['defeated', 'defeat', 'hospital_or_dead'];

const FIELD_REASONS: Record<string, string> = {
  no_battles: '還沒打完任何一場', field_unverified: '宿主尚未驗證這個欄位', no_trusted_delta: '沒有任何一場有可信差值',
};

export function describeLevelingField(f: LevelingField): string {
  if (f.state === 'ok') {
    const total = f.sum === null ? UNAVAILABLE_TEXT : String(f.sum);
    return f.perHour !== null ? `${total}，每小時 ${f.perHour}` : `${total}（時間太短，宿主不換算每小時）`;
  }
  if (f.state === 'partial') {
    const head = `至少已核對 ${f.knownBattles ?? UNKNOWN_TEXT} 場共 ${f.sum ?? UNKNOWN_TEXT}，${f.unknownBattles ?? UNKNOWN_TEXT} 場沒有可信差值`;
    return f.perHourAtLeast !== null ? `${head}，每小時至少 ${f.perHourAtLeast}` : `${head}，不換算每小時`;
  }
  const why = f.reason ? FIELD_REASONS[f.reason] : null;
  return why ? `${UNAVAILABLE_TEXT}（${why}）` : UNAVAILABLE_TEXT;
}

export function formatActiveSeconds(s: number | null): string {
  return s === null ? UNAVAILABLE_TEXT : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

export function describeHospitalTrip(t: HospitalTripStatus | null): string {
  if (!t) return UNAVAILABLE_TEXT;
  if (t.running) return '正在回診（護士一趟）';
  if (t.ok === true) return '最近一趟回診成功';
  if (t.ok === false) return `最近一趟回診失敗：${describeLevelingStop(t.stopReason)}`;
  return '尚未回診';
}

const ZONE_REASONS: Record<string, string> = { missing: '宿主端沒有練功區表檔案', invalid: '宿主端的練功區表檔案無法讀取' };

export function describeRescues(r: LevelingRescues | null): string {
  if (!r) return `${UNAVAILABLE_TEXT}（宿主沒有回報救援累計）`;
  const last = r.lastStopReason ? `，最近一次失敗：${describeLevelingStop(r.lastStopReason)}` : '';
  return `${r.trips} 趟（成功 ${r.ok}、失敗 ${r.failed}）${last}`;
}

export interface ZoneBandRow { key: string; levels: string; zone: string; mobLevels: string; fallback: boolean }
export type ZoneTableModel =
  | { state: 'ok'; rule: string | null; rows: ZoneBandRow[] }
  | { state: 'unavailable'; text: string };

/** 宿主給什麼就列什麼：等級帶、地圖與區編號；區的怪物等級範圍只是用 mapId＋areaIndex 對宿主的 zones，不計算。 */
export function zoneTableModel(t: ZoneTableStatus | null): ZoneTableModel {
  if (!t) return { state: 'unavailable', text: `${UNAVAILABLE_TEXT}：宿主沒有回報練功區表。` };
  if (t.state === 'unavailable') {
    const why = t.reason ? (ZONE_REASONS[t.reason] ? `${ZONE_REASONS[t.reason]}（${t.reason}）` : t.reason) : '宿主沒有說明原因';
    return { state: 'unavailable', text: `${UNAVAILABLE_TEXT}：${why}` };
  }
  const rows = t.bands.map((b, i) => {
    const z = t.zones.find(x => x.mapId === b.mapId && x.areaIndex === b.areaIndex);
    const mobLevels = z && z.minMobLevel !== null && z.maxMobLevel !== null ? `${z.minMobLevel}–${z.maxMobLevel}` : UNAVAILABLE_TEXT;
    const levels = b.minLevel === b.maxLevel ? String(b.minLevel) : `${b.minLevel}–${b.maxLevel}`;
    return { key: `${i}-${b.mapId}-${b.areaIndex}`, levels, zone: `${b.mapId} 區 ${b.areaIndex}`, mobLevels, fallback: b.fallback };
  });
  return { state: 'ok', rule: t.rule, rows };
}

export interface DashboardRow { key: string; label: string; value: string }

export interface LevelingDashboardModel {
  /** 橋接沒有 `leveling` 欄位（舊橋接）。 */
  supported: boolean;
  /** 宿主有欄位但這次登入還沒開始統計（值是 null）。 */
  started: boolean;
  rows: DashboardRow[];
  stops: Array<{ code: string; text: string; count: number }>;
  /** 宿主 `zoneTable` 的顯示模型。 */
  zoneTable: ZoneTableModel;
}

export interface DashboardInput {
  leveling?: unknown;
  hospitalTrip?: unknown;
  nav?: { mapId?: string | null; mapName?: string | null } | null;
  patrolAnchor?: unknown;
}

/** 目前練功區：只顯示宿主回報的目前地圖與巡邏錨點座標；讀不到就是「無法取得」。 */
function zoneText(input: DashboardInput): string {
  const mapId = str(input.nav?.mapId);
  const mapName = str(input.nav?.mapName);
  if (!mapId && !mapName) return UNAVAILABLE_TEXT;
  const map = mapName && mapId ? `${mapName}（${mapId}）` : (mapName ?? mapId)!;
  const anchor = isRec(input.patrolAnchor) && Array.isArray(input.patrolAnchor.coord) ? input.patrolAnchor.coord : null;
  const [ax, ay] = anchor ?? [];
  return typeof ax === 'number' && typeof ay === 'number' ? `${map}，巡邏錨點 (${ax}, ${ay})` : map;
}

export function levelingDashboardModel(input: DashboardInput): LevelingDashboardModel {
  if (input.leveling === undefined) return { supported: false, started: false, rows: [], stops: [], zoneTable: zoneTableModel(null) };
  const lv = parseLeveling(input.leveling);
  const trip = parseHospitalTrip(input.hospitalTrip);
  const zone: DashboardRow = { key: 'zone', label: '目前練功區', value: zoneText(input) };
  const tripRow: DashboardRow = { key: 'trip', label: '救援（回診）', value: describeHospitalTrip(trip) };
  if (!lv) return { supported: true, started: false, rows: [zone, tripRow], stops: [], zoneTable: zoneTableModel(null) };
  const stops = Object.entries(lv.stopReasons)
    .map(([code, count]) => ({ code, text: describeLevelingStop(code), count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  const deaths = DEATH_CODES.reduce((n, c) => n + (lv.stopReasons[c] ?? 0), 0);
  return {
    supported: true,
    started: true,
    rows: [
      zone,
      { key: 'state', label: '練級狀態', value: lv.active ? '統計中' : '已結束統計' },
      { key: 'battles', label: '本次登入場數', value: lv.battles === null ? UNAVAILABLE_TEXT : String(lv.battles) },
      { key: 'battlesPerHour', label: '場數／小時', value: lv.battlesPerHour === null ? '時間太短，宿主暫不換算' : String(lv.battlesPerHour) },
      { key: 'exp', label: '經驗', value: describeLevelingField(lv.exp) },
      { key: 'gold', label: '金幣（戰鬥差值）', value: describeLevelingField(lv.gold) },
      { key: 'activeSeconds', label: '練級時間', value: formatActiveSeconds(lv.activeSeconds) },
      { key: 'deaths', label: '倒下次數', value: String(deaths) },
      tripRow,
      { key: 'rescues', label: '救援次數', value: describeRescues(lv.rescues) },
    ],
    stops,
    zoneTable: zoneTableModel(lv.zoneTable),
  };
}
