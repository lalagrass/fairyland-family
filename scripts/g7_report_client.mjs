// g7 headless 腳本的回報用戶端（#374）：把每步固定代碼結果送到橋接 POST /g7/report。
// 只送 {schema, version, runId, overall, steps:[{id,state,code}]}，沒有名稱、座標、畫面。
// 只打 loopback；不重試；409 stale_run／no_autopilot 與任何失敗都只回傳一行結果文字，不影響腳本結束碼。

export const MAX_BODY_BYTES = 2048;
const STEP_IDS = ['connect', 'gather', 'resupply', 'stop'];
const STATES = new Set(['passed', 'failed', 'skipped']);
const FIXED_CODES = {
  connect: ['ok', 'no_snapshot', 'no_capabilities'],
  gather: ['ok', 'gather_points_unavailable', 'host_no_work_once', 'perform_rejected', 'timeout', 'host_not_supported', 'not_connected'],
  resupply: ['ok', 'tool_already_held', 'host_no_buy_item', 'host_not_supported', 'gather_not_run', 'not_connected'],
  stop: ['ok', 'queue_not_stopped', 'not_connected'],
};
const PREFIXED = { gather: 'queue_stopped_', resupply: 'no_buy_sent_' };
const RUN_ID = /^[0-9a-f]{16}$/;
const TIMEOUT_MS = 5000;

export function isLoopbackUrl(url) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

/** 宿主停止原因只留大寫字母、數字、底線，最多 32 字；空的用 UNKNOWN。 */
function cleanReason(raw) {
  const s = String(raw).toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 32);
  return s || 'UNKNOWN';
}

function normalizeCode(id, code) {
  if (FIXED_CODES[id].includes(code)) return code;
  const prefix = PREFIXED[id];
  if (prefix && typeof code === 'string' && code.startsWith(prefix)) return prefix + cleanReason(code.slice(prefix.length));
  return null;
}

/** 組出送出的本文；步驟不是剛好四筆固定順序、狀態或代碼不在固定清單時回 null（不送）。 */
export function buildReportBody(report, runId) {
  if (!report || report.schema !== 'family-g7-walk' || report.version !== 1) return null;
  if (typeof runId !== 'string' || !RUN_ID.test(runId)) return null;
  if (!Array.isArray(report.steps) || report.steps.length !== STEP_IDS.length) return null;
  const steps = [];
  for (let i = 0; i < STEP_IDS.length; i++) {
    const s = report.steps[i];
    if (!s || s.id !== STEP_IDS[i] || !STATES.has(s.state)) return null;
    const code = normalizeCode(s.id, s.code);
    if (code === null) return null;
    steps.push({ id: s.id, state: s.state, code });
  }
  const overall = steps.some(s => s.state === 'failed') ? 'failed' : steps.every(s => s.state === 'passed') ? 'passed' : 'partial';
  const body = JSON.stringify({ schema: 'family-g7-walk', version: 1, runId, overall, steps });
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return null;
  return body;
}

async function withTimeout(fetchImpl, url, init) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 送出回報（只試一次）。回傳 {sent, line}：line 是給 stdout／stderr 的一行固定文字。
 * 不丟例外。
 */
export async function sendG7Report(bridgeUrl, report, fetchImpl = fetch) {
  if (!isLoopbackUrl(bridgeUrl)) return { sent: false, line: 'g7 回報略過：只接受 loopback 橋接。' };
  let runId = null;
  try {
    const res = await withTimeout(fetchImpl, new URL('/autopilot', bridgeUrl), { method: 'GET' });
    if (res.ok) {
      const data = await res.json();
      runId = typeof data?.runId === 'string' ? data.runId : null;
    }
  } catch {
    return { sent: false, line: 'g7 回報略過：讀不到橋接 /autopilot。' };
  }
  if (runId === null) return { sent: false, line: 'g7 回報略過：自動驗收沒在跑（沒有 runId）。' };
  const body = buildReportBody(report, runId);
  if (body === null) return { sent: false, line: 'g7 回報略過：結果不符合固定格式，不送出。' };
  try {
    const res = await withTimeout(fetchImpl, new URL('/g7/report', bridgeUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    if (res.ok) return { sent: true, line: 'g7 回報已送出。' };
    let err = '';
    try { err = String((await res.json())?.error ?? ''); } catch { /* 沒有本文 */ }
    err = /^[a-z_]{1,32}$/.test(err) ? err : 'unknown';
    if (res.status === 409) return { sent: false, line: `g7 回報被橋接拒絕（409 ${err}）：不重試。` };
    return { sent: false, line: `g7 回報失敗（${res.status} ${err}）：不重試。` };
  } catch {
    return { sent: false, line: 'g7 回報失敗：橋接沒有回應，不重試。' };
  }
}
