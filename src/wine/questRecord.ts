/** 官方任務錄製（fairyland#305）：橋接 `/status.questRecord` 的顯示模型與框選範圍換算。 */

export interface WineQuestRecordStatus {
  running?: boolean | null;
  /** dialogField＝自動；manual＝只靠按鈕。 */
  trigger?: string | null;
  captureDir?: string | null;
  quest?: number | null;
  dialogs?: number | null;
  marks?: number | null;
  steps?: number | null;
  records?: number | null;
  lastTextStatus?: string | null;
  stopReason?: string | null;
  error?: string | null;
  /** 800x600 邏輯座標 [x, y, 寬, 高]；沒設定是 null。 */
  dialogRect?: number[] | null;
  markKinds?: string[] | null;
}

export type StageRect = [number, number, number, number];
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }

const STAGE_W = 800;
const STAGE_H = 600;
/** 橋接拒絕超過半個畫面的範圍。 */
const MAX_RECT_AREA = (STAGE_W * STAGE_H) / 2;

export const MARK_LABELS: Record<string, string> = { dialog: '對話', accept: '接任務', turnin: '交任務', quest_end: '這件任務結束' };

const TEXT_STATUS_LABELS: Record<string, string> = {
  ok: '有辨識到文字', no_dialog_rect: '沒有設定範圍，未截圖', capture_failed: '截圖失敗', ocr_unavailable: '這台電腦不能辨識文字',
  ocr_failed: '文字辨識失敗', no_text: '範圍內沒有文字', not_captured: '這一步不截圖',
};
export const describeTextStatus = (s: string | null | undefined): string => (s ? TEXT_STATUS_LABELS[s] ?? s : '—');

/**
 * 顯示出來的預覽圖上拖出的兩點 → 橋接要的 800x600 邏輯座標。
 * `/frame` 是整個視窗畫面（含標題列／黑邊）等比縮小；遊戲畫面在其中的位置照 fairyland `wine_scale.infer_stage`：
 * 水平置中、貼齊底部。超出遊戲畫面的部分裁掉。範圍太小或超過半個畫面時回傳原因。
 */
export function dragToStageRect(a: Point, b: Point, shown: Size, natural: Size): { rect: StageRect } | { problem: string } {
  if (!(shown.width > 0 && shown.height > 0 && natural.width > 0 && natural.height > 0)) return { problem: '預覽圖還沒載入完成。' };
  let scale = natural.width / STAGE_W;
  if (STAGE_H * scale > natural.height) scale = natural.height / STAGE_H;
  const left = Math.max(0, Math.round((natural.width - STAGE_W * scale) / 2));
  const top = Math.max(0, Math.round(natural.height - STAGE_H * scale));
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));
  const sx = (x: number) => clamp((x * natural.width / shown.width - left) / scale, STAGE_W);
  const sy = (y: number) => clamp((y * natural.height / shown.height - top) / scale, STAGE_H);
  const x0 = sx(Math.min(a.x, b.x));
  const y0 = sy(Math.min(a.y, b.y));
  const w = sx(Math.max(a.x, b.x)) - x0;
  const h = sy(Math.max(a.y, b.y)) - y0;
  if (w < 1 || h < 1) return { problem: '範圍太小，請在遊戲畫面上拖出一個矩形。' };
  if (w * h > MAX_RECT_AREA) return { problem: '範圍超過半個畫面，請只框住對話框。' };
  return { rect: [x0, y0, w, h] };
}
