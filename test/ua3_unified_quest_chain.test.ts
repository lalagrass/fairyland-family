import {
  PROTOCOL_VERSION,
  type CommandMessage,
  type HostCapabilities,
  type PluginMessage,
  type SceneSnapshot,
  type SnapshotQuestEntry,
} from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { WineTransport } from '../src/transport/wine';
import { questStepUnsupportedReason } from '../src/automation/questCapability';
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

const ua3Caps: HostCapabilities = {
  hostKind: 'wine',
  supportedCommands: [
    'REQUEST_SNAPSHOT',
    'REQUEST_STATIC_DATA',
    'WALK_TO',
    'TALK_TO_NPC',
    'CHOOSE_DIALOG_OPTION',
    'ACCEPT_QUEST',
    'GAME_COMMAND',
  ],
  readableFields: {
    mapId: 'VERIFIED',
    coord: 'VERIFIED',
    hpMp: 'VERIFIED',
    level: 'VERIFIED',
    gold: 'UNAVAILABLE',
    inventory: 'UNAVAILABLE',
    dialogOpen: 'VERIFIED',
    dialogOptions: 'VERIFIED',
    questFlags: 'UNAVAILABLE',
    bodyState: 'UNAVAILABLE',
    satiety: 'UNAVAILABLE',
    pet: 'UNAVAILABLE',
  },
  battleExecution: 'bridge_loop',
};

function makeStaticData(caps: HostCapabilities): PluginMessage {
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
        {
          mapId: '99001',
          name: '合成村莊',
          targets: ['99002'],
          portals: [
            {
              id: 'p_99001_99002',
              name: '前往 合成外郊',
              targetMapId: '99002',
              targetMapName: '合成外郊',
              targetStatus: 'IMPORTED',
              x: 640,
              y: 420,
            },
          ],
        },
        {
          mapId: '99002',
          name: '合成外郊',
          targets: ['99001'],
          portals: [],
        },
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
      regions: [{ regionId: 'syn', name: '合成區', villageMapId: '99001', mapIds: ['99001', '99002'] }],
    },
  };
}

function makeSnapshot(
  mapId: string,
  mapName: string,
  quests: SnapshotQuestEntry[],
  dialog: SceneSnapshot['activity']['dialog'] = null,
): SceneSnapshot {
  const npcs: SceneSnapshot['npcs'] = mapId === '99002'
    ? [{
      id: 'npc_99002_0',
      name: '合成長老',
      x: 240,
      y: 220,
      gridX: 3,
      gridY: 11,
      role: null,
      talkable: true,
      isAnimal: false,
      isShop: false,
    }]
    : [];
  const exits: SceneSnapshot['exits'] = mapId === '99001'
    ? [{ id: 'p_99001_99002', name: '前往 合成外郊', x: 640, y: 420, targetMapId: '99002', targetMapName: '合成外郊' }]
    : [];

  return {
    schema: 'scene-snapshot',
    mapId,
    mapName,
    region: { regionId: 'syn', name: '合成區' },
    character: {
      name: '官方測試角色',
      level: 5,
      hp: 100,
      maxHp: 100,
      mp: 40,
      maxMp: 40,
      gold: null,
      x: 220,
      y: 220,
      dir: 2,
      inBattle: false,
    },
    family: {
      activeCharacterId: 'wine-1',
      maxSlots: 1,
      members: [
        {
          characterId: 'wine-1',
          name: '官方測試角色',
          level: 5,
          mapId,
          mapName,
          region: { regionId: 'syn', name: '合成區' },
          x: 220,
          y: 220,
          inBattle: false,
          gold: null,
          satiety: 100,
          inventoryCount: 0,
          inventoryCap: 40,
          inventory: [],
          workSkills: {},
        },
      ],
      warehouse: { gold: 0, cap: 0, items: [] },
    },
    npcs,
    exits,
    gatherPoints: { status: 'UNAVAILABLE', reason: 'test', points: [] },
    shops: [],
    inventory: [],
    activity: {
      dialog,
      shop: null,
      battleResult: null,
      battle: null,
      command: null,
    },
    quests,
    nav: { status: 'AVAILABLE', reachableMaps: [], pixelWidth: 800, pixelHeight: 600 },
  };
}

suite('UA3: F29 drives cross-map dialog + calibrated option quest over WineTransport');

FakePluginWs.instances = [];
let nowMs = 20_000;
const afterQueue: Array<() => void> = [];
const transport = new WineTransport({
  baseUrl: 'http://127.0.0.1:4182',
  webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
  reconnectMs: 0,
});
const controller = new FamilyController(transport, {
  now: () => nowMs,
  after: (_ms, fn) => { afterQueue.push(fn); return afterQueue.length; },
});
controller.start();
const sock = FakePluginWs.instances[0];
sock.emitOpen();

const env = { v: PROTOCOL_VERSION, characterId: 'wine-1', ts: nowMs };
sock.emitJson({
  ...env,
  kind: 'heartbeat',
  sessionId: 'sess-ua3',
  seq: 1,
  mapId: '99001',
  phase: 'PLAYING',
  inBattle: false,
} as PluginMessage);
sock.emitJson(makeStaticData(ua3Caps));

const questStepOpt: SnapshotQuestEntry = {
  questId: 901,
  title: '跨圖校準任務',
  npcId: 'npc_99002_0',
  npcName: '合成長老',
  minLevel: 1,
  status: 'IN_PROGRESS',
  step: {
    index: 1,
    total: 1,
    type: 'CHOOSE_OPTION',
    description: '選擇正確選項',
    npcId: 'npc_99002_0',
    npcName: '合成長老',
    mapId: '99002',
    choices: ['選項一', '選項二'],
  },
  objectives: [],
  rewardExp: 50,
  rewardCoins: 20,
};

// Also teach directory about map 99002's NPC once, then start character on 99001 so F29 walks cross-map 99001 -> 99002.
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 2,
  reason: 'STARTED',
  snapshot: makeSnapshot('99002', '合成外郊', [questStepOpt]),
});
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 3,
  reason: 'STARTED',
  snapshot: makeSnapshot('99001', '合成村莊', [questStepOpt]),
});

const startErr = controller.perform({ kind: 'QUEST_AUTO', questId: 901, label: '推進任務 901' });
assert(startErr === null, 'F29 accepts calibrated CHOOSE_OPTION quest on UA3 WineTransport');
const walkCmd = sock.sent.find(m => m.command.type === 'WALK_TO');
assert(!!walkCmd, 'F29 emits WALK_TO to cross from 99001 toward 99002');

// Portal completes -> snapshot on 99002 -> AutoNavigator issues TALK_TO_NPC to npc_99002_0
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 4,
  event: { type: 'COMMAND_COMPLETED', commandId: walkCmd!.commandId, outcome: 'DONE', code: 'MAP_CHANGED' },
});
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 5,
  reason: 'MAP_CHANGED',
  snapshot: makeSnapshot('99002', '合成外郊', [questStepOpt]),
});
while (afterQueue.length > 0) afterQueue.shift()!();

const talkCmd = sock.sent.find(m => m.command.type === 'TALK_TO_NPC');
assert(!!talkCmd && talkCmd.command.type === 'TALK_TO_NPC' && talkCmd.command.npcId === 'npc_99002_0', 'F29 navigates to 99002 and issues TALK_TO_NPC');

// Dialog opens with QUEST_STEP:901:1 option -> F29 chooses calibrated option
nowMs += 1_000;
const openDialog: NonNullable<SceneSnapshot['activity']['dialog']> = {
  npcId: 'npc_99002_0',
  npcName: '合成長老',
  lines: ['合成長老：請做選擇'],
  options: [
    { id: 'QUEST_STEP:901:1', label: '選項一' },
    { id: 'CLOSE', label: '告辭離開' },
  ],
};
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 6,
  event: {
    type: 'DIALOG_OPENED',
    npcId: openDialog.npcId,
    npcName: openDialog.npcName,
    role: null,
    lines: openDialog.lines,
    options: openDialog.options,
    optionsAvailable: true,
  },
});
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 7,
  event: { type: 'COMMAND_COMPLETED', commandId: talkCmd!.commandId, outcome: 'DONE', code: 'DIALOG_OPENED' },
});
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 8,
  reason: 'SCENE_RELOADED',
  snapshot: makeSnapshot('99002', '合成外郊', [questStepOpt], openDialog),
});
while (afterQueue.length > 0) afterQueue.shift()!();

const optCmd = sock.sent.find(m => m.command.type === 'CHOOSE_DIALOG_OPTION' && m.command.optionId === 'QUEST_STEP:901:1');
assert(!!optCmd, 'F29 sends CHOOSE_DIALOG_OPTION for calibrated option 1');

// Bridge completes step -> quest READY -> COMPLETE_QUEST -> COMPLETED
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 9,
  event: { type: 'DIALOG_CLOSED', npcId: 'npc_99002_0' },
});
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 10,
  event: { type: 'COMMAND_COMPLETED', commandId: optCmd!.commandId, outcome: 'DONE', code: 'DONE' },
});
nowMs += 1_000;
const readyQuest: SnapshotQuestEntry = { ...questStepOpt, status: 'READY', step: undefined };
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 11,
  reason: 'SCENE_RELOADED',
  snapshot: makeSnapshot('99002', '合成外郊', [readyQuest]),
});
while (afterQueue.length > 0) afterQueue.shift()!();

const reportDialog: NonNullable<SceneSnapshot['activity']['dialog']> = {
  npcId: 'npc_99002_0',
  npcName: '合成長老',
  lines: ['合成長老：辛苦了！'],
  options: [
    { id: 'COMPLETE_QUEST:901', label: '完成任務：跨圖校準任務' },
    { id: 'CLOSE', label: '告辭離開' },
  ],
};
const talkTurnIn = [...sock.sent].reverse().find(m => m.command.type === 'TALK_TO_NPC')!;
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 12,
  event: { type: 'COMMAND_COMPLETED', commandId: talkTurnIn.commandId, outcome: 'DONE', code: 'DIALOG_OPENED' },
});
nowMs += 1_000;
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 13,
  reason: 'SCENE_RELOADED',
  snapshot: makeSnapshot('99002', '合成外郊', [readyQuest], reportDialog),
});
while (afterQueue.length > 0) afterQueue.shift()!();

const completeCmd = sock.sent.find(m => m.command.type === 'CHOOSE_DIALOG_OPTION' && m.command.optionId === 'COMPLETE_QUEST:901');
assert(!!completeCmd, 'F29 turns in ready quest via COMPLETE_QUEST');

sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 14,
  reason: 'SCENE_RELOADED',
  snapshot: makeSnapshot('99002', '合成外郊', [{ ...readyQuest, status: 'COMPLETED' }]),
});
assert(controller.questProblems().length === 0, 'completed UA3 quest leaves zero questProblems');

suite('UA3: Uncalibrated capability degradation stops clearly without blind clicks');

const uncalTransport = new WineTransport({
  baseUrl: 'http://127.0.0.1:4182',
  webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
  reconnectMs: 0,
});
const uncalController = new FamilyController(uncalTransport, { now: () => nowMs });
uncalController.start();
const uncalSock = FakePluginWs.instances[1];
uncalSock.emitOpen();
uncalSock.emitJson({
  ...env,
  kind: 'heartbeat',
  sessionId: 'sess-ua3-uncal',
  seq: 1,
  mapId: '99002',
  phase: 'PLAYING',
  inBattle: false,
} as PluginMessage);
uncalSock.emitJson(makeStaticData({
  ...ua3Caps,
  readableFields: { ...ua3Caps.readableFields, dialogOptions: 'UNAVAILABLE' },
}));
uncalSock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 2,
  reason: 'STARTED',
  snapshot: makeSnapshot('99002', '合成外郊', [questStepOpt]),
});
const sentBeforeDeg = uncalSock.sent.length;
const degErr = uncalController.perform({ kind: 'QUEST_AUTO', questId: 901, label: '未校準嘗試' });
assert(degErr !== null && degErr.includes('dialogOptions: UNAVAILABLE'), 'F29 degrades cleanly when dialogOptions is UNAVAILABLE');
assert(
  !uncalSock.sent.slice(sentBeforeDeg).some(m => m.command.type === 'CHOOSE_DIALOG_OPTION' || m.command.type === 'TALK_TO_NPC'),
  'F29 sends zero blind TALK_TO_NPC / CHOOSE_DIALOG_OPTION when uncalibrated',
);
const prob = uncalController.questProblems().find(p => p.questId === 901);
assert(!!prob && prob.text.includes('dialogOptions: UNAVAILABLE'), 'F9 questProblems carries explicit dialogOptions reason');

const deliverReason = questStepUnsupportedReason(
  { index: 1, total: 1, type: 'DELIVER_ITEM', description: '交付道具' },
  ua3Caps,
);
assert(!!deliverReason && deliverReason.includes('inventory: UNAVAILABLE'), 'DELIVER_ITEM degrades explicitly when inventory UNAVAILABLE');

const payReason = questStepUnsupportedReason(
  { index: 1, total: 1, type: 'PAY_COINS', description: '付費', coins: 100 },
  ua3Caps,
);
assert(!!payReason && payReason.includes('gold: UNAVAILABLE'), 'PAY_COINS degrades explicitly when gold UNAVAILABLE');

done();
