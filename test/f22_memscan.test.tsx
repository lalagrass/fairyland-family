import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildDiagnosticReport } from '../src/wine/diagnosticReport';
import { WineMemscan } from '../src/panels/WineMemscan';
import { describeMemscanState, describeStateAge, memscanBlockedReason, normalizeFound } from '../src/wine/memscan';
import { DEFAULT_WINE_CONFIG, WineBridgeClient, type WineBridgeSnapshot, type WineBridgeStatus } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

const PROXY_OK = { variant: 'proxy', installed: true, proxyConnected: true, settable: true };
function snap(patch: Partial<WineBridgeStatus> = {}): WineBridgeSnapshot {
  const status = {
    ok: true, connected: true, running: false, phase: 'idle', scene: 'map',
    hpPct: 100, mpPct: 98, position: null, roundTrips: 0, encounters: 0, turns: 0, ticks: 1, actionsSent: 0,
    lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG }, recentEvents: [], input: PROXY_OK,
    ...patch,
  } as WineBridgeStatus;
  return { connState: 'CONNECTED', baseUrl: 'http://127.0.0.1:4182', status, windows: [], events: [], error: null, lastUpdatedAt: 1 };
}
const client = new WineBridgeClient();
const html = (s: WineBridgeSnapshot, connected = true, running = false) =>
  renderToStaticMarkup(<WineMemscan client={client} snap={s} connected={connected} running={running} />);
const startDisabled = (h: string) => /data-testid="wine-memscan-start"[^>]*disabled=""|disabled=""[^>]*data-testid="wine-memscan-start"/.test(h);

suite('F22 狀態來源區塊');
{
  const h = html(snap({ state: { source: 'memory', ageMs: 120, available: true, reason: null }, memscan: { state: 'idle' } }));
  assert(h.includes('狀態來源') && h.includes('記憶體') && h.includes('120 毫秒前'), '記憶體來源與年齡');
  const h2 = html(snap({ state: { source: 'ocr', ageMs: null, available: false, reason: 'not_found' }, memscan: { state: 'idle' } }));
  assert(h2.includes('畫面辨識') && h2.includes('讀不到記憶體：not_found'), 'OCR 與原因');
  assert(html(snap({ memscan: { state: 'idle' } })).includes('未知（橋接沒有回報）'), '舊橋接沒有 state');
  assert(describeStateAge(2500) === '2.5 秒前' && describeStateAge(undefined) === '—', '年齡格式');
}

suite('F22 一鍵找位址各狀態');
{
  const idle = html(snap({ memscan: { state: 'idle' } }));
  assert(!startDisabled(idle) && idle.includes('請先登入並把角色帶到有怪的野外') && !idle.includes('wine-memscan-stop'), '可按、有提示、無停止鈕');
  const run = html(snap({ memscan: { state: 'running', phase: 'scan', field: 'hp', candidates: 42, found: ['x', 'y'] } }));
  assert(startDisabled(run) && run.includes('wine-memscan-stop') && run.includes('正在找：hp') && run.includes('候選數：42') && run.includes('已找到：x（ok）、y（ok）'), '尋找中：進度、停止鈕');
  const done_ = html(snap({ memscan: { state: 'done', found: { x: 'ok', mapId: false, hp: { status: 'verified', addr: '0xDEAD' } } } }));
  assert(done_.includes('已完成') === false && done_.includes('完成') && done_.includes('mapId（missing）') && done_.includes('hp（verified）'), '完成：物件形式的已找到');
  assert(!done_.includes('0xDEAD'), '不顯示位址');
  const err = html(snap({ memscan: { state: 'error', message: 'proxy_lost' } }));
  assert(err.includes('失敗') && err.includes('proxy_lost'), '失敗訊息');
  assert(normalizeFound([{ name: 'x', status: 'ok' }, 5, null]).length === 1 && normalizeFound(null).length === 0, '容錯');
  assert(describeMemscanState('weird') === 'weird' && describeMemscanState(null) === '—', '未知狀態原樣');
}

suite('F22 宿主實際欄位（WI2b：running／phase／error）');
{
  const real = html(snap({ memscan: { running: true, phase: 'narrowing', field: 'x', candidates: 40, found: {}, notFound: {}, error: null } as never }));
  assert(startDisabled(real) && real.includes('wine-memscan-stop') && real.includes('尋找中') && real.includes('階段 narrowing'), 'running 布林判為尋找中');
  const done2 = html(snap({ memscan: { running: false, phase: 'done', found: { x: { type: 'u32', base: 'exe+0x1' } }, notFound: {}, error: null } as never }));
  assert(done2.includes('完成') && done2.includes('x（ok）') && !done2.includes('exe+0x1'), 'done 與 found 物件不顯示位址');
  const err2 = html(snap({ memscan: { running: false, phase: 'error', found: {}, error: 'too_many_candidates' } as never }));
  assert(err2.includes('失敗') && err2.includes('too_many_candidates'), 'error 欄位顯示');
  assert(describeMemscanState('stopped') === '已停止' && html(snap({ memscan: { running: false, phase: 'stopped' } as never })).includes('已停止'), 'stopped phase');
}

suite('F22 停用原因');
{
  const ok = snap({ memscan: { state: 'idle' } });
  assert(memscanBlockedReason(ok.status, true, false) === null, '全條件滿足');
  assert((memscanBlockedReason(ok.status, true, true) ?? '').includes('練功'), '練功中');
  assert((memscanBlockedReason(ok.status, false, false) ?? '').includes('橋接'), '未連線');
  assert((memscanBlockedReason(snap({ memscan: { state: 'idle' }, input: { ...PROXY_OK, proxyConnected: false } }).status, true, false) ?? '').includes('代理 DLL'), '代理未連線');
  assert((memscanBlockedReason(snap({ memscan: { state: 'idle' }, input: undefined }).status, true, false) ?? '').includes('代理 DLL'), '沒有 input');
  const old = html(snap());
  assert(startDisabled(old) && old.includes('還沒有找記憶體位址的功能') && old.includes('請先登入'), '舊橋接沒有端點：停用並說明');
  assert(startDisabled(html(ok, true, true)) && startDisabled(html(ok, false)), 'render 停用');
}

suite('F22 診斷報告 memory 區塊');
{
  const r = buildDiagnosticReport(snap({ state: { source: 'memory', ageMs: 300, available: true }, memscan: { state: 'running', phase: 'scan', field: 'x', candidates: 7, found: { hp: 'ok' } } }));
  assert(r.includes('== 記憶體 memory ==') && r.includes('來源：記憶體') && r.includes('候選數 7') && r.includes('已找到欄位：hp（ok）'), '報告含記憶體區塊');
  const old = buildDiagnosticReport(snap());
  assert(old.includes('== 記憶體 memory ==') && old.includes('橋接沒有 /status.memscan'), '舊橋接也能產生');
}

suite('F22 客戶端端點');
{
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body as string | undefined });
    if (String(url).endsWith('/memscan/start')) return new Response(JSON.stringify({ ok: true, memscan: { state: 'running', field: 'hp' } }));
    if (String(url).endsWith('/memscan/stop')) return new Response(JSON.stringify({ ok: true, memscan: { state: 'stopped' } }));
    return new Response(JSON.stringify({ ok: true, ...snap({ memscan: { state: 'idle' } }).status }));
  }) as typeof fetch;
  const c = new WineBridgeClient({ fetchFn });
  assert(await c.connect('http://127.0.0.1:4182'), '連上');
  await c.memscanStart();
  assert(calls.some(x => x.url.endsWith('/memscan/start') && x.method === 'POST'), 'POST start');
  assert(c.getSnapshot().status?.memscan?.state === 'running', '快照更新');
  await c.memscanStop();
  assert(c.getSnapshot().status?.memscan?.state === 'stopped', 'stop 更新');
  const old = new WineBridgeClient({ fetchFn: (async () => new Response('{"ok":false,"error":"not found"}', { status: 404 })) as typeof fetch });
  (old as unknown as { snapshot: { baseUrl: string } }).snapshot.baseUrl = 'http://127.0.0.1:4182';
  let msg = '';
  try { await old.memscanStart(); } catch (e) { msg = (e as Error).message; }
  assert(msg === 'not found', '舊橋接 404 丟錯');
  const ext = new WineBridgeClient({ fetchFn: (async () => new Response('{}')) as typeof fetch });
  (ext as unknown as { snapshot: { baseUrl: string } }).snapshot.baseUrl = 'http://evil.example:4182';
  let rejected = false;
  try { await ext.memscanStart(); } catch { rejected = true; }
  assert(rejected, '非 loopback 拒絕');
}

done();
