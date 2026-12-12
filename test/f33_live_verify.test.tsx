import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { WineLiveVerify } from '../src/panels/WineLiveVerify';
import { WineOfficialCollect } from '../src/panels/WineOfficialCollect';
import { describeExpPerHour } from '../src/wine/officialCollect';
import { DEFAULT_WINE_CONFIG, WineBridgeClient } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
class FakeSocket { readyState = 1; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() {} }

// 全是假資料：關卡名稱、原因、場次都不是遊戲內容。
const gate = (id: string, extra: Record<string, unknown> = {}) => ({
  id, label: `假關卡 ${id}`, sendsInput: false, needsConfirm: false, manualPart: null, state: 'pending', partial: false, reason: null, ...extra,
});
const GATES = () => [gate('l0'), gate('g1', { manualPart: '假的人工步驟', state: 'passed' }), gate('g2', { sendsInput: true, needsConfirm: true })];

interface Opts { verify?: boolean; collect?: boolean; autopilot?: boolean; proxy?: boolean; training?: boolean }

async function setup(Panel: typeof WineLiveVerify, o: Opts = {}) {
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  let verify: any = { state: 'running', running: true, current: 'g2', gates: GATES().map(g => (g.id === 'g2' ? { ...g, state: 'running' } : g)), markdown: null, overall: null };
  const oc: any = { enabled: true, state: 'recording', session: 'session-fake-1', counts: { quest: 2, battle: 3, shop: null }, unavailable: { shop: '假原因' }, synthetic: false, error: null };
  const summary = (synthetic: boolean) => ({ synthetic, elapsedS: 1800, counts: { quest: 1 }, rewards: { expSum: 10, expUnknown: 0 }, conflicts: [{}], conflictCheck: '假比對' });
  const sessions: any[] = [
    { session: 'session-fake-1', active: true, summary: null, approval: null },
    { session: 'session-fake-2', active: false, summary: summary(false), approval: null },
    { session: 'session-fake-3', active: false, summary: summary(true), approval: null },
  ];
  const autopilotState: any = { mode: 'on', agentAlive: true, state: 'running', detail: '假的一行狀態', gates: { g1: 'done', g2: 'pending', g3: 'failed', g4: 'waiting_fix' } };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      const method = init?.method ?? 'GET';
      const body = method === 'POST' ? JSON.parse(String(init?.body)) : undefined;
      if (path === '/status') {
        return json({
          ok: true, connected: true, running: o.training === true, phase: 'idle', scene: 'map', config: DEFAULT_WINE_CONFIG, recentEvents: [],
          input: { proxyConnected: o.proxy !== false }, ...(o.collect === false ? {} : { officialCollect: oc }),
        });
      }
      calls.push({ method, path, body });
      if (path.startsWith('/live_verify')) {
        if (o.verify === false) return json({ ok: false, error: 'not found' }, 404);
        if (path === '/live_verify/stop') {
          verify = {
            ...verify, state: 'stopped', running: false, overall: 'stopped', evidenceName: 'verify-fake', markdown: '### 假報告 0x12ab\n- 假關卡\n',
            gates: verify.gates.map((g: any) => (g.state === 'running' ? { ...g, state: 'skipped', partial: g.id === 'g1', reason: '假的一行結果' } : g)),
          };
        }
        return json({ ok: true, ...verify });
      }
      if (path === '/autopilot') {
        if (o.autopilot === false) return json({ ok: false, error: 'not found' }, 404);
        if (method === 'POST') autopilotState.mode = body.mode;
        return json({ ok: true, ...autopilotState });
      }
      if (path === '/official_collect') {
        if (method === 'POST') return json({ ok: false, error: 'unexpected' }, 400);
        return json({ ok: true, ...oc, sessions });
      }
      return json({ ok: false, error: 'not found' }, 404);
    }) as typeof fetch,
  });
  await client.connect('http://127.0.0.1:4999');
  client.stopStatusPoll();
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host as never);
  const draw = (connected = true) => root.render(<Panel client={client} snap={client.getSnapshot()} connected={connected} />);
  client.subscribe(() => draw());
  const tick = () => new Promise(r => setTimeout(r, 15));
  await act(async () => { draw(); await tick(); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as any;
  const click = async (id: string) => { await act(async () => { q(id).click(); await tick(); }); };
  return {
    calls, q, click, host, text: () => host.textContent ?? '', posts: () => calls.filter(c => c.method === 'POST'),
    offline: async () => { await act(async () => { draw(false); await tick(); }); },
    unmount: async () => { await act(async () => root.unmount()); },
  };
}

suite('F34 舊橋接');
{
  const t = await setup(WineLiveVerify, { verify: false, autopilot: false });
  assert(t.text().includes('橋接尚未支援') && !t.q('live-verify-stop'), '驗收：只顯示尚未支援');
  assert(t.calls.filter(c => c.path === '/live_verify/status').length === 1, '驗收端點只問一次');
  await t.unmount();
  const c = await setup(WineOfficialCollect, { collect: false });
  assert(c.text().includes('橋接尚未支援') && c.calls.length === 0, '收集：尚未支援且沒有任何新呼叫');
  await c.unmount();
  const noAp = await setup(WineLiveVerify, { autopilot: false });
  assert(!noAp.q('autopilot-summary') && !!noAp.q('live-verify-stop') && noAp.calls.filter(x => x.path === '/autopilot').length === 1, '沒有 /autopilot 的橋接：只問一次，其餘照常顯示');
  await noAp.unmount();
}

suite('F34 面板唯讀：沒有開始、核准、複製鈕，只有一個停止鈕');
{
  const t = await setup(WineLiveVerify);
  const buttons = [...t.host.querySelectorAll('button')].map((b: any) => b.getAttribute('data-testid'));
  assert(buttons.filter((id: string) => !id.startsWith('autopilot-mode-')).join() === 'live-verify-stop', `除了開關只剩停止鈕，實際：${buttons.join()}`);
  assert(!t.q('live-verify-all') && !t.q('live-verify-start-g1') && !t.q('live-verify-copy') && !t.text().includes('開始'), '沒有開始與複製');
  assert(t.posts().length === 0, '預設不送任何指令');
  await t.unmount();
  const c = await setup(WineOfficialCollect);
  const cb = [...c.host.querySelectorAll('button, input')];
  assert(cb.length === 0, `收集區沒有任何按鈕或開關，實際 ${cb.length}`);
  assert(c.calls.every(x => x.method === 'GET'), '收集區只讀');
  await c.unmount();
}

suite('F34 進度顯示：目前關卡、每關結果、下次登入重跑');
{
  const t = await setup(WineLiveVerify);
  assert(t.text().includes('進行中') && t.text().includes('目前關卡：假關卡 g2'), '目前關卡');
  assert(t.q('live-verify-gate-g1').textContent.includes('通過') && t.q('live-verify-gate-g2').textContent.includes('執行中'), '每關結果');
  assert(t.text().includes('無法全自動通過，仍需人工：假的人工步驟') && !t.q('live-verify-gate-g2').textContent.includes('無法全自動通過'), '照橋接回應標示人工部分');
  assert(t.q('autopilot-rerun').textContent === '下次登入會重跑：假關卡 g2、g3', `重跑清單（pending 與 failed），實際：${t.q('autopilot-rerun').textContent}`);
  assert(t.q('autopilot-waiting-fix').textContent.includes('假關卡 g4') === false && t.q('autopilot-waiting-fix').textContent.includes('g4'), '等修正的另列、不算重跑');
  assert(t.q('autopilot-gate-g1').textContent.includes('已通過') && t.q('autopilot-gate-g3').textContent.includes('失敗'), '佇列狀態');
  assert(t.text().includes('自動驗收：開啟') && t.text().includes('假的一行狀態'), 'autopilot 開關與狀態');
  await t.unmount();
  const c = await setup(WineOfficialCollect);
  assert(c.text().includes('狀態：收集中') && c.text().includes('任務對話：2 筆') && c.text().includes('商店：不可用') && c.text().includes('商店：假原因'), '收集：狀態、筆數、沒收集的原因');
  assert(c.q('official-collect-session-session-fake-2').textContent.includes('已結束') && c.text().includes('每小時經驗：20') && c.text().includes('衝突 1 項'), '各場摘要（自動載入，不用按鈕）');
  assert(c.q('official-collect-session-session-fake-1').textContent.includes('收集中'), '收集中的場次');
  assert(!c.text().includes('核准') || c.text().includes('不用在這裡核准'), '不再有核准');
  await c.unmount();
}

suite('F34 停止與開關');
{
  const t = await setup(WineLiveVerify, { proxy: false, training: true });
  assert(!t.q('live-verify-stop').disabled, '遊戲沒連上、練功中也能按停止');
  await t.click('live-verify-stop');
  assert(same(t.posts()[0], { method: 'POST', path: '/live_verify/stop', body: {} }), '停止走 /live_verify/stop');
  assert(t.text().includes('本輪結果：已停止') && t.text().includes('假的一行結果'), '停止後顯示結果');
  await t.click('autopilot-mode-paused');
  assert(same(t.posts()[1], { method: 'POST', path: '/autopilot', body: { mode: 'paused' } }) && t.text().includes('自動驗收：暫停'), '開關暫停');
  assert(t.q('autopilot-mode-paused').getAttribute('aria-pressed') === 'true', '目前模式標示');
  await t.offline();
  assert(t.q('live-verify-stop').disabled && t.text().includes('實機驗收進度'), '橋接沒連上：停止停用');
  await t.unmount();
}

suite('F33 每小時經驗不補推估');
assert(describeExpPerHour({ elapsedS: 3600, rewards: { expSum: 5, expUnknown: 1 } }).includes('—'), '有讀不到的場次就不換算');
assert(describeExpPerHour({ elapsedS: 3600, rewards: null }).includes('—'), '沒有資料');

done();
