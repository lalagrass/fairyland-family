/**
 * F34 (#138)：g7 自動走一遍 UA4 採集／補給新路徑。只透過 FamilyController 的公開動作操作（和面板按鈕同一條路），
 * 關卡內容（採集點、工具、商店）一律從宿主快照讀；本檔不含任何遊戲資料。
 * 結果只用固定代碼（`code`），不放角色名、物品名、座標，方便原樣回報。
 * 由 scripts/g7_headless_check.mjs 在無畫面瀏覽器裡呼叫；測試用假橋接驅動同一份邏輯。
 */
import type { FamilyController } from '../controller';
import type { QueueStatus } from '../queue';

export type G7StepId = 'connect' | 'gather' | 'resupply' | 'stop';
export type G7StepState = 'passed' | 'failed' | 'skipped';
export type G7Overall = 'passed' | 'partial' | 'failed';

export interface G7Step {
  id: G7StepId;
  state: G7StepState;
  /** 固定代碼，例如 `ok`、`no_snapshot`、`queue_stopped_UNSUPPORTED_HOST`。 */
  code: string;
}

export interface G7Report {
  schema: 'family-g7-walk';
  version: 1;
  overall: G7Overall;
  steps: G7Step[];
}

export type G7Controller = Pick<FamilyController, 'state' | 'perform' | 'queueStatus'>;

export interface G7WalkOptions {
  /** 目前為止送給橋接的指令型別（依序），例如 `['WALK_TO','WORK_ONCE']`。 */
  sent: () => string[];
  /** 等待一小段時間；測試時換成「推進假橋接」。 */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  connectTimeoutMs?: number;
  gatherTimeoutMs?: number;
  stopTimeoutMs?: number;
}

const TERMINAL: ReadonlySet<string> = new Set(['STOPPED', 'DONE', 'IDLE']);
const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function overallOf(steps: G7Step[]): G7Overall {
  if (steps.some(s => s.state === 'failed')) return 'failed';
  return steps.every(s => s.state === 'passed') ? 'passed' : 'partial';
}

export async function runG7Walk(ctrl: G7Controller, opts: G7WalkOptions): Promise<G7Report> {
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const steps: G7Step[] = [];
  const add = (id: G7StepId, state: G7StepState, code: string) => { steps.push({ id, state, code }); };
  const until = async (cond: () => boolean, timeoutMs: number): Promise<boolean> => {
    const deadline = now() + timeoutMs;
    while (!cond()) {
      if (now() >= deadline) return false;
      await sleep(100);
    }
    return true;
  };
  const finish = (): G7Report => ({ schema: 'family-g7-walk', version: 1, overall: overallOf(steps), steps });

  // 1. 連線：收到角色與快照
  const ready = () => ctrl.state.characterId !== null && ctrl.state.snapshot !== null && ctrl.state.capabilities !== null;
  if (!(await until(ready, opts.connectTimeoutMs ?? 15000))) {
    add('connect', 'failed', ctrl.state.snapshot ? 'no_capabilities' : 'no_snapshot');
    add('gather', 'skipped', 'not_connected');
    add('resupply', 'skipped', 'not_connected');
    add('stop', 'skipped', 'not_connected');
    return finish();
  }
  add('connect', 'passed', 'ok');

  const caps = ctrl.state.capabilities!;
  const supported = new Set<string>(caps.supportedCommands ?? []);
  const snap = ctrl.state.snapshot!;
  const points = snap.gatherPoints?.status === 'AVAILABLE' ? snap.gatherPoints.points : [];
  // 2. 採集：挑快照裡第一個有素材的採集點，排一次採集
  const point = points.find(p => p.skillId != null && (p.materials?.length ?? 0) > 0);
  const toolId = point?.requiredToolItemId;
  const toolHeld = toolId === undefined || (ctrl.state.inventory ?? []).some(i => i.itemId === toolId && i.count > 0);
  let ran = false;
  if (!point) {
    add('gather', 'skipped', 'gather_points_unavailable');
  } else if (!supported.has('WORK_ONCE')) {
    add('gather', 'skipped', 'host_no_work_once');
  } else {
    const mat = point.materials![0];
    const sentBefore = opts.sent().length;
    const err = ctrl.perform({
      kind: 'QUEUE_GATHER',
      skillId: point.skillId as number,
      skillName: point.skillName ?? '',
      targetItemId: mat.itemId,
      targetName: mat.name,
      count: 1,
      ...(point.requiredToolItemId ? { requiredToolItemId: point.requiredToolItemId } : {}),
      ...(point.requiredToolName ? { requiredToolName: point.requiredToolName } : {}),
      label: 'g7 採集檢查',
    });
    if (err) {
      add('gather', 'failed', 'perform_rejected');
    } else {
      ran = true;
      const finished = await until(() => TERMINAL.has(ctrl.queueStatus().phase), opts.gatherTimeoutMs ?? 120000);
      const qs: QueueStatus = ctrl.queueStatus();
      const sentNow = opts.sent().slice(sentBefore);
      const done = qs.jobs[0] && 'doneCount' in qs.jobs[0] ? qs.jobs[0].doneCount : 0;
      if (!finished) add('gather', 'failed', 'timeout');
      else if (qs.stopReason === 'UNSUPPORTED_HOST') add('gather', 'skipped', 'host_not_supported');
      else if (done >= 1 && sentNow.includes('WORK_ONCE')) add('gather', 'passed', 'ok');
      else add('gather', 'failed', `queue_stopped_${qs.stopReason ?? 'UNKNOWN'}`);

      // 3. 補給：缺工具時，同一趟採集應該先買工具（TALK_TO_NPC → BUY_ITEM）
      if (toolHeld) add('resupply', 'skipped', 'tool_already_held');
      else if (!supported.has('BUY_ITEM')) add('resupply', 'skipped', 'host_no_buy_item');
      else if (sentNow.includes('BUY_ITEM')) add('resupply', 'passed', 'ok');
      else if (qs.stopReason === 'UNSUPPORTED_HOST') add('resupply', 'skipped', 'host_not_supported');
      else add('resupply', 'failed', `no_buy_sent_${qs.stopReason ?? 'UNKNOWN'}`);
    }
  }
  if (!ran) add('resupply', 'skipped', 'gather_not_run');

  // 4. 停止：一定停，確認佇列真的停了
  ctrl.perform({ kind: 'QUEUE_STOP', label: 'g7 停止' });
  const stopped = await until(() => TERMINAL.has(ctrl.queueStatus().phase), opts.stopTimeoutMs ?? 5000);
  add('stop', stopped ? 'passed' : 'failed', stopped ? 'ok' : 'queue_not_stopped');
  return finish();
}
