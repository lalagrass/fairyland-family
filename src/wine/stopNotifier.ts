/**
 * F11（WL-B2）：視窗練功停機時，分頁在背景就跳系統通知並在分頁標題加標記。
 *
 * - 通知用瀏覽器 Notification。權限只在使用者按「允許通知」時才詢問（見 WineTrainingPanel），這裡不會自己詢問。
 * - 只在 document.hidden 時通知；同一次停機只通知一次（用最後一筆 stopped 事件的時間＋原因分辨；同樣的原因連續兩次停機算兩次）。
 * - 第一次看到狀態只當基準，不通知（重新連上橋接時看到的舊停機不是新事件）。
 * - 標題標記在分頁回到前景或練功重新開始時還原。
 */
import { formatWineStopReason, type WineBridgeStatus } from './wineBridgeClient';
import { getNotificationPermission, notificationsEnabled, notifyWhenHidden, type NotificationPermissionState } from '../notify';

export const STOP_NOTIFY_TITLE = '童話家族：視窗練功已停';
export const STOP_BADGE_PREFIX = '⏹ 練功已停｜';

export interface StopNotifierDeps {
  isHidden(): boolean;
  permission(): NotificationPermissionState;
  enabled(): boolean;
  send(title: string, body: string): void;
  getTitle(): string;
  setTitle(title: string): void;
}

function browserDeps(): StopNotifierDeps {
  return {
    isHidden: () => (typeof document !== 'undefined' ? Boolean(document.hidden) : false),
    permission: () => getNotificationPermission(),
    enabled: () => notificationsEnabled(),
    send: (title, body) => notifyWhenHidden(title, body),
    getTitle: () => (typeof document !== 'undefined' ? document.title : ''),
    setTitle: title => { if (typeof document !== 'undefined') document.title = title; },
  };
}

/** 這次停機的識別碼；沒有停機時 null。 */
export function stopKey(status: WineBridgeStatus | null | undefined): string | null {
  if (!status) return null;
  const events = Array.isArray(status.recentEvents) ? status.recentEvents : [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev?.type === 'stopped' && typeof ev.reason === 'string' && ev.reason) {
      return `${typeof ev.tsMs === 'number' ? ev.tsMs : 'x'}|${ev.reason}`;
    }
  }
  if (!status.running && typeof status.stopReason === 'string' && status.stopReason) return `x|${status.stopReason}`;
  return null;
}

export function stopReasonOf(key: string): string {
  return key.slice(key.indexOf('|') + 1);
}

/** 通知內文：一定有中文原因；橋接給了還沒有中文標籤的代碼時說明是未歸類的原因，不直接丟英文代碼。 */
export function stopNotificationBody(reason: string, status: WineBridgeStatus | null | undefined): string {
  const label = formatWineStopReason(reason);
  const zh = label && label !== reason ? label : `未歸類的停機原因（${reason}）`;
  const battles = typeof status?.encounters === 'number' ? `，本次 ${status.encounters} 場` : '';
  return `停機原因：${zh}${battles}`;
}

export class WineStopNotifier {
  private previous: string | null | undefined = undefined;
  private baseTitle: string | null = null;
  private badged = false;

  constructor(private deps: StopNotifierDeps = browserDeps()) {}

  /** 每次橋接狀態更新都呼叫。status 為 null（斷線）時什麼都不做。 */
  observe(status: WineBridgeStatus | null | undefined): { notified: boolean; badged: boolean } {
    const out = { notified: false, badged: false };
    if (!status) return out;
    const key = stopKey(status);
    if (status.running) this.clearBadge();
    if (this.previous === undefined) {
      this.previous = key;
      return out;
    }
    if (key === this.previous) return out;
    // 橋接先給 stopReason、下一次才給 stopped 事件時，同一個原因只是識別碼多了時間，不算新的停機。
    const wasProvisional = typeof this.previous === 'string' && this.previous.startsWith('x|') && key !== null && stopReasonOf(this.previous) === stopReasonOf(key);
    this.previous = key;
    if (wasProvisional) return out;
    if (key === null || status.running) return out;
    if (!this.deps.isHidden()) return out;
    this.setBadge();
    out.badged = true;
    if (this.deps.permission() === 'granted' && this.deps.enabled()) {
      this.deps.send(STOP_NOTIFY_TITLE, stopNotificationBody(stopReasonOf(key), status));
      out.notified = true;
    }
    return out;
  }

  private setBadge(): void {
    if (this.badged) return;
    this.baseTitle = this.deps.getTitle();
    this.deps.setTitle(`${STOP_BADGE_PREFIX}${this.baseTitle}`);
    this.badged = true;
  }

  clearBadge(): void {
    if (!this.badged) return;
    this.deps.setTitle(this.baseTitle ?? '');
    this.badged = false;
    this.baseTitle = null;
  }

  /** 分頁回到前景時還原標題。回傳解除函式。 */
  attachVisibility(target: Pick<Document, 'addEventListener' | 'removeEventListener'> | null = typeof document !== 'undefined' ? document : null): () => void {
    if (!target) return () => undefined;
    const handler = () => { if (!this.deps.isHidden()) this.clearBadge(); };
    target.addEventListener('visibilitychange', handler);
    return () => target.removeEventListener('visibilitychange', handler);
  }
}
