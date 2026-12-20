import { Window } from 'happy-dom';
import ex from '../fixtures/protocol_examples.json';
import type { SnapshotMessage } from '../src/protocol';
import { applyMessage, initialState } from '../src/state';
import { isProblemStop, memberStatus, overviewColumn } from '../src/shell/attention';
import { assert, done, suite } from './helpers';

const win = new Window({ url: 'http://localhost/family/' });
Object.assign(globalThis, { window: win, document: win.document, localStorage: win.localStorage,
  MutationObserver: win.MutationObserver, NodeFilter: win.NodeFilter, Event: win.Event, CustomEvent: win.CustomEvent, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, Element: win.Element, Node: win.Node,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win) });
const { mountUi } = await import('../src/ui');
const { flushSync } = await import('react-dom');

suite('F27 名冊狀態歸類');
assert(!isProblemStop('USER_STOPPED') && !isProblemStop('DONE_TARGET') && isProblemStop('BAG_FULL'), '玩家停止與達標不算問題');
assert(memberStatus({ inBattle: false, workLabel: '工作甲' }).status === 'training', '有工作算練功中');
assert(memberStatus({ inBattle: false, workLabel: null }).status === 'idle', '沒事算閒置');

suite('F27 外框、合併名冊與需要處理');
const msg = structuredClone(ex.snapshot) as unknown as SnapshotMessage;
const base = applyMessage(initialState(), msg, 1);
const me = msg.snapshot.character;
const member = { ...me, characterId: base.characterId!, name: '甲', region: null, mapId: 'm', mapName: '測試地圖',
  inventory: [], workSkills: {}, activeWork: null, inventoryCount: 0, inventoryCap: 10, satiety: 90 };
const state = { ...base, members: [member] };
const mount = win.document.createElement('div');
win.document.body.appendChild(mount);
const ui = mountUi(mount as unknown as HTMLElement, 'TEST', () => null, () => null);
const aux = { nav: { phase: 'IDLE' as const, goal: null, route: [], text: '', skipped: [] }, strategy: 'MANUAL' as const, known: [], coordinatorMode: 'IDLE' as const };
ui.render(state, 'RUNNING', aux);
const q = (sel: string) => mount.querySelector(sel) as unknown as HTMLElement | null;
const id = (key: string) => q(`[data-testid="${key}"]`);
const text = () => mount.textContent ?? '';

for (const key of ['nav-rail', 'roster', 'event-column', 'cmd-input', 'work-queue', 'quest-panel', 'nav-panel', 'scene', 'f10-system', 'tab-wine', 'tab-wine-path', 'tab-wine-gather']) {
  assert(id(key) !== null, `功能仍在畫面上：${key}`);
}
assert(['header-wine-btn', 'header-wine-path-btn', 'header-wine-gather-btn'].every(k => id(k) === null), '頂部重複按鈕已拿掉');
assert(q('[data-source="game"]') !== null && q('[data-source="official"]') !== null, '名冊同時有遊戲與官方來源');
assert(id('attention-bar') === null && id('compare-panel') === null, '沒事時不顯示需要處理；一般模式沒有狀態對照');
assert(!/FX11|DV8|協調器|快照沒有|Wine|loopback/.test(text()), '一般模式沒有開發代號與 Wine／loopback 字眼');

flushSync(() => id('nav-map')!.click());
assert(!id('page-map')!.hidden && id('page-character')!.hidden, '左側導覽切換頁面');

const queue = { phase: 'IDLE' as const, jobs: [], activeJobIndex: 0, stopReason: 'BAG_FULL' as const, text: '工作佇列停止' };
ui.render(state, 'RUNNING', { ...aux, queue });
assert(id('roster-status')?.textContent === '需要處理' && id('attention-item') !== null, '異常停止列入需要處理');
flushSync(() => id('attention-item')!.click());
assert(!id('page-character')!.hidden, '點提示跳到角色頁');

ui.render(state, 'RUNNING', { ...aux, devMode: true });
assert(/FX11 \/ DV8/.test(text()) && text().includes('協調器') && id('compare-panel') !== null, '開發者模式保留診斷內容');

suite('F27 PR2 練功步驟、角色卡與診斷位置');
ui.render(state, 'RUNNING', aux);
const inside = (outer: string, key: string) => q(`[data-testid="${outer}"] [data-testid="${key}"]`) !== null;
assert(inside('train-card-slot', 'wine-start-btn') && inside('train-card-slot', 'wine-stop-btn'), '開始／停止在角色卡');
for (const key of ['wine-bridge-url', 'wine-connect-btn', 'wine-copy-diag', 'wine-input-mode', 'wine-memscan', 'wine-acceptance', 'wine-input-selftest']) {
  assert(inside('page-settings', key) && !inside('page-character', key), `診斷在設定與診斷頁：${key}`);
}
for (const [step, key] of [['patrol', 'wine-patrol-ax'], ['battle', 'f10-skill-policy'], ['battle', 'f24-battle-modes'], ['heal', 'wine-heal-pct'], ['heal', 'f10-inventory-rules'], ['capture', 'f24-targets'], ['stop', 'wine-stop-note'], ['stop', 'char-strategy-panel']]) {
  assert(inside(`train-step-${step}`, key), `步驟 ${step} 有 ${key}`);
}
assert(!id('train-step-patrol')!.hidden && id('train-step-stop')!.hidden, '預設只顯示第一步');
flushSync(() => id('train-step-btn-stop')!.click());
assert(id('train-step-patrol')!.hidden && !id('train-step-stop')!.hidden, '只顯示選中那步的設定');
suite('F27 PR3 分頁、地圖、總覽與手機抽屜');
for (const [outer, key] of [['page-character', 'quest-panel'], ['page-character', 'dispatch-panel'], ['page-character', 'work-queue'], ['page-map', 'wine-path-panel'], ['page-map', 'world-map-panel'], ['page-map', 'scene'], ['page-overview', 'family-overview'], ['page-overview', 'offline-recap']]) {
  assert(inside(outer!, key!), `${outer} 有 ${key}`);
}
assert(mount.querySelectorAll('[data-testid="character-stats"]').length === 1 && inside('character-stats', 'gold'), '角色數值只有一張表');
assert(['running', 'waiting', 'idle'].every(k => id(`overview-column-${k}`) !== null), '家族總覽三欄');
assert(inside('overview-column-idle', 'overview-item') && !inside('overview-column-running', 'overview-item'), '閒置角色在第三欄');
assert(overviewColumn('training') === 'running' && overviewColumn('training', 'PAUSED') === 'waiting' && overviewColumn('idle', undefined, true) === 'waiting'
  && overviewColumn('attention', 'PAUSED') === 'idle', '三欄歸類：需要處理優先，其次等待中');
const logTab = [...mount.querySelectorAll('[data-testid="mobile-tabs"] [role="tab"]')].find(el => el.textContent === '紀錄') as unknown as HTMLElement;
flushSync(() => logTab.click());
const drawer = () => win.document.querySelector('[data-testid="log-drawer"]');
assert(drawer()?.querySelector('[data-testid="cmd-input"]') !== null && drawer()?.querySelector('[data-testid="log"]') !== null, '手機「紀錄」打開抽屜，內含事件流與指令輸入');
assert(win.document.querySelectorAll('[data-testid="log"]').length === 1, '事件流只有一份');
flushSync(() => (win.document.querySelector('[data-testid="log-drawer-close"]') as unknown as HTMLElement).click());
assert(drawer() === null && id('cmd-input') !== null, '關閉抽屜後事件流回到右欄');
const chip = () => q('[data-testid="log-filter-tag"] [data-value="系統"]')!;
flushSync(() => chip().click());
assert(chip().getAttribute('aria-pressed') === 'true', '事件流標籤晶片可切換');
ui.unmount();
done();
