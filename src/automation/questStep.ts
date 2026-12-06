/**
 * F29 依序步驟任務的純函式。步驟、擋下原因、座標範圍全部來自宿主快照（協定 v10），這裡不寫任何任務資料。
 */
import {
  TERRAIN_ODD_SHIFT,
  TERRAIN_ROW_H,
  TERRAIN_TILE_W,
  terrainCellBlocked,
  terrainCellCenter,
  unpackBlockedCells,
  worldToTerrainCell,
} from '../protocol/terrain';
import type { QuestZoneArea, SnapshotItem, SnapshotQuestStep, SnapshotTerrain } from '../protocol/index';

export function questStepKey(questId: number, step: SnapshotQuestStep): string {
  return `${questId}:${step.index}:${step.type}`;
}

export function stepProgressLabel(step: Pick<SnapshotQuestStep, 'index' | 'total'>): string {
  return `步驟 ${step.index}/${step.total}`;
}

/** WAIT_GAME_TIME 還沒到時間時回傳可繼續的時間；其他情況回 null。 */
export function stepWaitingUntil(step: SnapshotQuestStep | undefined, now: number): number | null {
  if (step?.type !== 'WAIT_GAME_TIME' || step.readyAtMs === undefined) return null;
  return step.readyAtMs > now ? step.readyAtMs : null;
}

export function waitText(readyAtMs: number, now: number): string {
  const minutes = Math.max(1, Math.ceil((readyAtMs - now) / 60_000));
  return `等待遊戲時間，約 ${minutes} 分鐘後可繼續`;
}

export function itemCount(items: readonly SnapshotItem[], itemId: number): number {
  return items.reduce((sum, it) => (it.itemId === itemId && it.count > 0 ? sum + it.count : sum), 0);
}

export function sameNpc(
  dialog: { npcId?: string | null; npcName?: string | null },
  step: { npcId?: string; npcName?: string },
): boolean {
  if (step.npcId && dialog.npcId === step.npcId) return true;
  const a = step.npcName ?? '';
  const b = dialog.npcName ?? '';
  if (!a || !b) return false;
  return a === b || (a.length > 1 && b.includes(a));
}

/** 遇敵格座標 → 世界座標。與宿主 `worldToGrid` 互為反函式，常數取自同步的協定地形。 */
export function questGridToWorld(gx: number, gy: number): { x: number; y: number } {
  return { x: gx * TERRAIN_TILE_W + (Math.abs(gy % 2) === 1 ? TERRAIN_ODD_SHIFT : 0), y: gy * TERRAIN_ROW_H };
}

export function areaCenter(area: QuestZoneArea): { x: number; y: number } {
  return questGridToWorld(Math.round((area.gx1 + area.gx2) / 2), Math.round((area.gy1 + area.gy2) / 2));
}

const AREA_FRACTIONS = [0.5, 0.25, 0.75, 0.1, 0.9] as const;
const AROUND: ReadonlyArray<readonly [number, number]> = [
  [96, 0], [-96, 0], [0, 96], [0, -96], [192, 0], [-192, 0], [0, 192], [0, -192],
];
/** 沒有範圍時，在碰撞地圖上每隔幾格取一個巡邏點。 */
const SWEEP_CELL_STRIDE_X = 12;
const SWEEP_CELL_STRIDE_Y = 24;

/**
 * 區域遇敵的巡邏點。有範圍就只在範圍內走；沒有範圍就掃目前地圖的可走格（由近到遠）；
 * 沒有碰撞資料時退回在目前位置附近走。
 */
export function encounterWaypoints(
  area: QuestZoneArea | undefined,
  terrain: SnapshotTerrain | undefined | null,
  from: { x: number; y: number },
): Array<{ x: number; y: number }> {
  const cells = terrain ? unpackBlockedCells(terrain) : null;
  const walkable = (p: { x: number; y: number }) => {
    if (!cells || !terrain) return true;
    const { cx, cy } = worldToTerrainCell(p.x, p.y);
    return !terrainCellBlocked(cells, terrain.cols, terrain.rows, cx, cy);
  };
  if (area) {
    const points: Array<{ x: number; y: number }> = [];
    for (const fy of AREA_FRACTIONS) {
      for (const fx of AREA_FRACTIONS) {
        points.push(questGridToWorld(
          Math.round(area.gx1 + (area.gx2 - area.gx1) * fx),
          Math.round(area.gy1 + (area.gy2 - area.gy1) * fy),
        ));
      }
    }
    const open = points.filter(walkable);
    return open.length > 0 ? open : points;
  }
  if (cells && terrain) {
    const points: Array<{ x: number; y: number }> = [];
    for (let cy = SWEEP_CELL_STRIDE_Y / 2; cy < terrain.rows; cy += SWEEP_CELL_STRIDE_Y) {
      for (let cx = SWEEP_CELL_STRIDE_X / 2; cx < terrain.cols; cx += SWEEP_CELL_STRIDE_X) {
        if (!terrainCellBlocked(cells, terrain.cols, terrain.rows, cx, cy)) points.push(terrainCellCenter(cx, cy));
      }
    }
    if (points.length > 0) {
      const d = (p: { x: number; y: number }) => Math.hypot(p.x - from.x, p.y - from.y);
      return points.sort((a, b) => d(a) - d(b));
    }
  }
  return AROUND.map(([dx, dy]) => ({ x: from.x + dx, y: from.y + dy }));
}
