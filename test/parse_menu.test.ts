import ex from '../fixtures/protocol_examples.json';
import { isSceneSnapshot, type SceneSnapshot } from '../src/protocol/index';
import fx from '../fixtures/replay_village.json';
import { Directory } from '../src/directory';
import { buildMenu } from '../src/menu';
import { parseInput, type UiAction } from '../src/parse';
import { assert, done, suite } from './helpers';

const snaps = (fx.steps as any[]).filter(s => s.message.kind === 'snapshot').map(s => s.message.snapshot as SceneSnapshot);
const village = snaps[0], town = snaps[1];
assert(isSceneSnapshot(village) && isSceneSnapshot(town), 'fixture snapshots are valid');

const dir = new Directory(null);
dir.learn(village);
dir.learn(town);
const ctx = { findNpc: (q: string) => dir.findNpc(q), findMap: (q: string) => dir.findMap(q) };
const goalOf = (a?: UiAction | null) => (a && a.kind === 'NAV' ? JSON.stringify(a.goal) : null);
const cmdOf = (a?: UiAction | null) => (a && a.kind === 'COMMAND' ? a.command : null);

suite('scene menu from a synthetic snapshot');
const menu = buildMenu(village, dir.knownElsewhere('demo-harbor'));
const sec = (k: string) => menu.find(m => m.key === k)!;
assert(sec('talk').items.length > 10 && sec('talk').items.every(i => i.action?.kind === 'NAV'), '對話：NPC 清單 → 自動導航並對話');
assert(sec('talk').items.every(i => i.action?.kind === 'NAV' && i.action.goal.kind === 'NPC' && i.action.goal.talk), '對話項目都會在抵達後對話');
assert(sec('talk').items.some(i => i.label === '阿鈴') && !sec('talk').items.some(i => i.label.includes('貓')), 'animals are not in the 對話 row');
assert(sec('animals').items.length > 0, 'animals listed separately');
assert(sec('goto').items.length > 3 && sec('goto').items.every(i => i.action?.kind === 'NAV' && i.action.goal.kind === 'MAP'), '前往：出口 → 導航到目標地圖');
const grocery = sec('goto').items.find(i => i.label === '紙燈店')!;
assert(grocery.action?.kind === 'NAV' && grocery.action.goal.kind === 'MAP' && typeof grocery.action.goal.mapId === 'string', 'exit item targets the exit\'s destination map');
const unavailMenu = buildMenu({ ...village, gatherPoints: { status: 'UNAVAILABLE', reason: 'NOT_IMPLEMENTED', points: [] }, nearbyGatherPoints: undefined }, dir.knownElsewhere('demo-harbor'));
const unavailSec = (k: string) => unavailMenu.find(m => m.key === k)!;
assert(unavailSec('gather').items.length === 0 && unavailSec('gather').emptyText.includes('尚未提供'), '採集：UNAVAILABLE 時仍明說');
assert(unavailSec('nearby').items.length === 0 && unavailSec('nearby').emptyText.includes('尚未提供'), '附近可採：同上');

const fx6Village: SceneSnapshot = {
  ...village,
  gatherPoints: {
    status: 'AVAILABLE',
    points: [
      {
        id: 'gather_10001_starter_mine',
        name: '風鈴港 採礦點#1',
        mapId: 'demo-harbor',
        mapName: '風鈴港',
        x: 3560,
        y: 3880,
        skillId: 5,
        skillName: '挖礦',
        requiredToolItemId: 51005,
        requiredToolName: '十字鎬',
        materials: [{ itemId: 10201, name: '煤', reqLevel: 1 }, { itemId: 10234, name: '青銅礦', reqLevel: 5 }],
      },
    ],
  },
  nearbyGatherPoints: [
    {
      id: 'gather_10002_z1',
      name: '北綠野 伐木點#1',
      mapId: '10002',
      mapName: '北綠野',
      x: 500,
      y: 500,
      skillId: 1,
      skillName: '伐木',
      requiredToolItemId: 51001,
      requiredToolName: '伐木斧',
      materials: [{ itemId: 10103, name: '白楊木', reqLevel: 10 }],
    },
  ],
  recipes: [
    {
      recipeId: 20901,
      resultItemId: 20901,
      name: '青銅塊',
      skillId: 10,
      skillName: '冶煉',
      reqLevel: 1,
      ingredients: [{ itemId: 10234, name: '青銅礦', count: 1, resolved: true }],
      unresolvedIngredients: [],
    },
  ],
};
const fx6Menu = buildMenu(fx6Village, dir.knownElsewhere('demo-harbor'));
assert(fx6Menu.find(m => m.key === 'gather')!.items.some(i => i.label.includes('青銅礦') && i.action?.kind === 'QUEUE_GATHER'), 'FX6 採集選單列出材料動作');
assert(fx6Menu.find(m => m.key === 'nearby')!.items.some(i => i.label === '白楊木' && i.action?.kind === 'QUEUE_GATHER'), 'FX6 附近可採列出跨圖材料');
const pg = parseInput('採集 青銅礦 2', fx6Village, ctx);
assert(pg.ok && pg.action.kind === 'QUEUE_GATHER' && pg.action.targetItemId === 10234 && pg.action.count === 2, '採集 青銅礦 2 解析為 QUEUE_GATHER');
const pfull = parseInput('挖礦 煤 到滿', fx6Village, ctx);
assert(pfull.ok && pfull.action.kind === 'QUEUE_GATHER' && pfull.action.count === 'UNTIL_FULL', '挖礦 煤 到滿 解析為 UNTIL_FULL');
const pc = parseInput('製作 青銅塊 2', fx6Village, ctx);
assert(pc.ok && pc.action.kind === 'QUEUE_CRAFT' && pc.action.recipeId === 20901 && pc.action.count === 2, '製作 青銅塊 2 解析為 QUEUE_CRAFT');
const ps = parseInput('停止工作', fx6Village, ctx);
assert(ps.ok && ps.action.kind === 'QUEUE_STOP', '停止工作 解析為 QUEUE_STOP');
{
  // #155：沒有預設提示；宿主沒提供、玩家也沒走過時是空清單，並有說明文字。
  const fresh = new Directory(null);
  assert(fresh.knownElsewhere(null).length === 0 && fresh.allNpcs().length === 0 && fresh.findNpc('村長').length === 0, '#155 全新目錄沒有任何預設地點或 NPC');
  const emptyKnown = buildMenu(village, fresh.knownElsewhere('demo-harbor')).find(m => m.key === 'known')!;
  assert(emptyKnown.items.length === 0 && /宿主還沒提供/.test(emptyKnown.emptyText), '#155 已知地點為空時顯示空狀態說明');
  const shops = dir.knownShops(null);
  assert(shops.every(n => n.role === 'SHOP') && dir.knownShops(shops[0]?.mapId ?? 'none').every(n => n.mapId !== (shops[0]?.mapId ?? 'none')), '#155 knownShops 只回目錄裡學到的商店，且排除指定地圖');
  assert(sec('known').items.every(i => i.label !== '' && dir.allNpcs().some(n => n.name === i.label)), '#155 已知地點只列目錄裡學到的 NPC');
}
assert(sec('known').items.some(i => i.label === '燈塔長小滿' && i.hint === '星燈廣場'), '已知地點：看過後知道燈塔長小滿在星燈廣場');
assert(buildMenu(ex.snapshot.snapshot as SceneSnapshot).length === 6, 'example snapshot builds a menu too');
dir.learn(town);
const townMenu = buildMenu(town, dir.knownElsewhere('demo-square'));
assert(townMenu.find(m => m.key === 'talk')!.items.some(i => i.label === '燈塔長小滿'), 'town center menu lists 燈塔長小滿');

suite('free text -> the same actions as the menu');
const act = (t: string, snap: SceneSnapshot | null = town) => { const r = parseInput(t, snap, ctx); return r.ok ? r.action : null; };
const chiefItem = townMenu.find(m => m.key === 'talk')!.items.find(i => i.label === '燈塔長小滿')!;
assert(goalOf(act('前往 燈塔長')) === goalOf(chiefItem.action), '前往 燈塔長 == clicking 燈塔長小滿 (navigate + talk)');
assert(goalOf(act('對話　燈塔長小滿')) === goalOf(chiefItem.action), '全形空白也可');
assert(goalOf(act('去 燈塔長')) === goalOf(chiefItem.action), '去 燈塔長');
assert(cmdOf(act('talk 燈塔長小滿'))?.type === 'TALK_TO_NPC', 'talk <名> = raw TALK_TO_NPC (no walking)');
const g = parseInput('前往 紙燈店', village, ctx);
assert(g.ok && goalOf(g.action) === goalOf(sec('goto').items.find(i => i.label === '紙燈店')!.action), '前往 <出口名> == clicking the exit');
const cross = parseInput('前往 燈塔長', village, ctx);
assert(cross.ok && cross.action.kind === 'NAV' && cross.action.goal.kind === 'NPC' && cross.action.goal.query === '燈塔長小滿', '前往 燈塔長 from the village resolves through the directory (cross-map)');
assert(JSON.stringify(cmdOf(act('走到 1000 700'))) === JSON.stringify({ type: 'WALK_TO', mapId: 'demo-square', x: 1000, y: 700 }), '走到 x y');
assert(JSON.stringify(cmdOf(act('接任務 1'))) === JSON.stringify({ type: 'ACCEPT_QUEST', questId: 1 }), '接任務');
assert(JSON.stringify(cmdOf(act('買 50001 3'))) === JSON.stringify({ type: 'BUY_ITEM', itemId: 50001, count: 3 }), '買 id 數量');
assert(JSON.stringify(cmdOf(act('賣 100000'))) === JSON.stringify({ type: 'SELL_ITEM', itemId: 100000, count: 1 }), '賣 id');
const shopName = village.shops[0].goods.find(x => x.name)!;
assert(parseInput(`買 ${shopName.name}`, village).ok, '買 <商品名稱> resolves through the shop list');
assert(parseInput('賣 藥草', village, { inventory: [{ itemId: 7, name: '藥草', count: 2 }] }).ok, '賣 <名稱> resolves through the inventory');
assert(JSON.stringify(cmdOf(act('工作 4'))) === JSON.stringify({ type: 'WORK_ONCE', skillId: 4 }), '工作');
assert(cmdOf(act('逃跑'))?.type === 'BATTLE_FLEE' && cmdOf(act('快照'))?.type === 'REQUEST_SNAPSHOT', '逃跑／快照');
const bctx = { battleId: 5, enemies: [{ slot: 2, id: 'e', name: '土來姆', hp: 3, maxHp: 9 }] };
const atk = parseInput('攻擊', town, bctx);
assert(atk.ok && JSON.stringify(cmdOf(atk.action)) === JSON.stringify({ type: 'BATTLE_ACTION', battleId: 5, action: { kind: 'ATTACK', targetSlot: 2 } }), '攻擊 defaults to the first enemy slot');
assert(!parseInput('攻擊 哥布林', town, bctx).ok, '攻擊 with an unknown target is explained');
const opt = parseInput('選項 接受', town, { dialogOptions: [{ id: 'ACCEPT_QUEST:1', label: '接受任務：新手任務' }] });
assert(opt.ok && (cmdOf(opt.action) as any).optionId === 'ACCEPT_QUEST:1', '選項 <文字> resolves to the option id');
assert(parseInput('策略 逃跑', null).ok && (act('策略 手動', null) as any).strategy === 'MANUAL', '策略');
assert(act('停止導航', null)?.kind === 'NAV_CANCEL', '停止導航');
for (const bad of ['', '飛 天上', '走到 abc', '接任務', '前往', '前往 不存在的人', '對話 不存在的人', '策略 亂來']) {
  assert(!parseInput(bad, town, ctx).ok, `rejects "${bad}" with an explanation`);
}
assert(!parseInput('前往 阿鈴', null).ok, 'name lookups need a snapshot or a directory');
const ambiguous = parseInput('對話 阿', village, ctx);
assert(!ambiguous.ok && ambiguous.error.includes('多個'), 'ambiguous names list candidates');
const wf = parseInput('走到 100 200', village, { mapId: 'FIELD_MEADOW' });
assert(wf.ok && (cmdOf(wf.action) as any).mapId === 'FIELD_MEADOW', '走到 uses the tracked location when the snapshot is from the previous map (simulated fields send no snapshot)');
done();
