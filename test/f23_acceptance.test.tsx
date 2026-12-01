import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WineAcceptance } from '../src/panels/WineAcceptance';
import {
  ACCEPTANCE_CONFIRM_LINES,
  acceptanceBlockedReason,
  acceptanceRunning,
  describeAcceptanceResult,
  describeStepState,
  safeText,
  type WineAcceptanceStatus,
} from '../src/wine/acceptance';
import { DEFAULT_WINE_CONFIG, WineBridgeClient, type WineBridgeSnapshot, type WineBridgeStatus } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

function snap(acceptance?: WineAcceptanceStatus | null): WineBridgeSnapshot {
  const status = {
    ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 100, mpPct: 98, position: null, roundTrips: 0, encounters: 0, turns: 0, ticks: 1,
    actionsSent: 0, lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG }, recentEvents: [], ...(acceptance === undefined ? {} : { acceptance }),
  } as unknown as WineBridgeStatus;
  return { connState: 'CONNECTED', baseUrl: 'http://127.0.0.1:4182', status, windows: [], events: [], error: null, lastUpdatedAt: 1 };
}
const client = new WineBridgeClient();
const html = (s: WineBridgeSnapshot, o: { connected?: boolean; running?: boolean; confirming?: boolean } = {}) =>
  renderToStaticMarkup(<WineAcceptance client={client} snap={s} connected={o.connected ?? true} running={o.running ?? false} initialConfirming={o.confirming ?? false} />);
const openDisabled = (h: string) => /data-testid="wine-acceptance-open"[^>]*disabled=""|disabled=""[^>]*data-testid="wine-acceptance-open"/.test(h);

const IDLE: WineAcceptanceStatus = { state: 'idle', running: false, steps: [] };
const step = (id: string, label: string, state: string, reason: string | null = null, progress: string | null = null) => ({ id, label, state, reason, progress: progress ? { text: progress } : null });

suite('F23 按鈕與確認文字');
{
  const h = html(snap(IDLE));
  assert(h.includes('實機驗收') && !openDisabled(h), '有「實機驗收」鈕，橋接閒置時可按');
  assert(!h.includes('wine-acceptance-confirm') && !h.includes('請先登入'), '還沒按時不顯示確認文字');
  const c = html(snap(IDLE), { confirming: true });
  assert(c.includes('請先登入，並把角色帶到有怪的野外。') && c.includes('約需 10–15 分鐘。') && ACCEPTANCE_CONFIRM_LINES.length === 2, '確認文字照 issue');
  assert(c.includes('wine-acceptance-go') && c.includes('開始驗收') && c.includes('取消'), '確認區有開始與取消');
  assert(openDisabled(html(snap(undefined))) && html(snap(undefined)).includes('還沒有實機驗收的功能'), '舊橋接沒有 acceptance：停用並說明');
  assert(openDisabled(html(snap(IDLE), { connected: false })) && html(snap(IDLE), { connected: false }).includes('尚未連上本機橋接'), '沒連上橋接：停用');
  assert(openDisabled(html(snap(IDLE), { running: true })) && html(snap(IDLE), { running: true }).includes('背景練功進行中'), '練功中：停用並說明');
}

suite('F23 逐步進度與中文原因');
{
  const running: WineAcceptanceStatus = {
    state: 'running', running: true, evidenceName: 'accept-20261201-103000',
    steps: [step('precheck', '前置檢查', 'passed', '遊戲視窗、背景輸入、代理版本、Pillow 都正常'), step('memscan', '找位址', 'running', null, '掃描記憶體：x'), step('battles', '10 場戰鬥', 'pending')],
  };
  const h = html(snap(running));
  assert(h.includes('驗收進行中') && h.includes('前置檢查：通過') && h.includes('找位址：進行中') && h.includes('10 場戰鬥：等待中'), '三步各顯示狀態');
  assert(h.includes('遊戲視窗、背景輸入、代理版本、Pillow 都正常') && h.includes('掃描記憶體：x'), '通過的原因與進行中的進度文字');
  assert(h.includes('wine-acceptance-stop') && h.includes('停止') && openDisabled(h), '進行中有停止鈕、驗收鈕停用');
  assert(!h.includes('wine-acceptance-done') && !h.includes('證據包資料夾'), '還沒完成不顯示證據包與完成句');
  const failed: WineAcceptanceStatus = {
    state: 'failed', running: false, evidenceName: 'accept-20261201-103000',
    steps: [step('precheck', '前置檢查', 'failed', '代理 DLL 版本太舊或讀不到（需要 4 以上），請重新建置並重新啟動遊戲'), step('memscan', '找位址', 'skipped', '前一步沒有完成：前置檢查'), step('battles', '10 場戰鬥', 'skipped', '前一步沒有完成：前置檢查')],
  };
  const f = html(snap(failed));
  assert(f.includes('前置檢查：失敗') && f.includes('找位址：略過') && f.includes('10 場戰鬥：略過') && f.includes('代理 DLL 版本太舊'), '失敗與略過各附中文原因');
  assert(f.includes('驗收沒有通過') && !f.includes('wine-acceptance-stop'), '失敗結果、沒有停止鈕');
  const passed: WineAcceptanceStatus = {
    state: 'passed', running: false, evidenceName: 'accept-20261201-103000',
    steps: [step('precheck', '前置檢查', 'passed'), step('memscan', '找位址', 'passed', '找到 8 個欄位'), step('battles', '10 場戰鬥', 'passed', '連續打完 10 場')],
  };
  const p = html(snap(passed));
  assert(p.includes('全部通過') && p.includes('證據包資料夾：accept-20261201-103000') && p.includes('已完成，不用貼任何東西。'), '完成：證據包資料夾名稱與完成句');
  const partial: WineAcceptanceStatus = { ...passed, state: 'partial', steps: [step('precheck', '前置檢查', 'passed'), step('memscan', '找位址', 'failed', '輸入送出後角色沒有移動。狀態沿用畫面辨識'), step('battles', '10 場戰鬥', 'passed')] };
  const q = html(snap(partial));
  assert(q.includes('部分通過') && q.includes('找位址：失敗') && q.includes('狀態沿用畫面辨識') && q.includes('10 場戰鬥：通過'), '沒找到位址仍繼續：部分通過');
  const stopped: WineAcceptanceStatus = { ...failed, state: 'stopped', steps: [step('precheck', '前置檢查', 'passed'), step('memscan', '找位址', 'passed'), step('battles', '10 場戰鬥', 'failed', '已手動停止')] };
  assert(html(snap(stopped)).includes('已手動停止'), '手動停止');
}

suite('F23 不顯示位址或數值');
{
  assert(safeText('chain exe+0x2f1c40 offset 0x10 ok') === 'chain … offset … ok', 'safeText 遮掉位址');
  const leak: WineAcceptanceStatus = { state: 'failed', running: false, evidenceName: 'accept-20261201-103000', steps: [step('memscan', '找位址', 'failed', '位址 exe+0x2f1c40 讀不到 0x7ffd1234')] };
  const h = html(snap(leak));
  assert(!/0x[0-9a-f]/i.test(h) && !h.includes('2f1c40'), '就算橋接漏了位址，畫面也不顯示');
  const withExtra = { state: 'passed', running: false, evidenceName: 'accept-1', stateValues: { x: 12345 }, steps: [{ ...step('memscan', '找位址', 'passed'), base: 'exe+0x2f1c40', values: { hp: 777 } }] } as unknown as WineAcceptanceStatus;
  const e = html(snap(withExtra));
  assert(!e.includes('12345') && !e.includes('777') && !e.includes('2f1c40'), '多餘欄位一律不畫');
}

suite('F23 狀態輔助函式');
{
  assert(describeStepState('passed') === '通過' && describeStepState('failed') === '失敗' && describeStepState('skipped') === '略過' && describeStepState(null) === '—', '步驟狀態名稱');
  assert(describeAcceptanceResult('partial') === '部分通過' && describeAcceptanceResult('x') === 'x', '結果名稱');
  assert(acceptanceRunning({ running: true }) && acceptanceRunning({ state: 'running' }) && !acceptanceRunning(IDLE) && !acceptanceRunning(null), 'acceptanceRunning');
  assert(acceptanceBlockedReason(snap(IDLE).status, true, false) === null && acceptanceBlockedReason(snap({ ...IDLE, running: true }).status, true, false) === '驗收進行中。', '可按條件');
}

suite('F23 啟動與停止走既有端點');
{
  const calls: Array<{ url: string; method: string; body: string | undefined }> = [];
  let acc: WineAcceptanceStatus = { ...IDLE };
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const base = { ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 100, mpPct: 100, position: null, roundTrips: 0, encounters: 0, turns: 0, ticks: 1, actionsSent: 0,
      lastAction: null, stopReason: null, config: { ...DEFAULT_WINE_CONFIG }, recentEvents: [] };
    if (url.endsWith('/acceptance')) {
      acc = { state: 'running', running: true, steps: [step('precheck', '前置檢查', 'running')] };
      return new Response(JSON.stringify({ ok: true, acceptance: acc }), { status: 200 });
    }
    if (url.endsWith('/stop')) {
      acc = { state: 'stopped', running: false, evidenceName: 'accept-1', steps: [step('precheck', '前置檢查', 'failed', '已手動停止')] };
    }
    return new Response(JSON.stringify({ ...base, acceptance: acc }), { status: 200 });
  };
  class Sock { onopen = null; onmessage = null; onclose = null; onerror = null; close() {} }
  const c = new WineBridgeClient({ fetchFn, webSocketCtor: Sock as never });
  await c.connect('http://127.0.0.1:4182');
  const a = await c.acceptanceStart();
  assert(a?.state === 'running' && c.getSnapshot().status?.acceptance?.running === true, '按下後快照有 acceptance 進度');
  const post = calls.find(x => x.url.endsWith('/acceptance'));
  assert(post?.method === 'POST' && post.body === '{}', 'POST /acceptance 沒帶任何參數');
  await c.stop();
  assert(calls.some(x => x.url.endsWith('/stop') && x.method === 'POST'), '停止沿用既有 /stop');
  assert(c.getSnapshot().status?.acceptance?.state === 'stopped', '停止後快照翻成已停止');
  c.disconnect();
}

done();
