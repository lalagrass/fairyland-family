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
const GATES = () => [gate('l0'), gate('g1', { manualPart: '假的人工步驟' }), gate('g2', { sendsInput: true, needsConfirm: true })];

interface Opts { verify?: boolean; collect?: boolean; proxy?: boolean; training?: boolean; startError?: string }

async function setup(Panel: typeof WineLiveVerify, o: Opts = {}) {
  const calls: Array<{ method: string; path: string; body?: any }> = [];
  let verify: any = { state: 'idle', running: false, gates: GATES(), markdown: null, overall: null };
  const oc: any = { enabled: true, state: 'recording', session: 'session-fake-1', counts: { quest: 2, battle: 3, shop: null }, unavailable: { shop: '假原因' }, synthetic: false, error: null };
  const summary = (synthetic: boolean) => ({ synthetic, elapsedS: 1800, counts: { quest: 1 }, rewards: { expSum: 10, expUnknown: 0 }, conflicts: [{}], conflictCheck: '假比對' });
  const sessions: any[] = [
    { session: 'session-fake-1', active: true, summary: null, approval: null },
    { session: 'session-fake-2', active: false, summary: summary(false), approval: null },
    { session: 'session-fake-3', active: false, summary: summary(true), approval: null },
  ];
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
        if (path === '/live_verify/start') {
          if (o.startError) return json({ ok: false, error: o.startError }, 409);
          verify = { ...verify, state: 'running', running: true, gates: verify.gates.map((g: any) => (body.gates.includes(g.id) ? { ...g, state: 'running' } : g)) };
        }
        if (path === '/live_verify/stop') {
          verify = {
            ...verify, state: 'stopped', running: false, overall: 'stopped', evidenceName: 'verify-fake', markdown: '### 假報告 0x12ab\n- 假關卡\n',
            gates: verify.gates.map((g: any) => (g.state === 'running' ? { ...g, state: 'skipped', partial: g.id === 'g1', reason: '假的一行結果' } : g)),
          };
        }
        return json({ ok: true, ...verify });
      }
      if (path === '/official_collect/review') {
        sessions.find(s => s.session === body.session).approval = { approved: body.approved };
        return json({ ok: true, approval: body });
      }
      if (path === '/official_collect') {
        if (method === 'POST') { oc.enabled = body.enabled; oc.state = body.enabled ? 'recording' : 'off'; return json({ ok: true, ...oc }); }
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
    calls, q, click, text: () => host.textContent ?? '', posts: () => calls.filter(c => c.method === 'POST'),
    offline: async () => { await act(async () => { draw(false); await tick(); }); },
    unmount: async () => { await act(async () => root.unmount()); },
  };
}

suite('F33 舊橋接');
{
  const t = await setup(WineLiveVerify, { verify: false });
  assert(t.text().includes('橋接尚未支援') && !t.q('live-verify-all') && !t.q('live-verify-stop'), '驗收：只顯示尚未支援');
  assert(same(t.calls, [{ method: 'GET', path: '/live_verify/status' }]), '只問一次唯讀端點');
  await t.unmount();
  const c = await setup(WineOfficialCollect, { collect: false });
  assert(c.text().includes('橋接尚未支援') && !c.q('official-collect-toggle') && c.calls.length === 0, '收集：尚未支援且沒有任何新呼叫');
  await c.unmount();
}

suite('F33 停用原因');
{
  const t = await setup(WineLiveVerify, { proxy: false });
  assert(t.q('live-verify-all').disabled && t.q('live-verify-start-g2').disabled && t.text().includes('遊戲未連線'), '遊戲沒連上：會操作角色的停用並說明');
  assert(!t.q('live-verify-start-g1').disabled && !t.q('live-verify-stop').disabled, '唯讀關卡與停止仍可按');
  await t.offline();
  assert(t.q('live-verify-all').disabled && t.q('live-verify-stop').disabled && t.text().includes('尚未連上本機橋接'), '橋接沒連上：全部停用');
  await t.unmount();
  const busy = await setup(WineLiveVerify, { training: true });
  assert(busy.q('live-verify-start-g1').disabled && busy.text().includes('背景練功進行中'), '練功中停用');
  await busy.unmount();
  const err = await setup(WineLiveVerify, { startError: 'already_running' });
  await err.click('live-verify-start-g1');
  assert(err.text().includes('啟動失敗') && err.text().includes('橋接正在做別的事'), '409 顯示中文原因');
  await err.unmount();
}

suite('F33 依序全部跑、停止、結果與報告');
{
  const t = await setup(WineLiveVerify);
  assert(t.posts().length === 0 && !t.q('live-verify-copy'), '預設不送任何指令');
  assert(t.text().includes('無法全自動通過，仍需人工：假的人工步驟'), '照橋接回應標示無法全自動通過');
  assert(!t.q('live-verify-gate-g2').textContent.includes('無法全自動通過'), '沒有 manualPart 的不標');
  await t.click('live-verify-all');
  assert(same(t.posts()[0].body, { gates: ['g1', 'g2'], confirmLive: true }), '照橋接順序送九關清單（不含前置階段）');
  assert(t.q('live-verify-all').disabled && t.q('live-verify-start-g1').disabled && !t.q('live-verify-stop').disabled, '執行中只剩停止');
  await t.click('live-verify-stop');
  assert(t.posts()[1].path === '/live_verify/stop', '全域停止');
  assert(t.text().includes('本輪結果：已停止') && t.text().includes('部分通過') && t.text().includes('略過') && t.text().includes('假的一行結果'), '狀態與一行結果');
  let copied = '';
  Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { writeText: async (s: string) => { copied = s; } } });
  await t.click('live-verify-copy');
  assert(copied.startsWith('### 假報告') && !copied.includes('0x12ab') && t.text().includes('已複製'), '複製 Markdown（位址再遮一次）');
  await t.click('live-verify-start-l0');
  assert(same(t.posts()[2].body.gates, ['l0']), '單關開始');
  await t.unmount();
}

suite('F33 官方資料收集');
{
  const t = await setup(WineOfficialCollect);
  assert(t.calls.length === 0, '打開待審清單前不呼叫');
  assert(t.q('official-collect-toggle').checked && t.text().includes('狀態：收集中') && t.text().includes('任務對話：2 筆') && t.text().includes('商店：不可用') && t.text().includes('商店：假原因'), '開關、筆數、沒收集的原因');
  await t.click('official-collect-toggle');
  assert(same(t.posts()[0], { method: 'POST', path: '/official_collect', body: { enabled: false } }) && t.text().includes('狀態：已關閉'), '關閉');
  await t.click('official-collect-review');
  assert(t.text().includes('待審 2 場') && t.text().includes('每小時經驗：20') && t.text().includes('衝突 1 項'), '待審摘要');
  assert(!t.q('official-collect-approve-session-fake-1') && t.q('official-collect-approve-session-fake-3').disabled, '收集中不能審、示範資料不能核准');
  assert(t.posts().length === 1, '沒按就不核准');
  await t.click('official-collect-approve-all');
  assert(same(t.posts()[1].body, { session: 'session-fake-2', approved: true }) && t.posts().length === 2, '整批核准略過示範資料');
  assert(t.text().includes('已核准') && t.text().includes('沒有匯入任何資料'), '只記錄');
  await t.click('official-collect-skip-session-fake-3');
  assert(same(t.posts()[2].body, { session: 'session-fake-3', approved: false }) && t.text().includes('已略過'), '逐筆略過');
  await t.unmount();
}

suite('F33 每小時經驗不補推估');
assert(describeExpPerHour({ elapsedS: 3600, rewards: { expSum: 5, expUnknown: 1 } }).includes('—'), '有讀不到的場次就不換算');
assert(describeExpPerHour({ elapsedS: 3600, rewards: null }).includes('—'), '沒有資料');

done();
