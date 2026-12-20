import { PROTOCOL_VERSION, type CommandMessage, type PluginMessage, type SceneSnapshot } from '../src/protocol/index';
import fx from '../fixtures/replay_village.json';
import { FamilyController } from '../src/controller';
import type { Transport } from '../src/transport/types';
import { assert, done, suite } from './helpers';

const snaps = (fx.steps as any[]).filter(s => s.message.kind === 'snapshot').map(s => s.message.snapshot as SceneSnapshot);
const village = snaps[0], town = snaps[1];
const B = { v: PROTOCOL_VERSION, characterId: 'c1' };

/** 一個很小的假遊戲：兩張圖、走路與換圖、對話、戰鬥回合；測試用 `script` 控制每個走路指令怎麼收場。 */
function harness(opts: { strategy?: 'ATTACK' | 'FLEE' } = {}) {
  let t = 1000;
  let seq = 1;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const sent: CommandMessage[] = [];
  let push: (m: unknown) => void = () => {};
  let map: SceneSnapshot = village;
  const script: Array<(cmd: CommandMessage) => 'AUTO' | 'ENCOUNTER' | 'BLOCKED'> = [];
  const store = new Map<string, string>();
  if (opts.strategy) store.set('family.strategy.v1', opts.strategy);
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const ev = (event: unknown) => push({ ...B, ts: t, kind: 'event', seq: seq++, event } as PluginMessage);
  const result = (c: CommandMessage, status: 'ACCEPTED' | 'REJECTED', reasonCode?: string) => push({ ...B, ts: t, kind: 'command-result', commandId: c.commandId, status, ...(reasonCode ? { reasonCode } : {}) });
  const sendSnapshot = (reason: string) => push({ ...B, ts: t, kind: 'snapshot', seq: seq++, reason, snapshot: map });
  const completed = (c: CommandMessage, code: string, outcome = 'DONE') => ev({ type: 'COMMAND_COMPLETED', commandId: c.commandId, outcome, code });
  const transport: Transport = {
    name: 'fake-game', start: cb => { push = cb; }, stop: () => {},
    send(cmd) {
      sent.push(cmd);
      const c = cmd.command;
      if (c.type === 'REQUEST_SNAPSHOT') { result(cmd, 'ACCEPTED'); sendSnapshot('REQUESTED'); return; }
      if (c.type === 'WALK_TO') {
        if (c.mapId !== map.mapId) { result(cmd, 'REJECTED', 'WRONG_MAP'); return; }
        result(cmd, 'ACCEPTED');
        const how = script.shift()?.(cmd) ?? 'AUTO';
        if (how === 'ENCOUNTER') { ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: map.mapId, enemies: [{ id: 'e', name: '波姆', level: 1 }] }); completed(cmd, 'ENCOUNTER', 'INTERRUPTED'); ev({ type: 'BATTLE_TURN_READY', battleId: 1, round: 1, enemies: [{ slot: 0, id: 'e', name: '波姆', hp: 3, maxHp: 3 }], canFlee: true }); return; }
        if (how === 'BLOCKED') { completed(cmd, 'BLOCKED', 'FAILED'); return; }
        const exit = map.exits.find(e => e.x === c.x && e.y === c.y);
        if (exit && exit.targetMapId === town.mapId) {
          map = town;
          ev({ type: 'LOCATION_CHANGED', mapId: town.mapId, mapName: town.mapName, fromMapId: village.mapId, x: 1040, y: 500, cause: 'MAP_CHANGE' });
          sendSnapshot('MAP_CHANGED');
          completed(cmd, 'MAP_CHANGED', 'INTERRUPTED');
        } else { ev({ type: 'MOVED', mapId: map.mapId, x: c.x, y: c.y, dir: 2 }); completed(cmd, 'ARRIVED'); }
        return;
      }
      if (c.type === 'TALK_TO_NPC') {
        const n = map.npcs.find(x => x.id === c.npcId)!;
        result(cmd, 'ACCEPTED');
        ev({ type: 'DIALOG_OPENED', npcId: n.id, npcName: n.name, role: n.role, lines: ['你好'], options: [{ id: 'CLOSE', label: '告辭' }], optionsAvailable: true });
        completed(cmd, 'DIALOG_OPENED');
        return;
      }
      if (c.type === 'BATTLE_FLEE') { result(cmd, 'ACCEPTED'); ev({ type: 'BATTLE_ENDED', battleId: 1, outcome: 'FLEE' }); completed(cmd, 'FLED'); return; }
      if (c.type === 'BATTLE_ACTION') { result(cmd, 'ACCEPTED'); completed(cmd, 'TURN_SUBMITTED'); ev({ type: 'BATTLE_ENDED', battleId: 1, outcome: 'WIN' }); return; }
      if (c.type === 'CHOOSE_DIALOG_OPTION') { result(cmd, 'ACCEPTED'); completed(cmd, 'DONE'); return; }
      result(cmd, 'REJECTED', 'NOT_IMPLEMENTED');
    },
  };
  const c = new FamilyController(transport, {
    now: () => t, storage,
    after: (ms, fn) => { timers.push({ at: t + ms, fn }); },
  });
  const advance = (ms: number) => {
    const end = t + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      t = Math.max(t, next.at);
      next.fn();
    }
    t = end;
  };
  c.directory.learn(town);
  c.start();
  push({ ...B, ts: t, kind: 'heartbeat', sessionId: 's1', seq: seq++, mapId: map.mapId, phase: 'PLAYING', inBattle: false });
  c.tick();
  advance(10);
  push({ ...B, ts: t, kind: 'heartbeat', sessionId: 's1', seq: seq++, mapId: map.mapId, phase: 'PLAYING', inBattle: false });
  return { c, sent, script, advance, ev, heartbeat: () => push({ ...B, ts: t, kind: 'heartbeat', sessionId: 's1', seq: seq++, mapId: map.mapId, phase: 'PLAYING', inBattle: false }), setMapTown: () => { map = town; } };
}

const types = (h: ReturnType<typeof harness>) => h.sent.map(m => m.command.type);

suite('navigator: 前往 燈塔長 across maps (route + walk legs + talk)');
{
  const h = harness();
  assert(h.c.state.snapshot?.mapId === 'demo-harbor', 'connected and snapshot received');
  const err = h.c.parseAndSend('前往 燈塔長');
  assert(err === null, '前往 燈塔長 is accepted from the village (燈塔長 only known via directory)');
  h.advance(50); h.heartbeat();
  const t = types(h).filter(x => x !== 'REQUEST_SNAPSHOT');
  assert(t[0] === 'WALK_TO' && t.includes('TALK_TO_NPC'), 'walk leg to the exit, then (after the map change) approach and talk');
  const walks = h.sent.filter(m => m.command.type === 'WALK_TO').map(m => m.command as any);
  assert(walks[0].mapId === 'demo-harbor' && walks[walks.length - 1].mapId === 'demo-square', 'first leg is on the village map, last on the town map (never cross-map in one command)');
  assert(h.c.navStatus().phase === 'DONE' && h.c.state.dialog?.npcName === '燈塔長小滿', 'ends DONE with the chief dialog open');
  assert(h.c.state.log.some(l => l.tag === '結果' && l.text.includes('預期 MAP_CHANGED／實際 MAP_CHANGED')), 'log shows 預期 vs 實際');
}

suite('navigator: encounter pauses, battle end resumes');
{
  const h = harness();
  h.script.push(() => 'ENCOUNTER');
  h.c.parseAndSend('前往 燈塔長');
  h.advance(50);
  assert(h.c.navStatus().phase === 'PAUSED_BATTLE', 'ENCOUNTER pauses navigation');
  const before = h.sent.length;
  h.advance(5000);
  assert(h.sent.length === before, 'nothing is sent while the battle is running (manual strategy does nothing)');
  h.heartbeat();
  h.c.parseAndSend('逃跑');
  h.advance(3000);
  assert(h.c.navStatus().phase === 'DONE' && h.c.state.dialog?.npcName === '燈塔長小滿', 'after the battle ends the navigator continues and talks to 燈塔長');
}

suite('navigator: one transient BLOCKED is retried on the same exit (W9)');
{
  const h = harness();
  h.script.push(() => 'BLOCKED');
  h.c.parseAndSend('前往 燈塔長');
  h.advance(2000);
  assert(h.c.navStatus().phase !== 'FAILED', 'a single transient BLOCKED does not fail the navigation');
}

suite('navigator: re-dispatch / cancel invalidate the old arrival handler');
{
  const h = harness();
  // 讓第一段走路「懸著」：不自動完成
  let held: CommandMessage | null = null;
  h.script.push(cmd => { held = cmd; return 'BLOCKED'; });
  h.script.push(() => 'BLOCKED');
  h.c.parseAndSend('前往 燈塔長');
  h.advance(2000);
  assert(h.c.navStatus().phase === 'FAILED', 'BLOCKED twice on the same exit fails the navigation with a reason');
  assert(h.c.navStatus().text.includes('走不通'), 'failure text says the exits are blocked');
  assert(!!held, 'sanity');
  // 重新派發後，舊指令的完成事件不得推進新的導航
  const h2 = harness();
  h2.c.parseAndSend('前往 燈塔長');
  const idOld = h2.sent.filter(m => m.command.type === 'WALK_TO')[0].commandId;
  h2.c.parseAndSend('前往 燈塔長');
  const walksBefore = h2.sent.filter(m => m.command.type === 'WALK_TO').length;
  h2.ev({ type: 'COMMAND_COMPLETED', commandId: idOld, outcome: 'DONE', code: 'ARRIVED' });
  assert(h2.sent.filter(m => m.command.type === 'WALK_TO').length === walksBefore, 'a stale COMMAND_COMPLETED does not trigger another step');
  const h3 = harness();
  h3.script.push(() => 'ENCOUNTER');
  h3.c.parseAndSend('前往 燈塔長');
  h3.c.parseAndSend('停止導航');
  assert(h3.c.navStatus().phase === 'CANCELLED', 'cancel sets CANCELLED');
  h3.advance(5000);
  assert(!types(h3).includes('TALK_TO_NPC'), 'cancelled navigation never talks');
}

suite('navigator: GAME_BUSY is retried, other rejections fail');
{
  const h = harness();
  const orig = (h.c as any).transport.send.bind((h.c as any).transport);
  let busy = 2;
  (h.c as any).transport.send = (cmd: CommandMessage) => {
    if (cmd.command.type === 'WALK_TO' && busy > 0) {
      busy--; h.sent.push(cmd);
      h.ev({ type: 'COMMAND_REJECTED', commandId: cmd.commandId, reasonCode: 'GAME_BUSY' });
      return;
    }
    orig(cmd);
  };
  h.c.parseAndSend('前往 燈塔長');
  h.advance(4000);
  assert(h.c.navStatus().phase === 'DONE', 'two GAME_BUSY rejections are retried until it works');
}

suite('auto-battler: strategies');
{
  const h = harness();
  h.setMapTown();
  h.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-square', enemies: [{ id: 'e', name: '波姆', level: 1 }] });
  h.ev({ type: 'BATTLE_TURN_READY', battleId: 1, round: 1, enemies: [{ slot: 0, id: 'e', name: '波姆', hp: 3, maxHp: 3 }], canFlee: true });
  h.advance(2000);
  assert(h.c.strategy() === 'MANUAL' && !types(h).includes('BATTLE_FLEE') && !types(h).includes('BATTLE_ACTION'), 'default MANUAL: nothing is sent');
}
{
  const h = harness({ strategy: 'FLEE' });
  h.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'e', name: '波姆', level: 1 }] });
  h.ev({ type: 'BATTLE_TURN_READY', battleId: 1, round: 1, enemies: [{ slot: 0, id: 'e', name: '波姆', hp: 3, maxHp: 3 }], canFlee: true });
  h.ev({ type: 'BATTLE_TURN_READY', battleId: 1, round: 1, enemies: [{ slot: 0, id: 'e', name: '波姆', hp: 3, maxHp: 3 }], canFlee: true });
  h.advance(100);
  assert(types(h).filter(x => x === 'BATTLE_FLEE').length === 1, 'FLEE strategy flees exactly once per (battle, round) even if TURN_READY repeats');
}
{
  const h = harness({ strategy: 'ATTACK' });
  h.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'e', name: '波姆', level: 1 }] });
  h.ev({ type: 'BATTLE_TURN_READY', battleId: 1, round: 1, enemies: [{ slot: 4, id: 'e', name: '波姆', hp: 3, maxHp: 3 }], canFlee: true });
  h.advance(1000);
  const a = h.sent.find(m => m.command.type === 'BATTLE_ACTION')?.command as any;
  assert(a?.action.kind === 'ATTACK' && a.action.targetSlot === 4 && a.battleId === 1, 'ATTACK strategy attacks the first enemy slot');
  assert(h.sent.some(m => m.command.type === 'CHOOSE_DIALOG_OPTION' && (m.command as any).optionId === 'RETURN_TO_MAP'), 'after a WIN a non-manual strategy closes the victory window');
  h.c.battler.setStrategy('MANUAL');
  assert(h.c.strategy() === 'MANUAL', 'strategy can be switched back');
}

suite('auto-battler: capture override heals, then seals the weaker foe');
{
  const player = { id: 'p', name: '測試旅人', hp: 80, maxHp: 80 };
  const healthy = () => harness({ strategy: 'ATTACK' });
  const h = healthy();
  h.c.battler.setTurnOverride({ mode: 'CAPTURE', sealStoneId: 7, captureBelowHpRatio: 0.5, healBelowHpRatio: 0.3, healItemId: 3 });
  h.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'a', name: '壯羊', level: 2 }, { id: 'b', name: '幼羊', level: 1 }] });
  h.ev({
    type: 'BATTLE_TURN_READY', battleId: 1, round: 1, canFlee: true, player,
    enemies: [
      { slot: 0, id: 'a', name: '壯羊', hp: 40, maxHp: 40 },
      { slot: 1, id: 'b', name: '幼羊', hp: 8, maxHp: 20 },
    ],
  });
  const seal = h.sent.map(m => m.command).find(c => c.type === 'BATTLE_ACTION');
  assert(seal?.type === 'BATTLE_ACTION' && seal.action.kind === 'CAPTURE' && seal.action.targetSlot === 1 && seal.action.sealStoneId === 7, '血量比例已經低於門檻的那隻才封印');

  const hurt = healthy();
  hurt.c.battler.setTurnOverride({ mode: 'CAPTURE', sealStoneId: 7, captureBelowHpRatio: 0.5, healBelowHpRatio: 0.3, healItemId: 3 });
  hurt.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'b', name: '幼羊', level: 1 }] });
  hurt.ev({
    type: 'BATTLE_TURN_READY', battleId: 1, round: 1, canFlee: true,
    player: { id: 'p', name: '測試旅人', hp: 10, maxHp: 80 },
    enemies: [{ slot: 1, id: 'b', name: '幼羊', hp: 20, maxHp: 20 }],
  });
  const item = hurt.sent.map(m => m.command).find(c => c.type === 'BATTLE_ACTION');
  assert(item?.type === 'BATTLE_ACTION' && item.action.kind === 'ITEM' && item.action.itemId === 3, '主人血量低時先用恢復道具');

  const chip = healthy();
  chip.c.battler.setTurnOverride({ mode: 'CAPTURE', sealStoneId: 7, captureBelowHpRatio: 0.5 });
  chip.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'a', name: '壯羊', level: 2 }, { id: 'b', name: '幼羊', level: 1 }] });
  chip.ev({
    type: 'BATTLE_TURN_READY', battleId: 1, round: 1, canFlee: true, player,
    enemies: [
      { slot: 0, id: 'a', name: '壯羊', hp: 40, maxHp: 40 },
      { slot: 1, id: 'b', name: '幼羊', hp: 20, maxHp: 20 },
    ],
  });
  const atk = chip.sent.map(m => m.command).find(c => c.type === 'BATTLE_ACTION');
  assert(atk?.type === 'BATTLE_ACTION' && atk.action.kind === 'ATTACK' && atk.action.targetSlot === 1, '兩邊都還高時先打血量上限較低的那隻');
}

suite('auto-battler: heal override drinks when hurt, otherwise attacks');
{
  const start = (hp: number) => {
    const h = harness({ strategy: 'ATTACK' });
    h.c.battler.setTurnOverride({ mode: 'HEAL', healItemId: 3, healBelowHpRatio: 0.3 });
    h.ev({ type: 'BATTLE_STARTED', battleId: 1, mapId: 'demo-harbor', enemies: [{ id: 'b', name: '幼羊', level: 1 }] });
    h.ev({
      type: 'BATTLE_TURN_READY', battleId: 1, round: 1, canFlee: true,
      player: { id: 'p', name: '測試旅人', hp, maxHp: 80 },
      enemies: [{ slot: 0, id: 'b', name: '幼羊', hp: 20, maxHp: 20 }],
    });
    return h.sent.map(m => m.command).find(c => c.type === 'BATTLE_ACTION');
  };
  const hurt = start(10);
  assert(hurt?.type === 'BATTLE_ACTION' && hurt.action.kind === 'ITEM' && hurt.action.itemId === 3, '治療覆寫在血量低時使用恢復道具');
  const healthy = start(80);
  assert(healthy?.type === 'BATTLE_ACTION' && healthy.action.kind === 'ATTACK', '血量還高時治療覆寫仍普通攻擊');
}
done();
