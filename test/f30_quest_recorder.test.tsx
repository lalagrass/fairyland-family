import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Window } from 'happy-dom';
import { WineQuestRecorder } from '../src/panels/WineQuestRecorder';
import { dragToStageRect } from '../src/wine/questRecord';
import { DEFAULT_WINE_CONFIG, WineBridgeClient } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const drag = (a: [number, number], b: [number, number], shown: [number, number], natural: [number, number]) =>
  dragToStageRect({ x: a[0], y: a[1] }, { x: b[0], y: b[1] }, { width: shown[0], height: shown[1] }, { width: natural[0], height: natural[1] });
const rectOf = (r: ReturnType<typeof drag>) => ('rect' in r ? r.rect : r.problem);

suite('框選範圍換算成 800x600 邏輯座標');
{
  assert(same(rectOf(drag([200, 380], [600, 540], [800, 600], [800, 600])), [200, 380, 400, 160]), '原尺寸');
  assert(same(rectOf(drag([100, 190], [300, 270], [400, 300], [800, 600])), [200, 380, 400, 160]), '顯示縮成一半');
  assert(same(rectOf(drag([300, 270], [100, 190], [400, 300], [800, 600])), [200, 380, 400, 160]), '反方向拖曳');
  // 800x628：上方 28 是標題列，遊戲貼齊底部。
  assert(same(rectOf(drag([100, 204], [300, 284], [400, 314], [800, 628])), [200, 380, 400, 160]), '含標題列');
  // 1000x600：左右各 100 黑邊。
  assert(same(rectOf(drag([300, 380], [700, 540], [1000, 600], [1000, 600])), [200, 380, 400, 160]), '左右黑邊');
  // 預覽圖比 800 小（480x360）。
  assert(same(rectOf(drag([120, 228], [360, 324], [480, 360], [480, 360])), [200, 380, 400, 160]), '小預覽圖');
  assert(same(rectOf(drag([-50, 500], [400, 700], [800, 600], [800, 600])), [0, 500, 400, 100]), '超出畫面裁掉');
  assert('problem' in drag([10, 10], [10, 10], [800, 600], [800, 600]), '沒拖出面積');
  assert('problem' in drag([0, 0], [800, 301], [800, 600], [800, 600]), '超過半個畫面');
  assert('rect' in drag([0, 0], [800, 300], [800, 600], [800, 600]), '剛好半個畫面可以');
  assert('problem' in drag([0, 0], [10, 10], [0, 0], [800, 600]), '圖還沒載入');
}

const idle: Record<string, unknown> = {
  running: false, trigger: null, captureDir: null, quest: 0, dialogs: 0, marks: 0, steps: 0, records: 0,
  lastTextStatus: null, stopReason: null, error: null, dialogRect: null, markKinds: ['dialog', 'accept', 'turnin', 'quest_end'],
};
class FakeSocket { readyState = 1; onopen = null; onmessage = null; onclose = null; onerror = null; send() {} close() {} }

async function setup(withRecorder: boolean) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const frames: string[] = [];
  let qr = { ...idle };
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      if (u.pathname === '/frame') { frames.push(u.search); return new Response(new Blob(['x'], { type: 'image/png' }), { headers: { 'content-type': 'image/png' } }); }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posts.push({ path: u.pathname, body });
        if (u.pathname.endsWith('/rect')) qr = { ...qr, dialogRect: body.rect };
        if (u.pathname.endsWith('/start')) qr = { ...qr, running: true, trigger: 'manual', quest: 1 };
        if (u.pathname.endsWith('/mark')) qr = { ...qr, marks: Number(qr.marks) + 1, steps: Number(qr.steps) + 1 };
        if (u.pathname.endsWith('/stop')) qr = { ...qr, running: false, stopReason: 'user_stopped' };
        return new Response(JSON.stringify({ ok: true, ...qr }));
      }
      return new Response(JSON.stringify({
        ok: true, connected: true, running: false, phase: 'idle', scene: 'map', config: DEFAULT_WINE_CONFIG, recentEvents: [],
        ...(withRecorder ? { questRecord: qr } : {}),
      }));
    }) as typeof fetch,
  });
  await client.connect('http://127.0.0.1:4182');
  client.stopStatusPoll();
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const root = createRoot(host as never);
  const draw = () => root.render(<WineQuestRecorder client={client} snap={client.getSnapshot()} connected />);
  client.subscribe(draw);
  await act(async () => { draw(); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as any;
  const click = async (id: string) => { await act(async () => { q(id).click(); await new Promise(r => setTimeout(r, 10)); }); };
  const pointer = async (type: string, x: number, y: number) => {
    await act(async () => { q('quest-rec-image').dispatchEvent(new win.MouseEvent(type, { clientX: x, clientY: y, bubbles: true }) as never); });
  };
  return { posts, frames, q, click, pointer, root, text: () => host.textContent ?? '' };
}

suite('舊橋接');
{
  const t = await setup(false);
  assert(t.text().includes('橋接尚未支援') && !t.q('quest-rec-start') && !t.q('quest-rec-pick'), '只顯示尚未支援');
  assert(t.text().includes('不送任何按鍵或點擊') && t.text().includes('範圍外不會記錄'), '說明不送輸入、範圍外不記錄');
  await act(async () => t.root.unmount());
}

suite('框選、開始、記一筆、停止');
{
  const t = await setup(true);
  assert(t.text().includes('尚未設定') && t.q('quest-rec-mark').disabled && t.q('quest-rec-stop').disabled, '初始狀態');
  await t.click('quest-rec-pick');
  assert(t.frames[0] === '?overlay=0&w=800', '抓不加標記的 800 寬畫面');
  const img = t.q('quest-rec-image');
  // 顯示成 400x314（含標題列的 800x628 畫面縮一半），元素左上角在 (10, 20)。
  img.getBoundingClientRect = () => ({ left: 10, top: 20, width: 400, height: 314 });
  Object.defineProperty(img, 'naturalWidth', { value: 800 });
  Object.defineProperty(img, 'naturalHeight', { value: 628 });
  await t.pointer('pointerdown', 110, 224);
  await t.pointer('pointermove', 200, 260);
  await t.pointer('pointerup', 310, 304);
  assert(!!t.q('quest-rec-box') && t.text().includes('選到：x 200、y 380、寬 400、高 160'), '顯示選到的範圍');
  assert(t.posts.length === 0, '按儲存前不送出');
  await t.click('quest-rec-save');
  assert(t.posts[0].path === '/quest_record/rect' && same(t.posts[0].body, { rect: [200, 380, 400, 160] }), '送出邏輯座標');
  assert(!t.q('quest-rec-picker') && t.text().includes('已設定') && t.q('quest-rec-pick').textContent === '重新框選', '已設定、可重框');
  await t.click('quest-rec-start');
  assert(t.text().includes('錄製中') && t.text().includes('只靠「記一筆」按鈕') && t.q('quest-rec-start').disabled, '錄製中');
  await t.click('quest-rec-mark');
  assert(same(t.posts.at(-1), { path: '/quest_record/mark', body: { kind: 'dialog' } }) && t.text().includes('按鈕 1'), '記一筆');
  await t.click('quest-rec-stop');
  assert(t.posts.at(-1)!.path === '/quest_record/stop' && t.text().includes('未錄製'), '停止');
  await t.click('quest-rec-clear');
  assert(same(t.posts.at(-1), { path: '/quest_record/rect', body: { rect: null } }) && t.text().includes('尚未設定'), '清除範圍');
  assert(t.posts.every(p => p.path.startsWith('/quest_record/')), '只呼叫錄製端點');
  await act(async () => t.root.unmount());
}

done();
