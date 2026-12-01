// F23 (#107) headless panel check against a fairyland demo bridge (no browser, no window, no game).
//   fairyland:  python3 -m tools.observe.wine_acceptance_e2e --serve 4284        (synthetic bridge, loopback only)
//   here:       npx tsx scripts/f23_panel_check.tsx --bridge http://127.0.0.1:4284 [--timeout-s 420]
// Uses the real WineBridgeClient (real HTTP) and server-renders the real panel at every change. The button press is the
// client call the button's onClick makes (`acceptanceStart`); stopping is not exercised here (unit test + fairyland tests cover /stop).
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WineAcceptance } from '../src/panels/WineAcceptance';
import { WineBridgeClient } from '../src/wine/wineBridgeClient';

const arg = (name: string, def: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const base = arg('--bridge', 'http://127.0.0.1:4284');
const timeoutMs = Number(arg('--timeout-s', '420')) * 1000;
let failed = 0;
const check = (ok: boolean, name: string) => { console.log(`${ok ? '  PASS' : '  FAIL'}: ${name}`); if (!ok) failed++; };

class NoSocket { onopen = null; onmessage = null; onclose = null; onerror = null; close() {} }
const client = new WineBridgeClient({ webSocketCtor: NoSocket as never });
if (!(await client.connect(base))) { console.error('cannot reach the bridge'); process.exit(2); }
const html = () => renderToStaticMarkup(<WineAcceptance client={client} snap={client.getSnapshot()} connected running={false} />);

const idle = html();
check(idle.includes('實機驗收') && !idle.includes('disabled=""'), '閒置時有可按的「實機驗收」鈕');
const t0 = Date.now();
await client.acceptanceStart();
let last = '';
const seen = new Set<string>();
let finalHtml = '';
while (Date.now() - t0 < timeoutMs) {
  await client.refreshStatus();
  const acc = client.getSnapshot().status?.acceptance;
  const line = (acc?.steps ?? []).map(s => `${s.id}:${s.state}`).join(' ');
  if (line !== last) { console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${acc?.state}  ${line}`); last = line; }
  const h = html();
  for (const k of ['前置檢查：進行中', '找位址：進行中', '10 場戰鬥：進行中', '前置檢查：通過', '找位址：通過', '10 場戰鬥：通過']) if (h.includes(k)) seen.add(k);
  if (acc && acc.running === false && acc.state !== 'idle') { finalHtml = h; break; }
  await new Promise(r => setTimeout(r, 1000));
}
const acc = client.getSnapshot().status?.acceptance;
check(acc?.state === 'passed', `驗收結果 passed（實際 ${acc?.state}）`);
check(['前置檢查：通過', '找位址：通過', '10 場戰鬥：通過'].every(k => seen.has(k)), '三步都顯示過「通過」');
check(seen.has('10 場戰鬥：進行中'), '戰鬥進行中有顯示進度');
check(finalHtml.includes('已完成，不用貼任何東西。') && finalHtml.includes(`證據包資料夾：${acc?.evidenceName}`) && /accept-\d{8}-\d{6}/.test(finalHtml), '完成：證據包資料夾名稱與完成句');
check(!/0x[0-9a-f]/i.test(finalHtml) && !finalHtml.includes('exe+'), '畫面沒有位址');
check(acc?.stateSource === 'memory', '狀態來源已換成記憶體');
client.disconnect();
console.log(failed ? `\n${failed} failed` : '\nF23 panel check: PASS');
process.exit(failed ? 1 : 0);
