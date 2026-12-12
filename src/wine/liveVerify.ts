/**
 * F33 (#135)／F34 (#138)：實機驗收進度（唯讀） `/live_verify/*`（fairyland#362）。關卡清單、名稱、哪些要人工都由橋接回應，這裡不寫死。
 * 本檔只放型別與顯示文字。F34 起面板不再有開始鈕，驗收由 fairyland 的 fl-autopilot 登入後自動跑。
 */
import { safeText } from './acceptance';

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
  already_running: '橋接正在做別的事。',
};
export const describeVerifyError = (message: string): string => ERRORS[message] ?? safeText(message);
