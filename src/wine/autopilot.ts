/**
 * F34 (#138)：登入後自動接手（fairyland `fl-autopilot`，#374）的唯讀進度。契約在 fairyland 的 AUTOPILOT.md：
 * `GET /autopilot` → `{mode, agentAlive, state, detail, gates}`；`POST /autopilot` `{mode}`。
 * `gates`：關卡 id → 佇列狀態 `pending`／`done`／`waiting_fix`／`failed`。這裡只顯示，不判定、不補數值。
 */

export type AutopilotMode = 'on' | 'paused' | 'off';
export const AUTOPILOT_MODES: readonly AutopilotMode[] = ['on', 'paused', 'off'];

export interface WineAutopilotStatus {
  mode?: string | null;
  /** 自動驗收程式最近有寫狀態；false＝沒在跑（不是從啟動器開的，或已結束）。 */
  agentAlive?: boolean | null;
  state?: string | null;
  detail?: string | null;
  gates?: Record<string, string> | null;
}

const MODE_LABEL: Record<AutopilotMode, string> = { on: '開啟', paused: '暫停', off: '關閉' };
export const describeAutopilotMode = (mode: string | null | undefined): string =>
  mode && (AUTOPILOT_MODES as readonly string[]).includes(mode) ? MODE_LABEL[mode as AutopilotMode] : '—';
export const isAutopilotMode = (mode: string | null | undefined): mode is AutopilotMode =>
  !!mode && (AUTOPILOT_MODES as readonly string[]).includes(mode);

const QUEUE_LABEL: Record<string, string> = { pending: '等待', done: '已通過', waiting_fix: '等修正', failed: '失敗' };
export const describeQueueState = (state: string | null | undefined): string => (state ? (QUEUE_LABEL[state] ?? state) : '—');

const byGateId = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });

/** 下次登入會自動重跑的關：等待中與失敗的。`waiting_fix`（略過或部分通過）要有修正合併後才會重排，不算在內。 */
export function gatesToRerun(gates: Record<string, string> | null | undefined): string[] {
  return Object.entries(gates ?? {}).filter(([, s]) => s === 'pending' || s === 'failed').map(([id]) => id).sort(byGateId);
}

export function gatesWaitingFix(gates: Record<string, string> | null | undefined): string[] {
  return Object.entries(gates ?? {}).filter(([, s]) => s === 'waiting_fix').map(([id]) => id).sort(byGateId);
}
