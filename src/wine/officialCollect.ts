/**
 * F33 (#135)：登入後被動收集官方資料（fairyland#362）。只顯示筆數與狀態；核准只寫一筆紀錄，不匯入任何資料。
 */

export interface WineOfficialCollectStatus {
  enabled?: boolean | null;
  state?: string | null;
  session?: string | null;
  /** 種類 → 筆數；null＝不可用。 */
  counts?: Record<string, number | null> | null;
  /** 沒收集的項目 → 橋接寫好的原因。 */
  unavailable?: Record<string, string> | null;
  synthetic?: boolean | null;
  error?: string | null;
}

export interface WineCollectSummary {
  synthetic?: boolean | null;
  elapsedS?: number | null;
  counts?: Record<string, number | null> | null;
  rewards?: { expSum?: number | null; expBattles?: number | null; expUnknown?: number | null } | null;
  conflicts?: unknown[] | null;
  conflictCheck?: string | null;
  unavailable?: Record<string, string> | null;
}

export interface WineCollectSession {
  session: string;
  active?: boolean | null;
  summary?: WineCollectSummary | null;
  approval?: { approved?: boolean | null } | null;
}

const STATE_LABEL: Record<string, string> = { off: '已關閉', waiting_login: '等待登入', recording: '收集中' };
export const describeCollectState = (state: string | null | undefined): string => (state ? (STATE_LABEL[state] ?? state) : '—');

const KIND_LABEL: Record<string, string> = {
  quest: '任務對話', shop: '商店', battle: '戰鬥（怪物）', encounter: '遇敵位置', trajectory: '地圖軌跡', mapChange: '換圖', mapName: '地圖名', supply: '補給',
  monsterName: '怪物名與等級', drops: '掉落', supplyCost: '補給花費', reputationAndBag: '名聲與背包', ownPackets: '封包', rewards: '經驗／金幣',
  questText: '任務文字', records: '紀錄',
};
export const collectKindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;

export const countRows = (counts: Record<string, number | null> | null | undefined): string[] =>
  Object.entries(counts ?? {}).map(([k, v]) => `${collectKindLabel(k)}：${v === null ? '不可用' : `${v} 筆`}`);

/** 有任何一場讀不到經驗、或沒有長度時不換算（不補推估）。 */
export function describeExpPerHour(summary: WineCollectSummary): string {
  const r = summary.rewards;
  const hours = (summary.elapsedS ?? 0) / 3600;
  if (!r || typeof r.expSum !== 'number' || !(hours > 0)) return '每小時經驗：—';
  if (r.expUnknown) return `每小時經驗：—（${r.expUnknown} 場讀不到）`;
  return `每小時經驗：${Math.round(r.expSum / hours)}`;
}

/** 待審：有摘要、不在錄製中、還沒決定。 */
export const pendingSessions = (list: WineCollectSession[]): WineCollectSession[] =>
  list.filter(s => !s.active && s.summary && !s.approval);

const ERRORS: Record<string, string> = {
  session_still_recording: '這一場還在收集中。',
  no_summary: '這一場沒有摘要。',
  synthetic_not_approvable: '示範資料不能核准。',
};
export const describeCollectError = (message: string): string => ERRORS[message] ?? message;
