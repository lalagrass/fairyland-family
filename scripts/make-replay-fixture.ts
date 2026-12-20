/**
 * Public examples and replay share one invented, deterministic world.
 * npm run generate-fixtures works without a host checkout or original assets.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_VERSION, PLUGIN_COMMAND_TYPES, isPluginMessage } from '../src/protocol/index';

const village = { mapId: 'demo-harbor', mapName: '風鈴港' };
const town = { mapId: 'demo-square', mapName: '星燈廣場' };
const region = { regionId: 'demo', name: '試演島' };
const characterId = 'char-demo-1';
const base = { v: PROTOCOL_VERSION, characterId, ts: 0 };
const sessionId = 'demo-session';
const actor = (i: number, name: string, role = 'VILLAGER') => {
  const gridX = 4 + i * 2, gridY = 9 + i * 3;
  return { id: 'demo-person-' + i, name, role, gridX, gridY, x: gridX * 80, y: gridY * 20,
    isAnimal: role === 'ANIMAL', talkable: true, isShop: role === 'SHOP' };
};
const guide = actor(1, '阿鈴');
const seller = actor(2, '阿舟', 'SHOP');
const chief = actor(18, '燈塔長小滿', 'CHIEF');
const people = [guide, seller, actor(3, '港貓', 'ANIMAL'),
  ...Array.from({ length: 10 }, (_, i) => actor(i + 4, '船員' + (i + 1)))];
const goods = [{ itemId: 990101, name: '試演紙燈', price: 7, category: 'SUPPLY' }];
const shop = { npcId: seller.id, npcName: seller.name, goodsStatus: 'RECONSTRUCTED_DEMO', goods };
const exit = (target: typeof village, i: number) => ({
  id: 'demo-exit-' + i, name: target.mapName, targetMapId: target.mapId, targetMapName: target.mapName,
  x: 120 + i * 160, y: 640 + i * 80,
});
const exits = [exit(town, 1), exit({ mapId: 'demo-store', mapName: '紙燈店' }, 2),
  exit({ mapId: 'demo-dock', mapName: '帆船塢' }, 3), exit({ mapId: 'demo-park', mapName: '雲園' }, 4)];
const back = [exit(village, 5)];
const node = (area: typeof village, list: typeof exits) => ({
  mapId: area.mapId, name: area.mapName, targets: list.map(e => e.targetMapId),
  portals: list.map(e => ({ ...e, targetStatus: [town.mapId, village.mapId].includes(e.targetMapId) ? 'IMPORTED' : 'NOT_IMPORTED' })),
});
const portalGraph = [node(village, exits), node(town, back)];
const commonQuest = { npcId: guide.id, npcName: guide.name, minLevel: 1, objectives: [],
  rewardExp: 0, rewardCoins: 0, placeholderFields: ['rewardExp', 'rewardCoins'] };
const quests = [
  { ...commonQuest, questId: 990201, title: '掛起紙燈', status: 'IN_PROGRESS',
    step: { index: 2, total: 3, type: 'DELIVER_ITEM', description: '送紙燈到廣場', mapId: town.mapId,
      npcId: chief.id, npcName: chief.name, itemId: goods[0].itemId, itemName: goods[0].name, count: 1 } },
  { ...commonQuest, questId: 990202, title: '等待啟航', status: 'AVAILABLE',
    blocked: { reason: 'MIN_REPUTATION', message: '示範門檻未達' },
    placeholderFields: ['minReputation', 'blockedMessage', 'rewardExp', 'rewardCoins'] },
];
const profile = { name: '小帆', level: 5, hp: 90, maxHp: 100, mp: 40, maxMp: 50, gold: 1200,
  x: 240, y: 180, dir: 2, inBattle: false, action: 'IDLE' };
const inventory = [{ itemId: goods[0].itemId, name: goods[0].name, count: 3 }, { itemId: 990102, name: null, count: 5 }];
function scene(square: boolean) {
  const links = square ? back : exits;
  return { schema: 'scene-snapshot', ...(square ? town : village), region,
    character: square ? { ...profile, gold: 1350, x: 160, y: 320 } : profile,
    npcs: square ? [chief] : people, exits: links,
    gatherPoints: { status: 'UNAVAILABLE', reason: 'DEMO', points: [] },
    shops: square ? [] : [shop], quests,
    nav: { status: 'AVAILABLE', pixelWidth: 2560, pixelHeight: 1600,
      reachableMaps: links.map(e => ({ mapId: e.targetMapId, name: e.targetMapName, hops: 1 })) },
    inventory: square ? [{ ...inventory[0], count: 4 }, inventory[1]] : inventory,
    activity: { dialog: null, shop: null, battle: null, battleResult: null, command: null },
  };
}
const skill = { id: 990301, name: '試演閃光', kind: 'SKILL', mpCost: 3, targetScope: 'SINGLE',
  maxTargets: 1, animId: 'demo-spark', weaponFamily: 'sword', reqLevel: 1 };
const staticData = {
  schema: 'static-data', version: 'demo', portalGraph, skills: [skill],
  regions: [{ ...region, villageMapId: village.mapId, mapIds: [village.mapId, town.mapId] }],
  recipes: [{ recipeId: 990401, resultItemId: 990101, name: goods[0].name, skillId: 990302, skillName: '摺紙',
    reqLevel: 1, ingredients: [{ itemId: 990102, name: '試演紙', count: 2, resolved: true }], unresolvedIngredients: [] }],
  assets: { version: 'demo', baseUrl: '/assets', readOnly: true, paths: {
    spriteManifest: '/assets/sprites/{modelId}/manifest.json', spriteAtlas: '/assets/sprites/{modelId}/{atlasFile}',
    mapScene: '/assets/maps/{mapId}/map_{mapId}.json', mapAsset: '/assets/maps/{mapId}/{file}',
    spellManifest: '/assets/spells/{spellId}/manifest.json', spellAtlas: '/assets/spells/{spellId}/{atlasFile}',
    worldCatalog: '/assets/world/world_catalog.json', battleBg: '/assets/battlegrounds/{bgFile}',
    itemIcon: '/assets/items/{itemId}.png', digitsManifest: '/assets/ui/digits/digits_manifest.json',
  }, spriteLayerOrder: ['body', 'hair', 'head', 'armor', 'cape', 'weapon', 'offhand'],
  supportedBlendModes: ['normal', 'additive', 'screen', 'luma_alpha'] },
  capabilities: { hostKind: 'web', supportedCommands: PLUGIN_COMMAND_TYPES, battleExecution: 'turn_by_turn',
    readableFields: Object.fromEntries(['mapId', 'coord', 'hpMp', 'level', 'gold', 'inventory', 'dialogOpen',
      'dialogOptions', 'questFlags', 'bodyState', 'satiety', 'pet'].map(field => [field, 'VERIFIED'])) },
};
const dialog = (npc: typeof guide, line: string) => ({ type: 'DIALOG_OPENED', npcId: npc.id, npcName: npc.name,
  role: npc.role, lines: [line], options: [{ id: 'CLOSE', label: '離開' }], optionsAvailable: true });
const foe = { id: 'demo-foe', name: '紙風車', level: 2 };
const turn = (round: number, hp: number) => ({ type: 'BATTLE_TURN_READY', battleId: 1, round,
  enemies: [{ slot: 0, id: foe.id, name: foe.name, hp, maxHp: 30 }], canFlee: true });
const moved = (x: number, y: number, mapId = village.mapId) => ({ type: 'MOVED', mapId, x, y, dir: 2 });
let seq = 0;
const step = (at: number, data: object) => ({ at, message: { ...base, ts: at, seq: ++seq, ...data } });
const ev = (at: number, event: object) => step(at, { kind: 'event', event });
const begin = { type: 'GAME_STARTED', sessionId };
const battle = { type: 'BATTLE_STARTED', battleId: 1, mapId: village.mapId, enemies: [foe],
  allies: [{ id: 'player', name: profile.name, hp: 90, maxHp: 100, mp: 40, maxMp: 50 }] };
const timeline = { type: 'BATTLE_TIMELINE', battleId: 1, round: 1,
  events: [{ tMs: 0, type: 'ROUND_START' }, { tMs: 120, type: 'ACTION_START', actorId: 'player',
    targetId: foe.id, actionName: skill.name, skillId: skill.id, effectId: skill.animId },
    { tMs: 250, type: 'DAMAGE', actorId: 'player', targetId: foe.id, damage: 18, isCrit: false }] };
const win = { type: 'BATTLE_ENDED', battleId: 1, outcome: 'WIN' };
const gold = { type: 'GOLD_CHANGED', gold: 1350, delta: 150 };
const item = { type: 'INVENTORY_CHANGED', changes: [{ itemId: goods[0].itemId, delta: 1, count: 4 }] };
const travel = { type: 'LOCATION_CHANGED', ...town, fromMapId: village.mapId, x: 160, y: 320, cause: 'MAP_CHANGE' };
const welcome = dialog(chief, '把紙燈掛在這裡吧。');
const close = { type: 'DIALOG_CLOSED', npcId: chief.id };
const steps = [
  ev(0, begin), step(30, { kind: 'static-data', staticData }),
  ev(60, { type: 'LOCATION_CHANGED', ...village, fromMapId: null, x: profile.x, y: profile.y, cause: 'LOAD' }),
  step(120, { kind: 'snapshot', reason: 'STARTED', snapshot: scene(false) }),
  ev(2000, { ...moved(360, 210), action: 'WALK', movePath: { waypoints: [{ x: profile.x, y: profile.y }, { x: 360, y: 210 }],
    startedAt: 1400, endsAt: 2000, speedPxPerSec: 206 } }),
  ev(2600, moved(420, 225)), ev(3200, { ...moved(guide.x, guide.y), action: 'IDLE' }),
  ev(4500, dialog(guide, '一起去廣場看紙燈。')), ev(7000, { type: 'DIALOG_CLOSED', npcId: guide.id }),
  ev(8000, battle), ev(8100, turn(1, 30)), ev(9200, timeline), ev(10000, turn(2, 12)), ev(12000, win),
  ev(12500, gold), ev(12600, item), ev(15000, travel),
  step(15400, { kind: 'snapshot', reason: 'MAP_CHANGED', snapshot: scene(true) }),
  ev(17000, moved(800, 900, town.mapId)), ev(18500, moved(chief.x, chief.y, town.mapId)),
  ev(20000, welcome), ev(23000, close),
];
const replay = { format: 'fairyland-replay/1', description: '試演島的合成回放。人物、地圖與數值均為虛構。',
  protocolVersion: PROTOCOL_VERSION, characterId, steps };
const commands = [
  { type: 'REQUEST_SNAPSHOT' }, { type: 'WALK_TO', mapId: village.mapId, x: guide.x, y: guide.y },
  { type: 'TALK_TO_NPC', npcId: guide.id }, { type: 'CHOOSE_DIALOG_OPTION', optionId: 'CLOSE' },
  { type: 'ACCEPT_QUEST', questId: quests[0].questId }, { type: 'BUY_ITEM', itemId: goods[0].itemId, count: 2 },
  { type: 'SELL_ITEM', itemId: 990102, count: 1 }, { type: 'WORK_ONCE', skillId: 990302 },
  { type: 'BATTLE_ACTION', battleId: 1, action: { kind: 'ATTACK', targetSlot: 0 } }, { type: 'BATTLE_FLEE' },
  { type: 'GAME_COMMAND', command: { type: 'HEAL_PARTY' } }, { type: 'BATTLE_FLEE', battleId: 1 },
  { type: 'SWITCH_VIEW_CHARACTER', characterId: 'demo-alt' }, { type: 'WAREHOUSE_DEPOSIT', itemId: 990101, count: 2, gold: 5 },
  { type: 'WAREHOUSE_WITHDRAW', itemId: 990101, count: 1, gold: 2 }, { type: 'REQUEST_STATIC_DATA' },
];
const events = [begin, travel, moved(800, 900, town.mapId), welcome,
  { type: 'DIALOG_UPDATED', npcId: chief.id, lines: ['紙燈亮了。'], options: welcome.options },
  { type: 'SHOP_OPENED', ...shop }, { type: 'SHOP_CLOSED', npcId: seller.id },
  { type: 'COMMAND_COMPLETED', commandId: 'demo-1', outcome: 'DONE', code: 'ARRIVED' },
  close, battle, turn(1, 30), win, gold, item, { type: 'COMMAND_ACCEPTED', commandId: 'demo-0' },
  { type: 'COMMAND_REJECTED', commandId: 'demo-1', reasonCode: 'WRONG_MAP' },
  { type: 'GAME_STOPPED', sessionId, reason: 'PAGE_HIDE' },
  { type: 'WAREHOUSE_CHANGED', gold: 25, items: inventory }, { type: 'ACTIVE_CHARACTER_CHANGED', characterId: 'demo-alt' }, timeline];
const examples = {
  heartbeat: { ...base, kind: 'heartbeat', sessionId, seq: 1, mapId: village.mapId, phase: 'PLAYING', inBattle: false, clockOnly: false },
  snapshot: { ...base, kind: 'snapshot', seq: 2, reason: 'REQUESTED', inReplyTo: 'demo-0',
    snapshot: { ...scene(false), nav: { ...scene(false).nav, portalGraph } } },
  staticData: { ...base, kind: 'static-data', seq: 3, staticData },
  events: events.map((event, i) => ({ ...base, kind: 'event', seq: i + 4, event })),
  commands: commands.map((command, i) => ({ ...base, kind: 'command', commandId: 'demo-' + i, command })),
  commandResults: [null, 'NOT_IMPLEMENTED', 'INVALID_COMMAND', 'TOO_FAR'].map((reasonCode, i) =>
    ({ ...base, kind: 'command-result', commandId: 'demo-' + i, status: reasonCode ? 'REJECTED' : 'ACCEPTED',
      ...(reasonCode ? { reasonCode } : {}) })),
};

for (const msg of [...steps.map(s => s.message), examples.heartbeat, examples.snapshot, examples.staticData,
  ...examples.events, ...examples.commands, ...examples.commandResults]) {
  if (!isPluginMessage(msg)) throw new Error('Invalid synthetic example: ' + JSON.stringify(msg).slice(0, 200));
}
for (const [filename, data] of [['replay_village.json', replay], ['protocol_examples.json', examples]] as const) {
  const file = fileURLToPath(new URL('../fixtures/' + filename, import.meta.url));
  const text = JSON.stringify(data, null, 1) + '\n';
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) throw new Error('Regenerate ' + filename);
  } else fs.writeFileSync(file, text);
}
