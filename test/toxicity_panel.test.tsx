import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WineAcceptance } from '../src/panels/WineAcceptance';
import type { WineAcceptanceStatus } from '../src/wine/acceptance';
import { completeToxicityItems, toxicityPlanLines } from '../src/wine/toxicity';
import { DEFAULT_WINE_CONFIG, WineBridgeClient, type WineBridgeSnapshot, type WineBridgeStatus } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

const OFF = { toxicityObserve: false, toxicityUseItems: false, toxicityItems: [], toxicityDecayS: 600 };
const ON = { ...OFF, toxicityObserve: true };
const USE = { ...ON, toxicityUseItems: true, toxicityItems: [{ key: 'F5', kind: 'potion', count: 2 }, { key: 'F9', kind: 'detox', count: 1 }] };

const status = (tox: object, acceptance: WineAcceptanceStatus = { state: 'idle', running: false, steps: [] }) => ({
  ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 100, mpPct: 100, position: null, roundTrips: 0, encounters: 0, turns: 0, ticks: 1,
  actionsSent: 0, lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG, ...tox }, recentEvents: [], acceptance,
} as unknown as WineBridgeStatus);
const snap = (st: WineBridgeStatus): WineBridgeSnapshot => ({ connState: 'CONNECTED', baseUrl: 'http://127.0.0.1:4182', status: st, windows: [], events: [], error: null, lastUpdatedAt: 1 });
const html = (st: WineBridgeStatus, confirming = false) =>
  renderToStaticMarkup(<WineAcceptance client={new WineBridgeClient()} snap={snap(st)} connected running={false} initialConfirming={confirming} />);
const checked = (h: string, id: string) => new RegExp(`<input[^>]*data-testid="${id}"[^>]*checked=""`).test(h);

suite('藥性觀測：兩個開關');
{
  const off = html(status(OFF), true);
  assert(off.includes('wine-toxicity-observe') && !checked(off, 'wine-toxicity-observe'), '觀測預設關閉');
  assert(!off.includes('wine-toxicity-use') && !off.includes('wine-acceptance-toxicity-plan'), '觀測關閉時沒有消耗開關與提示');
  const on = html(status(ON), true);
  assert(on.includes('wine-toxicity-use') && !checked(on, 'wine-toxicity-use') && !on.includes('wine-toxicity-items'), '消耗道具是第二個開關，預設關閉');
  assert(on.includes('不會消耗任何道具') && on.includes('最多約 10 分鐘'), '開始前說明不消耗與消退時間');
  const empty = html(status({ ...ON, toxicityUseItems: true }));
  assert(empty.includes('wine-toxicity-key-0') && /<option value="" selected="">未選/.test(empty) && empty.includes('>F12</option>') && !empty.includes('>F4</option>'), '按鍵預設未選，只有 F5–F12');
  const use = html(status(USE), true);
  assert(use.includes('wine-acceptance-toxicity-plan') && use.includes('最多會消耗 3 個道具') && use.includes('F5 藥品 × 2') && use.includes('F9 解毒劑 × 1'), '開始前列出消耗數量');
  assert(toxicityPlanLines({ ...USE, toxicityUseItems: false })[0].includes('不會消耗'), '第二個開關關著就不消耗');
  assert(toxicityPlanLines({ ...USE, toxicityObserve: false }).length === 0, '觀測關著沒有任何步驟');
  assert(completeToxicityItems([{ key: '', kind: 'potion', count: 3 }, { key: 'F6', kind: '', count: 1 }]).length === 0, '沒選完整的列不送');
}

suite('藥性觀測：舊橋接與進度');
{
  const old = html(status({}), true);
  assert(old.includes('橋接尚未支援') && !old.includes('wine-toxicity-observe') && !old.includes('wine-acceptance-toxicity-plan'), '舊橋接：只顯示尚未支援');
  const run = html(status(USE, {
    state: 'running', running: true, toxicity: { plan: '最多使用 3 個道具（F5×2、F9×1）', plannedUses: 3, used: 1 },
    steps: [{ id: 'toxicity', label: '藥性觀測', state: 'running', progress: { text: 'F5 藥性 3 → 6' } }],
  }));
  assert(run.includes('藥性觀測：進行中') && run.includes('F5 藥性 3 → 6') && run.includes('已使用 1 個'), '進度與結果步驟');
  assert(/<input[^>]*data-testid="wine-toxicity-observe"[^>]*disabled=""/.test(run), '驗收進行中不能改設定');
}

suite('藥性觀測：送出欄位');
{
  const bodies: Array<{ url: string; body: string }> = [];
  let current: object = {};
  const fetchFn: typeof fetch = async (input, init) => {
    if (init?.method === 'POST') bodies.push({ url: String(input), body: String(init.body) });
    return new Response(JSON.stringify(status(current)), { status: 200 });
  };
  class Sock { onopen = null; onmessage = null; onclose = null; onerror = null; close() {} }
  for (const [tox, supported] of [[{}, false], [OFF, true]] as const) {
    current = tox;
    bodies.length = 0;
    const c = new WineBridgeClient({ fetchFn, webSocketCtor: Sock as never });
    await c.connect('http://127.0.0.1:4182');
    const refused = await c.setToxicityConfig({ toxicityObserve: true }).then(() => false, () => true);
    await c.updateConfig({ maxMinutes: 5 });
    await c.start({ maxMinutes: 5 });
    const mine = bodies.filter(b => b.body.includes('toxicity'));
    if (supported) assert(!refused && mine.length === 1 && mine[0].body === '{"toxicityObserve":true}', '新橋接：只有藥性開關自己送欄位');
    else assert(refused && mine.length === 0, '舊橋接：不送任何新欄位');
    c.disconnect();
  }
}

done();
