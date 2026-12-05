// F26：帶寵、戰後照顧、戰鬥模式、特殊怪例外、抓寵與四方向預設。怪物編號是測試假值。
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  DEFAULT_WINE_CONFIG,
  PATROL_PRESETS,
  WineBridgeClient,
  formatWineEventLine,
  formatWineStopReason,
  loadSavedWineBridgeSettings,
  saveWineBridgeSettings,
  type WineBgConfig,
} from '../src/wine/wineBridgeClient';
import {
  BATTLE_DEFAULTS, CAPTURE_DEFAULTS, COMBAT_DEFAULTS, PET_DEFAULTS,
  captureMissing, combatProblem, combatStatusLines,
} from '../src/wine/combatSettings';
import { MAINTENANCE_DEFAULTS } from '../src/wine/maintenanceSettings';
import { WINE_QUICK_KEYS } from '../src/wine/quickKeys';
import { WineTrainingPanel } from '../src/panels/WineTrainingPanel';
import { assert, done, suite } from './helpers';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
class FakeSocket { readyState = 1; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() { this.readyState = 3; } }

const OLD: WineBgConfig = { ...DEFAULT_WINE_CONFIG, ...MAINTENANCE_DEFAULTS };
const NEW: WineBgConfig = { ...OLD, ...COMBAT_DEFAULTS };
const NO_CAPTURE = { supported: ['attack', 'first_defend', 'buff_every', 'skill_train'] };
const MODES = { supported: [...NO_CAPTURE.supported, 'capture'], captureElse: ['attack', 'flee'] };
const full: WineBgConfig = {
  ...NEW, petCommand: 'defend', petHealKey: 'F9', petHealAtPct: 50, prayKey: 'F10', battleMode: 'capture',
  monsterRules: [{ group: 1, number: 2, action: 'flee' }], captureTargets: [{ group: 3, number: 4 }],
  sealHotkey: 'F11', captureAtHp: 100, captureMaxAttempts: 5,
};

async function connected(config: WineBgConfig, extra: Record<string, unknown> = {}) {
  const posts: Array<Record<string, unknown>> = [];
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({
        ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 80, mpPct: 70, roundTrips: 0,
        encounters: 0, turns: 0, ticks: 0, actionsSent: 0, lastAction: null, stopReason: null, config,
        quickKeys: [...WINE_QUICK_KEYS], recentEvents: [], ...extra,
      }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  });
  await client.connect();
  client.stopStatusPoll();
  return { client, posts };
}
const sent = (body: Record<string, unknown>, defaults: object) => Object.keys(defaults).filter(k => k in body);

suite('F26 能力偵測與送出');
{
  const modern = await connected(NEW, { battleModes: MODES });
  await modern.client.start(full);
  const b = modern.posts[0];
  assert(b.petCommand === 'defend' && b.petHealKey === 'F9' && b.battleMode === 'capture' && b.sealHotkey === 'F11', '新橋接送出');
  assert(JSON.stringify(b.captureTargets) === '[{"group":3,"number":4}]' && JSON.stringify(b.monsterRules) === '[{"group":1,"number":2,"action":"flee"}]', '編號清單');

  const old = await connected(OLD);
  await old.client.start(full);
  await old.client.updateConfig(full);
  assert(old.posts.every(p => sent(p, COMBAT_DEFAULTS).length === 0 && p.hotkey === 'F7'), '舊橋接不送新欄位');

  const noCapture = await connected(NEW, { battleModes: NO_CAPTURE });
  await noCapture.client.start(full);
  const n = noCapture.posts[0];
  assert(sent(n, CAPTURE_DEFAULTS).length === 0 && !('battleMode' in n) && 'monsterRules' in n && 'petCommand' in n, '沒有抓寵能力');

  const petOnly = await connected(NEW);
  await petOnly.client.start(full);
  assert(sent(petOnly.posts[0], PET_DEFAULTS).length > 0 && sent(petOnly.posts[0], BATTLE_DEFAULTS).length === 0, '寵物與戰鬥模式分開偵測');
}

suite('F26 保存、驗證與文字');
{
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const base = loadSavedWineBridgeSettings(storage).settings;
  saveWineBridgeSettings(storage, { ...base, config: { ...full, detoxKey: 'F2' as never } });
  const back = loadSavedWineBridgeSettings(storage).settings.config!;
  assert(back.captureTargets?.[0].number === 4 && back.monsterRules?.[0].action === 'flee' && back.prayKey === 'F10' && back.detoxKey === null, '本機保存');
  saveWineBridgeSettings(storage, { ...base, config: DEFAULT_WINE_CONFIG });
  assert(!('battleMode' in loadSavedWineBridgeSettings(storage).settings.config!), '沒設過的不補預設');

  const status = { config: NEW, battleModes: MODES };
  assert(combatProblem(NEW, status) === null, '預設可套用');
  assert(combatProblem({ prayAtMpPct: 30, prayUntilMpPct: 30 }, status)!.includes('祈禱'), '祈禱上下限');
  assert(combatProblem({ upkeepRetryLimit: 0 }, status) !== null && combatProblem({ upkeepRetryLimit: 0 }, { config: OLD }) === null, '範圍只查支援的橋接');
  assert(captureMissing({}, status).length === 4 && captureMissing(full, status).length === 0, '抓寵缺項');
  assert(['rebeast_failed', 'pray_timeout', 'capture_max_attempts', 'capture_no_flee'].every(r => /[一-龥]/.test(formatWineStopReason(r))), '停機原因中文');
  assert(formatWineEventLine({ tsMs: 0, type: 'action', action: { kind: 'confirm', action: 'seal', hotkey: 'F11' } }).includes('丟封印石：熱鍵 F11'), '封印事件');
  assert(formatWineEventLine({ tsMs: 0, type: 'action', action: { kind: 'detox', hotkey: 'F9' } }).includes('解毒'), '解毒事件');
  const lines = combatStatusLines({
    battleMode: { mode: 'capture', round: 2, effective: 'defend', inert: null },
    pet: { command: 'defend', target: 'same', steps: 1 },
    maintenance: { upkeep: { active: 'pray', presses: { pray: 2 }, readable: { satiety: false } } },
    capture: { petCapture: { step: 'seal', target: 'enemy:1', attempts: 1, maxAttempts: 5 } },
  });
  assert(lines.length === 4 && lines[3].includes('1／5') && lines[2].includes('祈禱'), '狀態列');
}

suite('F26 四方向預設');
assert(PATROL_PRESETS.map(p => p.label).join('') === '↗↙↖↘←→↑↓', '四個方向');
assert(PATROL_PRESETS.every(p => [p.a, p.b].every(([x, y]) => x >= 0 && x <= 800 && y >= 0 && y <= 600)), '在畫面內');

suite('F26 面板');
async function render(config: WineBgConfig, extra: Record<string, unknown> = {}) {
  const { client, posts } = await connected(config, extra);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(<WineTrainingPanel client={client} active={false} />); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const click = async (id: string) => { await act(async () => { q(id)!.click(); }); };
  const unmount = async () => { await act(async () => root.unmount()); host.remove(); };
  return { q, click, posts, unmount };
}
{
  const old = await render(OLD);
  assert(['wine-pet-unsupported', 'wine-extra-unsupported', 'wine-upkeep-unsupported', 'wine-capture-unsupported'].every(id => !!old.q(id)), '舊橋接顯示尚未支援');
  assert(!old.q('wine-c-battleMode') && !old.q('wine-c-petCommand') && !old.q('wine-c-sealHotkey'), '舊橋接沒有新表單');
  await old.unmount();

  const ui = await render({ ...NEW, battleMode: 'capture' }, { battleModes: MODES, battleMode: { mode: 'attack', enemiesSeen: [{ group: 7, number: 8 }] } });
  assert((ui.q('wine-c-sealHotkey') as unknown as HTMLSelectElement).value === '' && (ui.q('wine-c-detoxKey') as unknown as HTMLSelectElement).value === '', '熱鍵預設未選');
  assert(!!ui.q('wine-capture-missing') && !!ui.q('wine-combat-status'), '缺項提醒與狀態');
  await ui.click('wine-preset-vertical');
  const seen = [...ui.q('wine-capture-targets')!.querySelectorAll('button')].find(b => b.textContent!.includes('7・8')) as HTMLButtonElement;
  await act(async () => { seen.click(); });
  assert(ui.q('wine-capture-targets-row-0')!.textContent!.includes('編號 8'), '加入最近遇到的目標');
  await ui.click('wine-apply-config');
  const body = ui.posts[0];
  assert(JSON.stringify(body.patrolA) === '[400,160]' && JSON.stringify(body.captureTargets) === '[{"group":7,"number":8}]', '套用送出');
  await ui.unmount();
}
done();
process.exit(0);
