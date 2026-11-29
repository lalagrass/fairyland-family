/** F22 (#102): 顯示模型——橋接 `/status.state` 與 `/status.memscan`（全選填；只放欄位名稱與狀態，不放位址）。 */
import type { WineBridgeStatus, WineInputStatus } from './wineBridgeClient';
import { describeStateSource } from './inputMode';

export interface WineMemscanStatus {
  /** 宿主實際欄位：`running` 布林、`phase`（idle／preparing／…／done／error／stopped）、`error`、`notFound`。 */
  running?: boolean | null;
  error?: string | null;
  notFound?: unknown;
  /** idle／running／done／stopped／error（舊版假設的欄位；沒有時由 running／phase 推得）。 */
  state?: string | null;
  phase?: string | null;
  /** 正在找的欄位名稱。 */
  field?: string | null;
  candidates?: number | null;
  /** 已找到欄位：名稱陣列、{名稱: 狀態或布林}，或 [{name,status}]。 */
  found?: unknown;
  message?: string | null;
  reason?: string | null;
}

export interface MemFoundItem { name: string; status: string }

export const MEMSCAN_HINT = '請先登入並把角色帶到有怪的野外';

const STATE_LABEL: Record<string, string> = { idle: '閒置', running: '尋找中', done: '完成', stopped: '已停止', error: '失敗' };
export function describeMemscanState(s: string | null | undefined): string {
  if (!s) return '—';
  return STATE_LABEL[s] ?? s;
}

/** 有效狀態：優先用 `state`，否則由宿主的 `running`／`phase` 推得。 */
export function memscanState(m: WineMemscanStatus | null | undefined): string | null {
  if (!m) return null;
  if (m.state) return m.state;
  if (m.running === true) return 'running';
  if (m.phase && STATE_LABEL[m.phase]) return m.phase;
  return m.running === false ? 'idle' : null;
}

export function memscanRunning(m: WineMemscanStatus | null | undefined): boolean {
  return memscanState(m) === 'running';
}

export function memscanNote(m: WineMemscanStatus | null | undefined): string | null {
  const n = m?.message ?? m?.reason ?? m?.error;
  return n ? String(n) : null;
}

export function normalizeFound(found: unknown): MemFoundItem[] {
  if (!found) return [];
  const out: MemFoundItem[] = [];
  const stat = (v: unknown): string => (v === true ? 'ok' : v === false ? 'missing' : typeof v === 'string' ? v : v == null ? '—' : 'ok');
  if (Array.isArray(found)) {
    for (const it of found) {
      if (typeof it === 'string') out.push({ name: it, status: 'ok' });
      else if (it && typeof it === 'object' && typeof (it as { name?: unknown }).name === 'string') {
        const o = it as { name: string; status?: unknown };
        out.push({ name: o.name, status: stat(o.status) });
      }
    }
  } else if (typeof found === 'object') {
    for (const [k, v] of Object.entries(found as Record<string, unknown>)) {
      // 只取名稱與簡單狀態，物件值（可能含位址）一律不顯示內容。
      out.push({ name: k, status: v && typeof v === 'object' ? stat((v as { status?: unknown }).status ?? true) : stat(v) });
    }
  }
  return out;
}

export function describeStateAge(ageMs: number | null | undefined): string {
  if (typeof ageMs !== 'number' || !Number.isFinite(ageMs)) return '—';
  if (ageMs < 1000) return `${Math.round(ageMs)} 毫秒前`;
  return `${(ageMs / 1000).toFixed(1)} 秒前`;
}

/** 按鈕是否可按；不可按時回原因。 */
export function memscanBlockedReason(
  status: WineBridgeStatus | null | undefined,
  connected: boolean,
  running: boolean,
  pending = false,
): string | null {
  if (!connected) return '尚未連上本機橋接。';
  if (!status || !status.memscan || typeof status.memscan !== 'object') return '這版橋接還沒有找記憶體位址的功能（請更新 fairyland）。';
  if (running) return '背景練功進行中，請先停止再找位址。';
  const input: WineInputStatus | null | undefined = status.input;
  if (!input || input.proxyConnected !== true) return '代理 DLL 未連線，請先用代理模式從官網啟動遊戲。';
  if (pending) return '處理中…';
  return null;
}

export function describeStateReason(reason: string | null | undefined): string {
  return reason ? String(reason) : '—';
}
export { describeStateSource };
