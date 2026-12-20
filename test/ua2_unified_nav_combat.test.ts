import {
  PROTOCOL_VERSION,
  type CommandMessage,
  type HostCapabilities,
  type PluginMessage,
  type SceneSnapshot,
} from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { DEFAULT_BATTLE_POLICY } from '../src/automation/battlePolicy';
import { WineTransport } from '../src/transport/wine';
import { buildWalkToBody, toPluginWalkCommand } from '../src/wine/pathfinding';
import { wineCombatPatchFromBattlePolicy } from '../src/wine/combatSettings';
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

function makeSnapshot(mapId: string, mapName: string, exits: SceneSnapshot['exits'], inBattle = false): SceneSnapshot {
  return {
    schema: 'scene-snapshot',
    mapId,
    mapName,
    region: { regionId: 'syn', name: '合成區' },
    character: {
      name: '官方測試角色',
      level: 5,
      hp: 90,
      maxHp: 100,
      mp: 40,
      maxMp: 50,
      gold: 0,
      x: 400,
      y: 300,
      dir: 2,
      inBattle,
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
          x: 400,
          y: 300,
          inBattle,
          gold: 0,
          satiety: 100,
          inventoryCount: 0,
          inventoryCap: 40,
          inventory: [],
          workSkills: {},
        },
      ],
      warehouse: { gold: 0, cap: 0, items: [] },
    },
    npcs: [],
    exits,
    gatherPoints: { status: 'UNAVAILABLE', reason: 'test', points: [] },
    shops: [],
    inventory: [],
    activity: {
      dialog: null,
      shop: null,
      battleResult: null,
      battle: inBattle ? {
        battleId: 7,
        round: 1,
        enemies: [{ slot: 1, id: 'e1', name: '合成怪', hp: 50, maxHp: 50 }],
        canFlee: true,
      } : null,
      command: null,
    },
    quests: [],
    nav: { status: 'AVAILABLE', reachableMaps: [], pixelWidth: 800, pixelHeight: 600 },
  };
}

const ua2Caps: HostCapabilities = {
  hostKind: 'wine',
  supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA', 'WALK_TO', 'GAME_COMMAND'],
  readableFields: {
    mapId: 'VERIFIED',
    coord: 'VERIFIED',
    hpMp: 'VERIFIED',
    level: 'UNAVAILABLE',
    gold: 'UNAVAILABLE',
    inventory: 'UNAVAILABLE',
    dialogOpen: 'UNAVAILABLE',
    dialogOptions: 'UNAVAILABLE',
    questFlags: 'UNAVAILABLE',
    bodyState: 'UNAVAILABLE',
    satiety: 'UNAVAILABLE',
    pet: 'UNAVAILABLE',
  },
  battleExecution: 'bridge_loop',
};

const env = { v: PROTOCOL_VERSION, characterId: 'wine-1', ts: 10_000 };

suite('UA2: WineTransport strategy sync, bridge_loop battle isolation, and cross-map WALK_TO');

FakePluginWs.instances = [];
const transport = new WineTransport({
  baseUrl: 'http://127.0.0.1:4182',
  webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
  reconnectMs: 0,
});
let nowMs = 10_000;
const afterQueue: Array<() => void> = [];
const controller = new FamilyController(transport, {
  now: () => nowMs,
  after: (_ms, fn) => { afterQueue.push(fn); return afterQueue.length; },
});
controller.start();
const sock = FakePluginWs.instances[0];
sock.emitOpen();

sock.emitJson({
  ...env,
  kind: 'heartbeat',
  sessionId: 'sess-ua2',
  seq: 1,
  mapId: '99001',
  phase: 'PLAYING',
  inBattle: false,
} as PluginMessage);

sock.emitJson({
  ...env,
  kind: 'static-data',
  seq: 2,
  staticData: {
    schema: 'static-data',
    version: 'wine-11',
    capabilities: ua2Caps,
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
} as PluginMessage);

assert(!sock.sent.some(m => m.command.type === 'GAME_COMMAND'), 'policy waits for the fresh snapshot');

sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 3,
  reason: 'STARTED',
  snapshot: makeSnapshot('99001', '合成村莊', [
    { id: 'p_99001_99002', name: '前往 合成外郊', x: 640, y: 420, targetMapId: '99002', targetMapName: '合成外郊' },
  ]),
} as PluginMessage);

assert(
  sock.sent.some(m => m.command.type === 'GAME_COMMAND' && m.command.command.type === 'SET_BATTLE_POLICY'),
  'initial UA2 static-data triggers SET_BATTLE_POLICY sync',
);

const prevSent = sock.sent.length;
const errPolicy = controller.perform({
  kind: 'CHAR_STRATEGY_UPDATE',
  characterId: 'wine-1',
  patch: {
    battleStrategy: 'BUFF_ROTATION',
    battlePolicy: {
      ...DEFAULT_BATTLE_POLICY,
      rotation: { buff: 'SKILL:1', everyRounds: 3, openWithDefend: false },
    },
  },
  label: '更新 F24 戰鬥策略',
});
assert(errPolicy === null, 'F24 CHAR_STRATEGY_UPDATE succeeds cleanly');
const synced = sock.sent.slice(prevSent).find(
  m => m.command.type === 'GAME_COMMAND' && m.command.command.type === 'SET_BATTLE_POLICY',
);
assert(
  !!synced && synced.command.type === 'GAME_COMMAND' && synced.command.command.strategy === 'BUFF_ROTATION',
  'F24 update pushes GAME_COMMAND SET_BATTLE_POLICY to Wine bridge',
);

// Start unified F5 cross-map navigation to 99002
const sentBeforeNav = sock.sent.length;
const navErr = controller.perform({ kind: 'NAV', goal: { kind: 'MAP', mapId: '99002', name: '合成外郊' }, label: '導航前往合成外郊' });
assert(navErr === null, 'AutoNavigator starts cross-map walk on UA2 host');
const walkMsg = sock.sent.slice(sentBeforeNav).find(m => m.command.type === 'WALK_TO');
assert(
  !!walkMsg && walkMsg.command.type === 'WALK_TO' && walkMsg.command.mapId === '99001' && walkMsg.command.x === 640,
  'AutoNavigator sends WALK_TO to portal on 99001',
);

// Mid-walk encounter arrives: AutoNavigator enters PAUSED_BATTLE, AutoBattler sends NO BATTLE_ACTION under bridge_loop
const sentBeforeBattle = sock.sent.length;
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 4,
  event: { type: 'BATTLE_STARTED', battleId: 7, mapId: '99001', enemies: [{ id: 'e1', name: '合成怪', level: 2, slot: 1 }] },
} as PluginMessage);
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 5,
  event: { type: 'BATTLE_TURN_READY', battleId: 7, round: 1, enemies: [{ slot: 1, id: 'e1', name: '合成怪', hp: 50, maxHp: 50 }], canFlee: true },
} as PluginMessage);
assert(controller.navStatus().phase === 'PAUSED_BATTLE', 'AutoNavigator pauses cleanly on mid-walk encounter');
assert(
  !sock.sent.slice(sentBeforeBattle).some(m => m.command.type === 'BATTLE_ACTION'),
  'AutoBattler does not send BATTLE_ACTION under bridge_loop',
);

sock.emitJson({
  ...env,
  kind: 'event',
  seq: 6,
  event: { type: 'BATTLE_ENDED', battleId: 7, outcome: 'WIN' },
} as PluginMessage);
while (afterQueue.length > 0) afterQueue.shift()!();

// Bridge warps across portal and completes WALK_TO with MAP_CHANGED
sock.emitJson({
  ...env,
  kind: 'event',
  seq: 7,
  event: { type: 'COMMAND_COMPLETED', commandId: walkMsg!.commandId, outcome: 'DONE', code: 'MAP_CHANGED' },
} as PluginMessage);
sock.emitJson({
  ...env,
  kind: 'snapshot',
  seq: 8,
  reason: 'MAP_CHANGED',
  snapshot: makeSnapshot('99002', '合成外郊', []),
} as PluginMessage);
while (afterQueue.length > 0) afterQueue.shift()!();
assert(controller.navStatus().phase === 'DONE', 'AutoNavigator finishes on destination map 99002');

suite('UA2: Read-only capability guard and legacy adapter helpers');

const roTransport = new WineTransport({
  baseUrl: 'http://127.0.0.1:4182',
  webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
  reconnectMs: 0,
});
const roController = new FamilyController(roTransport, { now: () => nowMs });
roController.start();
const roSock = FakePluginWs.instances[1];
roSock.emitOpen();
roSock.emitJson({ ...env, kind: 'heartbeat', sessionId: 'read-only', seq: 0,
  mapId: '99001', phase: 'PLAYING', inBattle: false });
roSock.emitJson({
  ...env,
  kind: 'static-data',
  seq: 1,
  staticData: {
    schema: 'static-data',
    version: 'wine-11',
    capabilities: { ...ua2Caps, supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA'] },
    recipes: [],
    portalGraph: [],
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
    regions: [],
  },
} as PluginMessage);
roSock.emitJson({ ...env, kind: 'snapshot', seq: 2, reason: 'STARTED',
  snapshot: makeSnapshot('99001', '合成村莊', []) });
const roBefore = roSock.sent.length;
const roErr = roController.perform({ kind: 'NAV', goal: { kind: 'MAP', mapId: '99002', name: '合成外郊' }, label: '唯讀導航' });
assert(roErr !== null && roErr.includes('WALK_TO'), 'read-only host rejects WALK_TO navigation clearly');
assert(!roSock.sent.slice(roBefore).some(m => m.command.type === 'WALK_TO'), 'read-only host sends no WALK_TO command');

const walkCmd = buildWalkToBody({ mapId: '99001', targetX: 120, targetY: 240 });
const converted = toPluginWalkCommand(walkCmd);
assert(converted.type === 'WALK_TO' && converted.mapId === '99001' && converted.x === 120 && converted.y === 240, 'toPluginWalkCommand maps legacy coordinates cleanly');

const mappedPatch = wineCombatPatchFromBattlePolicy(
  'BUFF_ROTATION',
  { ...DEFAULT_BATTLE_POLICY, rotation: { buff: 'SKILL:1', everyRounds: 4, openWithDefend: false } },
  { buffHotkey: 'F5' },
);
assert(mappedPatch.battleMode === 'buff_every' && mappedPatch.buffEveryTurns === 4, 'wineCombatPatchFromBattlePolicy converts BUFF_ROTATION');

done();
