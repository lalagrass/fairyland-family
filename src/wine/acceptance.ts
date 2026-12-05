/** F23 (#107): 顯示模型——橋接 `/status.acceptance`（欄位以 fairyland [WL-R1] 為準；全選填，只放標籤與中文原因，不放位址或數值）。 */
import type { WineToxicityStatus } from './toxicity';
import type { WineBridgeStatus } from './wineBridgeClient';

export type AcceptanceStepState = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

export interface WineAcceptanceStep {
  id?: string;
  label?: string;
  state?: AcceptanceStepState | string | null;
  /** 橋接寫好的中文原因。 */
  reason?: string | null;
  elapsedMs?: number | null;
  progress?: { text?: string | null } | null;
}

export interface WineAcceptanceStatus {
  /** idle／running／passed／partial／failed／stopped。 */
  state?: string | null;
  running?: boolean | null;
  /** 證據包資料夾名稱（`accept-<時間>`）。 */
  evidenceName?: string | null;
  evidenceRoot?: string | null;
  steps?: WineAcceptanceStep[] | null;
  message?: string | null;
  stateSource?: string | null;
  battles?: { completed?: number | null; target?: number | null } | null;
  stopRequested?: boolean | null;
  /** 藥性觀測（有開才有）。 */
  toxicity?: WineToxicityStatus | null;
}

/** 按下「實機驗收」後顯示的確認文字（照 issue）。 */
export const ACCEPTANCE_CONFIRM_LINES = ['請先登入，並把角色帶到有怪的野外。', '約需 10–15 分鐘。'] as const;
export const ACCEPTANCE_DONE_LINE = '已完成，不用貼任何東西。';

const STEP_STATE_LABEL: Record<string, string> = { pending: '等待中', running: '進行中', passed: '通過', failed: '失敗', skipped: '略過' };
const RESULT_LABEL: Record<string, string> = { idle: '尚未執行', running: '驗收進行中', passed: '全部通過', partial: '部分通過', failed: '驗收沒有通過', stopped: '已手動停止' };

export function describeStepState(s: string | null | undefined): string {
  return s ? (STEP_STATE_LABEL[s] ?? s) : '—';
}

export function describeAcceptanceResult(s: string | null | undefined): string {
  return s ? (RESULT_LABEL[s] ?? s) : '—';
}

export function acceptanceRunning(a: WineAcceptanceStatus | null | undefined): boolean {
  return a?.running === true || a?.state === 'running';
}

/** 一律不顯示像位址的字串（0x… 十六進位、exe+…）；橋接已經遮掉，這裡再擋一次。 */
export function safeText(text: unknown): string {
  return String(text ?? '').replace(/exe\s*\+\s*0[xX][0-9a-fA-F]+/g, '…').replace(/0[xX][0-9a-fA-F]+/g, '…');
}

/** 按鈕是否可按；不可按時回原因。 */
export function acceptanceBlockedReason(status: WineBridgeStatus | null | undefined, connected: boolean, running: boolean, pending = false): string | null {
  if (!connected) return '尚未連上本機橋接。';
  if (!status || !status.acceptance || typeof status.acceptance !== 'object') return '這版橋接還沒有實機驗收的功能（請更新 fairyland）。';
  if (acceptanceRunning(status.acceptance)) return '驗收進行中。';
  if (running) return '背景練功進行中，請先停止再驗收。';
  if (pending) return '處理中…';
  return null;
}
