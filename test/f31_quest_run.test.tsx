import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { WineQuestRun } from '../src/panels/WineQuestRun';
import { questRunRequest } from '../src/wine/questRun';
import { DEFAULT_WINE_CONFIG, WineBridgeClient } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

suite('送出的欄位');
assert(same(questRunRequest(true, '', ' x ', false), { dryRun: true }), '沒填就不送');
assert(same(questRunRequest(false, '3', '0', true), { dryRun: false, level: 3, reputation: 0, race: 'H' }), '填了才送');

class FakeSocket { readyState = 1; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() {} }
// 假資料：不是遊戲任務。
const plan = { order: [{ questId: 1, title: '測試任務', talks: [{ npcName: '甲' }, { npcName: '乙' }] }], blocked: [{ questId: 2, title: '另一件', reason: '要換圖' }] };

async function setup(supported: boolean, startError?: string) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  let qr: Record<string, unknown> = { running: false, current: null, walked: [], stopReason: null, plan: null };
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push({ path: u.pathname, body });
        if (body.dryRun === true) return new Response(JSON.stringify({ ok: true, dryRun: true, plan }));
        if (startError && u.pathname.endsWith('/start')) return new Response(JSON.stringify({ ok: false, error: startError }), { status: 400 });
        qr = u.pathname.endsWith('/start') ? { ...qr, running: true, plan } : { ...qr, running: false, stopReason: '已按停止。' };
        return new Response(JSON.stringify({ ok: true, ...qr }));
      }
      return new Response(JSON.stringify({
        ok: true, connected: true, running: false, phase: 'idle', scene: 'map', config: DEFAULT_WINE_CONFIG, recentEvents: [],
        ...(supported ? { questRun: qr } : {}),
      }));
    }) as typeof fetch,
  });
  await client.connect('http://127.0.0.1:4182');
  client.stopStatusPoll();
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host as never);
  const draw = () => root.render(<WineQuestRun client={client} snap={client.getSnapshot()} connected />);
  client.subscribe(draw);
  await act(async () => { draw(); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as any;
  const click = async (id: string) => { await act(async () => { q(id).click(); await new Promise(r => setTimeout(r, 10)); }); };
  return { posts, q, click, root, text: () => host.textContent ?? '' };
}

suite('舊橋接');
{
  const t = await setup(false);
  assert(t.text().includes('橋接尚未支援') && !t.q('quest-run-start'), '只顯示尚未支援');
  await act(async () => t.root.unmount());
}

suite('列清單、開始、停止');
{
  const t = await setup(true);
  assert(t.posts.length === 0 && t.q('quest-run-stop').disabled, '預設不動作');
  await t.click('quest-run-preview');
  assert(same(t.posts[0], { path: '/quest_run/start', body: { dryRun: true } }), '清單是 dryRun');
  assert(t.text().includes('測試任務：甲 → 乙') && t.text().includes('另一件：要換圖') && t.text().includes('未執行'), '顯示清單與原因');
  await t.click('quest-run-start');
  assert(t.posts[1].body.dryRun === false && t.text().includes('執行中') && t.q('quest-run-start').disabled, '執行中');
  await t.click('quest-run-stop');
  assert(t.posts[2].path === '/quest_run/stop' && t.text().includes('停在這一步：已按停止。'), '停止');
  await act(async () => t.root.unmount());
}

suite('開始失敗');
{
  const t = await setup(true, 'no_dialog_rect');
  await t.click('quest-run-start');
  assert(t.text().includes('框選對話框範圍'), '中文原因');
  await act(async () => t.root.unmount());
}

done();
