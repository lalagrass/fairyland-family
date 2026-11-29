import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildDiagnosticReport } from '../src/wine/diagnosticReport';
import { WineInputMode } from '../src/panels/WineInputMode';
import { describeInputMode, describeVariant, describeStateSource, inputToggleBlockedReason } from '../src/wine/inputMode';
import {
  DEFAULT_WINE_CONFIG,
  WineBridgeClient,
  type WineBridgeSnapshot,
  type WineBridgeStatus,
  type WineInputStatus,
} from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

function snap(patch: Partial<WineBridgeStatus> = {}): WineBridgeSnapshot {
  const status = {
    ok: true, connected: true, running: false, phase: 'idle', scene: 'map',
    hpPct: 100, mpPct: 98, position: null, roundTrips: 0, encounters: 0, turns: 0, ticks: 1, actionsSent: 0,
    lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG }, recentEvents: [],
    ...patch,
  } as WineBridgeStatus;
  return { connState: 'CONNECTED', baseUrl: 'http://127.0.0.1:4182', status, windows: [], events: [], error: null, lastUpdatedAt: 1 };
}
const CONNECTED: WineInputStatus = { variant: 'proxy', installed: true, proxyConnected: true, mode: 'passthrough', dllVersion: '1', fallback: null, setting: 'proxy', settable: true };
const NOT_INSTALLED: WineInputStatus = { variant: 'default', installed: false, proxyConnected: false, mode: null, dllVersion: null, fallback: null, setting: 'off', settable: true };
const DISCONNECTED: WineInputStatus = { variant: 'proxy', installed: true, proxyConnected: false, mode: null, dllVersion: null, fallback: 'proxy_unavailable: demo', setting: 'proxy', settable: true };

suite('F21 三種狀態');
{
  assert(describeInputMode(CONNECTED).label === '代理 DLL 已連線', '已連線');
  assert(describeInputMode(NOT_INSTALLED).label === '代理 DLL 未安裝', '未安裝');
  assert(describeInputMode(DISCONNECTED).label === '代理 DLL 未連線', '未連線');
  assert(describeInputMode(undefined).state === 'unknown' && describeInputMode({}).state === 'unknown', '舊橋接＝未知');
  const client = new WineBridgeClient();
  const html = (input: WineInputStatus | undefined, extra: Partial<WineBridgeStatus> = {}, running = false) =>
    renderToStaticMarkup(<WineInputMode client={client} snap={snap({ input, ...extra })} connected running={running} />);
  const h1 = html(CONNECTED, { state: { source: 'memory' } });
  assert(h1.includes('代理 DLL 已連線') && h1.includes('DLL 版本 1') && h1.includes('送法 代理') && h1.includes('狀態來源 記憶體'), '已連線畫面');
  assert(h1.includes('背景輸入預設開啟') && h1.includes('data-on="1"') && h1.includes('關閉背景輸入（下次啟動生效）') && !h1.includes('disabled=""') && h1.includes('直通') && h1.includes('自己的滑鼠'), '預設開、按鈕寫關閉、可按、直通說明');
  const h2 = html(NOT_INSTALLED);
  assert(h2.includes('代理 DLL 未安裝') && h2.includes('data-on="0"') && h2.includes('開啟背景輸入（下次啟動生效）') && !h2.includes('預設開啟') && !h2.includes('狀態來源'), '未安裝畫面（設定關時按鈕寫開啟；沒有 state.source 就不顯示）');
  const h3 = html(DISCONNECTED, { state: { source: 'ocr' } });
  assert(h3.includes('代理 DLL 未連線') && h3.includes('退回') === false && h3.includes('改用舊送法：proxy_unavailable: demo') && h3.includes('畫面辨識'), '未連線畫面含退回原因與 OCR 來源');
  const h4 = html(undefined);
  assert(h4.includes('未知') && h4.includes('disabled=""') && h4.includes('還不支援'), '沒有端點：停用並說明');
  assert(html({ ...CONNECTED, settable: undefined }).includes('disabled=""'), '沒有 settable 也停用');
  assert(html(CONNECTED, {}, true).includes('disabled=""'), '練功中停用');
  assert(inputToggleBlockedReason(CONNECTED, false, false) !== null, '未連線橋接停用');
  assert(describeVariant('-') === '視窗訊息' && describeVariant('proxy') === '代理' && describeVariant('hover') === '視窗訊息（hover）', '送法名稱');
  assert(describeStateSource('x') === 'x' && describeStateSource(null) === '—', '未知來源原樣');
}

suite('F21 診斷報告 input 區塊');
{
  const r = buildDiagnosticReport(snap({ input: DISCONNECTED, state: { source: 'ocr' } }));
  assert(r.includes('== 輸入 input ==') && r.includes('代理 DLL：代理 DLL 未連線') && r.includes('退回舊送法原因：proxy_unavailable: demo'), '報告含輸入區塊');
  assert(r.includes('狀態來源：畫面辨識') && r.includes('launch.conf input=：proxy'), '來源與設定');
  const old = buildDiagnosticReport(snap());
  assert(old.includes('== 輸入 input ==') && old.includes('橋接沒有 /status.input'), '舊橋接也能產生');
}

suite('F21 客戶端 POST /input_setting');
{
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body as string | undefined });
    if (String(url).endsWith('/input_setting')) {
      return new Response(JSON.stringify({ ok: true, input: 'off', previous: 'proxy', takesEffect: 'next_launch', status: { ...CONNECTED, setting: 'off' } }));
    }
    return new Response(JSON.stringify({ ok: true, ...snap({ input: CONNECTED }).status }));
  }) as typeof fetch;
  const c = new WineBridgeClient({ fetchFn });
  assert(await c.connect('http://127.0.0.1:4182'), '連上');
  await c.setInputMode('off');
  const post = calls.find(x => x.url.endsWith('/input_setting'))!;
  assert(post.method === 'POST' && post.body === '{"input":"off"}', '只送 input');
  assert(c.getSnapshot().status?.input?.setting === 'off', '快照更新 setting');
  const old = new WineBridgeClient({ fetchFn: (async () => new Response('{"ok":false,"error":"not found"}', { status: 404 })) as typeof fetch });
  (old as unknown as { snapshot: { baseUrl: string } }).snapshot.baseUrl = 'http://127.0.0.1:4182';
  let msg = '';
  try { await old.setInputMode('proxy'); } catch (e) { msg = (e as Error).message; }
  assert(msg === 'not found', '舊橋接 404 丟錯讓面板顯示');
  const ext = new WineBridgeClient({ fetchFn: (async () => new Response('{}')) as typeof fetch });
  (ext as unknown as { snapshot: { baseUrl: string } }).snapshot.baseUrl = 'http://evil.example:4182';
  let rejected = false;
  try { await ext.setInputMode('proxy'); } catch { rejected = true; }
  assert(rejected, '非 loopback 拒絕');
}

done();
