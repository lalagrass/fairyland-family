/**
 * F32（fairyland-family#134）：任務總覽的分組、篩選與前置鏈。任務、區域、NPC 全部是虛構資料。
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';
import type { SnapshotQuestEntry, StaticRegion } from '../src/protocol/index';
import { questCardModels, type QuestCardContext } from '../src/panels/questCardModel';
import {
  GROUP_NAME_UNKNOWN, GROUP_NO_REGION, defaultOpenGroups, defaultSelectedGroup, filterCards, groupCards,
} from '../src/panels/questGroupModel';
import { assert, done, suite } from './helpers';

const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  getComputedStyle: win.getComputedStyle.bind(win),
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  MouseEvent: win.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
});
const { QuestCards } = await import('../src/panels/QuestCards');

const quest = (questId: number, over: Partial<SnapshotQuestEntry> = {}): SnapshotQuestEntry => ({
  questId,
  title: `虛構委託${questId}`,
  npcId: 'npc-a',
  npcName: '虛構村長',
  minLevel: 1,
  status: 'AVAILABLE',
  objectives: [],
  rewardExp: 1,
  rewardCoins: 1,
  ...over,
});
const regions: StaticRegion[] = [
  { regionId: 'r-a', name: '虛構甲鎮', villageMapId: 'm-a', mapIds: ['m-a'] },
  { regionId: 'r-b', name: '虛構乙鎮', villageMapId: 'm-b', mapIds: ['m-b'] },
];
const quests: SnapshotQuestEntry[] = [
  quest(1, { regionId: 'r-b', status: 'COMPLETED' }),
  quest(2, { regionId: 'r-b', prerequisites: [1] }),
  quest(3, { regionId: 'r-a', prerequisites: [2], blocked: { reason: 'PREREQUISITE', message: '虛構前置未完成' } }),
  quest(4, { regionId: 'r-a', minLevel: 50 }),
  quest(5, { regionId: 'r-a', blocked: { reason: 'MIN_REPUTATION', message: '虛構名聲不足' } }),
  quest(6, { regionId: 'r-x', status: 'IN_PROGRESS' }),
  quest(7, { status: 'READY', prerequisites: [999], placeholderFields: ['minReputation'] }),
];
const ctx: QuestCardContext = {
  snapshot: null, level: 10, viewCharacterId: 'c1', nameOf: () => '甲', activeQuestId: null, pendingAssign: null,
};
const cards = questCardModels(quests, ctx);
const card = (id: number) => cards.find(c => c.questId === id)!;
const ids = (list: readonly { questId: number }[]) => list.map(c => c.questId).sort((a, b) => a - b).join(',');

suite('F32: 依宿主區域分組');
{
  const groups = groupCards(cards, regions);
  assert(groups.map(g => g.name).join('|') === `虛構甲鎮|虛構乙鎮|${GROUP_NAME_UNKNOWN}|${GROUP_NO_REGION}`,
    '順序照宿主區域清單；清單外與未標區域排後面');
  assert(ids(groups[0].cards) === '3,4,5' && ids(groups[1].cards) === '1,2', '任務依 regionId 歸組');
  assert(groupCards(cards, undefined, { regionId: 'r-a', name: '虛構甲鎮' }).some(g => g.name === '虛構甲鎮'),
    '沒有區域清單時，目前區域的名稱取自快照');
  assert([...defaultOpenGroups(groups, 'r-b')].sort().join(',') === 'none,region:r-b,region:r-x', '預設展開目前區域與有進行中任務的組');
  assert(defaultSelectedGroup(groups, 'r-a') === 'region:r-a' && defaultSelectedGroup(groups, null) === 'region:r-x',
    '下拉預設：目前區域，否則有進行中任務的組');
}

suite('F32: 篩選與條件不足（沿用任務鏈的可接判斷）');
{
  assert(ids(filterCards(cards, 'OPEN')) === '2', '可接：沒被擋下、等級夠、前置完成');
  assert(ids(filterCards(cards, 'LOCKED')) === '3,4,5', '條件不足：前置、等級、名聲');
  assert(ids(filterCards(cards, 'ACTIVE')) === '6,7', '進行中含可回報');
  assert(ids(filterCards(cards, 'DONE')) === '1', '已完成');
  assert(card(4).statusText === '條件不足', '等級不足即使宿主沒給 blocked 也標條件不足');
  assert(!questCardModels(quests, { ...ctx, level: null }).find(c => c.questId === 4)!.locked, '等級未知時不用等級判斷');
}

suite('F32: 前置鏈與門檻');
{
  assert(ids(card(2).prev) === '1' && card(2).prev[0].done && ids(card(2).next) === '3', '前一件與下一件');
  assert(card(1).prev.length === 0 && ids(card(1).next) === '2', '鏈首沒有前一件');
  assert(!card(7).prev[0].known && card(7).prev[0].title === '未知', '快照沒有的前置任務顯示未知');
  assert(card(5).reputation === '名聲不足' && card(7).reputation === '未知' && card(2).reputation === null,
    '名聲門檻只依宿主的擋下原因與佔位旗標');
}

suite('F32: 名聲與工作技能門檻（v12 快照）');
{
  const gated = questCardModels([
    quest(11, { minReputation: 30 }),
    quest(12, { minReputation: 30, blocked: { reason: 'MIN_REPUTATION', message: '虛構' } }),
    quest(13, { placeholderFields: ['minReputation'] }),
    quest(14, { workSkill: { skillId: 7, skillName: '虛構技能', level: 3 } }),
    quest(15, { workSkill: { skillId: 8 }, placeholderFields: ['workSkillLevel'] }),
    quest(16, { workSkill: { skillId: 9, level: 2 }, blocked: { reason: 'WORK_SKILL', message: '虛構' } }),
    quest(17),
  ], ctx);
  const g = (id: number) => gated.find(c => c.questId === id)!;
  assert(g(11).reputation === '30' && g(11).workSkill === null, '有數值就顯示快照的名聲門檻');
  assert(g(12).reputation === '30（不足）', '被擋下時加註不足');
  assert(g(13).reputation === '未知', '缺出處的名聲門檻顯示未知');
  assert(g(14).workSkill === '虛構技能 Lv.3', '工作技能門檻顯示名稱與等級');
  assert(g(15).workSkill === '技能 #8 未知', '等級沒有出處顯示未知，沒有名稱只標編號');
  assert(g(16).workSkill === '技能 #9 Lv.2（不足）', '技能不足加註');
  assert(g(17).reputation === null && g(17).workSkill === null, '沒有門檻就不顯示');
}

const noop = () => {};
const element = (width: number) => (
  <QuestCards cards={cards} members={[]} viewCharacterId="c1" running activeQuestId={null} regions={regions}
    currentRegion={{ regionId: 'r-b', name: '虛構乙鎮' }} initialWidth={width}
    onGo={noop} onAuto={noop} onAutoStop={noop} onAssign={noop} />
);

suite('F32: 寬版可摺疊分組、窄版下拉');
{
  const wide = renderToStaticMarkup(element(1280));
  assert((wide.match(/data-testid="quest-group-toggle"/g) ?? []).length === 4 && !wide.includes('quest-group-select'), '寬版：四個組頭');
  const narrow = renderToStaticMarkup(element(360));
  assert(narrow.includes('quest-group-select') && !narrow.includes('quest-group-toggle'), '窄版：下拉選單');
  assert((narrow.match(/data-testid="quest-entry"/g) ?? []).length === 2, '窄版只列選到的組（目前區域）');
}

suite('F32: 點前置跳到該卡、篩選（DOM）');
{
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  for (const width of [1280, 360]) {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const root = createRoot(host as unknown as HTMLElement);
    await act(async () => { root.render(element(width)); });
    const $ = (sel: string) => host.querySelector(sel) as unknown as HTMLElement | null;
    const click = async (sel: string) => { await act(async () => { $(sel)!.click(); }); };
    const entry = (id: number) => $(`[data-testid="quest-entry"][data-quest-id="${id}"]`);

    await click('[data-testid="quest-filter-locked"]');
    assert(!entry(2) && !!entry(3), `${width}px：條件不足只列被擋的任務`);
    await click('[data-testid="quest-entry"][data-quest-id="3"] [data-testid="quest-chain-link"][data-quest-id="2"]');
    const target = entry(2);
    assert(!!target && target.className.includes('is-jumped') && !target.querySelector('[data-testid="quest-card-detail"]')!.hasAttribute('hidden'),
      `${width}px：點前置清掉擋住它的篩選、切到該組、展開該卡`);
    assert($('[data-testid="quest-filter-all"]')!.getAttribute('aria-pressed') === 'true', `${width}px：篩選回到全部`);
    await act(async () => { root.unmount(); });
    host.remove();
  }
  win.close();
}

done();
