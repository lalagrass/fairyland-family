/**
 * F33 (#135)：一鍵實機驗收 `/live_verify/*`（fairyland#362）。關卡清單、名稱、哪些要人工都由橋接回應，這裡不寫死。
 * 本檔只放型別與顯示文字。
 */
import { acceptanceRunning, safeText } from './acceptance';
import type { WineBridgeStatus } from './wineBridgeClient';

export interface WineVerifyGate {
  id: string;
  label?: string | null;
  sendsInput?: boolean | null;
  needsConfirm?: boolean | null;
  /** 有值＝這一關無法全自動通過（最好只到部分通過或略過）。 */
  manualPart?: string | null;
  state?: string | null;
  partial?: boolean | null;
  reason?: string | null;
}

export interface WineVerifyStatus {
  state?: string | null;
  running?: boolean | null;
  stopRequested?: boolean | null;
  demo?: boolean | null;
  current?: string | null;
  overall?: string | null;
  evidenceName?: string | null;
  reportError?: string | null;
  gates?: WineVerifyGate[] | null;
  markdown?: string | null;
}

/** unknown＝還沒問到；unsupported＝舊橋接（只問一次，不再呼叫）。 */
export type BridgeSupport = 'unknown' | 'supported' | 'unsupported';

export const VERIFY_POLL_RUNNING_MS = 2000;
export const VERIFY_POLL_IDLE_MS = 10000;

const STATE_LABEL: Record<string, string> = { pending: '未執行', running: '執行中', passed: '通過', failed: '失敗', skipped: '略過' };
const OVERALL_LABEL: Record<string, string> = { passed: '全部通過', partial: '部分通過', skipped: '全部略過', failed: '有失敗', stopped: '已停止' };

export function describeGate(gate: WineVerifyGate): string {
  if (gate.partial) return '部分通過';
  return gate.state ? (STATE_LABEL[gate.state] ?? gate.state) : '—';
}

export function describeOverall(overall: string | null | undefined): string {
  return overall ? (OVERALL_LABEL[overall] ?? overall) : '—';
}

/** M5 九關：橋接回的 `g<數字>`，照橋接的順序。其餘（前置階段）另外列。 */
export const isNumberedGate = (gate: WineVerifyGate): boolean => /^g\d+$/.test(gate.id);

const ERRORS: Record<string, string> = {
  already_running: '橋接正在做別的事（練功、走路、掃描或驗收），請先按停止。',
  confirm_live_required: '橋接要求確認實機操作。',
};
export const describeVerifyError = (message: string): string => ERRORS[message] ?? safeText(message);

/** 開始鈕不能按的原因；`gates` 是這次要跑的關卡。 */
export function verifyBlockedReason(o: {
  connected: boolean;
  support: BridgeSupport;
  status: WineBridgeStatus | null | undefined;
  verify: WineVerifyStatus | null;
  gates: WineVerifyGate[];
  pending?: boolean;
}): string | null {
  if (!o.connected) return '尚未連上本機橋接。';
  if (o.support === 'unsupported') return '橋接尚未支援（請更新 fairyland）。';
  if (o.support === 'unknown' || !o.verify) return '讀取中…';
  if (o.verify.running) return '驗收進行中。';
  if (acceptanceRunning(o.status?.acceptance)) return '實機驗收進行中，請先停止。';
  if (o.status?.running) return '背景練功進行中，請先停止。';
  if (o.gates.some(g => g.sendsInput) && o.status?.input?.proxyConnected !== true) {
    return '遊戲未連線（代理 DLL 未連上），請先啟動遊戲並登入。';
  }
  if (o.pending) return '處理中…';
  return null;
}
