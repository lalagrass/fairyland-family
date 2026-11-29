import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WineInputMode, describeAge } from '../src/panels/WineInputMode';
import { DEFAULT_WINE_CONFIG, WineBridgeClient, type WineBridgeStatus, type WineInputStatus } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const DOWN: WineInputStatus = { variant: 'proxy', installed: true, proxyConnected: false, mode: null, dllVersion: null, fallback: null, setting: 'proxy', settable: true };
const UP: WineInputStatus = { ...DOWN, proxyConnected: true, mode: 'passthrough', dllVersion: '2' };

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 1;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(_url: string) { FakeSocket.all.push(this); }
  send(_data: string): void { /* noop */ }
  close(): void { /* noop */ }
}

function fakeBridge() {
  const b = { input: DOWN, up: true, gets: 0 };
  const fetchFn: typeof fetch = async () => {
    b.gets += 1;
    if (!b.up) throw new Error('refused');
    const st = {
      ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 100, mpPct: 100, position: null, roundTrips: 0, encounters: 0,
      turns: 0, ticks: 1, actionsSent: 0, lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG }, recentEvents: [], input: b.input,
    } as unknown as WineBridgeStatus;
    return new Response(JSON.stringify(st), { status: 200 });
  };
  return { b, fetchFn };
}

suite('238 輸入狀態自動更新（沒有 WS 推送、沒有人按更新）');
{
  const { b, fetchFn } = fakeBridge();
  const client = new WineBridgeClient({ fetchFn, webSocketCtor: FakeSocket });
  await client.connect('http://127.0.0.1:4182');
  client.startStatusPoll({ visibleMs: 30, hiddenMs: 60 });
  assert(client.getSnapshot().status?.input?.proxyConnected === false, '起始快照：代理未連線');
  const html0 = renderToStaticMarkup(<WineInputMode client={client} snap={client.getSnapshot()} connected running={false} />);
  assert(html0.includes('代理 DLL 未連線') && html0.includes('秒前更新'), '畫面顯示未連線與更新時間');
  b.input = UP;
  await sleep(120);
  assert(client.getSnapshot().status?.input?.proxyConnected === true, '輪詢後翻成已連線，不用使用者操作');
  const html1 = renderToStaticMarkup(<WineInputMode client={client} snap={client.getSnapshot()} connected running={false} />);
  assert(html1.includes('代理 DLL 已連線') && html1.includes('DLL 版本 2'), '畫面跟著翻');
  client.disconnect();
  const n = b.gets;
  await sleep(100);
  assert(b.gets === n, '手動中斷後停止輪詢');
}

suite('238 visibilitychange 立刻補一次');
{
  const doc = new EventTarget() as unknown as Document & { hidden: boolean };
  (doc as { hidden: boolean }).hidden = false;
  (globalThis as { document?: unknown }).document = doc;
  const { b, fetchFn } = fakeBridge();
  const client = new WineBridgeClient({ fetchFn, webSocketCtor: FakeSocket });
  await client.connect('http://127.0.0.1:4182');
  client.startStatusPoll({ visibleMs: 5000, hiddenMs: 10000 });
  b.input = UP;
  doc.dispatchEvent(new Event('visibilitychange'));
  await sleep(40);
  assert(client.getSnapshot().status?.input?.proxyConnected === true, '切回分頁立即更新（輪詢間隔 5 秒內）');
  client.disconnect();
  delete (globalThis as { document?: unknown }).document;
}

suite('238 WS 斷線後橋接回來：自動恢復並重開 WS');
{
  FakeSocket.all = [];
  const { b, fetchFn } = fakeBridge();
  const client = new WineBridgeClient({ fetchFn, webSocketCtor: FakeSocket });
  await client.connect('http://127.0.0.1:4182');
  client.startStatusPoll({ visibleMs: 30, hiddenMs: 60 });
  const first = FakeSocket.all[0]!;
  b.up = false;
  first.onclose?.({});
  assert(client.getSnapshot().connState === 'DISCONNECTED', 'WS 斷線＝DISCONNECTED');
  await sleep(80);
  b.input = UP; b.up = true;
  await sleep(100);
  assert(client.getSnapshot().connState === 'CONNECTED' && client.getSnapshot().status?.input?.proxyConnected === true, '橋接回來後恢復並拿到新 input');
  assert(FakeSocket.all.length >= 2, '重開了 WebSocket');
  client.disconnect();
}

suite('238 更新時間文字');
{
  assert(describeAge(null, 5000) === '尚未更新', '尚未更新');
  assert(describeAge(1000, 4000) === '3 秒前更新' && describeAge(0 + 1, 130_000) === '2 分鐘前更新', '秒／分鐘');
}

done();
