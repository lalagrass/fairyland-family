import type { MapAdjacency, SceneSnapshot, SnapshotPortalNode } from './protocol/index';

/** 外掛自己「看過」的世界：每張地圖的名稱、NPC 與出口。宿主沒有世界目錄，所以跨圖資料只能一張一張學。 */
export interface DirNpc { name: string; mapId: string; mapName: string | null; role?: string | null }
export interface DirMap { mapId: string; name: string | null; npcs: Array<{ id: string; name: string; role: string | null }>; targets: Record<string, string | null> }

interface KvStorage { getItem(k: string): string | null; setItem(k: string, v: string): void }

const KEY = 'family.directory.v1';

export class Directory {
  private maps: Record<string, DirMap> = {};
  /** 宿主傳來的完整傳送點圖（F5，protocol v5）。只放記憶體：每次連線都會重送，不存進瀏覽器。 */
  private portalNodes = new Map<string, SnapshotPortalNode>();

  constructor(private storage: KvStorage | null = null) {
    try {
      const raw = storage?.getItem(KEY);
      if (raw) this.maps = JSON.parse(raw) as Record<string, DirMap>;
    } catch { this.maps = {}; }
  }

  /** 從靜態資料或快照學到世界鄰接（FX15：portalGraph 已移至 static-data，不一定在每份快照內）。 */
  learnPortalGraph(graph: SnapshotPortalNode[]): void {
    for (const node of graph) {
      this.portalNodes.set(node.mapId, node);
      const m = this.maps[node.mapId] ?? { mapId: node.mapId, name: node.name, npcs: [], targets: {} };
      if (node.name && !m.name) m.name = node.name;
      for (const t of node.targets) if (!(t in m.targets)) m.targets[t] = null;
      this.maps[node.mapId] = m;
    }
    try { this.storage?.setItem(KEY, JSON.stringify(this.maps)); } catch { /* 無法儲存不影響功能 */ }
  }

  /** 從一份快照學到這張圖的 NPC、出口，以及快照附帶的世界鄰接。 */
  learn(snap: SceneSnapshot, fallbackGraph?: SnapshotPortalNode[]): void {
    const targets: Record<string, string | null> = {};
    for (const e of snap.exits) targets[e.targetMapId] = e.targetMapName;
    this.maps[snap.mapId] = {
      mapId: snap.mapId, name: snap.mapName, targets,
      npcs: snap.npcs.filter(n => n.talkable).map(n => ({ id: n.id, name: n.name, role: n.role })),
    };
    this.learnPortalGraph(snap.nav.portalGraph ?? fallbackGraph ?? []);
  }

  /** 宿主提供的傳送點圖（含逐個傳送點）；尚未收到靜態資料時是空陣列。 */
  portalGraph(): SnapshotPortalNode[] { return [...this.portalNodes.values()]; }

  mapName(mapId: string): string | null {
    return this.maps[mapId]?.name ?? null;
  }

  /** 已學到的 NPC（宿主快照提供或玩家走過的地圖）；不預先寫入任何地點。 */
  allNpcs(): DirNpc[] {
    const all: DirNpc[] = [];
    for (const m of Object.values(this.maps)) {
      for (const n of m.npcs) all.push({ name: n.name, mapId: m.mapId, mapName: m.name, role: n.role });
    }
    return all;
  }

  allMaps(): Array<{ mapId: string; name: string }> {
    return Object.values(this.maps)
      .filter(m => m.name)
      .map(m => ({ mapId: m.mapId, name: m.name as string }));
  }

  /** 以名稱（完全相符優先，其次包含）找 NPC（只在已學到的地圖裡找）。 */
  findNpc(query: string): DirNpc[] {
    const all: DirNpc[] = [];
    for (const m of Object.values(this.maps)) for (const n of m.npcs) all.push({ name: n.name, mapId: m.mapId, mapName: m.name, role: n.role });
    const q = query.trim();
    if (!q) return [];
    const exact = all.filter(n => n.name === q);
    return exact.length ? exact : all.filter(n => n.name.includes(q) || (q.length > 1 && q.includes(n.name)));
  }

  findMap(query: string): Array<{ mapId: string; name: string }> {
    const q = query.trim();
    const all = Object.values(this.maps).filter(m => m.name).map(m => ({ mapId: m.mapId, name: m.name as string }));
    const exact = all.filter(m => m.name === q || m.mapId === q);
    return exact.length ? exact : all.filter(m => m.name.includes(q));
  }

  /** 世界鄰接：已學到的各圖出口 ＋ 目前快照的 portalGraph。 */
  adjacency(snap: SceneSnapshot | null): MapAdjacency {
    const adj: MapAdjacency = {};
    const add = (from: string, to: string) => { (adj[from] ??= []); if (!adj[from].includes(to)) adj[from].push(to); };
    for (const m of Object.values(this.maps)) for (const t of Object.keys(m.targets)) add(m.mapId, t);
    if (snap) {
      for (const n of snap.nav.portalGraph ?? []) for (const t of n.targets) add(n.mapId, t);
      for (const e of snap.exits) add(snap.mapId, e.targetMapId);
    }
    return adj;
  }

  /** 已學到、不在指定地圖的商店 NPC（工具不夠時找商店用）。 */
  knownShops(exceptMapId: string | null): DirNpc[] {
    return this.allNpcs().filter(n => n.role === 'SHOP' && n.mapId !== exceptMapId);
  }

  /** 已知、但不在這張圖的 NPC（選單「已知地點」）：只含宿主快照提供或玩家走過的地圖。 */
  knownElsewhere(currentMapId: string | null): DirNpc[] {
    const out: DirNpc[] = [];
    for (const m of Object.values(this.maps)) {
      if (m.mapId === currentMapId) continue;
      for (const n of m.npcs) if (n.role === 'CHIEF' || n.role === 'MENTOR' || n.name.includes('村長')) out.push({ name: n.name, mapId: m.mapId, mapName: m.name, role: n.role });
    }
    return out;
  }
}
