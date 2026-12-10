/** W-FamilyUI (#149): Loopback-only HTTP + WebSocket client for Wine background training bridge. */
import { adaptQuickKeys, isQuickKey, type WineQuickKey } from './quickKeys';
import type { WineMemscanStatus } from './memscan';
import type { StageRect, WineQuestRecordStatus } from './questRecord';
import type { WineQuestRunPlan, WineQuestRunRequest, WineQuestRunStatus } from './questRun';
import type { WineAcceptanceStatus } from './acceptance';
import type { WineVerifyStatus } from './liveVerify';
import type { WineCollectSession, WineOfficialCollectStatus } from './officialCollect';
import { bridgeSupportsToxicity, type WineToxicityConfig } from './toxicity';
import { pickMaintenanceConfig, stripUnsupported, type WineMaintenanceConfig } from './maintenanceSettings';
import { UPKEEP_STEP_LABELS, pickCombatConfig, stripUnsupportedCombat, type WineCombatConfig } from './combatSettings';
import { parseNavStatus, type WalkToCommand, type WineNavStatus } from './pathfinding';

export type { WalkToCommand, WineNavStatus, WineQuickKey };

/** 橋接 `/status` 的 `gather` 欄位（WB1 診斷讀取；採集流程已在 UA4 收斂回 WorkQueue）。 */
export interface WineGatherStatus {
  running: boolean;
  state: string;
  completedCount: number | null;
  bagUsed: number | null;
  bagCap: number | null;
  lastDurationMs: number | null;
  stopReason: string | null;
}

/** 橋接 `/status` 的 `supply` 欄位（WB1 診斷讀取；商店補給流程已在 UA4 收斂回 WorkQueue）。 */
export interface WineSupplyStatus {
  running: boolean;
  state: string;
  completedCount: number | null;
  potionCount: number | null;
  gold: number | null;
  bagUsed: number | null;
  bagCap: number | null;
  stopReason: string | null;
}

export interface ResupplyPlan {
  buy: Array<{ itemId: number; targetCount: number }>;
  sellItemIds: number[];
}

const optFiniteNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function parseGatherStatus(raw: unknown): WineGatherStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.state !== 'string' && typeof row.running !== 'boolean') return null;
  return {
    running: row.running === true,
    state: typeof row.state === 'string' ? row.state : 'idle',
    completedCount: optFiniteNum(row.completedCount),
    bagUsed: optFiniteNum(row.bagUsed),
    bagCap: optFiniteNum(row.bagCap),
    lastDurationMs: optFiniteNum(row.lastDurationMs),
    stopReason: typeof row.stopReason === 'string' && row.stopReason ? row.stopReason : null,
  };
}

export function parseSupplyStatus(raw: unknown): WineSupplyStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.state !== 'string' && typeof row.running !== 'boolean') return null;
  return {
    running: row.running === true,
    state: typeof row.state === 'string' ? row.state : 'idle',
    completedCount: optFiniteNum(row.completedCount),
    potionCount: optFiniteNum(row.potionCount),
    gold: optFiniteNum(row.gold),
    bagUsed: optFiniteNum(row.bagUsed),
    bagCap: optFiniteNum(row.bagCap),
    stopReason: typeof row.stopReason === 'string' && row.stopReason ? row.stopReason : null,
  };
}

export type WineHotkey = WineQuickKey;
export type WinePreferredAction = 'skill' | 'attack';
export type BridgeConnState = 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED';

export interface WineBgConfig extends WineMaintenanceConfig, WineCombatConfig {
  patrolA: [number, number];
  patrolB: [number, number];
  hotkey: WineHotkey;
  preferred: WinePreferredAction;
  healAtPct: number;
  healHotkey?: WineQuickKey | null;
  healUsesPotion?: boolean;
  mapHealHpPct?: number;
  mapHealMpPct?: number;
  mapHealHpKey?: WineQuickKey | null;
  mapHealMpKey?: WineQuickKey | null;
  stopHpPct: number;
  stopMpPct: number;
  maxMinutes: number | null;
  maxRoundTrips: number | null;
  windowTitle: string;
  wid: number | null;
  /** #210：橋接依輸入自我測試結果選的點擊送法（只讀；不存本機、不隨設定送出，避免蓋掉自我測試的結果）。 */
  inputDelivery?: string;
}

export interface WineBridgeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Family-side stop schedule. It does not change host rules; the panel calls the bridge stop command. */
export interface WineTrainingSchedule {
  /** Local 24-hour "HH:MM", or null when the clock stop is off. */
  stopAt: string | null;
  /** Stop after this many bridge-reported encounters, or null when off. */
  maxBattles: number | null;
  /** When this schedule was armed. A clock time already passed waits until the next day. */
  armedAtMs: number | null;
}

export const DEFAULT_WINE_SCHEDULE: WineTrainingSchedule = {
  stopAt: null,
  maxBattles: null,
  armedAtMs: null,
};

const SCHEDULE_CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function sanitizeSchedule(raw: unknown): WineTrainingSchedule {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_WINE_SCHEDULE };
  const row = raw as Partial<WineTrainingSchedule>;
  const stopAt = typeof row.stopAt === 'string' && SCHEDULE_CLOCK.test(row.stopAt) ? row.stopAt : null;
  const maxBattles =
    typeof row.maxBattles === 'number' && Number.isInteger(row.maxBattles) && row.maxBattles >= 1
      ? row.maxBattles
      : null;
  const armedAtMs = typeof row.armedAtMs === 'number' && Number.isFinite(row.armedAtMs) ? Math.round(row.armedAtMs) : null;
  return { stopAt, maxBattles, armedAtMs };
}

export interface WineBridgeSavedSettings {
  baseUrl: string;
  config: WineBgConfig | null;
  previewEnabled: boolean;
  previewOverlay: boolean;
  previewIntervalMs: number;
  microDistance: number;
  schedule?: WineTrainingSchedule;
}

export interface WineBridgeEvent {
  tsMs: number;
  type: string;
  action?: Record<string, unknown>;
  reason?: string;
  roundTrips?: number;
  encounters?: number;
  turns?: number;
  error?: string;
  [k: string]: unknown;
}

export interface WineFrameInfo {
  scene: string | null;
  hpPct: number | null;
  mpPct: number | null;
  position: [number, number] | null;
}

/** Launch settings reported by the Wine bridge `/status` (not the game protocol). */
export interface WineLaunchStatus {
  scaleMode: string | null;
  windowWidth: number | null;
  windowHeight: number | null;
  bridgePort: number | null;
  windowSizeSource?: 'planned' | 'actual' | 'unknown' | null;
}

export interface WineBridgeStatus {
  ok: boolean;
  connected: boolean;
  running: boolean;
  phase: string;
  scene: string;
  /** 238：閒置時 `scene` 固定 unknown；sceneLive 是最近一次即時擷取的場景（舊橋接沒有）。 */
  sceneLive?: string;
  hpPct: number | null;
  mpPct: number | null;
  position?: [number, number] | null;
  roundTrips: number;
  encounters: number;
  turns: number;
  ticks: number;
  actionsSent: number;
  /** Present only when the bridge reports potion uses. Missing means unknown, not zero. */
  potionUses?: number | null;
  /** Present only when the bridge reports experience gained this session. */
  expGained?: number | null;
  lastAction: Record<string, unknown> | null;
  stopReason: string | null;
  config: WineBgConfig;
  /** 橋接接受的快捷鍵；舊橋接沒有這欄。 */
  quickKeys?: string[];
  recentEvents: WineBridgeEvent[];
  launch?: WineLaunchStatus | null;
  /** W-Nav：同一條 `/status` 裡的尋路進度。沒有這個欄位代表橋接還沒回。 */
  nav?: WineNavStatus | null;
  /** F16：同一條 `/status` 裡的採集進度。沒有這個欄位代表橋接還沒提供採集。 */
  gather?: WineGatherStatus | null;
  /** F17：同一條 `/status` 裡的補給進度與藥水數量。沒有這個欄位代表橋接還沒提供補給。 */
  supply?: WineSupplyStatus | null;
  /** WL-B1：停機或未知場景時橋接附上的診斷（來源尺寸、縮放、辨識耗時等）。 */
  diagnostics?: Record<string, unknown> | null;
  /** F20：這次練功存幀的資料夾路徑（橋接較舊時沒有此欄位；選填）。 */
  frameDumpDir?: string | null;
  /** WL-B1：每場戰鬥各階段時間（文字，橋接產生）。 */
  battleReport?: string[] | null;
  /** WL-B1：每 tick 辨識耗時（毫秒）。 */
  observeMs?: { last: number; avg: number; max: number } | null;
  /** WL-B1：橋接設定檔狀態（存在使用者資料夾，重啟後保留）。 */
  configStore?: { path: string; loaded: boolean; savedAt: number | null; error: string | null; migratedFrom?: number | null } | null;
  /** #210：輸入自我測試進度與報告（橋接較舊時沒有此欄位）。 */
  inputSelfTest?: WineInputSelfTestStatus | null;
  /** F21：代理 DLL 輸入模式（橋接較舊時沒有此欄位）。 */
  input?: WineInputStatus | null;
  /** WI2：遊戲狀態來源（選填；沒有此欄位就不顯示）。 */
  state?: WineStateStatus | null;
  /** F22：自動找記憶體位址進度（選填；舊橋接沒有）。 */
  memscan?: WineMemscanStatus | null;
  /** fairyland#305：官方任務錄製（選填；舊橋接沒有）。 */
  questRecord?: WineQuestRecordStatus | null;
  /** fairyland#307：官方版一鍵解任務（選填；舊橋接沒有）。 */
  questRun?: WineQuestRunStatus | null;
  /** F23：實機一鍵驗收進度（選填；舊橋接沒有）。 */
  acceptance?: WineAcceptanceStatus | null;
  /** F33：官方資料收集（選填；舊橋接沒有）。 */
  officialCollect?: WineOfficialCollectStatus | null;
  /** F25：維護／召怪狀態（選填；沒跑過是 null，舊橋接沒有）。用 `parseMaintenanceStatus` 讀。 */
  maintenance?: unknown;
  /** F26：橋接支援的戰鬥模式（舊橋接沒有）。 */
  battleModes?: unknown;
  /** F26：戰鬥模式執行狀態（沒跑過是 null）。 */
  battleMode?: unknown;
  /** F26：寵物指令狀態。 */
  pet?: unknown;
  /** F26：擷取遙測；抓寵狀態在子鍵 `petCapture`。 */
  capture?: unknown;
}

/** WI2：`/status.state`（選填）。 */
export interface WineStateStatus {
  source?: string | null;
  ageMs?: number | null;
  available?: boolean | null;
  reason?: string | null;
}

/** F21：橋接 `/status.input`（代理 DLL 輸入模式）。舊橋接沒有此欄位；全部欄位都當選填，缺的顯示「未知」。 */
export interface WineInputStatus {
  /** 橋接的點擊送法：proxy＝走代理 DLL，default＝舊的視窗訊息。 */
  variant?: string | null;
  installed?: boolean | null;
  proxyConnected?: boolean | null;
  /** DLL 目前模式（bot／passthrough），連不上是 null。 */
  mode?: string | null;
  dllVersion?: string | null;
  /** 代理連不上時橋接改用舊送法的原因。 */
  fallback?: string | null;
  /** launch.conf 的 input=（下次啟動生效）。 */
  setting?: 'off' | 'proxy' | null;
  /** 橋接支援 POST /input_setting。沒有這個欄位＝舊橋接，開關要停用。 */
  settable?: boolean | null;
}

/** WI2：狀態來源（選填；橋接未提供就不顯示）。 */
export type WineStateSource = 'memory' | 'ocr';

export interface WineInputSelfTestAttempt {
  id: string;
  flags: string;
  label?: string;
  direction: string;
  stageSpot: [number, number];
  moved: boolean;
  changedFraction?: number;
  noiseFraction?: number;
  coordBefore?: [number, number] | null;
  coordAfter?: [number, number] | null;
  error?: string | null;
}

export interface WineInputSelfTestReport {
  verdict: 'moved' | 'no_variant_moved' | 'aborted';
  abortReason?: string | null;
  workingVariant?: string | null;
  workingFlags?: string | null;
  attempts: WineInputSelfTestAttempt[];
  frameDir?: string | null;
  /** 橋接產生的中文報告全文。 */
  text: string;
}

export interface WineInputSelfTestStatus {
  state: 'idle' | 'running' | 'done';
  current?: string | null;
  report: WineInputSelfTestReport | null;
}

export interface WineBridgeWindowInfo {
  wid: number;
  width: number;
  height: number;
  title: string;
}

export interface WineBridgeSnapshot {
  connState: BridgeConnState;
  baseUrl: string;
  status: WineBridgeStatus | null;
  windows: WineBridgeWindowInfo[];
  events: WineBridgeEvent[];
  error: string | null;
  lastUpdatedAt: number | null;
}

export interface BridgeWebSocketLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: string }) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface WineBridgeTransport {
  fetchFn?: typeof fetch;
  webSocketCtor?: new (url: string) => BridgeWebSocketLike;
}

export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:4182';
export const WINE_SETTINGS_STORAGE_KEY = 'fairyland_family:wine_bridge_settings:v1';
/** 本機設定格式版本。v1（沒有 `v` 欄位）存的 `preferred` 分不出是使用者選的還是舊預設「技能優先」，載入時改回預設「普攻優先」。 */
export const WINE_SETTINGS_VERSION = 2;
export const DEFAULT_PREVIEW_INTERVAL_MS = 1000;
/** 緊急停機底線（%）。一般停機靠「補不起來」判定，不再讓使用者設停機百分比。 */
export const STOP_FLOOR_PCT = 5;

export const DEFAULT_MICRO_DISTANCE = 25;
export const MICRO_PATROL_START_X = 390;
export const MAX_MICRO_DISTANCE = 800 - MICRO_PATROL_START_X;

export const DEFAULT_WINE_CONFIG: WineBgConfig = {
  patrolA: [260, 300],
  patrolB: [540, 300],
  hotkey: 'F7',
  preferred: 'attack',
  healAtPct: 40,
  healHotkey: null,
  healUsesPotion: false,
  mapHealHpPct: 40,
  mapHealMpPct: 0,
  mapHealHpKey: null,
  mapHealMpKey: null,
  stopHpPct: 5,
  stopMpPct: 0,
  maxMinutes: 30,
  maxRoundTrips: null,
  windowTitle: '',
  wid: null,
};

/** F26：四方向巡走只是 A／B 點的快捷填法，由預設巡邏點的中心與半長推出。 */
export const PATROL_PRESETS: ReadonlyArray<{ id: string; label: string; a: [number, number]; b: [number, number] }> = (() => {
  const { patrolA, patrolB } = DEFAULT_WINE_CONFIG;
  const x = (patrolA[0] + patrolB[0]) / 2;
  const y = (patrolA[1] + patrolB[1]) / 2;
  const d = (patrolB[0] - patrolA[0]) / 2;
  return [
    { id: 'ne-sw', label: '↗↙', a: [x + d, y - d], b: [x - d, y + d] },
    { id: 'nw-se', label: '↖↘', a: [x - d, y - d], b: [x + d, y + d] },
    { id: 'horizontal', label: '←→', a: [x - d, y], b: [x + d, y] },
    { id: 'vertical', label: '↑↓', a: [x, y - d], b: [x, y + d] },
  ];
})();

const MAX_CLIENT_EVENTS = 120;

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** Verify and normalize a bridge URL so requests never leave loopback. */
export function normalizeLoopbackBridgeUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (!LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())) return null;
    const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${path}`;
  } catch {
    return null;
  }
}

export function isLoopbackBridgeUrl(raw: string): boolean {
  return normalizeLoopbackBridgeUrl(raw) !== null;
}

export function bridgeWebSocketUrl(baseHttpUrl: string): string | null {
  const norm = normalizeLoopbackBridgeUrl(baseHttpUrl);
  if (!norm) return null;
  return norm.replace(/^http/, 'ws') + '/events';
}

/** /frame answered without an image (503 = the bridge could not capture the window). */
export class FrameUnavailableError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string | null,
    readonly screenRecordingSuspected: boolean,
  ) {
    super(`HTTP ${status}`);
    this.name = 'FrameUnavailableError';
  }
}

/** Chinese hint for the preview box; null when the error is not a known /frame failure. */
export function frameErrorHint(err: unknown): string | null {
  if (!(err instanceof FrameUnavailableError)) return null;
  if (err.status === 503 && err.screenRecordingSuspected) {
    return '橋接抓不到遊戲畫面（/frame 503）：多半是 macOS 缺少「螢幕錄製」權限。'
      + '請開 系統設定 → 隱私權與安全性 → 螢幕與系統錄音，打開啟動橋接的程式（「終端機」或 FairylandLauncher），'
      + '然後重新啟動遊戲。'
      + (err.reason ? `（橋接回報：${err.reason}）` : '');
  }
  if (err.status === 503 && err.reason) return `橋接目前沒有影格（${err.reason}），請確認遊戲視窗已開啟。`;
  return null;
}

export function framePreviewUrl(
  baseHttpUrl: string,
  overlay: boolean,
  width = 480,
): string | null {
  const base = normalizeLoopbackBridgeUrl(baseHttpUrl);
  return base ? `${base}/frame?overlay=${overlay ? '1' : '0'}&w=${width}` : null;
}

function sanitizeConfig(raw: Partial<WineBgConfig> | null | undefined): WineBgConfig {
  const base = { ...DEFAULT_WINE_CONFIG };
  if (!raw || typeof raw !== 'object') return base;
  const validPt = (p: unknown): p is [number, number] =>
    Array.isArray(p) &&
    p.length === 2 &&
    typeof p[0] === 'number' &&
    Number.isFinite(p[0]) &&
    typeof p[1] === 'number' &&
    Number.isFinite(p[1]);
  if (validPt(raw.patrolA)) {
    base.patrolA = [Math.max(0, Math.min(800, Math.round(raw.patrolA[0]))), Math.max(0, Math.min(600, Math.round(raw.patrolA[1])))];
  }
  if (validPt(raw.patrolB)) {
    base.patrolB = [Math.max(0, Math.min(800, Math.round(raw.patrolB[0]))), Math.max(0, Math.min(600, Math.round(raw.patrolB[1])))];
  }
  if (isQuickKey(raw.hotkey)) base.hotkey = raw.hotkey;
  if (raw.preferred === 'skill' || raw.preferred === 'attack') base.preferred = raw.preferred;
  const clamp = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : fb;
  // 補血線與停機線合成一條：補血線取舊設定的最大值，停機線只留緊急底線（舊值超過 5% 就降到 5%），低魔停機關閉。
  // 補不起來才停機（藥水耗盡判定）。這個轉換重複套用結果不變。
  const heal = Math.max(
    clamp(raw.healAtPct, 0, 100, base.healAtPct),
    clamp(raw.mapHealHpPct, 0, 100, base.mapHealHpPct ?? 0),
    clamp(raw.stopHpPct, 0, 99, base.stopHpPct),
  );
  base.healAtPct = heal;
  base.mapHealHpPct = heal;
  base.mapHealMpPct = Math.max(clamp(raw.mapHealMpPct, 0, 100, base.mapHealMpPct ?? 0), clamp(raw.stopMpPct, 0, 99, base.stopMpPct));
  base.stopHpPct = Math.min(clamp(raw.stopHpPct, 0, 99, base.stopHpPct), STOP_FLOOR_PCT);
  base.stopMpPct = 0;
  // 舊設定裡的 F1–F4 不是快捷列的鍵，載入成未選。
  if (isQuickKey(raw.healHotkey)) base.healHotkey = raw.healHotkey;
  if (typeof raw.healUsesPotion === 'boolean') base.healUsesPotion = raw.healUsesPotion;
  if (isQuickKey(raw.mapHealHpKey)) base.mapHealHpKey = raw.mapHealHpKey;
  if (isQuickKey(raw.mapHealMpKey)) base.mapHealMpKey = raw.mapHealMpKey;
  if (raw.maxMinutes === null || (typeof raw.maxMinutes === 'number' && Number.isFinite(raw.maxMinutes) && raw.maxMinutes > 0)) {
    base.maxMinutes = raw.maxMinutes;
  }
  if (raw.maxRoundTrips === null || (typeof raw.maxRoundTrips === 'number' && Number.isFinite(raw.maxRoundTrips) && raw.maxRoundTrips >= 1)) {
    base.maxRoundTrips = raw.maxRoundTrips === null ? null : Math.round(raw.maxRoundTrips);
  }
  if (typeof raw.windowTitle === 'string') base.windowTitle = raw.windowTitle;
  Object.assign(base, pickMaintenanceConfig(raw), pickCombatConfig(raw));
  // CGWindow identifiers can be reassigned after the game restarts. Restore selection by title.
  return base;
}

export function loadSavedWineBridgeSettings(storage?: WineBridgeStorageLike | null): {
  settings: WineBridgeSavedSettings;
  hasSaved: boolean;
} {
  const defaults: WineBridgeSavedSettings = {
    baseUrl: DEFAULT_BRIDGE_URL,
    config: null,
    previewEnabled: true,
    previewOverlay: true,
    previewIntervalMs: DEFAULT_PREVIEW_INTERVAL_MS,
    microDistance: DEFAULT_MICRO_DISTANCE,
    schedule: { ...DEFAULT_WINE_SCHEDULE },
  };
  if (!storage) return { settings: defaults, hasSaved: false };
  try {
    const raw = storage.getItem(WINE_SETTINGS_STORAGE_KEY);
    if (!raw) return { settings: defaults, hasSaved: false };
    const parsed = JSON.parse(raw) as Partial<WineBridgeSavedSettings>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { settings: defaults, hasSaved: false };
    const normUrl = typeof parsed.baseUrl === 'string' ? normalizeLoopbackBridgeUrl(parsed.baseUrl) : null;
    const savedConfig = parsed.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)
      ? sanitizeConfig(parsed.config) : null;
    if (savedConfig && (parsed as { v?: unknown }).v !== WINE_SETTINGS_VERSION) {
      savedConfig.preferred = DEFAULT_WINE_CONFIG.preferred;
    }
    const interval =
      typeof parsed.previewIntervalMs === 'number' && [0, 500, 1000, 2000].includes(parsed.previewIntervalMs)
        ? parsed.previewIntervalMs
        : DEFAULT_PREVIEW_INTERVAL_MS;
    return {
      hasSaved: true,
      settings: {
        baseUrl: normUrl ?? DEFAULT_BRIDGE_URL,
        config: savedConfig,
        previewEnabled: typeof parsed.previewEnabled === 'boolean' ? parsed.previewEnabled : true,
        previewOverlay: typeof parsed.previewOverlay === 'boolean' ? parsed.previewOverlay : true,
        previewIntervalMs: interval,
        microDistance: typeof parsed.microDistance === 'number' && Number.isInteger(parsed.microDistance)
          && parsed.microDistance >= 1 && parsed.microDistance <= MAX_MICRO_DISTANCE
          ? parsed.microDistance : DEFAULT_MICRO_DISTANCE,
        schedule: sanitizeSchedule(parsed.schedule),
      },
    };
  } catch {
    return { settings: defaults, hasSaved: false };
  }
}

export function saveWineBridgeSettings(
  storage: WineBridgeStorageLike | null | undefined,
  settings: WineBridgeSavedSettings,
): void {
  if (!storage) return;
  try {
    const baseUrl = normalizeLoopbackBridgeUrl(settings.baseUrl);
    if (!baseUrl) return;
    const encoded = JSON.stringify({
      ...settings,
      v: WINE_SETTINGS_VERSION,
      baseUrl,
      config: settings.config ? sanitizeConfig(settings.config) : null,
      schedule: sanitizeSchedule(settings.schedule),
    });
    if (storage.getItem(WINE_SETTINGS_STORAGE_KEY) !== encoded) {
      storage.setItem(WINE_SETTINGS_STORAGE_KEY, encoded);
    }
  } catch {
    // ignore storage quota errors
  }
}

export const WINE_STOP_REASON_LABELS: Record<string, string> = {
  manual_stop: '手動停止',
  user_clicked_stop: '手動停止',
  schedule_clock: '已到設定的停機時間',
  schedule_battles: '已達設定的場數',
  round_trip_limit: '已達來回次數上限',
  timeout: '已達時間上限',
  hp_low: 'HP 低於停機門檻',
  mp_low: 'MP 低於停機門檻',
  low_hp_critical: 'HP 低於停機門檻',
  low_mp_critical: 'MP 低於停機門檻',
  unexpected_popup: '偵測到未知彈窗安全停機',
  disconnected: '遊戲連線中斷安全停機',
  hospital_or_dead: '偵測到角色死亡／醫院安全停機',
  screen_frozen: '畫面長時間靜止停機',
  stalled: '巡走卡住停機',
  window_closed: '目標視窗已關閉',
  capture_error: '畫面擷取失敗',
  input_error: '背景輸入送出失敗',
  frames_exhausted: '測試影格結束',
  bridge_shutdown: '橋接服務已關閉',
  bridge_error: '橋接執行錯誤',
  unrecognized_scene: '畫面無法辨識（不是地圖也不是戰鬥）',
  unknown_scene: '畫面無法辨識',
  unknown_target: '戰鬥中找不到可點選的敵人',
  unknown_vitals: '戰鬥中讀不到血魔量',
  unknown_phase: '戰鬥階段無法判斷',
  unknown_turn: '回合數異常',
  unknown_battle: '戰鬥編號異常',
  unexpected_battle: '戰鬥狀態不符預期',
  missing_result: '戰鬥結束後沒看到結算畫面',
  unknown_result: '結算畫面無法判斷勝負',
  unexpected_result: '沒有戰鬥卻出現結算畫面',
  no_available_action: '沒有可用的戰鬥動作',
  defeat: '戰敗停機',
  max_battles_reached: '已達設定的練功場數',
  time_limit: '已達時間上限',
  max_ticks: '已達最大執行步數',
  user_stopped: '手動停止',
  battle_timeout: '單場戰鬥逾時',
  result_not_closed: '結算視窗關不掉',
  command_not_accepted: '戰鬥指令點了沒反應',
  unknown_map: '地圖無法辨識',
  unknown_position: '角色位置讀不到',
  wrong_map: '跑到不是設定的地圖',
  invalid_time: '畫面時間異常',
  unknown_frame: '畫面無法辨識',
  unknown_outcome: '結算畫面無法判斷勝負',
  end_of_replay: '測試影格結束',
  potion_dry_hp: '補血藥用完（補血連續無效）停機',
  potion_dry_mp: '補魔藥用完（補魔連續無效）停機',
  maintenance_timeout: '戰前維護等太久，血魔仍未回到安全線',
  defeated: '角色倒地停機',
  rebeast_failed: '重新獸化／重召沒有成功',
  pet_heal_failed: '寵物回春連續無效',
  transfer_failed: '轉換補血連續無效',
  detox_failed: '解毒連續無效',
  food_failed: '吃食物連續無效',
  pray_failed: '祈禱連續無效',
  pray_timeout: '祈禱超過時間上限',
  capture_not_configured: '抓寵設定不完整',
  capture_target_unknown: '抓寵目標無法辨識',
  capture_max_attempts: '已達封印石次數上限',
  capture_seal_not_accepted: '封印石鍵沒有生效',
  capture_weaken_not_accepted: '削血鍵沒有生效',
  capture_no_flee: '找不到逃跑鈕',
};

export function formatWineStopReason(reason: string | null | undefined): string {
  if (!reason) return '';
  return WINE_STOP_REASON_LABELS[reason] ?? reason;
}

export function formatWineEventLine(ev: WineBridgeEvent): string {
  const t = new Date(ev.tsMs);
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = `${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`;
  if (ev.type === 'action' && ev.action) {
    const kind = String(ev.action.kind ?? 'action');
    if (kind === 'move' && Array.isArray(ev.action.point)) {
      return `${ts} 巡邏移動 (${ev.action.point[0]}, ${ev.action.point[1]})`;
    }
    if (kind === 'hotkey') {
      return `${ts} 戰鬥施放熱鍵 ${String(ev.action.hotkey ?? '')}（${String(ev.action.role ?? 'main')}）`;
    }
    if (kind === 'map_heal') {
      return `${ts} 待機補${ev.action.stat === 'mp' ? '魔' : '血'}：熱鍵 ${String(ev.action.hotkey ?? '')}`;
    }
    if (kind === 'food' || kind === 'rest' || kind === 'summon') {
      const label = kind === 'food' ? '食物' : kind === 'rest' ? '休息／祈禱' : '召怪';
      return `${ts} ${label}：熱鍵 ${String(ev.action.hotkey ?? '')}`;
    }
    if (kind === 'confirm') {
      const labels: Record<string, string> = { defend: '防禦', flee: '逃跑', buff: '強化', train: '練技', seal: '丟封印石', weaken: '削血' };
      const name = labels[String(ev.action.action)];
      if (name) return `${ts} 戰鬥${name}${ev.action.hotkey ? `：熱鍵 ${String(ev.action.hotkey)}` : ''}`;
    }
    if (kind === 'pet_command') {
      return `${ts} 寵物指令：${ev.action.action === 'defend' ? '防禦' : '攻擊'}`;
    }
    if (kind in UPKEEP_STEP_LABELS) {
      return `${ts} ${UPKEEP_STEP_LABELS[kind]}：熱鍵 ${String(ev.action.hotkey ?? '')}`;
    }
    if (kind === 'click') {
      return `${ts} 點擊戰鬥目標 (${String(ev.action.x ?? '?')}, ${String(ev.action.y ?? '?')})`;
    }
    return `${ts} 動作 ${kind}`;
  }
  if (ev.type === 'stopped') {
    return `${ts} 停機：${formatWineStopReason(ev.reason)}（${ev.roundTrips ?? 0} 趟／${ev.encounters ?? 0} 戰／${ev.turns ?? 0} 回合）`;
  }
  if (ev.type === 'potion_dry') {
    return `${ts} 戰鬥中判定${ev.stat === 'mp' ? '補魔' : '補血'}藥耗盡，打完這場後停機`;
  }
  if (ev.type === 'error') {
    return `${ts} 錯誤：${ev.error ?? '未知錯誤'}`;
  }
  return `${ts} ${ev.type}`;
}

export function parseInputSelfTest(raw: unknown): WineInputSelfTestStatus | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.state !== 'idle' && r.state !== 'running' && r.state !== 'done') return null;
  const rep = r.report && typeof r.report === 'object' ? (r.report as Record<string, unknown>) : null;
  return {
    state: r.state,
    current: typeof r.current === 'string' ? r.current : null,
    report: rep && typeof rep.text === 'string' ? (rep as unknown as WineInputSelfTestReport) : null,
  };
}

function withoutInputDelivery(patch: Partial<WineBgConfig>): Record<string, unknown> {
  const { inputDelivery: _ignored, ...rest } = patch;
  void _ignored;
  return rest as Record<string, unknown>;
}

/** 238：背景輪詢 `/status` 的間隔（可見／隱藏）。橋接只在事件發生時推 WS，input／state／memscan 會在遊戲啟動後才變，所以一律輪詢。 */
export const STATUS_POLL_VISIBLE_MS = 3000;
export const STATUS_POLL_HIDDEN_MS = 10000;

export class WineBridgeClient {
  private snapshot: WineBridgeSnapshot = {
    connState: 'DISCONNECTED',
    baseUrl: DEFAULT_BRIDGE_URL,
    status: null,
    windows: [],
    events: [],
    error: null,
    lastUpdatedAt: null,
  };
  private listeners = new Set<(snap: WineBridgeSnapshot) => void>();
  private ws: BridgeWebSocketLike | null = null;
  private manualDisconnect = false;
  private fetchFn: typeof fetch;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollInFlight = false;
  private pollOn = false;
  private pollOpts: { visibleMs: number; hiddenMs: number } = { visibleMs: STATUS_POLL_VISIBLE_MS, hiddenMs: STATUS_POLL_HIDDEN_MS };
  private pollListenersOn = false;
  private webSocketCtor: (new (url: string) => BridgeWebSocketLike) | null;

  constructor(transport?: WineBridgeTransport) {
    this.fetchFn = transport?.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.webSocketCtor =
      transport?.webSocketCtor ??
      (typeof WebSocket !== 'undefined' ? (WebSocket as unknown as new (url: string) => BridgeWebSocketLike) : null);
  }

  getSnapshot(): WineBridgeSnapshot {
    return this.snapshot;
  }

  subscribe(fn: (snap: WineBridgeSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(patch: Partial<WineBridgeSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) fn(this.snapshot);
  }

  private applyStatus(st: WineBridgeStatus, extraEvent?: WineBridgeEvent): void {
    let events = this.snapshot.events;
    if (Array.isArray(st.recentEvents)) {
      if (st.recentEvents.length > 0 || !extraEvent) {
        events = st.recentEvents.slice(-MAX_CLIENT_EVENTS);
      } else {
        events = [...events, extraEvent].slice(-MAX_CLIENT_EVENTS);
      }
    } else if (extraEvent) {
      events = [...events, extraEvent].slice(-MAX_CLIENT_EVENTS);
    }
    const status: WineBridgeStatus = {
      ...st,
      ...(st.nav === undefined ? {} : { nav: parseNavStatus(st.nav) }),
      ...(st.gather === undefined ? {} : { gather: parseGatherStatus(st.gather) }),
      ...(st.supply === undefined ? {} : { supply: parseSupplyStatus(st.supply) }),
    };
    this.emit({
      connState: 'CONNECTED',
      status,
      events,
      error: null,
      lastUpdatedAt: Date.now(),
    });
  }

  private mergeNav(nav: WineNavStatus): void {
    const prev = this.snapshot.status;
    if (!prev) return;
    this.applyStatus({ ...prev, nav });
  }

  async walkTo(command: WalkToCommand): Promise<WineNavStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const parsed = await this.requestJson<Record<string, unknown>>(url, 'POST', '/walk_to', command);
      const nav = parseNavStatus(parsed);
      if (!nav) throw new Error('橋接沒有回尋路狀態');
      this.mergeNav(nav);
      return nav;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  async walkStop(reason = 'user_stopped'): Promise<WineNavStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const parsed = await this.requestJson<Record<string, unknown>>(url, 'POST', '/walk_stop', { reason });
      const nav = parseNavStatus(parsed);
      if (!nav) throw new Error('橋接沒有回尋路狀態');
      this.mergeNav(nav);
      return nav;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** F16：開始在目前位置採集。橋接沒有這個指令時回 404（`not found`）。 */
  async gatherStart(spot: { mapId: string; x: number; y: number }): Promise<WineGatherStatus> {
    return this.postGather('/gather_start', { mapId: spot.mapId, targetX: spot.x, targetY: spot.y });
  }

  async gatherStop(reason = 'user_stopped'): Promise<WineGatherStatus> {
    return this.postGather('/gather_stop', { reason });
  }

  /** F17：在商店買藥賣物。橋接沒有這個指令時回 404（`not found`）。 */
  async resupplyStart(plan: ResupplyPlan): Promise<WineSupplyStatus> {
    return this.postSupply('/resupply_start', { buy: plan.buy, sell: plan.sellItemIds });
  }

  async resupplyStop(reason = 'user_stopped'): Promise<WineSupplyStatus> {
    return this.postSupply('/resupply_stop', { reason });
  }

  private async postSupply(path: string, body: Record<string, unknown>): Promise<WineSupplyStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const parsed = await this.requestJson<Record<string, unknown>>(url, 'POST', path, body);
      const supply = parseSupplyStatus(parsed);
      if (!supply) throw new Error('橋接沒有回補給狀態');
      const prev = this.snapshot.status;
      if (prev) {
        // 指令回應不一定帶藥水與金額，讀不到的欄位沿用上一次的 `/status` 回報。
        const old = prev.supply;
        const merged = old
          ? {
              ...supply,
              potionCount: supply.potionCount ?? old.potionCount,
              gold: supply.gold ?? old.gold,
              bagUsed: supply.bagUsed ?? old.bagUsed,
              bagCap: supply.bagCap ?? old.bagCap,
            }
          : supply;
        this.applyStatus({ ...prev, supply: merged });
      }
      return supply;
    } catch (err) {
      if (!(err instanceof Error && err.message === 'not found')) this.notePostError(err);
      throw err;
    }
  }

  private async postGather(path: string, body: Record<string, unknown>): Promise<WineGatherStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const parsed = await this.requestJson<Record<string, unknown>>(url, 'POST', path, body);
      const gather = parseGatherStatus(parsed);
      if (!gather) throw new Error('橋接沒有回採集狀態');
      const prev = this.snapshot.status;
      if (prev) this.applyStatus({ ...prev, gather });
      return gather;
    } catch (err) {
      // 橋接沒有採集指令是能力缺口，由循環顯示停止原因，不當成連線錯誤。
      if (!(err instanceof Error && err.message === 'not found')) this.notePostError(err);
      throw err;
    }
  }

  private notePostError(err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('ECONNREFUSED')) {
      this.closeWs();
      this.emit({ connState: 'DISCONNECTED', error: `橋接連線中斷（${msg}）` });
    } else {
      this.emit({ error: msg });
    }
  }

  async connect(rawUrl = this.snapshot.baseUrl): Promise<boolean> {
    const norm = normalizeLoopbackBridgeUrl(rawUrl);
    if (!norm) {
      this.emit({
        connState: 'DISCONNECTED',
        error: '僅允許本機連線位址（127.0.0.1 / localhost）',
      });
      return false;
    }

    this.closeWs();
    this.manualDisconnect = false;
    this.emit({ connState: 'CONNECTING', baseUrl: norm, error: null });

    try {
      const st = await this.requestJson<WineBridgeStatus>(norm, 'GET', '/status');
      this.applyStatus(st);
      this.openWs(norm);
      this.startStatusPoll();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({
        connState: 'DISCONNECTED',
        status: null,
        error: `無法連線本機橋接（${msg}）`,
      });
      return false;
    }
  }

  /** 靜默探測：橋接的 /status 有回應才回 true；不改任何連線狀態，也不留錯誤訊息。 */
  async probe(rawUrl = this.snapshot.baseUrl): Promise<boolean> {
    const norm = normalizeLoopbackBridgeUrl(rawUrl);
    if (!norm) return false;
    try {
      await this.requestJson<WineBridgeStatus>(norm, 'GET', '/status');
      return true;
    } catch {
      return false;
    }
  }

  /** 238：不論預覽／更新設定，固定背景輪詢 `/status`（頁面可見 3 秒、隱藏 10 秒；切回分頁或視窗取得焦點立刻補一次；WS 斷線後橋接回來會自動重連）。 */
  startStatusPoll(opts?: { visibleMs?: number; hiddenMs?: number }): void {
    if (opts?.visibleMs) this.pollOpts.visibleMs = opts.visibleMs;
    if (opts?.hiddenMs) this.pollOpts.hiddenMs = opts.hiddenMs;
    this.pollOn = true;
    const target = globalThis as unknown as { document?: Document; addEventListener?: (t: string, f: () => void) => void };
    if (!this.pollListenersOn && target.document) {
      this.pollListenersOn = true;
      const kick = () => { if (this.pollOn) void this.pollStatusNow(); };
      target.document.addEventListener('visibilitychange', () => { if (!target.document!.hidden) kick(); });
      target.addEventListener?.('focus', kick);
    }
    this.schedulePoll();
  }

  stopStatusPoll(): void {
    this.pollOn = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  private schedulePoll(): void {
    if (!this.pollOn) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const hidden = typeof document !== 'undefined' && document.hidden === true;
    this.pollTimer = setTimeout(() => void this.pollStatusNow(), hidden ? this.pollOpts.hiddenMs : this.pollOpts.visibleMs);
    (this.pollTimer as { unref?: () => void }).unref?.();
  }

  /** 立刻輪詢一次（失敗不丟錯；橋接回來時恢復 CONNECTED 並補開 WS）。 */
  async pollStatusNow(): Promise<void> {
    if (!this.pollOn || this.manualDisconnect || this.pollInFlight) return;
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) return;
    this.pollInFlight = true;
    try {
      const st = await this.requestJson<WineBridgeStatus>(url, 'GET', '/status');
      if (!this.pollOn || this.manualDisconnect) return;
      const wasDown = this.snapshot.connState !== 'CONNECTED';
      this.applyStatus(st);
      if (wasDown || !this.ws) this.openWs(url);
    } catch (err) {
      if (this.pollOn && !this.manualDisconnect && this.snapshot.connState === 'CONNECTED') {
        const msg = err instanceof Error ? err.message : String(err);
        this.emit({ connState: 'DISCONNECTED', error: `橋接連線中斷（${msg}）` });
      }
    } finally {
      this.pollInFlight = false;
      this.schedulePoll();
    }
  }

  disconnect(reason?: string): void {
    this.manualDisconnect = true;
    this.stopStatusPoll();
    this.closeWs();
    this.emit({
      connState: 'DISCONNECTED',
      error: reason ?? null,
    });
  }

  private wirePatch(patch: Partial<WineBgConfig>): Record<string, unknown> {
    const status = this.snapshot.status;
    return stripUnsupportedCombat(stripUnsupported(adaptQuickKeys(withoutInputDelivery(patch), status), status?.config), status);
  }

  async updateConfig(patch: Partial<WineBgConfig>): Promise<WineBridgeStatus> {
    const st = await this.postAndApply('/config', this.wirePatch(patch));
    return st;
  }

  /** 藥性觀測設定只在這裡送；舊橋接沒有這些欄位，一律不送。 */
  async setToxicityConfig(patch: WineToxicityConfig): Promise<WineBridgeStatus> {
    if (!bridgeSupportsToxicity(this.snapshot.status?.config)) throw new Error('橋接尚未支援藥性觀測');
    return this.postAndApply('/config', { ...patch });
  }

  async start(patch?: Partial<WineBgConfig>): Promise<WineBridgeStatus> {
    const st = await this.postAndApply('/start', this.wirePatch(patch ?? {}));
    return st;
  }

  /** #210：在地圖場景依序試各種點擊送法；結果會出現在 `/status` 的 inputSelfTest。 */
  async inputSelfTestStart(): Promise<WineInputSelfTestStatus> {
    return this.postSelfTest('/input_selftest');
  }

  async inputSelfTestStop(): Promise<WineInputSelfTestStatus> {
    return this.postSelfTest('/input_selftest_stop');
  }

  private async postSelfTest(path: string): Promise<WineInputSelfTestStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const parsed = await this.requestJson<Record<string, unknown>>(url, 'POST', path, {});
      const st = parseInputSelfTest(parsed);
      const prev = this.snapshot.status;
      if (prev && st) this.applyStatus({ ...prev, inputSelfTest: st });
      if (!st) throw new Error('橋接沒有回輸入自我測試狀態');
      return st;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** F21：寫入 launch.conf 的 input=（off／proxy），下次從官網啟動才生效。橋接沒有此端點時丟錯。 */
  async setInputMode(input: 'off' | 'proxy'): Promise<WineInputStatus | null> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    const res = await this.requestJson<{ status?: WineInputStatus }>(url, 'POST', '/input_setting', { input });
    const prev = this.snapshot.status;
    const next = res.status && typeof res.status === 'object' ? res.status : null;
    if (prev) this.applyStatus({ ...prev, input: { ...(prev.input ?? {}), ...(next ?? {}), setting: input } });
    return next;
  }

  /** F22：開始／停止自動找記憶體位址。橋接沒有此端點時丟錯。回應若帶 memscan 就併進快照。 */
  async memscanStart(): Promise<WineMemscanStatus | null> {
    return this.postMemscan('/memscan/start');
  }

  async memscanStop(): Promise<WineMemscanStatus | null> {
    return this.postMemscan('/memscan/stop');
  }

  private async postMemscan(path: string): Promise<WineMemscanStatus | null> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const res = await this.requestJson<{ memscan?: WineMemscanStatus; status?: { memscan?: WineMemscanStatus } }>(url, 'POST', path, {});
      const ms = (res.memscan ?? res.status?.memscan ?? null) as WineMemscanStatus | null;
      const prev = this.snapshot.status;
      if (prev && ms && typeof ms === 'object') this.applyStatus({ ...prev, memscan: ms });
      return ms;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** fairyland#305：官方任務錄製。橋接只觀察，不送輸入。`rect` 是 800x600 邏輯座標，null＝清除。 */
  async questRecordRect(rect: StageRect | null): Promise<void> {
    await this.postQuestRecord('/quest_record/rect', { rect });
  }

  async questRecordStart(): Promise<void> {
    await this.postQuestRecord('/quest_record/start', {});
  }

  async questRecordMark(kind: string): Promise<void> {
    await this.postQuestRecord('/quest_record/mark', { kind });
  }

  async questRecordStop(): Promise<void> {
    await this.postQuestRecord('/quest_record/stop', {});
  }

  private async postQuestRecord(path: string, body: Record<string, unknown>): Promise<void> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      // 回應是 `ok` 加上整份錄製狀態。
      const { ok: _ok, marked: _marked, ...qr } = await this.requestJson<WineQuestRecordStatus & { ok?: boolean; marked?: unknown }>(url, 'POST', path, body);
      const prev = this.snapshot.status;
      if (prev) this.applyStatus({ ...prev, questRecord: qr });
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** fairyland#307：`dryRun` 只回清單；否則開始，回目前狀態。 */
  async questRunStart(request: WineQuestRunRequest): Promise<WineQuestRunPlan | null> {
    const res = await this.postQuestRun('/quest_run/start', { ...request });
    return request.dryRun ? res.plan ?? null : null;
  }

  async questRunStop(): Promise<void> {
    await this.postQuestRun('/quest_run/stop', {});
  }

  private async postQuestRun(path: string, body: Record<string, unknown>): Promise<WineQuestRunStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const { ok: _ok, dryRun, ...qr } = await this.requestJson<WineQuestRunStatus & { ok?: boolean; dryRun?: boolean }>(url, 'POST', path, body);
      const prev = this.snapshot.status;
      if (prev && !dryRun) this.applyStatus({ ...prev, questRun: qr });
      return qr;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** F23：`POST /acceptance`（橋接只收 loopback、同時只跑一個）。停止沿用既有 `stop()`（`/stop`）。 */
  async acceptanceStart(): Promise<WineAcceptanceStatus | null> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const res = await this.requestJson<{ acceptance?: WineAcceptanceStatus }>(url, 'POST', '/acceptance', {});
      const a = (res.acceptance ?? null) as WineAcceptanceStatus | null;
      const prev = this.snapshot.status;
      if (prev && a && typeof a === 'object') this.applyStatus({ ...prev, acceptance: a });
      return a;
    } catch (err) {
      this.notePostError(err);
      throw err;
    }
  }

  /** F33：`/live_verify/*`（fairyland#362）。舊橋接回 404（`not found`），由面板顯示尚未支援。 */
  async liveVerifyStatus(): Promise<WineVerifyStatus> {
    return this.verifyRequest('GET', '/live_verify/status');
  }

  /** 面板的開始鈕就是 `confirmLive`。 */
  async liveVerifyStart(gates: string[]): Promise<WineVerifyStatus> {
    return this.verifyRequest('POST', '/live_verify/start', { gates, confirmLive: true });
  }

  async liveVerifyStop(): Promise<WineVerifyStatus> {
    return this.verifyRequest('POST', '/live_verify/stop', {});
  }

  private verifyRequest(method: 'GET' | 'POST', path: string, body?: object): Promise<WineVerifyStatus> {
    return this.requestLoopback<WineVerifyStatus>(method, path, body);
  }

  async officialCollectSet(enabled: boolean): Promise<void> {
    const { ok: _ok, ...oc } = await this.requestLoopback<WineOfficialCollectStatus & { ok?: boolean }>('POST', '/official_collect', { enabled });
    const prev = this.snapshot.status;
    if (prev) this.applyStatus({ ...prev, officialCollect: oc });
  }

  async officialCollectSessions(): Promise<WineCollectSession[]> {
    const res = await this.requestLoopback<{ sessions?: WineCollectSession[] }>('GET', '/official_collect');
    return Array.isArray(res.sessions) ? res.sessions : [];
  }

  /** 只在橋接寫下核准／略過；不匯入任何資料。 */
  async officialCollectReview(session: string, approved: boolean): Promise<void> {
    await this.requestLoopback('POST', '/official_collect/review', { session, approved });
  }

  private async requestLoopback<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) throw new Error('僅允許本機連線位址');
    return this.requestJson<T>(url, method, path, body);
  }

  async stop(reason = 'manual_stop'): Promise<WineBridgeStatus> {
    const st = await this.postAndApply('/stop', { reason });
    return st;
  }

  async refreshStatus(): Promise<WineBridgeStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) throw new Error('橋接位址無效');
    try {
      const st = await this.requestJson<WineBridgeStatus>(url, 'GET', '/status');
      this.applyStatus(st);
      return st;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.emit({ connState: 'DISCONNECTED', error: `橋接連線中斷（${msg}）` });
      throw err;
    }
  }

  async fetchFrame(overlay: boolean, signal: AbortSignal, width?: number): Promise<{ image: Blob; info: WineFrameInfo }> {
    const url = framePreviewUrl(this.snapshot.baseUrl, overlay, width);
    if (!url) throw new Error('橋接位址無效');
    const response = await this.fetchFn(url, { signal, cache: 'no-store', redirect: 'error' });
    if (!response.ok) {
      let body: { reason?: unknown; screenRecordingSuspected?: unknown } | null = null;
      try { body = await response.json(); } catch { /* not JSON: keep the plain HTTP error */ }
      if (response.status === 503) {
        throw new FrameUnavailableError(
          response.status,
          typeof body?.reason === 'string' ? body.reason : null,
          body?.screenRecordingSuspected === true,
        );
      }
      throw new Error(`HTTP ${response.status}`);
    }
    const image = await response.blob();
    if (!['image/png', 'image/jpeg'].includes(image.type)) throw new Error('橋接回應缺少預覽圖片');
    const getPercent = (header: string) => {
      const raw = response.headers.get(header)?.trim();
      if (!raw) return null;
      const value = Number(raw);
      return Number.isFinite(value) && value >= 0 && value <= 100 ? value : null;
    };
    const rawPoint = response.headers.get('X-Frame-Position')?.match(/^(-?\d+),\s*(-?\d+)$/);
    return {
      image,
      info: {
        scene: response.headers.get('X-Frame-Scene'),
        hpPct: getPercent('X-Frame-HP-Pct'),
        mpPct: getPercent('X-Frame-MP-Pct'),
        position: rawPoint ? [Number(rawPoint[1]), Number(rawPoint[2])] : null,
      },
    };
  }

  async refreshWindows(): Promise<WineBridgeWindowInfo[]> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) throw new Error('橋接位址無效');
    const res = await this.requestJson<{ ok: boolean; windows?: WineBridgeWindowInfo[] }>(url, 'GET', '/windows');
    const windows = Array.isArray(res.windows) ? res.windows : [];
    this.emit({ windows, error: null });
    return windows;
  }

  private async postAndApply(path: string, body: Record<string, unknown>): Promise<WineBridgeStatus> {
    const url = normalizeLoopbackBridgeUrl(this.snapshot.baseUrl);
    if (!url) {
      const err = new Error('僅允許本機連線位址');
      this.emit({ error: err.message });
      throw err;
    }
    try {
      const st = await this.requestJson<WineBridgeStatus>(url, 'POST', path, body);
      this.applyStatus(st);
      return st;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('ECONNREFUSED')) {
        this.closeWs();
        this.emit({ connState: 'DISCONNECTED', error: `橋接連線中斷（${msg}）` });
      } else {
        this.emit({ error: msg });
      }
      throw err;
    }
  }

  private async requestJson<T>(
    baseUrl: string,
    method: 'GET' | 'POST',
    path: string,
    body?: object,
  ): Promise<T> {
    const resp = await this.fetchFn(`${baseUrl}${path}`, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    if (!resp.ok || parsed.ok === false) {
      throw new Error(typeof parsed.error === 'string' ? parsed.error : `HTTP ${resp.status}`);
    }
    return parsed as unknown as T;
  }

  private openWs(baseUrl: string): void {
    if (!this.webSocketCtor) return;
    const wsUrl = bridgeWebSocketUrl(baseUrl);
    if (!wsUrl) return;
    try {
      const sock = new this.webSocketCtor(wsUrl);
      this.ws = sock;
      sock.onmessage = ev => {
        try {
          const msg = JSON.parse(ev.data) as {
            kind?: string;
            status?: WineBridgeStatus;
            event?: WineBridgeEvent;
            error?: string;
          };
          if (msg.status) {
            this.applyStatus(msg.status, msg.event);
          } else if (msg.kind === 'error' && msg.error) {
            this.emit({ error: msg.error });
          }
        } catch {
          // ignore malformed frames
        }
      };
      sock.onerror = () => {
        if (this.ws !== sock || this.manualDisconnect) return;
        this.ws = null;
        this.emit({
          connState: 'DISCONNECTED',
          error: 'WebSocket 橋接連線發生錯誤或已中斷',
        });
      };
      sock.onclose = () => {
        if (this.ws !== sock) return;
        this.ws = null;
        if (this.manualDisconnect) return;
        this.emit({
          connState: 'DISCONNECTED',
          error: '本機橋接已斷線，請確認橋接程序是否仍在執行',
        });
      };
    } catch {
      // Fallback gracefully to manual refresh if WebSocket ctor rejects
    }
  }

  private closeWs(): void {
    const cur = this.ws;
    this.ws = null;
    if (!cur) return;
    cur.onopen = null;
    cur.onmessage = null;
    cur.onclose = null;
    cur.onerror = null;
    try {
      cur.close();
    } catch {
      // ignore close errors
    }
  }
}
