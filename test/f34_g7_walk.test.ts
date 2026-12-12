import { PROTOCOL_VERSION, type CommandMessage, type HostCapabilities, type PluginMessage, type SceneSnapshot } from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { WineTransport } from '../src/transport/wine';
import type { BridgeWebSocketLike } from '../src/wine/wineBridgeClient';
import { overallOf, runG7Walk } from '../src/wine/g7Walk';
import { assert, done, suite } from './helpers';

// F34 (#138)：g7 走路邏輯對假橋接（全是假資料，不是遊戲內容）。

class FakePluginWs implements BridgeWebSocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  readonly sent: CommandMessage[] = [];

  static instances: FakePluginWs[] = [];

  constructor(_url: string) {
    FakePluginWs.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as CommandMessage);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.({ code: 1000 });
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  emitJson(msg: PluginMessage): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const fullCaps: HostCapabilities = {
  hostKind: 'wine',
  supportedCommands: [
    'REQUEST_SNAPSHOT',
    'REQUEST_STATIC_DATA',
    'WALK_TO',
    'TALK_TO_NPC',
    'CHOOSE_DIALOG_OPTION',
    'ACCEPT_QUEST',
    'WORK_ONCE',
    'BUY_ITEM',
    'SELL_ITEM',
    'GAME_COMMAND',
  ],
  readableFields: {
    mapId: 'VERIFIED',
    coord: 'VERIFIED',
    hpMp: 'VERIFIED',
    level: 'VERIFIED',
    gold: 'VERIFIED',
    inventory: 'VERIFIED',
    dialogOpen: 'VERIFIED',
    dialogOptions: 'VERIFIED',
    questFlags: 'UNAVAILABLE',
    bodyState: 'UNAVAILABLE',
    satiety: 'UNAVAILABLE',
    pet: 'UNAVAILABLE',
  },
  battleExecution: 'bridge_loop',
};

function makeStatic(caps: HostCapabilities): PluginMessage {
  return {
    v: PROTOCOL_VERSION,
    characterId: 'wine-1',
    ts: 10_000,
    kind: 'static-data',
    seq: 1,
    staticData: {
      schema: 'static-data',
      version: 'wine-11',
      capabilities: caps,
      recipes: [],
      portalGraph: [
        { mapId: '99001', name: '測試村莊', targets: [], portals: [] },
      ],
      skills: [],
      assets: {
        version: 'wine-11',
        baseUrl: '',
        readOnly: true,
        paths: {
          spriteManifest: '',
          spriteAtlas: '',
          mapScene: '',
          mapAsset: '',
          spellManifest: '',
          spellAtlas: '',
          worldCatalog: '',
          battleBg: '',
          itemIcon: '',
          digitsManifest: '',
        },
        spriteLayerOrder: ['body'],
        supportedBlendModes: ['normal'],
      },
      regions: [{ regionId: 'r99', name: '測試區', villageMapId: '99001', mapIds: ['99001'] }],
    },
  };
}

function makeSnapshot(opts: {
  seq: number;
  x: number;
  y: number;
  gold: number;
  inventory: Array<{ itemId: number; name: string | null; count: number }>;
  cap: number;
  dialog?: SceneSnapshot['activity']['dialog'];
  shop?: SceneSnapshot['activity']['shop'];
  inReplyTo?: string;
}): PluginMessage {
  const used = opts.inventory.reduce((s, i) => s + i.count, 0);
  const snapshot: SceneSnapshot = {
    schema: 'scene-snapshot',
    mapId: '99001',
    mapName: '測試村莊',
    region: { regionId: 'r99', name: '測試區' },
    character: {
      name: '官方視窗',
      level: 1,
      hp: 100,
      maxHp: 100,
      mp: 40,
      maxMp: 40,
      gold: opts.gold,
      x: opts.x,
      y: opts.y,
      dir: 2,
      inBattle: false,
      inventoryCount: used,
      inventoryCap: opts.cap,
    },
    family: {
      activeCharacterId: 'wine-1',
      maxSlots: 1,
      members: [
        {
          characterId: 'wine-1',
          name: '官方視窗',
          level: 1,
          mapId: '99001',
          mapName: '測試村莊',
          region: { regionId: 'r99', name: '測試區' },
          x: opts.x,
          y: opts.y,
          gold: opts.gold,
          satiety: null,
          inventoryCount: used,
          inventoryCap: opts.cap,
          inBattle: false,
          inventory: opts.inventory,
          workSkills: {},
        },
      ],
      warehouse: { gold: 0, cap: 0, items: [] },
    },
    npcs: [
      {
        id: 'npc_99001_shop',
        name: '測試雜貨商',
        x: 200,
        y: 200,
        gridX: 2,
        gridY: 10,
        role: 'SHOP',
        talkable: true,
        isAnimal: false,
        isShop: true,
      },
    ],
    exits: [],
    gatherPoints: {
      status: 'AVAILABLE',
      points: [
        {
          id: 'gp_99001_1',
          name: '測試採集點',
          mapId: '99001',
          mapName: '測試村莊',
          x: 600,
          y: 200,
          skillId: 1,
          skillName: '伐木',
          requiredToolItemId: 99501,
          requiredToolName: '測試木斧',
          materials: [{ itemId: 99101, name: '測試原木', reqLevel: 1 }],
        },
      ],
    },
    shops: [
      {
        npcId: 'npc_99001_shop',
        npcName: '測試雜貨商',
        goodsStatus: 'AVAILABLE',
        goods: [{ itemId: 99501, name: '測試木斧', price: 100 }],
      },
    ],
    inventory: opts.inventory,
    activity: {
      dialog: opts.dialog ?? null,
      shop: opts.shop ?? null,
      battleResult: null,
      battle: null,
      command: null,
    },
    nav: {
      status: 'AVAILABLE',
      reachableMaps: [],
      pixelWidth: 2000,
      pixelHeight: 2000,
    },
  };
  return {
    v: PROTOCOL_VERSION,
    characterId: 'wine-1',
    ts: 10_000 + opts.seq,
    kind: 'snapshot',
    seq: opts.seq,
    reason: opts.inReplyTo ? 'SCENE_RELOADED' : 'STARTED',
    ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo } : {}),
    snapshot,
  };
}

function makeController(caps: HostCapabilities, inv: Array<{ itemId: number; name: string | null; count: number }>) {
  FakePluginWs.instances = [];
  let seq = 2;
  const scheduled: Array<() => void> = [];
  const transport = new WineTransport({
    baseUrl: 'http://127.0.0.1:4182',
    webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
    reconnectMs: 0,
  });
  const ctrl = new FamilyController(
    transport,
    {
      after: (_ms, fn) => {
        scheduled.push(fn);
        return scheduled.length;
      },
    },
  );
  ctrl.start();
  const ws = FakePluginWs.instances.at(-1)!;
  ws.emitOpen();
  ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 1, kind: 'heartbeat', sessionId: 's1', seq: 1, mapId: '99001', phase: 'PLAYING', inBattle: false });
  ws.emitJson(makeStatic(caps));
  ws.emitJson(makeSnapshot({ seq: ++seq, x: 210, y: 200, gold: 500, inventory: inv, cap: 3 }));
  return { ctrl, ws, scheduled, nextSeq: () => ++seq };
}

function flushTimers(scheduled: Array<() => void>, max = 30): void {
  for (let i = 0; i < max && scheduled.length > 0; i++) {
    const fn = scheduled.shift()!;
    fn();
  }
}


type Inv = Array<{ itemId: number; name: string | null; count: number }>;

/** 假橋接：每次 sleep 就把控制器送出的指令處理掉，回覆成功並更新快照（和 UA4 測試同一套回覆）。 */
function fakeHost(h: ReturnType<typeof makeController>, opts: { inv: Inv; workReplies?: 'DONE' | 'NOT_IMPLEMENTED' }) {
  let x = 210; const y = 200; let gold = 500; const inv = opts.inv;
  let dialog: SceneSnapshot['activity']['dialog'] = null;
  let shop: SceneSnapshot['activity']['shop'] = null;
  let cursor = 0; let clock = 0;
  const snap = (inReplyTo?: string) => makeSnapshot({ seq: h.nextSeq(), x, y, gold, inventory: inv.map(i => ({ ...i })), cap: 3, dialog, shop, inReplyTo });
  const ev = (event: object) => h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event } as PluginMessage);
  const completed = (id: string, outcome: string, code: string) => ev({ type: 'COMMAND_COMPLETED', commandId: id, outcome, code });
  const sleep = async (ms: number) => {
    clock += ms;
    flushTimers(h.scheduled);
    while (cursor < h.ws.sent.length) {
      const msg: CommandMessage = h.ws.sent[cursor++];
      const cmd = msg.command as any;
      if (cmd.type === 'WORK_ONCE' && opts.workReplies === 'NOT_IMPLEMENTED') {
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'command-result', commandId: msg.commandId, status: 'REJECTED', reasonCode: 'NOT_IMPLEMENTED' } as PluginMessage);
        continue;
      }
      h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'command-result', commandId: msg.commandId, status: 'ACCEPTED' });
      if (cmd.type === 'TALK_TO_NPC') {
        dialog = { npcId: cmd.npcId, npcName: '測試雜貨商', lines: ['歡迎'], options: [{ id: 'OPEN_SHOP', label: '開啟商店' }, { id: 'CLOSE', label: '離開' }] };
        ev({ type: 'DIALOG_OPENED', npcId: cmd.npcId, npcName: '測試雜貨商', role: 'SHOP', lines: ['歡迎'], options: dialog.options, optionsAvailable: true });
        completed(msg.commandId, 'DONE', 'DIALOG_OPENED'); h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'CHOOSE_DIALOG_OPTION' && cmd.optionId === 'OPEN_SHOP') {
        dialog = null; shop = { npcId: 'npc_99001_shop', npcName: '測試雜貨商' };
        ev({ type: 'DIALOG_CLOSED', npcId: 'npc_99001_shop' });
        ev({ type: 'SHOP_OPENED', npcId: 'npc_99001_shop', npcName: '測試雜貨商', goods: [{ itemId: 99501, name: '測試木斧', price: 100 }] });
        completed(msg.commandId, 'DONE', 'DONE'); h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'BUY_ITEM') {
        gold -= 100; inv.push({ itemId: cmd.itemId, name: '測試木斧', count: 1 });
        ev({ type: 'INVENTORY_CHANGED', changes: [{ itemId: cmd.itemId, delta: 1, count: 1 }] });
        ev({ type: 'GOLD_CHANGED', gold, delta: -100 });
        completed(msg.commandId, 'DONE', 'DONE'); h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'CHOOSE_DIALOG_OPTION') {
        shop = null; ev({ type: 'SHOP_CLOSED', npcId: 'npc_99001_shop' });
        completed(msg.commandId, 'DONE', 'DONE'); h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'WALK_TO') {
        x = cmd.x; h.ws.emitJson(snap(msg.commandId)); completed(msg.commandId, 'DONE', 'ARRIVED');
      } else if (cmd.type === 'WORK_ONCE') {
        const hit = inv.find(i => i.itemId === 99101);
        if (hit) hit.count += 1; else inv.push({ itemId: 99101, name: '測試原木', count: 1 });
        ev({ type: 'INVENTORY_CHANGED', changes: [{ itemId: 99101, delta: 1, count: inv.find(i => i.itemId === 99101)!.count }] });
        completed(msg.commandId, 'DONE', 'DONE'); h.ws.emitJson(snap(msg.commandId));
      }
    }
  };
  return { sleep, now: () => clock };
}

const sentTypes = (h: ReturnType<typeof makeController>) => () => h.ws.sent.map(s => s.command.type);
const stepMap = (r: Awaited<ReturnType<typeof runG7Walk>>) => Object.fromEntries(r.steps.map(s => [s.id, `${s.state}:${s.code}`]));

suite('F34 g7：缺工具 → 買工具 → 採集 → 停止，四步全過');
{
  const h = makeController(fullCaps, []);
  const f = fakeHost(h, { inv: [] });
  const r = await runG7Walk(h.ctrl, { sent: sentTypes(h), sleep: f.sleep, now: f.now });
  const m = stepMap(r);
  assert(m.connect === 'passed:ok' && m.gather === 'passed:ok' && m.resupply === 'passed:ok' && m.stop === 'passed:ok', `四步都通過，實際：${JSON.stringify(m)}`);
  assert(r.overall === 'passed', `overall passed，實際：${r.overall}`);
  assert(r.schema === 'family-g7-walk' && r.version === 1, '報告有 schema 與版本');
  const json = JSON.stringify(r);
  assert(!json.includes('測試') && !/\d{4,}/.test(json), '報告只有固定代碼，沒有物品名或編號');
}

suite('F34 g7：已有工具時補給略過，採集仍通過 → partial');
{
  const h = makeController(fullCaps, [{ itemId: 99501, name: '測試木斧', count: 1 }]);
  const f = fakeHost(h, { inv: [{ itemId: 99501, name: '測試木斧', count: 1 }] });
  const r = await runG7Walk(h.ctrl, { sent: sentTypes(h), sleep: f.sleep, now: f.now });
  const m = stepMap(r);
  assert(m.gather === 'passed:ok' && m.resupply === 'skipped:tool_already_held' && m.stop === 'passed:ok', `實際：${JSON.stringify(m)}`);
  assert(r.overall === 'partial', `overall partial，實際：${r.overall}`);
}

suite('F34 g7：宿主不支援採集 → 略過（不是失敗），最後仍停止');
{
  const noWork: HostCapabilities = { ...fullCaps, supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA', 'WALK_TO', 'TALK_TO_NPC', 'CHOOSE_DIALOG_OPTION', 'BUY_ITEM'] };
  const h = makeController(noWork, []);
  const f = fakeHost(h, { inv: [] });
  const r = await runG7Walk(h.ctrl, { sent: sentTypes(h), sleep: f.sleep, now: f.now });
  const m = stepMap(r);
  assert(m.gather === 'skipped:host_no_work_once' && m.resupply === 'skipped:gather_not_run' && m.stop === 'passed:ok', `實際：${JSON.stringify(m)}`);
  assert(r.overall === 'partial', `overall partial，實際：${r.overall}`);
  assert(!h.ws.sent.some(c => c.command.type === 'WORK_ONCE'), '不送 WORK_ONCE');
}

suite('F34 g7：宿主回「尚未實作」→ 採集略過 host_not_supported');
{
  const h = makeController(fullCaps, [{ itemId: 99501, name: '測試木斧', count: 1 }]);
  const f = fakeHost(h, { inv: [{ itemId: 99501, name: '測試木斧', count: 1 }], workReplies: 'NOT_IMPLEMENTED' });
  const r = await runG7Walk(h.ctrl, { sent: sentTypes(h), sleep: f.sleep, now: f.now });
  assert(stepMap(r).gather === 'skipped:host_not_supported', `實際：${JSON.stringify(stepMap(r))}`);
}

suite('F34 g7：採集卡住 → timeout 失敗，仍會停止');
{
  const h = makeController(fullCaps, [{ itemId: 99501, name: '測試木斧', count: 1 }]);
  let clock = 0;
  const r = await runG7Walk(h.ctrl, { sent: sentTypes(h), sleep: async ms => { clock += ms; }, now: () => clock, gatherTimeoutMs: 1000 });
  const m = stepMap(r);
  assert(m.gather === 'failed:timeout' && m.stop === 'passed:ok', `實際：${JSON.stringify(m)}`);
  assert(r.overall === 'failed', 'overall failed');
}

suite('F34 g7：沒收到快照 → 連線失敗，其餘略過，不送任何指令');
{
  const transport = new WineTransport({ baseUrl: 'http://127.0.0.1:4999', webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike, reconnectMs: 0 });
  FakePluginWs.instances = [];
  const ctrl = new FamilyController(transport, { after: () => 0 });
  ctrl.start();
  let clock = 0;
  const r = await runG7Walk(ctrl, { sent: () => [], sleep: async ms => { clock += ms; }, now: () => clock, connectTimeoutMs: 500 });
  const m = stepMap(r);
  assert(m.connect === 'failed:no_snapshot' && m.gather === 'skipped:not_connected' && m.stop === 'skipped:not_connected', `實際：${JSON.stringify(m)}`);
  assert(overallOf(r.steps) === 'failed', 'overall failed');
  assert(FakePluginWs.instances.every(w => w.sent.length === 0), '沒有送出任何指令');
}

done();
