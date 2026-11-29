/** F21 (#100): display model for the bridge `/status.input` block (read-only; the only write is the launch.conf toggle). */
import type { WineInputStatus } from './wineBridgeClient';

export type InputModeState = 'connected' | 'not_installed' | 'disconnected' | 'unknown';

export interface InputModeView {
  state: InputModeState;
  label: string;
}

export function describeInputMode(input: WineInputStatus | null | undefined): InputModeView {
  if (!input || typeof input !== 'object') return { state: 'unknown', label: '未知（橋接沒有回報輸入模式）' };
  if (input.proxyConnected === true) return { state: 'connected', label: '代理 DLL 已連線' };
  if (input.installed === false) return { state: 'not_installed', label: '代理 DLL 未安裝' };
  if (input.installed === true) return { state: 'disconnected', label: '代理 DLL 未連線' };
  return { state: 'unknown', label: '未知（橋接沒有回報輸入模式）' };
}

export function describeStateSource(src: string | null | undefined): string {
  if (src === 'memory') return '記憶體';
  if (src === 'ocr') return '畫面辨識';
  return src ? String(src) : '—';
}

/** 開關是否可按；不可按時回原因。 */
export function inputToggleBlockedReason(input: WineInputStatus | null | undefined, connected: boolean, running: boolean): string | null {
  if (!connected) return '尚未連上本機橋接。';
  if (!input || input.settable !== true) return '這版橋接還不支援在這裡切換（請更新 fairyland），可改 ~/.fl-observe/launch.conf 的 input=。';
  if (running) return '背景練功進行中，請先停止再切換。';
  return null;
}

export const INPUT_TOGGLE_TAKES_EFFECT = '下次從官網啟動遊戲才生效（代理 DLL 在啟動時安裝或移除）。';

/** 橋接的 variant 可能是 proxy、default 或 inputDelivery 旗標字串（"-" 代表純視窗訊息）。 */
export function describeVariant(v: string | null | undefined): string {
  if (v === 'proxy') return '代理';
  if (v === 'default' || v === '-') return '視窗訊息';
  return v ? `視窗訊息（${v}）` : '—';
}
