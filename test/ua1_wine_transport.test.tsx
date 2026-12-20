import { Window } from 'happy-dom';
import {
  HEARTBEAT_TIMEOUT_MS,
  PROTOCOL_VERSION,
  packBlockedCells,
  unpackBlockedCells,
  type HostCapabilities,
  type PluginMessage,
} from '../src/protocol/index';
import { FamilyController } from '../src/controller';
import { WineTransport, pluginWebSocketUrl } from '../src/transport/wine';
import type { BridgeWebSocketLike } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

const win = new Window({ url: 'http://localhost/family/' });
Object.assign(globalThis, {
  window: win,
  document: win.document,
  localStorage: win.localStorage,
  MutationObserver: win.MutationObserver,
  NodeFilter: win.NodeFilter,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
});

const { mountUi } = await import('../src/ui');
const { flushSync } = await import('react-dom');

suite('UA1: WineTransport URL guard and WS /plugin lifecycle');

assert(pluginWebSocketUrl('http://127.0.0.1:4182') === 'ws://127.0.0.1:4182/plugin', 'loopback http converts to ws /plugin');
assert(pluginWebSocketUrl('https://evil.example.com:4182') === null, 'non-loopback URL rejected');

let rejectedRemote = false;
try {
  new WineTransport({ baseUrl: 'http://192.168.1.50:4182' });
} catch {
  rejectedRemote = true;
}
assert(rejectedRemote, 'WineTransport constructor refuses non-loopback host');

const createdSockets: Array<{ url: string; sent: string[]; closed: boolean; sock: BridgeWebSocketLike }> = [];
class FakePluginWs implements BridgeWebSocketLike {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  readonly rec: { url: string; sent: string[]; closed: boolean; sock: BridgeWebSocketLike };

  constructor(url: string) {
    this.rec = { url, sent: [], closed: false, sock: this };
    createdSockets.push(this.rec);
  }

  send(data: string): void {
    this.rec.sent.push(data);
  }

  close(): void {
    this.rec.closed = true;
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

let nowMs = 10_000;
let scheduled: Array<{ fn: () => void; ms: number }> = [];
const transport = new WineTransport({
  now: () => nowMs,
  baseUrl: 'http://127.0.0.1:4182',
  webSocketCtor: FakePluginWs as unknown as new (url: string) => BridgeWebSocketLike,
  reconnectMs: 500,
  setTimeoutFn: (fn, ms) => {
    const id = scheduled.length + 1;
    scheduled.push({ fn, ms });
    return id;
  },
  clearTimeoutFn: () => {
    scheduled = [];
  },
});

const mount = win.document.createElement('div');
win.document.body.appendChild(mount);

const ui = mountUi(mount as unknown as HTMLElement, '連線官方客戶端', a => controller.perform(a), t => controller.parseAndSend(t));
const controller = new FamilyController(transport, {
  now: () => nowMs,
  onChange: s => ui.render(s, controller.status(), {
    nav: controller.navStatus(),
    strategy: controller.strategy(),
    known: controller.directory.knownElsewhere(s.location?.mapId ?? null),
    coordinatorMode: controller.coordinatorMode(),
  }),
});

controller.start();
assert(createdSockets.length === 1 && createdSockets[0].url === 'ws://127.0.0.1:4182/plugin', 'connects to loopback WS /plugin');

// Send while still CONNECTING; verify buffered flush on open.
transport.send({
  v: PROTOCOL_VERSION,
  characterId: 'wine-1',
  ts: nowMs,
  kind: 'command',
  commandId: 'buf-1',
  command: { type: 'REQUEST_SNAPSHOT', includeStatic: true },
});
assert(createdSockets[0].sent.length === 0, 'buffers outbound command before open');

const sock0 = createdSockets[0].sock as FakePluginWs;
sock0.emitOpen();
assert(createdSockets[0].sent.length === 1, 'flushes buffered command on open');

const wineCaps: HostCapabilities = {
  hostKind: 'wine',
  supportedCommands: ['REQUEST_SNAPSHOT', 'REQUEST_STATIC_DATA', 'BUY_ITEM'],
  readableFields: {
    mapId: 'VERIFIED',
    coord: 'OCR',
    hpMp: 'OCR',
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

const grid = new Uint8Array(20 * 16);
grid[3] = 1;
const terrain = packBlockedCells(grid, 20, 16)!;
assert(unpackBlockedCells(terrain)![3] === 1, 'synthetic terrain bitset round-trips');

const env = { v: PROTOCOL_VERSION, characterId: 'wine-1', ts: nowMs };

suite('UA1: Mock WS /plugin drives F27 roster, F6 world map, and F13 modern view');
const hello = {
  ...env,
  kind: 'heartbeat',
  sessionId: 'wine-sess-1',
  seq: 1,
  mapId: '99001',
  phase: 'PLAYING',
  inBattle: false,
} as PluginMessage;
sock0.emitJson(hello);

const staticData = {
  ...env,
  kind: 'static-data',
  seq: 2,
  staticData: {
    schema: 'static-data',
    version: 'wine-11',
    capabilities: wineCaps,
    recipes: [],
    portalGraph: [
      {
        mapId: '99001',
        name: '測試村莊',
        targets: ['99002'],
        portals: [{ id: 'p_99001_99002', name: '往原野', x: 160, y: 80, targetMapId: '99002', targetMapName: '測試原野', targetStatus: 'IMPORTED', entryX: 40, entryY: 40 }],
      },
      {
        mapId: '99002',
        name: '測試原野',
        targets: ['99001'],
        portals: [{ id: 'p_99002_99001', name: '回村莊', x: 40, y: 40, targetMapId: '99001', targetMapName: '測試村莊', targetStatus: 'IMPORTED', entryX: 160, entryY: 80 }],
      },
    ],
    skills: [],
    assets: {
      version: 'wine-11',
      baseUrl: '',
      readOnly: true,
      paths: {
        spriteManifest: '', spriteAtlas: '', mapScene: '', mapAsset: '',
        spellManifest: '', spellAtlas: '', worldCatalog: '', battleBg: '',
        itemIcon: '', digitsManifest: '',
      },
      spriteLayerOrder: ['body'],
      supportedBlendModes: ['normal'],
    },
    regions: [{ regionId: 'test_reg', name: '測試區', villageMapId: '99001', mapIds: ['99001', '99002'] }],
  },
} as PluginMessage;
sock0.emitJson(staticData);

const snapshot = {
  ...env,
  kind: 'snapshot',
  seq: 3,
  reason: 'STARTED',
  snapshot: {
    schema: 'scene-snapshot',
    mapId: '99001',
    mapName: '測試村莊',
    region: { regionId: 'test_reg', name: '測試區' },
    character: {
      name: '官方視窗',
      level: null,
      hp: 85,
      maxHp: 100,
      mp: 70,
      maxMp: 100,
      gold: null,
      x: 120,
      y: 100,
      dir: 2,
      inBattle: false,
      bodyState: { status: 'UNAVAILABLE', reason: '未驗證', value: null, name: null },
    },
    family: {
      activeCharacterId: 'wine-1',
      maxSlots: 1,
      members: [{
        characterId: 'wine-1',
        name: '官方視窗',
        level: null,
        mapId: '99001',
        mapName: '測試村莊',
        region: { regionId: 'test_reg', name: '測試區' },
        x: 120,
        y: 100,
        gold: null,
        satiety: null,
        inventoryCount: 0,
        inventoryCap: 40,
        inBattle: false,
        inventory: [],
        workSkills: {},
      }],
      warehouse: { gold: 0, cap: 0, items: [] },
    },
    npcs: [{ id: 'npc_99001_0', name: '虛構村長', x: 200, y: 120, gridX: 2, gridY: 6, role: 'CHIEF', talkable: true, isAnimal: false, isShop: false }],
    exits: [{ id: 'p_99001_99002', name: '往原野', x: 160, y: 80, targetMapId: '99002', targetMapName: '測試原野' }],
    gatherPoints: { status: 'UNAVAILABLE', reason: 'UA1 唯讀階段', points: [] },
    shops: [],
    inventory: [],
    activity: { dialog: null, shop: null, battleResult: null, battle: null, command: null },
    nav: { status: 'AVAILABLE', reachableMaps: [{ mapId: '99002', name: '測試原野', hops: 1 }], pixelWidth: 800, pixelHeight: 320, terrain },
  },
} as PluginMessage;
sock0.emitJson(snapshot);

// Trigger explicit render in test DOM
ui.render(controller.state, controller.status(), {
  nav: controller.navStatus(),
  strategy: controller.strategy(),
  known: controller.directory.knownElsewhere(controller.state.location?.mapId ?? null),
  coordinatorMode: controller.coordinatorMode(),
});

assert(controller.state.capabilities?.hostKind === 'wine', 'state stores HostCapabilities from static-data');
assert(controller.state.capabilities?.battleExecution === 'bridge_loop', 'battleExecution stored accurately');

const q = (sel: string) => mount.querySelector(sel) as HTMLElement | null;
assert(q('[data-testid="roster"]')?.textContent?.includes('官方視窗') ?? false, 'F27 roster shows official Wine character');
assert(q('[data-testid="gold"] td')?.textContent === '—', 'unverified gold renders "—", never "0"');
assert(q('[data-testid="character-stats"] [data-testid="level"] td')?.textContent === '—', 'unverified level renders "—", never "0"');
assert(q('[data-testid="satiety"] td')?.textContent === '—', 'unverified satiety renders "—" when UNAVAILABLE');
assert(!/Wine|loopback/.test(mount.textContent ?? ''), 'default UI contains no literal Wine/loopback dev strings');

// Switch to Map page -> verify F6 world map + F13 modern scene view render cleanly
flushSync(() => q('[data-testid="nav-map"]')!.click());
assert(q('[data-testid="world-map-panel"]') !== null, 'F6 world map panel present');
assert(q('[data-testid="world-map-summary"]')?.textContent?.includes('2') ?? false, 'F6 world map lists both maps from static-data');
assert(q('[data-testid="world-map-character"]')?.textContent?.includes('官方視窗') ?? false, 'F6 world map displays Wine character');
assert(q('[data-testid="scene"]')?.textContent?.includes('測試村莊') ?? false, 'F13 scene panel renders current map with terrain');

// Unsupported command result NOT_IMPLEMENTED logs cleanly
sock0.emitJson({
  ...env,
  kind: 'command-result',
  commandId: 'cmd-walk-1',
  status: 'REJECTED',
  reasonCode: 'NOT_IMPLEMENTED',
  message: 'UA1 唯讀階段尚未開放 WALK_TO',
} as PluginMessage);
assert(controller.state.log.some(l => l.text.includes('NOT_IMPLEMENTED')), 'NOT_IMPLEMENTED rejection recorded in log');

suite('F39: only fresh, matching connections can mutate');
const buy = { type: 'BUY_ITEM', itemId: 99111, count: 1 } as const;
const uncertain = controller.send(buy, '測試購買');
assert(!!uncertain, 'fully initialized connection accepts a purchase');
const craft = { kind: 'QUEUE_CRAFT', recipeId: 99111, recipeName: '測試製作', count: 1, label: '測試佇列' } as const;
controller.queue.enqueue({ kind: 'CRAFT', recipeId: 99111, recipeName: '測試製作', targetCount: 1 });
assert(controller.queue.isActive(), 'standalone work has a scheduled step');
sock0.close();
assert(!controller.queue.isActive() && !!controller.perform(craft), 'disconnect stops queued work and refuses new work');
assert(controller.status() === 'STOPPED', 'stops immediately without waiting for heartbeat expiry');
assert(!controller.state.capabilities && !controller.state.snapshot, 'old capabilities and snapshot cleared');
assert(controller.state.log.some(l => l.commandId === uncertain && l.text.includes('結果待確認')), 'interrupted purchase remains uncertain');
nowMs += 250;
assert(controller.send(buy, '斷線測試') === null, 'controller refuses the disconnected command');
const rawBuy = { ...env, kind: 'command', commandId: 'never-queue', command: buy } as const;
transport.send(rawBuy);
assert(scheduled.length === 1 && scheduled[0].ms === 500, 'schedules reconnect on unexpected close');
scheduled[0].fn();
assert(createdSockets.length === 2, 'reconnect opens second WS instance');
const sock1 = createdSockets[1].sock as FakePluginWs;
sock1.emitOpen();
assert(sock1.rec.sent.length === 0, 'no buffered writes on open');
sock0.emitJson(hello);
sock0.emitJson(staticData);
sock0.emitJson(snapshot);
sock0.close();
assert(scheduled.length === 1 && !transport.ready(), 'late messages and close from old socket ignored');
sock1.emitJson({ ...hello, sessionId: 'second' } as PluginMessage);
sock1.emitJson(staticData);
transport.send(rawBuy);
assert(controller.send(buy, '尚無快照') === null && !transport.ready(), 'heartbeat and capabilities alone cannot enable purchases');
sock1.emitJson({ ...snapshot, characterId: 'wrong' });
assert(!transport.ready(), 'foreign snapshot ignored');
sock1.emitJson(snapshot);
assert(controller.status() === 'RUNNING', 'fresh complete handshake is usable');
assert(controller.sendFor('wrong', buy, '錯誤角色') === null, 'wrong target cannot be sent');
assert(!sock1.rec.sent.some(s => s.includes('BUY_ITEM')), 'no old mutation after handshake');
assert(!!controller.send(buy, '新購買'), 'manual new purchase allowed');
assert(sock1.rec.sent.filter(s => s.includes('BUY_ITEM')).length === 1, 'new purchase sent once');
controller.perform({ kind: 'CHAR_STRATEGY_UPDATE', characterId: 'wine-1', patch: { battleStrategy: 'FLEE' }, label: '角色設定' });
assert(controller.strategy() === 'FLEE', 'previous character has a non-default strategy');
sock1.emitJson({ ...hello, characterId: 'another', sessionId: 'third' } as PluginMessage);
assert(controller.status() === 'STOPPED' && !transport.ready(), 'identity change needs a new handshake');
const nextStatic = structuredClone(staticData);
const nextSnapshot = structuredClone(snapshot);
if (nextStatic.kind !== 'static-data' || nextSnapshot.kind !== 'snapshot' || !nextSnapshot.snapshot.family) throw Error('invalid test data');
nextStatic.characterId = nextSnapshot.characterId = 'another';
nextStatic.staticData.capabilities.supportedCommands.push('GAME_COMMAND');
nextSnapshot.snapshot.family.activeCharacterId = nextSnapshot.snapshot.family.members[0].characterId = 'another';
sock1.emitJson(nextStatic);
sock1.emitJson(nextSnapshot);
const policies = sock1.rec.sent.map(s => JSON.parse(s)).filter(m => m.characterId === 'another' && m.command.type === 'GAME_COMMAND');
assert(controller.strategy() === 'MANUAL' && policies.length === 1 && policies[0].command.command.strategy === 'MANUAL',
  'a character with no saved policy never inherits the previous strategy');

suite('F39: silent socket and late heartbeat');
const secondPurchase = controller.send(buy, '逾時前操作');
const sentBeforeTimeout = sock1.rec.sent.length;
nowMs += HEARTBEAT_TIMEOUT_MS + 1;
transport.send({ ...rawBuy, characterId: 'another' });
assert(!transport.ready() && sock1.rec.sent.length === sentBeforeTimeout, 'expired session cannot send even before the next tick');
controller.tick();
assert(sock1.rec.closed && !controller.state.snapshot && !controller.state.capabilities, 'timeout retires the open socket and clears session data');
assert(controller.state.log.some(l => l.commandId === secondPurchase && l.text.includes('結果待確認')), 'timeout preserves uncertainty');
const nextHello = { ...hello, characterId: 'another', sessionId: 'third' } as PluginMessage;
sock1.emitJson(nextHello);
assert(controller.status() === 'STOPPED', 'late heartbeat cannot revive the previous session');
scheduled.at(-1)!.fn();
const sock2 = createdSockets[2].sock as FakePluginWs;
sock2.emitOpen();
sock2.emitJson(nextHello);
assert(!transport.ready() && !controller.send(buy, '新連線'), 'same session ID still needs fresh data');
sock2.emitJson(nextStatic);
sock2.emitJson(nextSnapshot);
assert(transport.ready() && !sock2.rec.sent.some(s => s.includes('BUY_ITEM')), 'fresh handshake does not replay purchases');
nowMs += HEARTBEAT_TIMEOUT_MS + 1;
sock2.emitJson(nextHello);
assert(!transport.ready() && sock2.rec.closed, 'a delayed heartbeat arriving before tick also retires a stale socket');
scheduled.at(-1)!.fn();
const sock3 = createdSockets[3].sock as FakePluginWs;
sock3.emitOpen();
controller.stop();
assert(sock3.rec.closed, 'stop() closes active WebSocket cleanly');

ui.unmount();
done();
