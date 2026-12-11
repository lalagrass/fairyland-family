import type { SnapshotRegionRef, StaticRegion } from '../protocol/index';
import type { QuestCardModel } from './questCardModel';

/**
 * F32（fairyland-family#134）任務總覽的分組與篩選。只整理卡片模型：區域代號來自任務快照的 `regionId`，
 * 組名來自宿主的區域清單，這裡不放任何對照表。
 */

export type QuestFilter = 'ALL' | 'OPEN' | 'ACTIVE' | 'DONE' | 'LOCKED';

export const QUEST_FILTERS: ReadonlyArray<{ id: QuestFilter; label: string }> = [
  { id: 'ALL', label: '全部' },
  { id: 'OPEN', label: '可接' },
  { id: 'ACTIVE', label: '進行中' },
  { id: 'DONE', label: '已完成' },
  { id: 'LOCKED', label: '條件不足' },
];

/** 「進行中」含可回報。 */
const isActive = (c: QuestCardModel) => c.status === 'IN_PROGRESS' || c.status === 'READY';

export function matchesFilter(card: QuestCardModel, filter: QuestFilter): boolean {
  switch (filter) {
    case 'OPEN': return card.status === 'AVAILABLE' && !card.locked;
    case 'ACTIVE': return isActive(card);
    case 'DONE': return card.status === 'COMPLETED';
    case 'LOCKED': return card.locked;
    default: return true;
  }
}

export const filterCards = (cards: readonly QuestCardModel[], filter: QuestFilter): QuestCardModel[] =>
  cards.filter(c => matchesFilter(c, filter));

/** 宿主有標區域代號、但手上沒有它的名稱。 */
export const GROUP_NAME_UNKNOWN = '區域未知';
/** 任務沒有 `regionId`。 */
export const GROUP_NO_REGION = '未標區域';

export interface QuestGroup {
  key: string;
  regionId: string | null;
  name: string;
  cards: QuestCardModel[];
  activeCount: number;
}

/** 依區域分組：順序照宿主區域清單，清單外的區域其次，沒標區域的最後。組內維持傳入順序。 */
export function groupCards(
  cards: readonly QuestCardModel[],
  regions: readonly StaticRegion[] | undefined,
  currentRegion?: SnapshotRegionRef | null,
): QuestGroup[] {
  const byRegion = new Map<string | null, QuestCardModel[]>();
  for (const c of cards) {
    const list = byRegion.get(c.regionId);
    if (list) list.push(c);
    else byRegion.set(c.regionId, [c]);
  }
  const order = (regions ?? []).map(r => r.regionId);
  const rank = (id: string | null) => {
    if (id === null) return order.length + 1;
    const i = order.indexOf(id);
    return i < 0 ? order.length : i;
  };
  const nameOf = (id: string | null) => {
    if (id === null) return GROUP_NO_REGION;
    return regions?.find(r => r.regionId === id)?.name
      ?? (currentRegion?.regionId === id ? currentRegion.name : GROUP_NAME_UNKNOWN);
  };
  return [...byRegion.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([regionId, list]) => ({
      key: regionId === null ? 'none' : `region:${regionId}`,
      regionId,
      name: nameOf(regionId),
      cards: list,
      activeCount: list.filter(isActive).length,
    }));
}

/** 預設展開：角色所在區域與有進行中任務的組；都沒有就展開第一組。 */
export function defaultOpenGroups(groups: readonly QuestGroup[], currentRegionId: string | null): Set<string> {
  const open = new Set(
    groups.filter(g => g.activeCount > 0 || (currentRegionId !== null && g.regionId === currentRegionId)).map(g => g.key),
  );
  if (open.size === 0 && groups.length > 0) open.add(groups[0].key);
  return open;
}

/** 手機下拉選單的預設組：角色所在區域 → 有進行中任務的組 → 第一組。 */
export function defaultSelectedGroup(groups: readonly QuestGroup[], currentRegionId: string | null): string | null {
  const here = currentRegionId === null ? undefined : groups.find(g => g.regionId === currentRegionId);
  return (here ?? groups.find(g => g.activeCount > 0) ?? groups[0])?.key ?? null;
}
