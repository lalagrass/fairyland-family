/** 網址指定工作台分頁：`#tab=wine` 或 `?tab=wine`（啟動器開頁時直接進「練功」）。 */
export const WORKBENCH_TABS = ['wine', 'quests', 'inventory', 'skills'] as const;
export type WorkbenchTab = (typeof WORKBENCH_TABS)[number];
/** 視窗尋路併入地圖頁，不再是工作台分頁。 */
export type LocationTarget = WorkbenchTab | 'map';

/** 舊網址的分頁名。 */
const ALIASES: Record<string, LocationTarget> = { settings: 'wine', overview: 'inventory', gather: 'quests', path: 'map' };

export function parseWorkbenchTab(hash: string, search: string): LocationTarget | null {
  const sources = [hash.replace(/^#/, ''), search.replace(/^\?/, '')];
  for (const src of sources) {
    const value = new URLSearchParams(src).get('tab');
    if (!value) continue;
    if (Object.hasOwn(ALIASES, value)) return ALIASES[value]!;
    if ((WORKBENCH_TABS as readonly string[]).includes(value)) return value as WorkbenchTab;
  }
  return null;
}

export function workbenchTabFromLocation(): LocationTarget | null {
  const loc = (globalThis as { location?: { hash?: string; search?: string } }).location;
  if (!loc) return null;
  return parseWorkbenchTab(loc.hash ?? '', loc.search ?? '');
}
