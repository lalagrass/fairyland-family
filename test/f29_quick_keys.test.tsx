// 快捷列只有 F5–F12；補血／補魔鍵沒有預設；舊設定的 F1–F4 載入成未選；舊橋接相容。
import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  DEFAULT_WINE_CONFIG,
  WINE_SETTINGS_STORAGE_KEY,
  WineBridgeClient,
  loadSavedWineBridgeSettings,
  type WineBgConfig,
} from '../src/wine/wineBridgeClient';
import { MAINTENANCE_DEFAULTS } from '../src/wine/maintenanceSettings';
import { QUICK_KEY_HINT, WINE_QUICK_KEYS, mapHealWithheld } from '../src/wine/quickKeys';
import { GatherLoopRunner } from '../src/wine/gatherLoop';
import { WineTrainingPanel } from '../src/panels/WineTrainingPanel';
import { assert, done, suite } from './helpers';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
class FakeSocket { readyState = 1; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() { this.readyState = 3; } }

const FULL: WineBgConfig = { ...DEFAULT_WINE_CONFIG, ...MAINTENANCE_DEFAULTS };
const NEW_BRIDGE = { quickKeys: [...WINE_QUICK_KEYS] };

async function connected(config: object, extra: Record<string, unknown> = {}) {
  const posts: Array<Record<string, unknown>> = [];
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({
        ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 80, mpPct: 70, roundTrips: 0,
        encounters: 0, turns: 0, ticks: 0, actionsSent: 0, lastAction: null, stopReason: null, config, recentEvents: [], ...extra,
      }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  });
  await client.connect();
  client.stopStatusPoll();
  return { client, posts };
}

suite('F29 預設與舊設定');
{
  assert(DEFAULT_WINE_CONFIG.mapHealHpKey === null && DEFAULT_WINE_CONFIG.mapHealMpKey === null && DEFAULT_WINE_CONFIG.healHotkey === null, '補血／補魔鍵沒有預設');
  assert(DEFAULT_WINE_CONFIG.hotkey === 'F7' && DEFAULT_WINE_CONFIG.healAtPct === 40, '招式鍵與補血線不變');
  assert(WINE_QUICK_KEYS.join() === 'F5,F6,F7,F8,F9,F10,F11,F12', '只有 F5–F12');
  const saved = { ...FULL, healHotkey: 'F3', mapHealHpKey: 'F1', mapHealMpKey: 'F12', foodKey: 'F2', restKey: 'F9', summonKey: 'F4', hotkey: 'F8' };
  const store = new Map([[WINE_SETTINGS_STORAGE_KEY, JSON.stringify({ baseUrl: 'http://127.0.0.1:4190', config: saved })]]);
  const c = loadSavedWineBridgeSettings({ getItem: k => store.get(k) ?? null, setItem: () => {} }).settings.config!;
  assert(c.healHotkey === null && c.mapHealHpKey === null && c.foodKey === null && c.summonKey === null, 'F1–F4 載入成未選');
  assert(c.mapHealMpKey === 'F12' && c.restKey === 'F9' && c.hotkey === 'F8' && c.healAtPct === 40, '其他設定保留');
}

suite('F29 送出：新橋接與舊橋接');
{
  const modern = await connected(FULL, NEW_BRIDGE);
  await modern.client.start({ ...FULL, mapHealMpKey: 'F10' });
  const b = modern.posts[0];
  assert(b.mapHealHpKey === null && b.mapHealMpKey === 'F10' && b.mapHealHpPct === 40, '新橋接：未選送 null，百分比不變');
  assert(!mapHealWithheld(FULL, NEW_BRIDGE), '新橋接不需保留');

  const oldConfig = { ...FULL, mapHealHpKey: 'F1', mapHealMpKey: 'F2', mapHealMpPct: 30 };
  const old = await connected(oldConfig);
  await old.client.start({ ...FULL, mapHealHpKey: null, mapHealMpKey: 'F9', mapHealMpPct: 30, foodKey: 'F10', foodIntervalMs: 60_000, healHotkey: null });
  const o = old.posts[0];
  assert(!('mapHealHpKey' in o) && o.mapHealHpPct === 0 && !('mapHealMpKey' in o) && o.mapHealMpPct === 0, '舊橋接沒有可用鍵就不讓它送鍵');
  assert(o.foodKey === null && o.foodIntervalMs === 0 && o.healAtPct === 40, '舊橋接不收 F9–F12');
  await old.client.start();
  assert(old.posts[1].mapHealHpPct === 0 && old.posts[1].mapHealMpPct === 0, '不帶設定的開始也不沿用舊橋接的 F1／F2');
  assert(mapHealWithheld(FULL, { config: oldConfig }), '面板保留本機補血線');

  const chosen = await connected(oldConfig);
  await chosen.client.start({ ...FULL, mapHealHpKey: 'F5' });
  assert(chosen.posts[0].mapHealHpKey === 'F5' && chosen.posts[0].mapHealHpPct === 40, '舊橋接照送 F5–F8');
}

suite('F29 面板');
async function render(config: WineBgConfig, extra: Record<string, unknown>) {
  const { client } = await connected(config, extra);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => { root.render(<WineTrainingPanel client={client} active={false} gatherRunner={new GatherLoopRunner({} as never)} />); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLSelectElement | null;
  return { q, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}
const options = (el: HTMLSelectElement | null) => [...el!.querySelectorAll('option')].map(o => o.textContent).join();
{
  const all = ['未選', ...WINE_QUICK_KEYS].join();
  const p = await render(FULL, NEW_BRIDGE);
  for (const id of ['wine-map-heal-hp-key', 'wine-map-heal-mp-key', 'wine-heal-hotkey']) {
    assert(options(p.q(id)) === all && p.q(id)!.value === '', `${id}：F5–F12，預設未選`);
  }
  assert(p.q('wine-hotkey')!.value === 'F7' && !options(p.q('wine-hotkey')).includes('F1,'), '招式鍵預設 F7');
  assert(p.q('wine-quick-key-hint')!.textContent === QUICK_KEY_HINT, '補血線開著沒選鍵要提示');
  await p.unmount();

  const ready = await render({ ...FULL, mapHealHpKey: 'F5', healHotkey: 'F5' }, NEW_BRIDGE);
  assert(!ready.q('wine-quick-key-hint'), '選好鍵就不提示');
  await ready.unmount();

  const off = await render({ ...FULL, healAtPct: 0, mapHealHpPct: 0 }, NEW_BRIDGE);
  assert(!off.q('wine-quick-key-hint'), '沒開補血線不提示');
  await off.unmount();

  const old = await render({ ...FULL, mapHealHpKey: 'F1' as never }, {});
  assert(options(old.q('wine-map-heal-hp-key')) === '未選,F5,F6,F7,F8' && old.q('wine-map-heal-hp-key')!.value === '', '舊橋接只列 F5–F8，F1 顯示未選');
  await old.unmount();
}
done();
process.exit(0);
