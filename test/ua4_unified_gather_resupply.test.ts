import fs from 'node:fs';
import path from 'node:path';
import {
  PROTOCOL_VERSION,
  type CommandMessage,
  type HostCapabilities,
  type PluginMessage,
  type SceneSnapshot,
} from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { WineTransport } from '../src/transport/wine';
import type { BridgeWebSocketLike } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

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

suite('UA4 能力不足保護：Wine 尚未支援採集或買道具時安全停工');
{
  const noWorkCaps: HostCapabilities = {
    ...fullCaps,
    supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA', 'WALK_TO', 'TALK_TO_NPC', 'CHOOSE_DIALOG_OPTION'],
  };
  const h1 = makeController(noWorkCaps, [{ itemId: 99501, name: '測試木斧', count: 1 }]);
  h1.ctrl.perform({ kind: 'QUEUE_GATHER', skillId: 1, skillName: '伐木', targetItemId: 99101, targetName: '測試原木', count: 1, requiredToolItemId: 99501, requiredToolName: '測試木斧', label: '測試採集' });
  flushTimers(h1.scheduled);
  // Queue first walks near (since x=210, gp=600)
  const walkCmd = h1.ws.sent.at(-1)!;
  assert(walkCmd.command.type === 'WALK_TO', '應先走到採集點旁');
  h1.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 20, kind: 'command-result', commandId: walkCmd.commandId, status: 'ACCEPTED' });
  h1.ws.emitJson(makeSnapshot({ seq: h1.nextSeq(), x: 600, y: 200, gold: 500, inventory: [{ itemId: 99501, name: '測試木斧', count: 1 }], cap: 3 }));
  h1.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 21, kind: 'event', seq: h1.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: walkCmd.commandId, outcome: 'DONE', code: 'ARRIVED' } });
  flushTimers(h1.scheduled);
  assert(h1.ctrl.queueStatus().stopReason === 'UNSUPPORTED_HOST', `無 WORK_ONCE 時應停為 UNSUPPORTED_HOST，實際：${h1.ctrl.queueStatus().stopReason}`);
  assert(!h1.ws.sent.some(c => c.command.type === 'WORK_ONCE'), '未支援時不送出 WORK_ONCE');

  const noBuyCaps: HostCapabilities = {
    ...fullCaps,
    supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA', 'WALK_TO', 'TALK_TO_NPC', 'CHOOSE_DIALOG_OPTION', 'WORK_ONCE'],
  };
  const h2 = makeController(noBuyCaps, []);
  h2.ctrl.perform({ kind: 'QUEUE_GATHER', skillId: 1, skillName: '伐木', targetItemId: 99101, targetName: '測試原木', count: 1, requiredToolItemId: 99501, requiredToolName: '測試木斧', label: '測試採集' });
  flushTimers(h2.scheduled);
  assert(h2.ctrl.queueStatus().stopReason === 'MISSING_TOOL', `無 BUY_ITEM 買工具時應停為 MISSING_TOOL，實際：${h2.ctrl.queueStatus().stopReason}`);
  assert(!h2.ws.sent.some(c => c.command.type === 'BUY_ITEM'), '未支援時不送出 BUY_ITEM');
}

suite('UA4 統一派工與佇列驅動 Wine 完整循環：買工具 → 走到採集點 → 採集 → 滿包停工');
{
  const h = makeController(fullCaps, []);
  let x = 210;
  let y = 200;
  let gold = 500;
  const inv: Array<{ itemId: number; name: string | null; count: number }> = [];
  let dialog: SceneSnapshot['activity']['dialog'] = null;
  let shop: SceneSnapshot['activity']['shop'] = null;

  const snap = (inReplyTo?: string) =>
    makeSnapshot({ seq: h.nextSeq(), x, y, gold, inventory: inv.map(i => ({ ...i })), cap: 3, dialog, shop, inReplyTo });

  const err = h.ctrl.perform({
    kind: 'DISPATCH_ASSIGN',
    characterId: 'wine-1',
    label: '派工測試採集',
    spec: {
      kind: 'GATHER',
      gather: {
        skillId: 1,
        skillName: '伐木',
        targetItemId: 99101,
        targetName: '測試原木',
        count: 'UNTIL_FULL',
        requiredToolItemId: 99501,
        requiredToolName: '測試木斧',
      },
      stop: { maxMinutes: null, stopOnBagFull: true, minSatiety: null, targetLevel: null },
    },
  });
  assert(err === null, `DISPATCH_ASSIGN 應成功，實際：${err}`);

  let cursor = 0;
  for (let round = 0; round < 30; round++) {
    flushTimers(h.scheduled);
    if (cursor >= h.ws.sent.length) break;
    while (cursor < h.ws.sent.length) {
      const msg = h.ws.sent[cursor++];
      const cmd = msg.command;
      h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'command-result', commandId: msg.commandId, status: 'ACCEPTED' });
      if (cmd.type === 'TALK_TO_NPC') {
        dialog = { npcId: cmd.npcId, npcName: '測試雜貨商', lines: ['歡迎'], options: [{ id: 'OPEN_SHOP', label: '開啟商店' }, { id: 'CLOSE', label: '離開' }] };
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'DIALOG_OPENED', npcId: cmd.npcId, npcName: '測試雜貨商', role: 'SHOP', lines: ['歡迎'], options: dialog.options, optionsAvailable: true } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'DIALOG_OPENED' } });
        h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'CHOOSE_DIALOG_OPTION' && cmd.optionId === 'OPEN_SHOP') {
        dialog = null;
        shop = { npcId: 'npc_99001_shop', npcName: '測試雜貨商' };
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'DIALOG_CLOSED', npcId: 'npc_99001_shop' } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'SHOP_OPENED', npcId: 'npc_99001_shop', npcName: '測試雜貨商', goods: [{ itemId: 99501, name: '測試木斧', price: 100 }] } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'DONE' } });
        h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'BUY_ITEM') {
        gold -= 100;
        inv.push({ itemId: cmd.itemId, name: '測試木斧', count: cmd.count ?? 1 });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'INVENTORY_CHANGED', changes: [{ itemId: cmd.itemId, delta: 1, count: 1 }] } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'GOLD_CHANGED', gold, delta: -100 } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'DONE' } });
        h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'CHOOSE_DIALOG_OPTION' && cmd.optionId === 'CLOSE_SHOP') {
        shop = null;
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'SHOP_CLOSED', npcId: 'npc_99001_shop' } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'DONE' } });
        h.ws.emitJson(snap(msg.commandId));
      } else if (cmd.type === 'WALK_TO') {
        x = cmd.x;
        y = cmd.y;
        h.ws.emitJson(snap(msg.commandId));
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'ARRIVED' } });
      } else if (cmd.type === 'WORK_ONCE') {
        const hit = inv.find(i => i.itemId === 99101);
        if (hit) hit.count += 1;
        else inv.push({ itemId: 99101, name: '測試原木', count: 1 });
        const curCnt = inv.find(i => i.itemId === 99101)!.count;
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'INVENTORY_CHANGED', changes: [{ itemId: 99101, delta: 1, count: curCnt }] } });
        h.ws.emitJson({ v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 100 + cursor, kind: 'event', seq: h.nextSeq(), event: { type: 'COMMAND_COMPLETED', commandId: msg.commandId, outcome: 'DONE', code: 'DONE' } });
        h.ws.emitJson(snap(msg.commandId));
      }
    }
  }

  const sentTypes = h.ws.sent.map(s => s.command.type);
  assert(sentTypes.includes('TALK_TO_NPC') && sentTypes.includes('BUY_ITEM') && sentTypes.includes('WALK_TO') && sentTypes.includes('WORK_ONCE'), `應包含買工具→走路→採集完整指令流，實際：${sentTypes.join(',')}`);
  h.ctrl.tick();
  const qs = h.ctrl.queueStatus();
  assert(qs.stopReason === 'BAG_FULL', `滿包後應停工為 BAG_FULL，實際：${qs.stopReason}`);
  assert(qs.jobs[0]?.doneCount === 2, `扣掉工具佔 1 格、背包上限 3，應採集 2 次，實際：${qs.jobs[0]?.doneCount}`);
  const disp = h.ctrl.dispatches().find(d => d.characterId === 'wine-1');
  assert(disp?.stopped?.code === 'BAG_FULL', `派工紀錄停工碼應為 BAG_FULL，實際：${disp?.stopped?.code}`);
}

suite('UA4 瘦身檢查：重複採集/補給模組已退役，診斷與統一傳輸保留');
{
  const root = path.resolve(import.meta.dirname, '..');
  for (const retired of ['src/wine/gatherLoop.ts', 'src/wine/resupplyLoop.ts', 'src/wine/gatherPorts.ts', 'src/panels/WineGatherPanel.tsx']) {
    assert(!fs.existsSync(path.join(root, retired)), `${retired} 應已退役移除`);
  }
  for (const kept of ['src/transport/wine.ts', 'src/wine/wineBridgeClient.ts', 'src/wine/memscan.ts', 'src/wine/acceptance.ts', 'src/wine/questRecord.ts']) {
    assert(fs.existsSync(path.join(root, kept)), `${kept} 診斷／串接層應保留`);
  }
}

done();
process.exit(0);
