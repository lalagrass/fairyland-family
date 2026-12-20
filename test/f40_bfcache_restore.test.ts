import fx from '../fixtures/replay_village.json';
import { PROTOCOL_VERSION, isHeartbeatMessage, type CommandMessage, type PluginMessage } from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { ReplayTransport, type ReplayFixture, type Scheduler } from '../src/transport/replay';
import type { FamilyState } from '../src/state';
import { WineTransport } from '../src/transport/wine';
import type { BridgeWebSocketLike } from '../src/wine/wineBridgeClient';
import type { Transport } from '../src/transport/types';
import { bridgeClientResource, installPageLifecycle, type PageEventLike, type TickScheduler } from '../src/lifecycle';
import { assert, done, suite } from './helpers';

const fixture = fx as unknown as ReplayFixture;

/** 手動時鐘：同時當 Replay 的排程器與生命週期的計時器；`active` 是還沒取消的計時器數。 */
function clock() {
  let t = 1_000_000;
  let id = 0;
  const q = new Map<number, { at: number; fn: () => void; every?: number; tag: string }>();
  const make = (tag: string) => ({
    setTimeout: (fn: () => void, ms: number) => { q.set(++id, { at: t + ms, fn, tag }); return id; },
    setInterval: (fn: () => void, ms: number) => { q.set(++id, { at: t + ms, fn, every: ms, tag }); return id; },
    clearTimeout: (h: unknown) => { q.delete(h as number); },
    clearInterval: (h: unknown) => { q.delete(h as number); },
  });
  const replay: Scheduler = { now: () => t, ...make('replay') };
  const ticks: TickScheduler = make('tick');
  return {
    replay, ticks, now: () => t,
    count: (tag: string) => [...q.values()].filter(e => e.tag === tag).length,
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const next = [...q.entries()].filter(([, e]) => e.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [k, e] = next;
        t = e.at;
        if (e.every) e.at += e.every; else q.delete(k);
        e.fn();
      }
      t = end;
    },
  };
}

/** 包住 ReplayTransport：記錄 start／stop 與所有送出的指令；變更類指令不回覆，維持「未確認」。 */
class SpyTransport implements Transport {
  readonly name = 'spy';
  starts = 0;
  stops = 0;
  sent: CommandMessage[] = [];
  constructor(private inner: ReplayTransport, private answerMutating = false) {}
  start(on: (raw: unknown) => void, off?: () => void) { this.starts++; this.inner.start(on); void off; }
  stop() { this.stops++; this.inner.stop(); }
  send(msg: CommandMessage) {
    this.sent.push(msg);
    const read = msg.command.type === 'REQUEST_SNAPSHOT' || msg.command.type === 'REQUEST_STATIC_DATA';
    if (read || this.answerMutating) this.inner.send(msg);
  }
  /** 現在還在運作（start 比 stop 多幾次）；不能超過 1。 */
  get open() { return this.starts - this.stops; }
  mutating() { return this.sent.filter(m => m.command.type !== 'REQUEST_SNAPSHOT' && m.command.type !== 'REQUEST_STATIC_DATA'); }
}

/** 假的視窗：`fire` 手動觸發 pagehide／pageshow，`listeners` 看有幾個監聽。 */
function fakeWindow() {
  const l: Record<string, Array<(e: PageEventLike) => void>> = { pagehide: [], pageshow: [] };
  return {
    addEventListener: (t: 'pagehide' | 'pageshow', fn: (e: PageEventLike) => void) => { l[t].push(fn); },
    removeEventListener: (t: 'pagehide' | 'pageshow', fn: (e: PageEventLike) => void) => { l[t] = l[t].filter(f => f !== fn); },
    fire: (t: 'pagehide' | 'pageshow', persisted: boolean) => { for (const fn of [...l[t]]) fn({ persisted }); },
    listeners: () => l.pagehide.length + l.pageshow.length,
  };
}

function setup() {
  const clk = clock();
  const spy = new SpyTransport(new ReplayTransport(fixture, { scheduler: clk.replay, loop: false }));
  const ctrl = new FamilyController(spy, { onChange: s => { latest = s; }, now: clk.now, after: (ms, fn) => clk.replay.setTimeout(fn, ms) });
  const win = fakeWindow();
  ctrl.start();
  const life = installPageLifecycle({ target: win, controller: ctrl, scheduler: clk.ticks });
  const tickDriver = () => clk.advance(500);
  return { clk, spy, ctrl, win, life, tickDriver };
}
let latest: FamilyState | null = null;
const logText = (_c: FamilyController) => latest!.log.map(l => l.text).join('\n');

suite('F40: 一般載入');
{
  const { clk, spy, ctrl, win, life } = setup();
  clk.advance(3000);
  assert(life.tickRunning() && clk.count('tick') === 1, '載入後只有一個控制器計時器');
  assert(spy.starts === 1 && spy.open === 1 && !ctrl.isSuspended(), '傳輸只開一次');
  assert(ctrl.status() === 'RUNNING', '收到心跳後狀態是 RUNNING');
  win.fire('pageshow', false);
  assert(spy.starts === 1 && clk.count('tick') === 1, '一般載入的 pageshow（persisted=false）不重開任何東西');
  assert(win.listeners() === 2, '只有一組 pagehide／pageshow 監聽');
  life.dispose();
  assert(win.listeners() === 0 && clk.count('tick') === 0, 'dispose 移除監聽與計時器');
}

suite('F40: 往返快取返回');
{
  const { clk, spy, ctrl, win, life } = setup();
  clk.advance(3000);
  win.fire('pagehide', true);
  assert(ctrl.isSuspended() && spy.open === 0 && !life.tickRunning(), 'pagehide：控制器暫停、傳輸關閉、計時器清掉');
  assert(clk.count('tick') === 0 && clk.count('replay') === 0, '離開後沒有任何殘留計時器（含回放心跳）');
  assert(ctrl.status() === 'STOPPED', '離開後狀態是 STOPPED');
  const frozen = latest!.log.length;
  clk.advance(60_000);
  assert(latest!.log.length === frozen, '凍結期間沒有任何動作');

  win.fire('pageshow', true);
  assert(!ctrl.isSuspended() && spy.open === 1 && spy.starts === 2, 'pageshow.persisted：傳輸重開一次');
  assert(clk.count('tick') === 1 && life.tickRunning(), '控制器計時器只有一個');
  clk.advance(3000);
  assert(ctrl.status() === 'RUNNING', '重連後重新收到心跳回到 RUNNING');
  assert(spy.sent.some(m => m.command.type === 'REQUEST_SNAPSHOT') && spy.mutating().length === 0, '恢復後只重新要求快照（唯讀）');
  assert(logText(ctrl).includes('回到頁面'), '紀錄寫明回到頁面並重新核對');
}

suite('F40: 反覆往返不疊計時器與訂閱');
{
  const { clk, spy, ctrl, win } = setup();
  clk.advance(2000);
  for (let i = 0; i < 6; i++) {
    win.fire('pagehide', true);
    win.fire('pagehide', true); // 重複觸發
    win.fire('pageshow', true);
    win.fire('pageshow', true); // 重複觸發
    clk.advance(1500);
    assert(clk.count('tick') === 1 && clk.count('replay') >= 1 && spy.open === 1, `第 ${i + 1} 輪：控制器計時器 1 個、傳輸最多開 1 個`);
  }
  assert(win.listeners() === 2, '監聽數不變');
  assert(spy.starts === spy.stops + 1, 'start／stop 成對（只多一個目前開著的）');
  assert(ctrl.status() === 'RUNNING', '最後仍可恢復');
}

suite('F40: 沒有 pagehide 的 pageshow 與 pagehide 後的非快取重載');
{
  const { clk, spy, win } = setup();
  clk.advance(1000);
  win.fire('pageshow', true);
  assert(spy.starts === 1 && clk.count('tick') === 1, '沒先離開就收到 persisted pageshow：不重複開');
  win.fire('pagehide', false); // 真的離開（不進快取）
  win.fire('pageshow', false);
  assert(spy.open === 0 && clk.count('tick') === 0, 'persisted=false 的 pageshow 不會復活已離開的頁面');
}

suite('F40: 恢復後絕不重送變更操作，待核對結果保留');
{
  const { clk, spy, ctrl, win } = setup();
  clk.advance(3000);
  const id = ctrl.send({ type: 'WALK_TO', mapId: 'demo-harbor', x: 1, y: 2 }, '走到測試點');
  assert(id !== null && spy.mutating().length === 1, '離開前送出一個變更指令，宿主還沒回覆');
  win.fire('pagehide', true);
  assert(logText(ctrl).includes('結果待確認：走到測試點'), '離開時把未回覆的操作記成「結果待確認」');
  assert(ctrl.send({ type: 'WALK_TO', mapId: 'demo-harbor', x: 3, y: 4 }, '離開後的指令') === null, '離開期間不送任何指令');
  win.fire('pageshow', true);
  clk.advance(20_000);
  assert(spy.mutating().length === 1, '恢復並跑了 20 秒之後，變更指令仍然只有最初那一個');
  assert(logText(ctrl).includes('結果待確認：走到測試點'), '待核對的紀錄還在');
  assert(ctrl.queueStatus().phase !== 'WALKING_TO_POINT' && ctrl.navStatus().phase !== 'WALKING', '恢復不會讓已停的工作自己接續');
  const ids = spy.sent.map(m => m.commandId);
  assert(new Set(ids).size === ids.length, '沒有重複的 commandId');
}

suite('F40: 橋接面板客戶端只在原本連著時重連（唯讀）');
{
  const calls: string[] = [];
  let conn = 'CONNECTED';
  const client = {
    getSnapshot: () => ({ connState: conn }),
    disconnect: () => { calls.push('disconnect'); conn = 'DISCONNECTED'; },
    connect: async () => { calls.push('connect'); conn = 'CONNECTED'; return true; },
  };
  const res = bridgeClientResource(client);
  res.suspend(); res.suspend();
  res.resume(); res.resume();
  assert(calls.join(',') === 'disconnect,disconnect,connect', '離開中斷、回來重連一次（重複 resume 不再連）');
  calls.length = 0;
  conn = 'DISCONNECTED';
  res.suspend(); res.resume();
  assert(calls.join(',') === 'disconnect', '離開前就沒連著，回來不自己連');
  assert(PROTOCOL_VERSION > 0 && !isHeartbeatMessage({} as PluginMessage), 'sanity');
}

suite('F40: 真的 WebSocket 通道：離開關連線、回來只開一條');
{
  const socks: Array<{ closed: boolean; sent: string[]; readyState: number; close(): void }> = [];
  class FakeWs implements BridgeWebSocketLike {
    readyState = 1;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: ((ev: unknown) => void) | null = null;
    closed = false;
    sent: string[] = [];
    constructor(public url: string) { socks.push(this); }
    send(d: string) { this.sent.push(d); }
    close() { this.closed = true; this.readyState = 3; }
  }
  const tr = new WineTransport({ baseUrl: 'http://127.0.0.1:4182', webSocketCtor: FakeWs as never, reconnectMs: 0 });
  const ctrl = new FamilyController(tr, {});
  ctrl.start();
  const live = () => socks.filter(s => !s.closed).length;
  assert(live() === 1, '載入後只有一條 WebSocket');
  for (let i = 0; i < 5; i++) { ctrl.suspend(); assert(live() === 0, `第 ${i + 1} 次離開：連線全部關閉（頁面才有資格進往返快取）`); ctrl.resume(); ctrl.resume(); }
  assert(live() === 1 && socks.length === 6, '五次往返後仍只有一條連線開著（共建立 6 條）');
  assert(socks.every(s => s.sent.length === 0), '恢復過程沒有送出任何訊息');
}

done();
