/**
 * F29（#123）：依序步驟任務。名稱與數值全部是虛構的。
 */
import { QuestBehaviorModule, MAX_DRY_PATROLS } from '../src/automation/modules/questModule';
import { selectNextQuest, needsTraining, type ChainQuest } from '../src/automation/questPlan';
import { encounterWaypoints, questGridToWorld, stepWaitingUntil } from '../src/automation/questStep';
import { questCardModel } from '../src/panels/questCardModel';
import type { SnapshotQuestEntry, SnapshotQuestStep } from '../src/protocol/index';
import { assert, done, suite } from './helpers';

function entry(step: Partial<SnapshotQuestStep> | null, extra: Partial<SnapshotQuestEntry> = {}): SnapshotQuestEntry {
  return {
    questId: 7001, title: '測試步驟任務', npcId: 'n_giver', npcName: '測試委託人', minLevel: 1, status: 'IN_PROGRESS',
    objectives: [], rewardExp: 0, rewardCoins: 0,
    ...(step ? { step: { index: 1, total: 2, type: 'TALK_TO_NPC', description: '測試步驟說明', npcName: '測試旅人', mapId: '99001', ...step } as SnapshotQuestStep } : {}),
    ...extra,
  };
}

function rig(quest: SnapshotQuestEntry, opts: { gold?: number; inventory?: any[]; mapId?: string; dialog?: any } = {}) {
  const sent: any[] = [];
  const navs: any[] = [];
  let now = 100_000;
  let strategy = 'MANUAL';
  const mapId = opts.mapId ?? '99001';
  const st: any = {
    characterId: 'c1',
    snapshot: {
      mapId, mapName: '測試村', quests: [quest], npcs: [], shops: [],
      character: { x: 100, y: 100 }, nav: { reachableMaps: [{ mapId: '99002', name: '測試平原', hops: 1 }] },
      gatherPoints: { points: [] },
    },
    location: { mapId }, character: { x: 100, y: 100, level: 1, gold: opts.gold ?? 0 },
    inventory: opts.inventory ?? [], dialog: opts.dialog ?? null, shop: null, battle: null, battleResult: null,
    pending: {}, inflight: {},
  };
  const mod = new QuestBehaviorModule({
    state: () => st, status: () => 'RUNNING', now: () => now,
    getStrategyConfig: () => ({}) as any,
    send: (command: any) => { sent.push(command); return `cmd-${sent.length}`; },
    log: () => {}, onChange: () => {},
    navigator: { isActive: () => false, go: (g: any) => { navs.push(g); return null; }, getStatus: () => ({ phase: 'IDLE', text: '' }) } as any,
    battler: { getStrategy: () => strategy, setStrategy: (s: string) => { strategy = s; } } as any,
    getQueueFor: () => ({ getStatus: () => ({ phase: 'IDLE', jobs: [] }), enqueue: () => 'job-1' }) as any,
    knownNpcNames: () => ['測試旅人', '測試委託人'],
  });
  return {
    mod, st, sent, navs,
    strategy: () => strategy,
    tick: (ms = 1000) => { now += ms; mod.advance(); },
    msg: (m: any) => { mod.onPreMessage(m); },
    snapshot: () => mod.onPreMessage({ kind: 'snapshot' } as any),
    completed: (id: string) => mod.onPreMessage({ v: 10, characterId: 'c1', ts: 1, seq: 1, kind: 'event', event: { type: 'COMMAND_COMPLETED', commandId: id, code: 'DONE', outcome: 'DONE' } } as any),
    rejected: (id: string) => mod.onPreMessage({ v: 10, characterId: 'c1', ts: 1, seq: 1, kind: 'command-result', commandId: id, status: 'REJECTED' } as any),
    optionIds: () => sent.filter(c => c.type === 'CHOOSE_DIALOG_OPTION').map(c => c.optionId),
  };
}

const dialog = (options: string[], npcName = '測試旅人') => ({ npcId: 'n_t', npcName, options: [...options, 'CLOSE'].map(id => ({ id, label: id })) });

suite('F29: 交談步驟走到對象、開對話、以快照確認');
{
  const r = rig(entry({}));
  r.mod.start(7001);
  assert(r.navs[0]?.kind === 'NPC' && r.navs[0].query === '測試旅人' && r.navs[0].talk, '走到步驟的 NPC 開對話');
  r.st.dialog = dialog([]);
  r.tick();
  assert(r.sent.at(-1)?.type === 'REQUEST_SNAPSHOT', '開了對話就要快照確認步驟');
  for (let i = 0; i < 3; i++) {
    r.snapshot();
    r.tick(3000);
    r.st.dialog = null;
    r.tick(3000);
    if (!r.mod.isActive()) break;
    r.st.dialog = dialog([]);
    r.tick(3000);
  }
  assert(!r.mod.isActive() && /沒有前進/.test(r.mod.getProblem()?.text ?? ''), '步驟一直沒前進就停下並說明卡在哪一步');

  const other = rig(entry({ mapId: '99002' }));
  other.mod.start(7001);
  assert(other.navs[0]?.kind === 'MAP' && other.navs[0].mapId === '99002', '對象在別張地圖時先過去');
}

suite('F29: 交付與付錢');
{
  const short = rig(entry({ type: 'DELIVER_ITEM', itemId: 900001, itemName: '測試材料', count: 2 }), { inventory: [{ itemId: 900001, count: 1 }] });
  short.mod.start(7001);
  assert(!short.mod.isActive() && short.mod.getLastStopCode() === 'MISSING_ITEM' && short.navs.length === 0, '背包不夠就不去交付');

  const ok = rig(entry({ type: 'DELIVER_ITEM', itemId: 900001, count: 2 }), { inventory: [{ itemId: 900001, count: 2 }], dialog: dialog(['QUEST_STEP:7001']) });
  ok.mod.start(7001);
  assert(ok.optionIds().join() === 'QUEST_STEP:7001', '物品夠就送交付選項');

  const poor = rig(entry({ type: 'PAY_COINS', coins: 500 }), { gold: 100 });
  poor.mod.start(7001);
  assert(!poor.mod.isActive() && poor.mod.getLastStopCode() === 'INSUFFICIENT_GOLD', '錢不夠就停下');
  assert(/步驟 1\/2.*金錢不足（需要 500，目前 100）/.test(poor.mod.getProblem()?.text ?? ''), '原因寫明卡在哪一步與金額');
}

suite('F29: 對話選項照宿主序號，被拒才換下一個');
{
  const r = rig(entry({ type: 'CHOOSE_OPTION', choices: ['甲', '乙'] }), { dialog: dialog(['QUEST_STEP:7001:2', 'QUEST_STEP:7001:1', 'QUEST_STEP:7002:1']) });
  r.mod.start(7001);
  assert(r.optionIds().join() === 'QUEST_STEP:7001:1', '先送序號最小的');
  r.rejected(`cmd-${r.sent.length}`);
  r.tick();
  assert(r.optionIds().at(-1) === 'QUEST_STEP:7001:2', '宿主拒絕後送下一個');
  r.rejected(`cmd-${r.sent.length}`);
  r.tick();
  assert(!r.mod.isActive(), '每個都被拒就停下');
}

suite('F29: 等待遊戲時間與區域遇敵');
{
  const wait = rig(entry({ type: 'WAIT_GAME_TIME', readyAtMs: 100_000 + 3 * 60_000 }));
  wait.mod.start(7001);
  assert(wait.mod.isActive() && wait.mod.isBusy() === false && wait.sent.length === 0 && wait.navs.length === 0, '時間沒到只等待');
  assert(/等待遊戲時間/.test(wait.mod.getSummary()), '摘要寫明在等');
  wait.tick(4 * 60_000);
  assert(wait.sent.at(-1)?.type === 'REQUEST_SNAPSHOT', '時間到要快照');

  const area = { gx1: 10, gy1: 20, gx2: 20, gy2: 40 };
  const zone = rig(entry({ type: 'ENCOUNTER_IN_ZONE', area, npcName: undefined }));
  zone.mod.start(7001);
  const walk = zone.sent.at(-1);
  assert(walk?.type === 'WALK_TO' && zone.strategy() === 'ATTACK', '在指定區域巡走並出手');
  const lo = questGridToWorld(area.gx1, area.gy1);
  const hi = questGridToWorld(area.gx2, area.gy2);
  assert(walk.x >= lo.x && walk.x <= hi.x + 40 && walk.y >= lo.y && walk.y <= hi.y, '巡邏點在範圍內');
  for (let i = 0; i <= MAX_DRY_PATROLS && zone.mod.isActive(); i++) {
    zone.completed(`cmd-${zone.sent.length}`);
    zone.tick();
  }
  assert(!zone.mod.isActive() && /沒有遇敵/.test(zone.mod.getProblem()?.text ?? ''), '一直沒遇敵就停下');
  assert(encounterWaypoints(undefined, null, { x: 0, y: 0 }).length > 0, '沒有範圍與碰撞資料時在附近走');
}

suite('F29: 沒看過的 NPC 先在任務區域裡找');
{
  const r = rig(entry({ npcName: '沒見過的人', mapId: undefined }, { regionId: 'r1' }));
  r.st.staticData = { regions: [{ regionId: 'r1', mapIds: ['99001', '99002'] }] };
  r.mod.start(7001);
  assert(r.navs[0]?.kind === 'MAP' && r.navs[0].mapId === '99002', '先去區域裡還沒去過的地圖');
}

suite('F29: 接取條件與排序');
{
  const q = (questId: number, extra: Partial<ChainQuest>): ChainQuest => ({
    questId, title: `測試${questId}`, npcName: '測試委託人', minLevel: 1, status: 'AVAILABLE', objectives: [], rewardExp: 0, rewardCoins: 0, ...extra,
  });
  const blocked = q(1, { blocked: { reason: 'MIN_REPUTATION', message: '測試名聲不足' } });
  const pick = selectNextQuest([blocked, q(2, {})], 5, 0);
  assert(pick.kind === 'QUEST' && pick.quest.questId === 2, '宿主擋下的任務不接');
  const waiting = q(3, { status: 'IN_PROGRESS', step: { index: 1, total: 2, type: 'WAIT_GAME_TIME', description: '等', readyAtMs: 500 } });
  const next = selectNextQuest([waiting, q(2, {})], 5, 100);
  assert(next.kind === 'QUEST' && next.quest.questId === 2, '等待中的任務讓其他任務先做');
  const only = selectNextQuest([waiting, blocked], 5, 100);
  assert(only.kind === 'LEVEL_LOCKED' && only.waiting.length === 1 && only.blocked.length === 1, '只剩等待與擋下時交給循環');
  assert(needsTraining([blocked], 5), '名聲不夠算需要練功');
  assert(stepWaitingUntil(waiting.step, 600) === null, '時間到就不算等待');
  const back = selectNextQuest([waiting], 5, 600);
  assert(back.kind === 'QUEST' && back.quest.questId === 3, '時間到後回來做');

  const stop = rig(entry(null, { status: 'AVAILABLE', blocked: { reason: 'MIN_LEVEL', message: '測試等級不足' } }));
  stop.mod.start(7001);
  assert(!stop.mod.isActive() && stop.sent.length === 0 && stop.navs.length === 0, '單筆自動也不去接被擋下的任務');
}

suite('F29: 任務卡顯示步驟、進度與原因');
{
  const ctx = {
    snapshot: { mapId: '99001', mapName: '測試村', npcs: [], nav: { reachableMaps: [] } } as any,
    viewCharacterId: 'c1', nameOf: () => '測試角色', activeQuestId: null, pendingAssign: null,
  };
  const card = questCardModel(entry({ index: 2, total: 3 }), ctx);
  assert(card.goal === '測試步驟說明' && card.progress === '步驟 2/3' && card.go?.name === '測試旅人', '進行中顯示目前步驟，不是回報');
  assert(card.note === null, '沒有問題時不顯示原因');
  const stuck = questCardModel(entry({}), { ...ctx, problems: [{ questId: 7001, text: '卡在步驟 1/2：測試原因' }] });
  assert(stuck.note === '卡在步驟 1/2：測試原因', '卡住時顯示原因');
  const locked = questCardModel(entry(null, { status: 'AVAILABLE', blocked: { reason: 'MIN_LEVEL', message: '測試等級不足' } }), ctx);
  assert(locked.note === '暫時不能接：測試等級不足', '擋下的任務顯示原因');
}

done();
