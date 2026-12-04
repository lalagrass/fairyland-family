/** F27：名冊狀態與頂端「需要處理」。只讀畫面上已有的狀態做歸類，不送指令、不改規則。 */

import type { DispatchRecord } from '../dispatch';
import { stopReasonLabel, type QueueStatus } from '../queue';
import type { WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { wineRosterCard } from '../wine/wineRosterCard';

export type RosterStatus = 'training' | 'idle' | 'attention';

export const ROSTER_STATUS_LABEL: Record<RosterStatus, string> = {
  training: '練功中',
  idle: '閒置',
  attention: '需要處理',
};

/** 使用者自己停的、排定時間到的、目標達成的：不算需要處理。 */
const EXPECTED_STOPS: ReadonlySet<string> = new Set([
  'DONE_TARGET', 'USER_STOPPED', 'USER', 'TIME', 'TIME_UP', 'LEVEL', 'GOLD', 'QUESTS_DONE',
  'user_stopped', 'user_clicked_stop', 'schedule_clock', 'schedule_battles', 'max_battles_reached',
  'time_limit', 'timeout', 'round_trip_limit', 'bridge_shutdown', 'frames_exhausted', 'end_of_replay',
]);

export const isProblemStop = (code: string | null | undefined): boolean => Boolean(code) && !EXPECTED_STOPS.has(code!);

export interface MemberStatus {
  status: RosterStatus;
  /** 一行「正在做什麼」。 */
  doing: string;
}

export function memberStatus(input: {
  inBattle: boolean;
  workLabel: string | null;
  queue?: QueueStatus;
  dispatch?: DispatchRecord;
}): MemberStatus {
  const { queue, dispatch } = input;
  if (dispatch?.phase === 'STOPPED' && isProblemStop(dispatch.stopped?.code)) {
    return { status: 'attention', doing: dispatch.stopped!.text };
  }
  if (queue && isProblemStop(queue.stopReason)) {
    return { status: 'attention', doing: `工作停止：${stopReasonLabel(queue.stopReason!)}` };
  }
  if (input.workLabel) return { status: 'training', doing: input.workLabel };
  if (queue && queue.phase !== 'IDLE') return { status: 'training', doing: queue.text };
  if (dispatch?.phase === 'RUNNING') return { status: 'training', doing: dispatch.text };
  if (input.inBattle) return { status: 'training', doing: '戰鬥中' };
  return { status: 'idle', doing: '目前沒有工作' };
}

export type OverviewColumn = 'running' | 'waiting' | 'idle';

/** 家族總覽三欄。需要處理的歸在「閒置或需要處理」；暫停中的派工、等背景快照的任務算等待中。 */
export function overviewColumn(status: RosterStatus, dispatchPhase?: DispatchRecord['phase'], pending = false): OverviewColumn {
  if (status === 'attention') return 'idle';
  if (pending || dispatchPhase === 'PAUSED' || dispatchPhase === 'WAITING_VIEW') return 'waiting';
  return status === 'training' ? 'running' : 'idle';
}

/** 官方視窗需要處理的原因；沒有問題回 null。從沒設定過本機連線的人不提示。 */
export function wineProblem(snap: WineBridgeSnapshot, hasSaved: boolean, nowMs: number): string | null {
  if (snap.connState === 'DISCONNECTED') {
    return snap.error && (hasSaved || snap.lastUpdatedAt !== null) ? '本機連線中斷' : null;
  }
  const card = wineRosterCard(snap, nowMs);
  if (card.state !== 'stopped') return null;
  const events = snap.status?.recentEvents ?? [];
  const code = snap.status?.stopReason ?? [...events].reverse().find(e => e.type === 'stopped' && e.reason)?.reason ?? null;
  return isProblemStop(code) ? card.reason : null;
}
