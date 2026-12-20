import { battlePolicy, DEFAULT_BATTLE_POLICY, type BattlePolicy } from '../src/automation/battlePolicy';
import { CharacterStrategyStore } from '../src/automation/strategyStore';
import { AutoBattler, type BattleStrategy } from '../src/battler';
import { FamilyController } from '../src/controller';
import { parseInput } from '../src/parse';
import { PROTOCOL_VERSION, type PluginCommand, type PluginMessage, type StaticSkillSummary } from '../src/protocol';
import ex from '../fixtures/protocol_examples.json';
import { initialState, type FamilyState } from '../src/state';
import { assert, done, suite } from './helpers';

const skills: StaticSkillSummary[] = [
  { id: 1, name: '主攻', kind: 'SKILL', targetScope: 'SINGLE', mpCost: 2 },
  { id: 2, name: '群攻', kind: 'SKILL', targetScope: 'ALL', mpCost: 2, maxTargets: 5 },
  { id: 3, name: '強化', kind: 'SPELL', targetScope: 'SELF', mpCost: 3 },
  { id: 4, name: '練習', kind: 'SPELL', targetScope: 'SINGLE', mpCost: 1 },
];
type Foe = [name: string, hp: number];
const enemies = (foes: Foe[]) => foes.map(([name, hp], i) => ({ id: `e${i}`, name, slot: i + 1, hp, maxHp: 10 }));

function rig(strategy: BattleStrategy, patch: Partial<BattlePolicy>, attack = 'SKILL:1') {
  const state: FamilyState = initialState();
  state.staticData = { ...structuredClone(ex.staticData.staticData), skills } as FamilyState['staticData'];
  state.inventory = [{ itemId: 9, name: '封印道具', count: 1 }];
  const sent: PluginCommand[] = [], halts: string[] = [];
  const policy = battlePolicy({ ...DEFAULT_BATTLE_POLICY, ...patch });
  const battler = new AutoBattler({
    state: () => state, send: c => { sent.push(c); return `c${sent.length}`; }, log() {}, after() {}, onChange() {},
    halt: r => halts.push(r),
  }, null, () => ({ attack, heal: null, healThreshold: 0 }), () => policy);
  battler.setStrategy(strategy);
  let battleId = 1;
  const turn = (round: number, foes: Foe[], mp = 20, canFlee = true) => {
    const list = enemies(foes);
    state.battle = { battleId, round, ready: false, enemies: foes.map(f => f[0]), enemyStates: list, canFlee,
      player: { id: 'p', name: 'A', hp: 100, maxHp: 100, mp } };
    const before = sent.length;
    battler.onMessage({ v: PROTOCOL_VERSION, characterId: 'a', ts: 1, kind: 'event', seq: round,
      event: { type: 'BATTLE_TURN_READY', battleId, round, enemies: list, canFlee } });
    const c = sent[before];
    if (!c) return 'NONE';
    if (c.type === 'BATTLE_FLEE') return 'FLEE';
    if (c.type !== 'BATTLE_ACTION') return c.type;
    const a = c.action;
    return [a.kind, a.skillId ?? a.spellId ?? a.sealStoneId, a.targetSlot && `@${a.targetSlot}`].filter(Boolean).join(' ');
  };
  return { battler, turn, halts, sent, state, next: () => { battleId++; } };
}
const two: Foe[] = [['甲', 10], ['乙', 10]];

suite('F24 防禦');
assert(rig('DEFEND', {}).turn(1, two) === 'DEFEND', '防禦模式每回合防禦');

suite('F24 強化循環');
let r = rig('BUFF_ROTATION', { rotation: { buff: 'SPELL:3', everyRounds: 3, openWithDefend: false } });
assert([1, 2, 3, 4].map(n => r.turn(n, two)).join() === 'SPELL 3,SKILL 1 @1,SKILL 1 @1,SPELL 3', '首回合與每 3 回合強化，其餘主攻');
assert(r.turn(7, two, 2) === 'SKILL 1 @1', '強化技 MP 不足改主攻');
r = rig('BUFF_ROTATION', { rotation: { buff: 'SPELL:3', everyRounds: 0, openWithDefend: true } });
assert([1, 2, 3].map(n => r.turn(n, two)).join() === 'DEFEND,SKILL 1 @1,SKILL 1 @1', '首發防禦，之後只主攻');

suite('F24 練技');
r = rig('SKILL_GRIND', { grind: { skill: 'SPELL:4', mpFloor: 5 } });
assert(r.turn(1, two) === 'SKILL 1 @1', '敵人多於 1 隻先清怪');
assert(r.turn(2, [['甲', 0], ['乙', 8]]) === 'SPELL 4 @2', '剩 1 隻改用練技');
assert(r.turn(3, [['乙', 8]], 5) === 'SKILL 1 @1', 'MP 等於底限改攻擊收尾');
assert(r.turn(4, [['乙', 8]], 1) === 'ATTACK @1', 'MP 不夠主攻時普攻收尾');

suite('F24 目標抓寵');
const cap = { capture: { targets: ['目標'], sealItemId: 9, hpPct: 40 } };
r = rig('CAPTURE_FILTER', cap, 'SKILL:2');
assert(r.turn(1, two) === 'FLEE', '沒有目標怪就逃跑');
assert(r.turn(2, two, 20, false) === 'SKILL 2 @1', '不可逃跑時改攻擊');
assert(r.turn(3, [['目標', 2], ['乙', 10]]) === 'ATTACK @2', '先清其他敵人，且不用多目標技能');
assert(r.turn(4, [['目標', 8]]) === 'ATTACK @1', '血量高於門檻普攻壓血');
assert(r.turn(5, [['目標', 4]]) === 'CAPTURE 9 @1', '到門檻丟封印石');
r.state.inventory = [];
assert(r.turn(6, [['目標', 4]]) === 'NONE' && r.halts.length === 1 && r.battler.getStrategy() === 'MANUAL', '沒有封印石就停機');
r = rig('CAPTURE_FILTER', {});
assert(r.turn(1, two) === 'NONE' && r.battler.getStrategy() === 'CAPTURE_FILTER', '名單空白時不出手');
r = rig('ATTACK', {});
r.battler.setTurnOverride({ mode: 'CAPTURE', sealStoneId: 9, captureBelowHpRatio: 0.5 });
assert(r.turn(1, [['甲', 3]]) === 'CAPTURE 9 @1', '原有捕捉覆寫不受影響');

suite('F24 特殊怪例外');
const rules: BattlePolicy['rules'] = [
  { name: '危', minEnemies: 0, action: 'STOP' }, { name: '盾', minEnemies: 0, action: 'DEFEND' }, { name: '', minEnemies: 3, action: 'FLEE' },
];
r = rig('ATTACK', { rules });
assert(r.turn(1, [['盾兵', 10]]) === 'DEFEND', '名稱部分比對覆寫為防禦');
assert(r.turn(2, [...two, ['丙', 10]]) === 'FLEE', '敵數條件覆寫為逃跑');
assert(r.turn(3, [...two, ['丙', 10]], 20, false) === 'DEFEND', '不可逃跑改防禦');
assert(r.turn(4, [['盾兵', 0], ['甲', 10]]) === 'SKILL 1 @2', '倒下的怪不觸發規則');
assert(r.turn(5, [['危險怪', 10]]) === 'NONE' && r.halts.length === 1 && r.battler.getStrategy() === 'MANUAL' && r.battler.isHalted(1), '停機：不送指令、通知宿主、切回手動');
r = rig('MANUAL', { rules });
assert(r.turn(1, [['危險怪', 10]]) === 'NONE' && r.halts.length === 0, '手動策略不套規則');

suite('F24 序列化相容');
const data = new Map<string, string>();
const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
data.set('fairyland_family:char_strategies:v1', JSON.stringify({ old: { battleStrategy: 'FLEE' }, bad: { battleStrategy: 'NOPE', battlePolicy: { rules: [null, { action: 'X' }], capture: { targets: 'x' } } } }));
let store = new CharacterStrategyStore(storage);
assert(store.get('old').battleStrategy === 'FLEE' && JSON.stringify(store.get('old').battlePolicy) === JSON.stringify(DEFAULT_BATTLE_POLICY), '舊存檔補預設設定');
assert(store.get('bad').battleStrategy === 'MANUAL' && store.get('bad').battlePolicy?.rules.length === 0, '壞值回預設');
store.update('old', { battleStrategy: 'SKILL_GRIND', battlePolicy: battlePolicy({ grind: { skill: 'SPELL:4', mpFloor: 7 }, capture: { targets: [' 目標 ', '目標'] } }) });
store = new CharacterStrategyStore(storage);
assert(store.get('old').battleStrategy === 'SKILL_GRIND' && store.get('old').battlePolicy?.grind.mpFloor === 7
  && store.get('old').battlePolicy?.capture.targets.join() === '目標', '新模式與設定重開後保留');
const parsed = parseInput('策略 練技', null);
assert(parsed.ok && parsed.action.kind === 'STRATEGY' && parsed.action.strategy === 'SKILL_GRIND', '文字指令可切換新模式');

suite('F24 停機通知與停止工作');
const notices: string[] = [], out: PluginMessage[] = [];
let receive: (m: unknown) => void = () => {};
const ctrlData = new Map<string, string>();
const ctrlStorage = { getItem: (k: string) => ctrlData.get(k) ?? null, setItem: (k: string, v: string) => { ctrlData.set(k, v); } };
const ctrl = new FamilyController({
  name: 'test', send: (m: PluginMessage) => { out.push(m); }, start: (fn: (m: unknown) => void) => { receive = fn; }, stop() {},
} as unknown as ConstructorParameters<typeof FamilyController>[0], {
  storage: ctrlStorage, now: () => 1000, after() {},
  notification: { isHidden: () => true, permission: () => 'granted', send: (_t, body) => notices.push(body) },
});
ctrl.start();
const snap = structuredClone(ex.snapshot) as unknown as PluginMessage;
snap.ts = 1000;
receive(snap);
const cid = snap.characterId;
ctrl.strategyStore.update(cid, { battlePolicy: battlePolicy({ rules: [{ name: '危', minEnemies: 0, action: 'STOP' }] }) });
ctrl.perform({ kind: 'STRATEGY', strategy: 'ATTACK', label: '' });
receive({ v: PROTOCOL_VERSION, characterId: cid, ts: 1000, kind: 'event', seq: 999999,
  event: { type: 'BATTLE_TURN_READY', battleId: 5, round: 1, enemies: enemies([['危險怪', 10]]), canFlee: true,
    player: { id: 'p', name: 'A', hp: 1, maxHp: 100 } } });
assert(ctrl.strategy() === 'MANUAL', '停機後（含低血撤退模組）維持手動');
assert(notices.length === 1 && notices[0].includes('危'), '背景分頁送一次桌面通知');
assert(!out.some(m => m.kind === 'command' && (m.command.type === 'BATTLE_ACTION' || m.command.type === 'BATTLE_FLEE')), '停機回合不送戰鬥指令');
ctrl.stop();
done();
