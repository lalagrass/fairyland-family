// F12：390／768／1440 沒有水平溢出，窄版底部分頁，每個面板點得到，觸控目標至少 44px，
// 角色切換在每一頁都看得到。截圖只在失敗時寫進 test-results/f12-shots/。
//
//   FM7_PLAYWRIGHT=/tmp/pw/node_modules/playwright node scripts/f12_layout_check.mjs
//   node scripts/f12_layout_check.mjs --skip-hold
//
// 找不到 playwright 時結束碼 2。不要把 playwright 加進 dependencies。
// 用回放快照，不含原版素材。--skip-hold 略過最後 5 分鐘 pageerror 監看。

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChromium } from './lib/headless_browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 3112;
const base = `http://127.0.0.1:${port}/family/?replay=1&loop=1`;
const shotDir = path.join(root, 'test-results', 'f12-shots');
const skipHold = process.argv.includes('--skip-hold');
const widths = [390, 768, 1440];

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    // 本專案沒有這個依賴。
  }
  const candidates = [process.env.FM7_PLAYWRIGHT, '/tmp/pw/node_modules/playwright'].filter(Boolean);
  for (const hint of candidates) {
    try {
      const entry = hint.endsWith('.js') ? hint : path.join(hint, 'index.js');
      return await import(pathToFileURL(entry).href);
    } catch {
      // 下一個候選。
    }
  }
  return null;
}

const loaded = await loadPlaywright();
const playwright = loaded?.chromium ? loaded : loaded?.default;
if (!playwright?.chromium) {
  console.error('待實機確認：找不到 playwright，沒有跑 F12 版面驗收。');
  process.exit(2);
}

const vite = spawn(
  process.execPath,
  [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
  { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
);
let viteLog = '';
vite.stdout.on('data', c => { viteLog += c; });
vite.stderr.on('data', c => { viteLog += c; });
const stopVite = () => {
  if (vite.exitCode !== null) return;
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { vite.kill('SIGTERM'); }
};

async function waitForServer() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error(`vite 已結束 ${vite.exitCode}\n${viteLog}`);
    try {
      const res = await fetch(base);
      if (res.ok) return;
    } catch {
      // 還沒起來
    }
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error(`vite 沒有在 20 秒內回應\n${viteLog}`);
}

let failed = 0;
let page = null;
const pageErrors = [];
const check = async (ok, name, shot) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (ok) return;
  failed++;
  if (page && shot) {
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `${shot}.png`), fullPage: true }).catch(() => {});
    console.log(`  失敗截圖：${path.join(shotDir, `${shot}.png`)}`);
  }
};

async function overflow() {
  return page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth };
  });
}

async function assertNoOverflow(label) {
  const box = await overflow();
  await check(box.scrollWidth <= box.innerWidth + 1, `${label}：沒有水平溢出（${box.scrollWidth}/${box.innerWidth}）`, `overflow-${label}`);
}

async function visibleTargets() {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll('button, [role="tab"], select, input:not([type="checkbox"]):not([type="radio"])')];
    const bad = [];
    for (const el of nodes) {
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      if (r.width < 44 || r.height < 44) {
        bad.push({
          tag: el.tagName,
          testid: el.getAttribute('data-testid') || '',
          text: (el.textContent || '').trim().slice(0, 24),
          w: Math.round(r.width),
          h: Math.round(r.height),
        });
      }
    }
    return bad;
  });
}

async function assertTargets(label) {
  const bad = await visibleTargets();
  const sample = bad.slice(0, 6).map(b => `${b.tag}#${b.testid || b.text} ${b.w}x${b.h}`).join('; ');
  await check(bad.length === 0, `${label}：可見控制項至少 44px${bad.length ? `（${bad.length}：${sample}）` : ''}`, `target-${label}`);
}

async function injectMembers() {
  await page.evaluate(async () => {
    const { PROTOCOL_VERSION } = await import('/family/src/protocol/index.ts');
    const ctrl = window.__family.controller;
    if ((ctrl.state.members ?? []).length >= 2) return;
    const cid = ctrl.state.characterId;
    const snap = JSON.parse(JSON.stringify(ctrl.state.snapshot));
    const member = (id, name) => ({
      characterId: id, name, level: 5, mapId: snap.mapId, mapName: snap.mapName, region: snap.region ?? null,
      x: 100, y: 100, gold: 10, satiety: 90, inventoryCount: 0, inventoryCap: 40, inBattle: false, inventory: [], workSkills: {},
    });
    snap.family = {
      activeCharacterId: cid,
      maxSlots: 5,
      warehouse: snap.family?.warehouse ?? { gold: 0, cap: 200, items: [] },
      members: [member(cid, '甲'), member('char_f12_b', '乙')],
    };
    ctrl.receive({
      v: PROTOCOL_VERSION, characterId: cid, ts: Date.now(), kind: 'snapshot', seq: Date.now(), reason: 'REQUESTED', snapshot: snap,
    });
  });
  await page.locator('[data-testid="f10-member-char_f12_b"]').waitFor({ state: 'visible', timeout: 8000 });
}

async function assertCharacterSwitch(label) {
  const result = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('[data-testid^="f10-member-"]')];
    if (!buttons.length) return { ok: false, count: 0 };
    const boxes = buttons.map(el => {
      const r = el.getBoundingClientRect();
      return { disabled: el.disabled, w: r.width, h: r.height, top: r.top, bottom: r.bottom };
    });
    const ok = boxes.length >= 2 && boxes.every(b =>
      !b.disabled && b.w >= 44 && b.h >= 44 && b.top >= -1 && b.bottom <= window.innerHeight + 1,
    );
    return { ok, count: boxes.length };
  });
  await check(result.ok, `${label}：角色切換在這一頁可見、可按、至少 44px（${result.count}）`, `switch-${label}`);
}

async function show(selector) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded();
  await loc.waitFor({ state: 'visible', timeout: 8000 });
}

// F27 版面：[頁面, 名稱, 目標, 先點的控制項]。
const TAB = label => `[data-testid="character-workbench"] [role="tab"]:text-is("${label}")`;
const panels = [
  ['map', '遊戲畫面', '[data-testid="game-stage-panel"]'],
  ['map', '世界地圖', '[data-testid="world-map-panel"]'],
  ['overview', '家族總覽', '[data-testid="family-overview"]'],
  ['character', '角色', '[data-testid="character-stats"]', TAB('角色與物品')],
  ['character', '物品欄', '[data-testid="inventory-panel"]', TAB('角色與物品')],
  ['character', '練功', '[data-testid="wine-training-panel"]', '[data-testid="tab-wine"]'],
  ['character', '停機條件步驟', '[data-testid="char-strategy-panel"]', '[data-testid="train-step-btn-stop"]'],
  ['character', '派工', '[data-testid="dispatch-panel"]', TAB('任務與採集')],
  ['character', '任務卡', '[data-testid="quest-cards"]', TAB('任務與採集')],
  ['character', '技能', '[data-testid="skill-panel"]', TAB('技能')],
  ['map', '視窗尋路', '[data-testid="wine-path-panel"]', '[data-testid="tab-wine-path"]'],
  ['settings', '系統設定', '[data-testid="f10-view-mode"]'],
  ['settings', '本機連線與診斷', '[data-testid="wine-diagnostics"]'],
  ['logs', '事件流', '[data-testid="log"]'],
];
const PAGE_LABELS = { character: '角色', overview: '總覽', map: '地圖', logs: '紀錄' };

async function goPage(id, narrow) {
  await page.evaluate(() => window.scrollTo(0, 0));
  if (!narrow) await page.locator(`[data-testid="nav-${id}"]`).click();
  else if (id === 'settings') await page.locator('[data-testid="header-settings-btn"]').click();
  else await page.locator('[data-testid="mobile-tabs"] [role="tab"]', { hasText: PAGE_LABELS[id] }).click();
}

let browser = null;
try {
  await waitForServer();
  browser = await launchChromium(playwright.chromium);
  page = await browser.newPage();
  page.on('pageerror', e => pageErrors.push(e.message));
  // 回放驗收不碰本機正在跑的橋接。
  await page.route(/127\.0\.0\.1:(4180|4182|4185)\//, r => r.abort());

  for (const width of widths) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="character-stats"]', { timeout: 15000 });
    await injectMembers();
    const narrow = width <= 768;
    const tabs = page.locator('[data-testid="mobile-tabs"]');
    const tabDisplay = await tabs.evaluate(el => getComputedStyle(el).display);
    if (narrow) {
      const box = await tabs.boundingBox();
      const fixed = await tabs.evaluate(el => getComputedStyle(el).position === 'fixed');
      await check(tabDisplay === 'flex' && fixed && box && box.y > 700, `${width}：底部分頁導覽`, `tabs-${width}`);
    } else {
      await check(tabDisplay === 'none', `${width}：寬螢幕不顯示底部分頁`, `tabs-${width}`);
    }
    await assertNoOverflow(String(width));
    await assertCharacterSwitch(`${width}-start`);

    for (const [pageId, name, selector, sub] of panels) {
      // 寬螢幕的事件流固定在右欄，導覽列的「紀錄」頁在手機才需要切換。
      await goPage(pageId, narrow);
      if (sub) await page.locator(sub).click();
      await show(selector);
      await check(await page.locator(selector).first().isVisible(), `${width}：${name} 點得到`, `panel-${width}-${name}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      if (!(await page.locator('[data-testid="log-drawer"]').count())) await assertCharacterSwitch(`${width}-${name}`);
      await assertNoOverflow(`${width}-${name}`);
      if (narrow) await assertTargets(`${width}-${name}`);
      // 手機的紀錄是抽屜，看完收起。
      const close = page.locator('[data-testid="log-drawer-close"]');
      if (await close.count()) await close.click();
    }
    if (!narrow) await assertTargets(`${width}-panels`);
    await goPage('character', narrow);

    const second = page.locator('[data-testid="f10-member-char_f12_b"]');
    const enabled = await second.isEnabled();
    await second.click();
    await assertCharacterSwitch(`${width}-click`);
    await check(enabled, `${width}：第二個角色的切換按鈕可按`, `switch-click-${width}`);
  }

  if (!skipHold) {
    const before = pageErrors.length;
    const deadline = Date.now() + 5 * 60 * 1000;
    while (Date.now() < deadline) await page.waitForTimeout(15000);
    await check(pageErrors.length === before, `5 分鐘回放 0 個新 pageerror（共 ${pageErrors.length}）`, 'hold');
    if (pageErrors.length) console.log(pageErrors.slice(0, 5).join('\n'));
  } else {
    console.log('SKIP 5 分鐘回放（--skip-hold）');
  }
} catch (err) {
  failed++;
  console.error(`FAIL 腳本中斷：${err instanceof Error ? err.message : err}`);
  if (page) {
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, 'crash.png'), fullPage: true }).catch(() => {});
  }
} finally {
  await browser?.close().catch(() => {});
  stopVite();
}

if (failed) process.exit(1);
console.log('F12 layout check passed');
