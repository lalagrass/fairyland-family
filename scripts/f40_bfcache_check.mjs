// F40 (#147)：headless 確認瀏覽器真的用往返快取，並檢查回來之後沒有重複計時器、控制器恢復運作。
// 不下載任何東西、不開視窗：用本機已有的 Playwright 內建 Chromium（沒有才用完整版 Chrome），一律無視窗、不碰鑰匙圈。
// 先 `npm run build`，再：  node scripts/f40_bfcache_check.mjs   （只開 127.0.0.1，回放模式，不連橋接、不連遊戲）
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cdpChromeCommand } from './lib/headless_browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
if (!existsSync(path.join(dist, 'index.html'))) { console.error('先執行 npm run build'); process.exit(2); }

// 往返快取要完整瀏覽器（chrome-headless-shell 內建停用），所以不用 headless-shell，
// 走 scripts/lib/headless_browser.mjs：先用 Playwright 內建 Chromium，再退到完整版 Chrome；
// 兩者都帶 --use-mock-keychain --password-store=basic，不碰 macOS 鑰匙圈、不會跳 SecurityAgent 視窗。
// FL_CHROME 可明確指定執行檔。
let chromeCmd;
try {
  chromeCmd = cdpChromeCommand({
    debugPort: 9400 + Math.floor(Math.random() * 400),
    userDataDir: mkdtempSync(path.join(os.tmpdir(), 'f40-chrome-')),
    needsFullBrowser: true,
    allowFullChrome: true,
    executablePath: process.env.FL_CHROME,
    extraArgs: ['--no-sandbox', '--enable-features=BackForwardCache', 'about:blank'],
  });
} catch (e) {
  console.error(`${e.message}（或用 FL_CHROME 指定）`);
  process.exit(2);
}

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/other.html') { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>other</title><p>other page</p>'); return; }
  if (!url.pathname.startsWith('/family/')) { res.writeHead(404); res.end(); return; }
  let rel = url.pathname.slice('/family/'.length) || 'index.html';
  let file = path.join(dist, rel);
  if (!file.startsWith(dist) || !existsSync(file)) file = path.join(dist, 'index.html');
  res.setHeader('Content-Type', mime[path.extname(file)] ?? 'application/octet-stream');
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
// 另一個頁面用不同站點（localhost），同站點的導覽不會換瀏覽實例，往返快取就不會啟用。
const otherOrigin = `http://localhost:${server.address().port}`;

const profile = chromeCmd.userDataDir;
const dbgPort = Number(chromeCmd.args.find(x => x.startsWith('--remote-debugging-port=')).split('=')[1]);
const proc = spawn(chromeCmd.command, chromeCmd.args, { stdio: 'ignore' });
const cleanup = () => { try { proc.kill(); } catch {} server.close(); try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);

const sleep = ms => new Promise(r => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json`)).json(); break; } catch { await sleep(250); } }
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => { ws.onopen = r; });
let nextId = 0;
const pending = new Map();
const events = [];
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } else if (m.method) events.push(m);
};
const send = (method, params = {}) => new Promise(r => { const id = ++nextId; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evalJs = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

let failed = 0;
const check = (ok, name, extra = '') => { console.log(`${ok ? '  PASS' : '  FAIL'}: ${name}${extra ? `（${extra}）` : ''}`); if (!ok) failed++; };

await send('Page.enable');
await send('Runtime.enable');
// 在每個新文件載入前：追蹤還沒被取消的 setInterval，並記錄 pageshow。
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  (() => {
    const active = new Set();
    const si = window.setInterval.bind(window), ci = window.clearInterval.bind(window);
    window.setInterval = (fn, ms, ...a) => { const id = si(fn, ms, ...a); active.add(id); return id; };
    window.clearInterval = id => { active.delete(id); return ci(id); };
    window.__activeIntervals = () => active.size;
    window.__marker = Math.random().toString(36).slice(2);
    window.__pageshows = [];
    window.addEventListener('pageshow', e => window.__pageshows.push(!!e.persisted));
  })();` });

const goto = async url => { await send('Page.navigate', { url }); await sleep(2500); };
const state = () => evalJs(`JSON.stringify({
  marker: window.__marker, intervals: window.__activeIntervals?.(), pageshows: window.__pageshows,
  suspended: window.__family?.controller?.isSuspended?.(), status: window.__family?.controller?.status?.(),
  nav: performance.getEntriesByType('navigation')[0]?.type })`).then(JSON.parse);

try {
  await goto(`${origin}/family/?replay=1`);
  await sleep(1500);
  const first = await state();
  check(first.status === 'RUNNING' && first.suspended === false, '一般載入：控制器運作中', JSON.stringify(first));
  check(first.pageshows.length === 1 && first.pageshows[0] === false, '一般載入的 pageshow.persisted=false');
  const baseline = first.intervals;

  let reused = 0;
  for (let round = 1; round <= 3; round++) {
    events.length = 0;
    await goto(`${otherOrigin}/other.html`);
    const hist = (await send('Page.getNavigationHistory')).result;
    await send('Page.navigateToHistoryEntry', { entryId: hist.entries[hist.currentIndex - 1].id });
    await sleep(3500);
    const s = await state();
    const notUsed = events.find(e => e.method === 'Page.backForwardCacheNotUsed');
    const fromCache = s.marker === first.marker && s.pageshows.at(-1) === true;
    if (fromCache) reused++;
    console.log(`  第 ${round} 次返回：${fromCache ? '使用往返快取' : '沒有用往返快取（重新載入）'}${notUsed ? ' 原因=' + JSON.stringify(notUsed.params.notRestoredExplanations?.map(x => x.reason)) : ''}`);
    check(s.status === 'RUNNING' && s.suspended === false, `第 ${round} 次返回後控制器恢復並回到 RUNNING`, JSON.stringify(s));
    check(s.intervals === baseline || !fromCache, `第 ${round} 次返回後計時器數量不變`, `基準 ${baseline}，現在 ${s.intervals}`);
    if (!fromCache) { /* 重新載入：基準重新取，標記也換了 */ first.marker = s.marker; }
  }
  console.log(`往返快取實際使用 ${reused}/3 次`);
  check(reused === 3, '三次往返都真的走往返快取（headless 確認）');
} finally {
  ws.close();
  cleanup();
}
process.exit(failed ? 1 : 0);
