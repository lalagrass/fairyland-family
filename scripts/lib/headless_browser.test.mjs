// 護欄＋helper 單元測試：npm test 會跑。
// 規則：任何會啟動瀏覽器的腳本都必須經過 scripts/lib/headless_browser.mjs，
// 該 helper 一定帶 --use-mock-keychain 與 --password-store=basic（避免 macOS 鑰匙圈彈窗）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  KEYCHAIN_SAFE_ARGS,
  chromeArgs,
  cdpChromeCommand,
  playwrightLaunchOptions,
  launchChromium,
  resolveBrowser,
  findHeadlessShell,
} from './headless_browser.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SELF = new Set([
  'scripts/lib/headless_browser.mjs',
  'scripts/lib/headless_browser.test.mjs',
  'scripts/lib/headless_browser.allowlist.json',
]);
const ROOTS = ['scripts', 'test', 'tools', 'packages', 'src'];
const EXTS = new Set(['.mjs', '.js', '.ts', '.mts', '.tsx', '.py', '.sh', '.command']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'build', '__pycache__']);

/** 直接啟動瀏覽器的徵兆；命中就必須走 helper（或列入 allowlist）。 */
export const LAUNCH_PATTERNS = [
  { name: 'playwright launch', re: /\b(?:chromium|firefox|webkit)\s*\.\s*(?:launch|launchPersistentContext|connectOverCDP)\s*\(/ },
  { name: 'puppeteer', re: /\bpuppeteer(?:-core)?\b[^\n]*\.(?:launch|connect)\s*\(|from\s+['"]puppeteer/ },
  { name: 'remote-debugging-port', re: /--remote-debugging-port/, helperOk: true },
  { name: 'full Chrome binary', re: /Google Chrome\.app\/Contents\/MacOS|google-chrome(?:-stable)?['"\s]|chrome\.exe/ },
  { name: 'open -a Chrome', re: /\bopen\s+-n?a\s+["']?(?:Google Chrome|Chromium)/ },
  { name: 'headless shell binary', re: /chrome-headless-shell|headless_shell/, helperOk: true },
  { name: 'headless flag', re: /['"`]--headless(?:=new)?['"`]/, helperOk: true },
];

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (EXTS.has(path.extname(e.name))) yield full;
  }
}

export function loadAllowlist(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const problems = [];
  const map = new Map();
  for (const ent of j.entries ?? []) {
    if (!ent.path || typeof ent.reason !== 'string' || ent.reason.trim().length < 8) {
      problems.push(`allowlist 項目缺 path 或 reason：${JSON.stringify(ent)}`);
    } else map.set(ent.path, ent.reason);
  }
  return { map, problems };
}

/** 掃描一組 {rel, text}，回傳違規訊息陣列。純函式，方便用合成違規測試。 */
export function findViolations(files, allow = new Map()) {
  const out = [];
  for (const { rel, text } of files) {
    if (SELF.has(rel) || allow.has(rel)) continue;
    const importsHelper = /from\s+['"][^'"]*headless_browser\.mjs['"]|from\s+['"][^'"]*pw_browser\.mjs['"]/.test(text);
    // helperOk 的徵兆（CDP 埠、headless 旗標、shell 路徑）在「已 import helper」的檔案裡是正常的（例如讀回 helper 產生的埠號）。
    const hits = LAUNCH_PATTERNS.filter((p) => p.re.test(text) && !(p.helperOk && importsHelper));
    if (hits.length) {
      out.push(`${rel}：直接啟動瀏覽器（${hits.map((h) => h.name).join('、')}）。請改走 scripts/lib/headless_browser.mjs，或在 headless_browser.allowlist.json 登記並寫 reason`);
    }
    const usesHelper = /\b(?:launchChromium|cdpChromeCommand|playwrightLaunchOptions|resolveBrowser)\b/.test(text);
    if (usesHelper && !/headless_browser\.mjs/.test(text)) {
      out.push(`${rel}：用了 helper 的函式卻沒 import headless_browser.mjs`);
    }
  }
  return out;
}

function collect() {
  const files = [];
  for (const r of ROOTS) {
    const dir = path.join(REPO, r);
    if (!fs.existsSync(dir)) continue;
    for (const f of walk(dir)) {
      files.push({ rel: path.relative(REPO, f).split(path.sep).join('/'), text: fs.readFileSync(f, 'utf8') });
    }
  }
  return files;
}

test('護欄：repo 內沒有繞過 helper 的瀏覽器啟動點', () => {
  const { map, problems } = loadAllowlist(path.join(REPO, 'scripts/lib/headless_browser.allowlist.json'));
  assert.deepEqual(problems, []);
  const files = collect();
  for (const p of map.keys()) assert.ok(files.some((f) => f.rel === p), `allowlist 指到不存在的檔案：${p}`);
  assert.deepEqual(findViolations(files, map), []);
});

test('護欄：確實抓得到合成違規（證明不是空轉）', () => {
  const bad = [
    { rel: 'scripts/x1.mjs', text: "const b = await chromium.launch();" },
    { rel: 'scripts/x2.mjs', text: "spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new'])" },
    { rel: 'scripts/x3.mjs', text: "args.push(`--remote-debugging-port=${p}`)" },
    { rel: 'scripts/x6.mjs', text: "import { cdpChromeCommand } from './lib/headless_browser.mjs'; spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [])" },
    { rel: 'tools/x4.py', text: 'subprocess.run(["open", "-a", "Google Chrome"])'.replace('["open", "-a", "Google Chrome"]', '"open -a Google Chrome x"') },
    { rel: 'scripts/x5.mjs', text: "const b = await launchChromium(chromium);" },
  ];
  const v = findViolations(bad);
  for (const f of ['x1', 'x2', 'x3', 'x4', 'x5', 'x6']) assert.ok(v.some((m) => m.includes(`${f}.`)), `應抓到 ${f}`);
  const good = [{ rel: 'scripts/ok.mjs', text: "import { launchChromium } from './lib/headless_browser.mjs';\nawait launchChromium(chromium);" }];
  assert.deepEqual(findViolations(good), []);
  const allowed = new Map([['scripts/x1.mjs', '有理由']]);
  assert.equal(findViolations([bad[0]], allowed).length, 0);
});

test('護欄：allowlist 項目沒有 reason 會失敗', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-allow-'));
  const f = path.join(tmp, 'a.json');
  fs.writeFileSync(f, JSON.stringify({ entries: [{ path: 'scripts/a.mjs' }, { path: 'scripts/b.mjs', reason: '' }] }));
  assert.equal(loadAllowlist(f).problems.length, 2);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('helper：所有出口都帶 keychain 兩旗標', () => {
  for (const flag of ['--use-mock-keychain', '--password-store=basic']) {
    assert.ok(KEYCHAIN_SAFE_ARGS.includes(flag));
    assert.ok(chromeArgs().includes(flag));
    assert.ok(chromeArgs(['--foo', flag]).filter((a) => a === flag).length === 1);
    assert.ok(playwrightLaunchOptions().args.includes(flag));
    assert.ok(playwrightLaunchOptions({ args: ['--x'] }).args.includes(flag));
  }
  assert.equal(playwrightLaunchOptions().headless, true);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-bin-'));
  const fake = path.join(tmp, 'fake-chrome');
  fs.writeFileSync(fake, '#!/bin/sh\n');
  const prev = process.env.HEADLESS_BROWSER_PATH;
  process.env.HEADLESS_BROWSER_PATH = fake;
  try {
    assert.equal(resolveBrowser().path, fake);
    const c = cdpChromeCommand({ debugPort: 1234, extraArgs: ['about:blank'] });
    assert.equal(c.command, fake);
    for (const flag of ['--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=1234']) {
      assert.ok(c.args.includes(flag), flag);
    }
    assert.ok(c.args.some((a) => a.startsWith('--headless')));
    const udd = c.args.find((a) => a.startsWith('--user-data-dir=')).slice('--user-data-dir='.length);
    assert.ok(path.resolve(udd).startsWith(path.resolve(os.tmpdir())), '丟棄式 profile 應在 OS temp 下');
    c.cleanup();
    assert.ok(!fs.existsSync(udd));
    assert.equal(cdpChromeCommand({ debugPort: 1, executablePath: fake, needsFullBrowser: true }).command, fake);
  } finally {
    if (prev === undefined) delete process.env.HEADLESS_BROWSER_PATH;
    else process.env.HEADLESS_BROWSER_PATH = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('helper：launchChromium 把旗標交給 playwright', async () => {
  let seen;
  await launchChromium({ launch: async (o) => (seen = o) }, { headless: true });
  assert.ok(seen.args.includes('--use-mock-keychain') && seen.args.includes('--password-store=basic'));
});

test('findHeadlessShell 認得 Linux 的 chrome-headless-shell-linux64 目錄', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-linux-'));
  const prev = process.env.PLAYWRIGHT_BROWSERS_PATH;
  try {
    const exe = path.join(root, 'chromium_headless_shell-9999', 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(exe, '');
    process.env.PLAYWRIGHT_BROWSERS_PATH = root;
    assert.equal(findHeadlessShell(), exe);
  } finally {
    if (prev === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = prev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
