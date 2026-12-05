/**
 * 藥性觀測的設定（橋接 `/config`）與狀態（`/status.acceptance.toxicity`）。
 * 設定只存在橋接端：面板直接讀寫 `/config`，不放進本機練功設定，開始練功時也不會夾帶。
 */
import { isQuickKey, type WineQuickKey } from './quickKeys';

export const TOXICITY_KINDS = ['potion', 'detox', 'strong_detox'] as const;
export type WineToxicityKind = (typeof TOXICITY_KINDS)[number];
export const TOXICITY_KIND_LABELS: Record<WineToxicityKind, string> = { potion: '藥品', detox: '解毒劑', strong_detox: '強效解毒劑' };

/** 橋接接受的上限。 */
export const TOXICITY_MAX_ITEMS = 8;
export const TOXICITY_MAX_COUNT = 10;

export interface WineToxicityItem {
  key: WineQuickKey;
  kind: WineToxicityKind;
  count: number;
  name?: string;
}

export interface WineToxicityConfig {
  toxicityObserve?: boolean;
  toxicityUseItems?: boolean;
  toxicityItems?: WineToxicityItem[];
  toxicityDecayS?: number;
}

/** `/status.acceptance.toxicity`；沒開觀測時是 null。 */
export interface WineToxicityStatus {
  plan?: string | null;
  plannedUses?: number | null;
  used?: number | null;
}

/** 編輯中的一列；按鍵與種類沒選完整就不送給橋接。 */
export interface ToxicityRow {
  key: WineQuickKey | '';
  kind: WineToxicityKind | '';
  count: number;
  name?: string;
}

export const EMPTY_TOXICITY_ROW: ToxicityRow = { key: '', kind: '', count: 1 };

export function bridgeSupportsToxicity(config: unknown): boolean {
  return !!config && typeof config === 'object' && 'toxicityObserve' in config;
}

const isKind = (v: unknown): v is WineToxicityKind => (TOXICITY_KINDS as readonly unknown[]).includes(v);

export function readToxicityConfig(config: unknown): Required<WineToxicityConfig> {
  const c = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>;
  const items = (Array.isArray(c.toxicityItems) ? c.toxicityItems : []).filter(
    (i): i is WineToxicityItem => !!i && isQuickKey(i.key) && isKind(i.kind) && Number.isInteger(i.count) && i.count > 0,
  );
  return {
    toxicityObserve: c.toxicityObserve === true,
    toxicityUseItems: c.toxicityUseItems === true,
    toxicityItems: items,
    toxicityDecayS: typeof c.toxicityDecayS === 'number' && c.toxicityDecayS > 0 ? c.toxicityDecayS : 0,
  };
}

export function completeToxicityItems(rows: readonly ToxicityRow[]): WineToxicityItem[] {
  return rows.flatMap(r => (r.key && r.kind ? [{ key: r.key, kind: r.kind, count: r.count, ...(r.name ? { name: r.name } : {}) }] : []));
}

/** 開始驗收前要讓使用者看到的內容，依橋接目前存的設定（橋接開始時用的就是這份）。 */
export function toxicityPlanLines(config: unknown): string[] {
  if (!bridgeSupportsToxicity(config)) return [];
  const c = readToxicityConfig(config);
  if (!c.toxicityObserve) return [];
  const items = c.toxicityUseItems ? c.toxicityItems : [];
  const total = items.reduce((n, i) => n + i.count, 0);
  const lines = [
    total > 0
      ? `藥性觀測：開始後最多會消耗 ${total} 個道具（${items.map(i => `${i.key} ${TOXICITY_KIND_LABELS[i.kind]} × ${i.count}`).join('、')}）。`
      : '藥性觀測：不會消耗任何道具。',
  ];
  if (c.toxicityDecayS > 0) {
    lines.push(`戰鬥後另外觀察藥性自然消退，最多約 ${Math.ceil(c.toxicityDecayS / 60)} 分鐘；期間請不要自己用藥或祈禱。`);
  }
  return lines;
}
