import { Window } from 'happy-dom';
import {
  formatExpPerHour,
  formatTrainingHours,
  trainingStats,
} from '../src/wine/trainingDashboard';
import {
  STOP_BADGE_PREFIX,
  STOP_NOTIFY_TITLE,
  WineStopNotifier,
  stopKey,
  stopNotificationBody,
  type StopNotifierDeps,
} from '../src/wine/stopNotifier';
import { WINE_STOP_REASON_LABELS, formatWineStopReason, type WineBridgeStatus } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

const T0 = Date.parse('2026-11-29T10:00:00');
const HOUR = 3_600_000;

function status(patch: Partial<WineBridgeStatus> = {}): WineBridgeStatus {
  return {
    ok: true, connected: true, running: true, phase: 'running', scene: 'map', hpPct: 90, mpPct: 80,
    roundTrips: 0, encounters: 12, turns: 24, ticks: 400, actionsSent: 90, lastAction: null, stopReason: null,
    config: {
      patrolA: [260, 300], patrolB: [540, 300], hotkey: 'F7', preferred: 'attack', healAtPct: 35, stopHpPct: 15, stopMpPct: 0,
      maxMinutes: 40, maxRoundTrips: null, windowTitle: '', wid: null,
    },
    recentEvents: [{ tsMs: T0, type: 'started' }],
    ...patch,
  };
}

function stopped(reason: string, atMs: number, patch: Partial<WineBridgeStatus> = {}): WineBridgeStatus {
  return status({
    running: false, phase: 'stopped', stopReason: reason,
    recentEvents: [{ tsMs: T0, type: 'started' }, { tsMs: atMs, type: 'stopped', reason }],
    ...patch,
  });
}

function fakeDeps(init: { hidden: boolean; permission: 'granted' | 'denied' | 'default' | 'unsupported'; enabled?: boolean }) {
  const sent: Array<{ title: string; body: string }> = [];
  const state = { title: '童話家族', ...init, enabled: init.enabled ?? true };
  const deps: StopNotifierDeps = {
    isHidden: () => state.hidden,
    permission: () => state.permission,
    enabled: () => state.enabled,
    send: (title, body) => { sent.push({ title, body }); },
    getTitle: () => state.title,
    setTitle: t => { state.title = t; },
  };
  return { deps, sent, state };
}

suite('WL-B2 停機通知：分頁在背景才通知，內文有中文原因');
{
  const f = fakeDeps({ hidden: true, permission: 'granted' });
  const n = new WineStopNotifier(f.deps);
  assert(!n.observe(null).notified, '斷線時不動作');
  assert(!n.observe(status()).notified && f.sent.length === 0, '第一次看到狀態只當基準');
  const r = n.observe(stopped('low_hp_critical', T0 + 30 * 60_000));
  assert(r.notified && r.badged && f.sent.length === 1, '背景分頁停機：送一則通知並加標題標記');
  assert(f.sent[0].title === STOP_NOTIFY_TITLE, '通知標題固定');
  assert(f.sent[0].body.includes('HP 低於停機門檻') && !f.sent[0].body.includes('low_hp_critical'), '內文是中文原因，不是英文代碼');
  assert(f.sent[0].body.includes('12 場'), '內文帶本次場數（橋接回報的值）');
  assert(f.state.title === `${STOP_BADGE_PREFIX}童話家族`, '分頁標題加上標記');
  n.observe(stopped('low_hp_critical', T0 + 30 * 60_000));
  assert(f.sent.length === 1, '同一次停機不重複通知');
  f.state.hidden = false;
  n.attachVisibility({ addEventListener: (_t: string, h: unknown) => { (h as () => void)(); }, removeEventListener: () => undefined } as never);
  assert(f.state.title === '童話家族', '分頁回到前景時還原標題');
}

suite('WL-B2 停機通知：續跑後同樣原因再停一次要再通知');
{
  const f = fakeDeps({ hidden: true, permission: 'granted' });
  const n = new WineStopNotifier(f.deps);
  n.observe(status());
  n.observe(stopped('max_battles_reached', T0 + 600_000));
  assert(f.sent.length === 1, '第一次 max_battles_reached 通知');
  n.observe(status({ recentEvents: [{ tsMs: T0 + 700_000, type: 'started' }] }));
  assert(f.state.title === '童話家族', '重新開始練功時標題還原');
  n.observe(stopped('max_battles_reached', T0 + 1_300_000, { recentEvents: [{ tsMs: T0 + 700_000, type: 'started' }, { tsMs: T0 + 1_300_000, type: 'stopped', reason: 'max_battles_reached' }] }));
  assert(f.sent.length === 2, '第二個 session 同樣原因停機也通知（舊簽章做不到）');
  assert(f.sent[1].body.includes('已達設定的練功場數'), '新增的 max_battles_reached 有中文標籤');
}

suite('WL-B2 停機通知：不通知的情況');
{
  const visible = fakeDeps({ hidden: false, permission: 'granted' });
  const a = new WineStopNotifier(visible.deps);
  a.observe(status());
  const ra = a.observe(stopped('stalled', T0 + 1000));
  assert(!ra.notified && !ra.badged && visible.sent.length === 0 && visible.state.title === '童話家族', '分頁在前景：不通知、不改標題');

  const denied = fakeDeps({ hidden: true, permission: 'denied' });
  const b = new WineStopNotifier(denied.deps);
  b.observe(status());
  const rb = b.observe(stopped('stalled', T0 + 1000));
  assert(!rb.notified && rb.badged && denied.sent.length === 0, '沒授權：不送通知，但標題標記還是加（不需要權限）');

  const off = fakeDeps({ hidden: true, permission: 'granted', enabled: false });
  const c = new WineStopNotifier(off.deps);
  c.observe(status());
  assert(!c.observe(stopped('stalled', T0 + 1000)).notified, '使用者關掉背景通知：不送');

  const late = fakeDeps({ hidden: true, permission: 'granted' });
  const d = new WineStopNotifier(late.deps);
  d.observe(stopped('screen_frozen', T0 + 1000));
  assert(late.sent.length === 0, '連上橋接時看到的舊停機只當基準');

  const prov = fakeDeps({ hidden: true, permission: 'granted' });
  const e = new WineStopNotifier(prov.deps);
  e.observe(status());
  e.observe(status({ running: false, phase: 'stopped', stopReason: 'input_error', recentEvents: [{ tsMs: T0, type: 'started' }] }));
  e.observe(stopped('input_error', T0 + 5000));
  assert(prov.sent.length === 1, 'stopReason 先到、stopped 事件晚一拍到：只通知一次');
}

suite('WL-B2 停機原因都有中文');
{
  const bridgeReasons = [
    'max_battles_reached', 'time_limit', 'round_trip_limit', 'max_ticks', 'screen_frozen', 'capture_error', 'input_error',
    'low_hp_critical', 'low_mp_critical', 'battle_timeout', 'result_not_closed', 'command_not_accepted', 'stalled', 'unknown_scene',
    'unknown_map', 'unknown_position', 'wrong_map', 'unexpected_battle', 'unexpected_result', 'unknown_frame', 'invalid_time',
    'missing_result', 'defeat', 'unknown_outcome', 'bridge_error', 'schedule_clock', 'schedule_battles', 'user_clicked_stop', 'manual_stop',
    'user_stopped',
  ];
  const missing = bridgeReasons.filter(r => !WINE_STOP_REASON_LABELS[r] || formatWineStopReason(r) === r);
  assert(missing.length === 0, `橋接會回的停機原因都有中文標籤（缺：${missing.join(',') || '無'}）`);
  const body = stopNotificationBody('some_new_code', status());
  assert(body.includes('未歸類的停機原因') && body.includes('some_new_code'), '還沒有標籤的代碼：說明是未歸類，不直接丟英文');
  assert(stopKey(null) === null && stopKey(status()) === null, '沒停機沒有識別碼');
}

suite('WL-B2 F11 數字對照橋接 /status 樣本');
{
  // 形狀照 /status（demo 橋接的 30 分鐘 soak 取樣）：started 在最前面（橋接把它固定在 recentEvents 最前），中間是一堆 action，最後 stopped。
  const actions = Array.from({ length: 199 }, (_, i) => ({ tsMs: T0 + 1000 + i, type: 'action' }));
  const sessionMs = 30 * 60_000 + 12_000;
  const final = status({
    running: false, phase: 'stopped', stopReason: 'soak_end', encounters: 70, potionUses: 6, expGained: 840,
    recentEvents: [{ tsMs: T0, type: 'started' }, ...actions, { tsMs: T0 + sessionMs, type: 'stopped', reason: 'soak_end' }],
  });
  const s = trainingStats(final, T0 + 5 * HOUR);
  assert(Math.abs((s.hours ?? 0) - sessionMs / HOUR) < 1e-9, '時數 = started 到 stopped 的橋接時間');
  assert(s.battles === 70, '場數 = encounters');
  assert(s.potionUses === 6, '吃補 = potionUses');
  assert(s.expPerHour !== null && Math.abs(s.expPerHour - 840 / (sessionMs / HOUR)) < 1e-9, '每小時經驗 = expGained / 時數');
  assert(s.stopCount === 1 && s.stopReasons[0] === 'soak_end', '停機次數與原因來自 stopped 事件');
  assert(formatTrainingHours(s.hours) === '30 分鐘' && formatExpPerHour(s.expPerHour) === '1668.9', '畫面上的格式');

  const running = trainingStats(status({ encounters: 5, potionUses: 0, expGained: 60, recentEvents: [{ tsMs: T0, type: 'started' }, ...actions] }), T0 + 15 * 60_000);
  assert(running.hours === 0.25 && running.expPerHour === 240 && running.potionUses === 0 && running.stopCount === 0, '練功中：時數用現在時間；吃補 0 保留 0；沒停機');

  const noExp = trainingStats(status({ encounters: 5, expGained: null, potionUses: 2 }), T0 + HOUR);
  assert(noExp.expPerHour === null && formatExpPerHour(noExp.expPerHour) === '—', '橋接 expGained 為 null（實機 OCR 沒讀到）：每小時經驗留空，不補 0');

  const evicted = trainingStats(status({ recentEvents: actions }), T0 + HOUR);
  assert(evicted.hours === null, '橋接若讓 started 被擠出事件佇列，時數就是空值（橋接端已固定 started，這裡是舊行為的對照）');
}

suite('WL-B2 面板：不自動詢問權限，按「允許通知」才詢問');
{
  const win = new Window({ url: 'http://localhost:5173/family/' });
  const calls = { request: 0, created: [] as Array<{ title: string; body?: string }> };
  class FakeNotification {
    static permission: 'default' | 'granted' | 'denied' = 'default';
    static requestPermission(): Promise<'default' | 'granted' | 'denied'> {
      calls.request += 1;
      FakeNotification.permission = 'granted';
      return Promise.resolve('granted');
    }
    constructor(title: string, opts?: { body?: string }) { calls.created.push({ title, body: opts?.body }); }
  }
  Object.assign(globalThis, {
    window: win, document: win.document, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement,
    Element: win.Element, Node: win.Node, Event: win.Event, Notification: FakeNotification,
  });
  Object.assign(win, { Notification: FakeNotification });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const { createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { WineTrainingPanel } = await import('../src/panels/WineTrainingPanel');
  const { WineBridgeClient } = await import('../src/wine/wineBridgeClient');
  const root = createRoot(host as unknown as HTMLElement);
  root.render(createElement(WineTrainingPanel, { client: new WineBridgeClient(), active: true }));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert(calls.request === 0, '開啟面板不會自動詢問通知權限');
  const allow = host.querySelector('[data-testid="wine-notify-allow"]') as unknown as HTMLElement | null;
  assert(allow !== null && allow.textContent === '允許通知', '尚未允許時顯示「允許通知」按鈕');
  assert(host.querySelector('[data-testid="wine-notify-test"]') === null, '尚未允許時沒有測試按鈕');
  allow?.click();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert(calls.request === 1, '按下按鈕才詢問一次');
  const test = host.querySelector('[data-testid="wine-notify-test"]') as unknown as HTMLElement | null;
  assert(test !== null && host.querySelector('[data-testid="wine-notify-allow"]') === null, '允許後改顯示「測試通知」');
  assert(host.querySelector('[data-testid="wine-notify-state"]')?.textContent?.includes('已允許') === true, '狀態文字顯示已允許');
  test?.click();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert(calls.created.length === 1 && calls.created[0].title === STOP_NOTIFY_TITLE, '按「測試通知」才送出一則系統通知');
  root.unmount();

  // 預設依賴（真的走 Notification 與 document.hidden）：背景分頁停機會 new Notification，標題加記號。
  Object.defineProperty(win.document, 'hidden', { configurable: true, get: () => true });
  win.document.title = '童話家族';
  const real = new WineStopNotifier();
  real.observe(status());
  const out = real.observe(stopped('low_mp_critical', T0 + 1000));
  assert(out.notified && calls.created.length === 2 && calls.created[1].body?.includes('MP 低於停機門檻') === true, '預設依賴：背景停機走 Notification，內文中文原因');
  assert(win.document.title.startsWith(STOP_BADGE_PREFIX), '預設依賴：document.title 加記號');
}

done();
