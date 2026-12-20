import { isQuestOpen } from '../automation/questPlan';
import { stepProgressLabel } from '../automation/questStep';
import type { SceneSnapshot, SnapshotQuestEntry, SnapshotQuestObjective } from '../protocol/index';

/**
 * F9 任務卡片（fairyland-family#50）：把宿主快照的任務清單整理成卡片要顯示的文字。
 *
 * 規則：所有文字與數值都只讀宿主快照，本檔不寫任何任務資料。宿主沒給的值（null、缺欄位、空字串、非有限數）
 * 一律顯示「未知」，不自己補。協定 v5 的任務欄位還沒有逐欄的「佔位」旗標，所以「沒有值」就是目前唯一能判斷的訊號。
 */

export const UNKNOWN_TEXT = '未知';

/** 窄版（手機）分界，與 style.css `@container quest-cards (max-width: 479px)` 相同。 */
export const QUEST_CARDS_NARROW_BELOW = 480;

export type QuestStatus = SnapshotQuestEntry['status'];

export const QUEST_STATUS_META: Record<QuestStatus, { text: string; cls: string }> = {
  AVAILABLE: { text: '可接取', cls: 'pill mode' },
  IN_PROGRESS: { text: '進行中', cls: 'pill warn' },
  READY: { text: '可回報', cls: 'pill ok' },
  COMPLETED: { text: '已完成', cls: 'pill' },
};

const STATUS_RANK: Record<string, number> = { READY: 0, IN_PROGRESS: 1, AVAILABLE: 2, COMPLETED: 3 };

export interface QuestCardsLayout {
  narrow: boolean;
  columns: number;
}

/** 容器寬度 → 版面。任務是單欄精簡列表；量不到寬度（0／NaN）時當成窄版。 */
export function questCardsLayout(width: number): QuestCardsLayout {
  return { narrow: !Number.isFinite(width) || width < QUEST_CARDS_NARROW_BELOW, columns: 1 };
}

export interface QuestCardGo {
  kind: 'NPC' | 'MAP';
  /** NPC：名稱查詢字串；MAP：地圖 id。 */
  target: string;
  /** 按鈕與日誌用的名稱。 */
  name: string;
}

export interface QuestCardObjective {
  text: string;
  progress: string;
  met: boolean;
}

export interface QuestCardOwner {
  /** 進行者的角色 id；沒人在做時為 null。 */
  characterId: string | null;
  text: string;
  /** AUTO＝family 自動推進中；PENDING＝派給非視角角色、等背景快照；MANUAL＝快照裡這位角色接著；NONE＝沒人接；DONE＝已完成。 */
  mode: 'AUTO' | 'PENDING' | 'MANUAL' | 'NONE' | 'DONE';
}

/** F32：前置鏈的一端。名稱與狀態只讀快照；快照裡沒有那件任務時 `known` 為 false。 */
export interface QuestCardLink {
  questId: number;
  title: string;
  done: boolean;
  known: boolean;
}

export interface QuestCardModel {
  questId: number;
  status: QuestStatus;
  statusText: string;
  statusCls: string;
  title: string;
  /** 委託人（NPC）。 */
  giver: string;
  /** 目標（第一個未完成的目標；都完成時寫回報對象）。 */
  goal: string;
  location: string;
  progress: string;
  objectives: QuestCardObjective[];
  minLevel: string;
  rewardExp: string;
  rewardCoins: string;
  owner: QuestCardOwner;
  /** 「前往」的目的地；沒有可走的目標（或已完成）時為 null。 */
  go: QuestCardGo | null;
  /** 這張卡片有沒有任何欄位顯示「未知」。 */
  hasUnknown: boolean;
  /** F29：卡在哪、為什麼（宿主的擋下原因、等待時間、自動推進停下的原因）；沒有就是 null。 */
  note: string | null;
  /** F32：宿主標的區域；沒有就是 null。 */
  regionId: string | null;
  /** F32：可接取但條件不足（依任務鏈的 `isQuestOpen`）。 */
  locked: boolean;
  /** F32：前一件（前置任務）與下一件（以本任務為前置）。 */
  prev: QuestCardLink[];
  next: QuestCardLink[];
  /** F32：名聲門檻（v12 快照的 `minReputation`）。有數值就顯示數值；宿主標佔位或沒有出處顯示「未知」；沒有這個門檻是 null。被擋下時加註。 */
  reputation: string | null;
  /** F32：工作技能門檻（v12 快照的 `workSkill`）。技能名稱或等級沒有出處顯示「未知」；沒有這個門檻是 null。 */
  workSkill: string | null;
}

export interface QuestCardContext {
  /** F32：視角角色等級；不知道就不用等級判斷（仍看宿主的擋下原因與前置）。 */
  level?: number | null;
  snapshot: Pick<SceneSnapshot, 'mapId' | 'mapName' | 'npcs' | 'nav'> | null;
  /** 這份任務清單屬於哪位角色（快照的視角角色）。 */
  viewCharacterId: string | null;
  /** 角色 id → 名稱。 */
  nameOf: (characterId: string) => string | null;
  /** family 自動推進中的任務。 */
  activeQuestId: number | null;
  /** 已派給非視角角色、正在等背景快照的任務。 */
  pendingAssign: { questId: number; characterId: string } | null;
  /** 多位非視角角色同時在等背景快照時的清單（選填）。 */
  pendingAssigns?: readonly { questId: number; characterId: string }[];
  /** F8／F9c：各角色背景派工通道目前推進中的任務（選填）。 */
  lanes?: readonly { characterId: string; active: boolean; questId: number | null }[];
  /** F29：自動推進停下或等待中的任務與原因。 */
  problems?: readonly { questId: number; text: string }[];
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export const textOrUnknown = (v: unknown): string => (isText(v) ? v : UNKNOWN_TEXT);
export const numOrUnknown = (v: unknown, fmt: (n: number) => string = n => String(n)): string => (isNum(v) ? fmt(v) : UNKNOWN_TEXT);

function objectiveProgress(o: SnapshotQuestObjective): string {
  return isNum(o.current) && isNum(o.required) ? `${o.current}/${o.required}` : UNKNOWN_TEXT;
}

function mapNameFrom(ctx: QuestCardContext, mapId: string | undefined | null, hint?: string | null): string | null {
  if (isText(hint)) return hint;
  if (!isText(mapId)) return null;
  const snap = ctx.snapshot;
  if (snap && snap.mapId === mapId && isText(snap.mapName)) return snap.mapName;
  const reach = snap?.nav?.reachableMaps?.find(m => m.mapId === mapId);
  if (reach && isText(reach.name)) return reach.name;
  const node = snap?.nav?.portalGraph?.find(n => n.mapId === mapId);
  return node && isText(node.name) ? node.name : null;
}

function npcHere(ctx: QuestCardContext, npcId: string | undefined, npcName: string | undefined): boolean {
  const npcs = ctx.snapshot?.npcs ?? [];
  return npcs.some(n => (isText(npcId) && n.id === npcId) || (isText(npcName) && n.name === npcName));
}

/** 第一個未完成且宿主有指出地點的目標。 */
function nextObjective(q: SnapshotQuestEntry): SnapshotQuestObjective | undefined {
  return (q.objectives ?? []).find(o => !o.met);
}

function ownerOf(q: SnapshotQuestEntry, ctx: QuestCardContext): QuestCardOwner {
  const viewName = ctx.viewCharacterId ? ctx.nameOf(ctx.viewCharacterId) ?? ctx.viewCharacterId : null;
  const pending = ctx.pendingAssigns?.find(p => p.questId === q.questId)
    ?? (ctx.pendingAssign && ctx.pendingAssign.questId === q.questId ? ctx.pendingAssign : null);
  if (pending) {
    const id = pending.characterId;
    return { characterId: id, mode: 'PENDING', text: `派給 ${ctx.nameOf(id) ?? id}（等待背景快照）` };
  }
  const laneHolder = ctx.lanes?.find(l => l.active && l.questId === q.questId);
  if (laneHolder) {
    const id = laneHolder.characterId;
    const name = ctx.nameOf(id) ?? id;
    const suffix = id === ctx.viewCharacterId ? '自動推進中' : '背景推進中';
    return { characterId: id, mode: 'AUTO', text: `${name}（${suffix}）` };
  }
  if (ctx.activeQuestId === q.questId && ctx.viewCharacterId) {
    return { characterId: ctx.viewCharacterId, mode: 'AUTO', text: `${viewName}（自動推進中）` };
  }
  if (q.status === 'COMPLETED') {
    return { characterId: ctx.viewCharacterId, mode: 'DONE', text: viewName ? `${viewName}（已完成）` : '已完成' };
  }
  if ((q.status === 'IN_PROGRESS' || q.status === 'READY') && ctx.viewCharacterId) {
    return { characterId: ctx.viewCharacterId, mode: 'MANUAL', text: viewName ?? UNKNOWN_TEXT };
  }
  return { characterId: null, mode: 'NONE', text: '尚無角色接取' };
}

function linkTo(id: number, byId: ReadonlyMap<number, SnapshotQuestEntry>): QuestCardLink {
  const q = byId.get(id);
  return { questId: id, title: textOrUnknown(q?.title), done: q?.status === 'COMPLETED', known: q !== undefined };
}

/** `all`＝同一份快照的任務清單，用來算前置鏈與可接與否。 */
export function questCardModel(q: SnapshotQuestEntry, ctx: QuestCardContext, all: readonly SnapshotQuestEntry[] = [q]): QuestCardModel {
  const byId = new Map(all.map(x => [x.questId, x]));
  const done = new Set(all.filter(x => x.status === 'COMPLETED').map(x => x.questId));
  const locked = q.status === 'AVAILABLE' && !isQuestOpen(q, done, isNum(ctx.level) ? ctx.level : Number.POSITIVE_INFINITY);
  const meta = locked
    ? { text: '條件不足', cls: 'pill' }
    : QUEST_STATUS_META[q.status] ?? { text: textOrUnknown(q.status), cls: 'pill' };
  const giver = textOrUnknown(q.npcName);
  const objectives: QuestCardObjective[] = (q.objectives ?? []).map(o => ({
    text: textOrUnknown(o.description),
    progress: objectiveProgress(o),
    met: o.met === true,
  }));
  const step = q.status === 'IN_PROGRESS' ? q.step : undefined;
  const next = q.status === 'IN_PROGRESS' && !step ? nextObjective(q) : undefined;

  let goal: string;
  let location: string;
  let go: QuestCardGo | null = null;
  if (q.status === 'COMPLETED') {
    goal = '已完成';
    location = '—';
  } else if (step) {
    goal = textOrUnknown(step.description);
    if (step.type === 'CHOOSE_OPTION' && step.choices?.length) goal = `${goal}（${step.choices.map((c, i) => `${i + 1}. ${c}`).join('／')}）`;
    const mapName = mapNameFrom(ctx, step.mapId);
    const npcName = isText(step.npcName) ? step.npcName : null;
    location = [npcName, mapName].filter(isText).join('｜') || UNKNOWN_TEXT;
    if (npcName && (!step.mapId || step.mapId === ctx.snapshot?.mapId)) go = { kind: 'NPC', target: npcName, name: npcName };
    else if (isText(step.mapId)) go = { kind: 'MAP', target: step.mapId, name: mapName ?? step.mapId };
  } else if (next) {
    goal = textOrUnknown(next.description);
    const hint = next.targetMaps?.find(h => isText(h.mapId));
    const mapId = isText(next.targetMapId) ? next.targetMapId : hint?.mapId;
    const mapName = mapNameFrom(ctx, mapId, isText(next.targetMapId) ? null : hint?.mapName ?? null);
    const npcName = isText(next.targetNpcName) ? next.targetNpcName : null;
    location = [npcName, mapName].filter(isText).join('｜') || UNKNOWN_TEXT;
    if (npcName && (!mapId || mapId === ctx.snapshot?.mapId)) go = { kind: 'NPC', target: npcName, name: npcName };
    else if (isText(mapId)) go = { kind: 'MAP', target: mapId, name: mapName ?? mapId };
    else if (npcName) go = { kind: 'NPC', target: npcName, name: npcName };
  } else {
    // 可接取、可回報（或進行中但目標都已達成）：找委託人。
    goal = q.status === 'AVAILABLE' ? `向 ${giver} 接取` : `向 ${giver} 回報`;
    const here = npcHere(ctx, q.npcId, q.npcName);
    const where = here ? mapNameFrom(ctx, ctx.snapshot?.mapId) : null;
    location = isText(q.npcName) ? (where ? `${q.npcName}｜${where}` : q.npcName) : UNKNOWN_TEXT;
    if (isText(q.npcName)) go = { kind: 'NPC', target: q.npcName, name: q.npcName };
  }

  const total = objectives.length;
  const metCount = objectives.filter(o => o.met).length;
  const progress = step
    ? stepProgressLabel(step)
    : total === 0
      ? q.status === 'COMPLETED' ? '完成' : q.status === 'AVAILABLE' ? '尚未接取' : q.status === 'READY' ? '可回報' : UNKNOWN_TEXT
      : `${metCount}/${total} 項目標`;
  const waitNote = step?.type === 'WAIT_GAME_TIME' && isNum(step.readyAtMs)
    ? `等待遊戲時間，${new Date(step.readyAtMs).toLocaleTimeString('zh-TW', { hour12: false })} 後可繼續`
    : null;
  const blockedNote = q.status === 'AVAILABLE' && q.blocked ? `暫時不能接：${q.blocked.message}` : null;
  const note = q.status === 'COMPLETED' ? null : ctx.problems?.find(p => p.questId === q.questId)?.text ?? blockedNote ?? waitNote;

  const model: QuestCardModel = {
    questId: q.questId,
    status: q.status,
    statusText: meta.text,
    statusCls: meta.cls,
    title: textOrUnknown(q.title),
    giver,
    goal,
    location,
    progress,
    objectives,
    minLevel: q.placeholderFields?.includes('minLevel') ? UNKNOWN_TEXT : numOrUnknown(q.minLevel, n => `Lv.${n}`),
    rewardExp: q.placeholderFields?.includes('rewardExp') ? UNKNOWN_TEXT : numOrUnknown(q.rewardExp, n => `${n} EXP`),
    rewardCoins: q.placeholderFields?.includes('rewardCoins') ? UNKNOWN_TEXT : numOrUnknown(q.rewardCoins, n => `${n} 金`),
    owner: ownerOf(q, ctx),
    go,
    hasUnknown: false,
    note,
    regionId: isText(q.regionId) ? q.regionId : null,
    locked,
    prev: [...new Set(q.prerequisites ?? [])].map(id => linkTo(id, byId)),
    next: all.filter(x => x.prerequisites?.includes(q.questId)).map(x => linkTo(x.questId, byId)),
    reputation: reputationText(q),
    workSkill: workSkillText(q),
  };
  model.hasUnknown = [model.title, model.giver, model.goal, model.location, model.progress, model.minLevel, model.rewardExp, model.rewardCoins]
    .concat(objectives.flatMap(o => [o.text, o.progress]))
    .some(t => t.includes(UNKNOWN_TEXT));
  return model;
}

/** 名聲門檻文字。數值只照快照；佔位旗標優先於數值（不信沒有出處的數字）。 */
function reputationText(q: SnapshotQuestEntry): string | null {
  const short = q.blocked?.reason === 'MIN_REPUTATION';
  if (q.placeholderFields?.includes('minReputation')) return short ? `${UNKNOWN_TEXT}（名聲不足）` : UNKNOWN_TEXT;
  if (isNum(q.minReputation)) return short ? `${q.minReputation}（不足）` : String(q.minReputation);
  return short ? '名聲不足' : null;
}

/** 工作技能門檻文字：`技能名稱 Lv.N`。名稱缺少時只說「技能 #編號」；等級沒有出處顯示「未知」。 */
function workSkillText(q: SnapshotQuestEntry): string | null {
  const short = q.blocked?.reason === 'WORK_SKILL';
  const w = q.workSkill;
  if (!w) return short ? '工作技能不足' : null;
  const name = isText(w.skillName) ? w.skillName : `技能 #${w.skillId}`;
  const level = q.placeholderFields?.includes('workSkillLevel') || !isNum(w.level) ? UNKNOWN_TEXT : `Lv.${w.level}`;
  return `${name} ${level}${short ? '（不足）' : ''}`;
}

/** 卡片順序：可回報 → 進行中 → 可接取 → 已完成，同狀態依任務編號。 */
export function questCardModels(quests: readonly SnapshotQuestEntry[] | undefined, ctx: QuestCardContext): QuestCardModel[] {
  return [...(quests ?? [])]
    .sort((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9) || a.questId - b.questId)
    .map(q => questCardModel(q, ctx, quests ?? []));
}
