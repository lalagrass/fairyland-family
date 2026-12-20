// F34 (#138)：g7 無畫面驗收。用 headless 瀏覽器開 family 頁面連橋接（WS /plugin），自動走一遍 UA4 採集／補給新路徑，
// 把每一步的結果印成 JSON。瀏覽器永遠是 headless（不會出現在螢幕上），跑完（含失敗、被中斷）一定關掉瀏覽器與 vite。
//
//   node scripts/g7_headless_check.mjs --bridge http://127.0.0.1:<橋接埠> [--confirm-live] [--out <報告檔>] [--vite-port 3138]
//   FM7_PLAYWRIGHT=/tmp/pw/node_modules/playwright node scripts/g7_headless_check.mjs ...
//
// - 一定要給 --bridge（不預設任何埠）。只接受 loopback。
// - 橋接不是 --demo 時要加 --confirm-live（採集／補給會讓角色真的走路、買工具、採集）。
// - 結果寫 stdout 與 --out：{schema, version, overall, steps:[{id,state,code}]}，全是固定代碼，沒有名稱、座標或畫面。
// - 跑完後把同一份結果送到橋接 POST /g7/report（先 GET /autopilot 取 runId；只試一次）。自動驗收沒在跑（沒有 runId）、
//   409 stale_run／no_autopilot 或連不上都只在 stderr 印一行，不影響結束碼。--no-report 可關掉回報。
// - 結束碼：0 通過或部分通過、1 有失敗、2 沒執行（缺 playwright、橋接連不上、少了 --confirm-live）。
// 找不到 playwright 時結束碼 2。不要把 playwright 加進 dependencies。

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sendG7Report, isLoopbackUrl } from './g7_report_client.mjs';
import { launchChromium } from './lib/headless_browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : def; };
const flag = name => process.argv.includes(name);

const bridge = arg('--bridge', '');
const vitePort = Number(arg('--vite-port', '3138'));
const outFile = arg('--out', '');
const confirmLive = flag('--confirm-live');
const noReport = flag('--no-report');

function bail(msg, code = 2) {
  console.error(msg);
  process.exit(code);
}

let bridgeUrl;
try {
  bridgeUrl = new URL(bridge);
} catch {
  bail('需要 --bridge http://127.0.0.1:<埠>');
}
if (!isLoopbackUrl(bridgeUrl)) bail('只接受 loopback 橋接。');

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    // 本專案沒有這個依賴。
  }
  for (const hint of [process.env.FM7_PLAYWRIGHT, '/tmp/pw/node_modules/playwright'].filter(Boolean)) {
    try {
      const entry = hint.endsWith('.js') ? hint : path.join(hint, 'index.js');
      return await import(pathToFileURL(entry).href);
    } catch {
      // 試下一個
    }
  }
  return null;
}

const loaded = await loadPlaywright();
const playwright = loaded?.chromium ? loaded : loaded?.default;
if (!playwright?.chromium) bail('待實機確認：找不到 playwright，沒有執行。指令見 scripts/g7_headless_check.mjs 檔頭。');

let health;
try {
  health = await (await fetch(new URL('/health', bridgeUrl))).json();
} catch {
  bail('連不上橋接 /health。');
}
if (health?.demo !== true && !confirmLive) bail('這不是 --demo 橋接：採集／補給會操作角色，請確認後加 --confirm-live。');

const pageUrl = `http://127.0.0.1:${vitePort}/family/?host=wine&bridge=${encodeURIComponent(bridgeUrl.origin)}`;
const vite = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
  cwd: root,
  stdio: ['ignore', 'pipe', 'pipe'],
});
let viteLog = '';
vite.stdout.on('data', c => { viteLog += c; });
vite.stderr.on('data', c => { viteLog += c; });

let browser = null;
const cleanup = async () => {
  try { await browser?.close(); } catch { /* 已關 */ }
  if (!vite.killed) vite.kill('SIGTERM');
};
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { void cleanup().finally(() => process.exit(130)); });

async function waitForServer() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error(`vite 已結束 ${vite.exitCode}\n${viteLog}`);
    try {
      if ((await fetch(pageUrl)).ok) return;
    } catch {
      // 還沒起來
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`vite 沒有在 30 秒內回應\n${viteLog}`);
}

let report = null;
let exitCode = 0;
try {
  await waitForServer();
  // headless 一定開著：沒有視窗、不搶焦點。
  browser = await launchChromium(playwright.chromium, { headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // 只記錄送給 /plugin 的指令型別，其餘一概不留。
  await page.addInitScript(() => {
    const sent = [];
    window.__g7Sent = sent;
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) {
        super(url, protocols);
        if (String(url).includes('/plugin')) {
          const send = this.send.bind(this);
          this.send = data => {
            try { const t = JSON.parse(String(data))?.command?.type; if (t) sent.push(t); } catch { /* 非指令 */ }
            return send(data);
          };
        }
      }
    };
  });
  // vite 第一次跑會重新打包相依套件並重載頁面，所以頁面沒準備好時重開一次。
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(pageUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.__family?.controller), null, { timeout: 30000 });
      break;
    } catch (err) {
      if (attempt >= 3) throw err;
    }
  }
  try {
    report = await page.evaluate(async () => {
      const { runG7Walk } = await import('/family/src/wine/g7Walk.ts');
      const ctrl = window.__family.controller;
      try {
        return await runG7Walk(ctrl, { sent: () => window.__g7Sent });
      } finally {
        // 任何情況（例外、逾時）都停掉佇列，不把角色留在半路。
        ctrl.perform({ kind: 'QUEUE_STOP', label: 'g7 收尾' });
      }
    });
  } catch (err) {
    report = { schema: 'family-g7-walk', version: 1, overall: 'failed', steps: [{ id: 'connect', state: 'failed', code: 'script_error' }] };
    console.error(`g7 腳本例外：${err instanceof Error ? err.name : 'error'}`);
  }
  exitCode = report.overall === 'failed' ? 1 : 0;
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  exitCode = 2;
} finally {
  await cleanup();
}

if (report) {
  const text = `${JSON.stringify(report, null, 2)}\n`;
  process.stdout.write(text);
  if (outFile) {
    mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    writeFileSync(outFile, text);
  }
  if (!noReport) {
    // 只在已確認過的橋接上回報（demo 或 --confirm-live，前面已檢查）；失敗不改結束碼。
    const sent = await sendG7Report(bridgeUrl, report);
    console.error(sent.line);
  }
}
process.exit(exitCode);
