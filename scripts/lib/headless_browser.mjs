// 所有「由腳本啟動的瀏覽器」都必須走這支。
//
// 為什麼：完整版 /Applications/Google Chrome.app 啟動時會碰 macOS 登入鑰匙圈，
// 在 SecurityAgent 彈出「找不到鑰匙圈來儲存『Chrome』」（錯誤 -25307），直接出現在使用者螢幕上。
// 規則：測試啟動的瀏覽器不得讓任何視窗出現在使用者螢幕上。
//
// 做法：一律帶 --use-mock-keychain 與 --password-store=basic、用丟棄式 user-data-dir、
// 不跳首次執行／預設瀏覽器提示；優先用 Playwright 的 chrome-headless-shell／內建 Chromium，
// 只有明確需要時（allowFullChrome）才退到完整版 Chrome，且同樣帶上述旗標。
// 護欄測試 scripts/lib/headless_browser.test.mjs 會擋掉繞過本檔的啟動點。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const KEYCHAIN_SAFE_ARGS = Object.freeze(['--use-mock-keychain', '--password-store=basic']);
export const QUIET_ARGS = Object.freeze([
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--mute-audio',
]);

export const FULL_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** 丟棄式 profile 目錄（OS temp 下）；呼叫端負責清理。 */
export function makeThrowawayProfileDir(prefix = 'fl-headless-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** 合併旗標並去重；保證含 keychain 兩旗標。 */
export function chromeArgs(extra = []) {
  const out = [];
  for (const a of [...KEYCHAIN_SAFE_ARGS, ...extra]) if (!out.includes(a)) out.push(a);
  return out;
}

function cacheRoots() {
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0') {
    roots.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }
  roots.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  roots.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  return roots;
}

function findInCache(prefix, rel) {
  for (const root of cacheRoots()) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root).sort().reverse()) {
      if (!entry.startsWith(prefix)) continue;
      for (const r of rel) {
        const exe = path.join(root, entry, ...r);
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return null;
}

/** Playwright 的 chrome-headless-shell（沒有視窗、不碰鑰匙圈）。 */
export function findHeadlessShell() {
  return findInCache('chromium_headless_shell-', [
    ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
    ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
    ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
    ['chrome-headless-shell-linux-arm64', 'chrome-headless-shell'],
    ['chrome-linux', 'headless_shell'],
    ['chrome-linux64', 'chrome-headless-shell'],
  ]);
}

/** Playwright 內建 Chromium（Chrome for Testing）。 */
export function findBundledChromium() {
  return findInCache('chromium-', [
    ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-linux', 'chrome'],
    ['chrome-linux64', 'chrome'],
  ]);
}

/**
 * 解析要啟動的瀏覽器執行檔。
 * 順序：executablePath／環境變數 HEADLESS_BROWSER_PATH → chrome-headless-shell → 內建 Chromium →
 * （僅 allowFullChrome）完整版 Google Chrome。找不到就丟錯，不會默默用完整版。
 * needsFullBrowser：測的功能 chrome-headless-shell 沒有（例如往返快取）時，跳過 headless-shell，
 * 先用內建 Chromium（Chrome for Testing，--headless=new），再依 allowFullChrome 才用完整版 Chrome。
 * 無論選到哪個，呼叫端拿到的參數都含 --use-mock-keychain --password-store=basic。
 * 回傳 { path, kind: 'headless-shell' | 'chromium' | 'full-chrome' | 'custom' }。
 */
export function resolveBrowser({ allowFullChrome = false, needsFullBrowser = false, executablePath } = {}) {
  const explicit = executablePath || process.env.HEADLESS_BROWSER_PATH;
  if (explicit && fs.existsSync(explicit)) return { path: explicit, kind: 'custom' };
  if (!needsFullBrowser) {
    const shell = findHeadlessShell();
    if (shell) return { path: shell, kind: 'headless-shell' };
  }
  const bundled = findBundledChromium();
  if (bundled) return { path: bundled, kind: 'chromium' };
  if (allowFullChrome && fs.existsSync(FULL_CHROME_PATH)) return { path: FULL_CHROME_PATH, kind: 'full-chrome' };
  throw new Error(
    '找不到無視窗瀏覽器。請執行 npx playwright install chromium-headless-shell，' +
      '或設 HEADLESS_BROWSER_PATH；完整版 Chrome 只有在呼叫端明確 allowFullChrome 時才會使用。',
  );
}

/**
 * 給 CDP（--remote-debugging-port）用的完整 spawn 參數。
 * 回傳 { command, args, kind, userDataDir, cleanup }。userDataDir 未給時建丟棄式目錄。
 */
export function cdpChromeCommand({
  debugPort,
  userDataDir,
  extraArgs = [],
  allowFullChrome = false,
  needsFullBrowser = false,
  executablePath,
} = {}) {
  const b = resolveBrowser({ allowFullChrome, needsFullBrowser, executablePath });
  const dir = userDataDir ?? makeThrowawayProfileDir();
  const own = userDataDir === undefined;
  fs.mkdirSync(dir, { recursive: true });
  const headless = b.kind === 'full-chrome' || b.kind === 'chromium' ? '--headless=new' : '--headless';
  const args = chromeArgs([
    headless,
    ...(debugPort ? [`--remote-debugging-port=${debugPort}`] : []),
    `--user-data-dir=${dir}`,
    ...QUIET_ARGS,
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...extraArgs,
  ]);
  return {
    command: b.path,
    args,
    kind: b.kind,
    userDataDir: dir,
    cleanup: () => {
      if (own) fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Playwright 的 launch 選項：一律無視窗（除非 HEADED=1 明示要看）並帶 keychain 旗標。 */
export function playwrightLaunchOptions(opts = {}) {
  return {
    headless: true,
    ...opts,
    args: chromeArgs([...(opts.args ?? [])]),
  };
}

/** 取代 `chromium.launch()`：所有 Playwright 啟動都走這裡。 */
export function launchChromium(chromium, opts = {}) {
  return chromium.launch(playwrightLaunchOptions(opts));
}
