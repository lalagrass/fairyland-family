/** 官方版一鍵解任務（fairyland#307）：橋接 `/status.questRun` 與清單的型別。任務內容全部由橋接給，這裡不存。 */

export interface WineQuestRunPlan {
  order?: Array<{ questId: number; title: string; talks?: Array<{ npcName: string }> }>;
  blocked?: Array<{ questId: number; title: string; reason: string }>;
}

export interface WineQuestRunStatus {
  running?: boolean | null;
  current?: { title?: string; talk?: number; talks?: number; npcName?: string; description?: string } | null;
  /** 對話走完的任務 id（遊戲是否判定完成無法確認）。 */
  walked?: number[] | null;
  stopReason?: string | null;
  plan?: WineQuestRunPlan | null;
}

export interface WineQuestRunRequest {
  dryRun: boolean;
  level?: number;
  reputation?: number;
  race?: string;
}

const ERRORS: Record<string, string> = {
  already_running: '其他自動化正在執行，請先停止。',
  no_dialog_rect: '請先在「官方任務錄製」框選對話框範圍。',
  ocr_unavailable: '這台電腦不能辨識文字。',
  map_unknown: '讀不到目前地圖。',
  no_doable_quest: '目前沒有可以自動跑的任務（原因看清單）。',
  input_helper_no_right_click: '目前的輸入方式不能按右鍵，需要代理輸入。',
};
export const describeQuestRunError = (message: string): string => {
  const code = Object.keys(ERRORS).find(k => message.includes(k));
  return code ? ERRORS[code] : message;
};

/** 空白或不是非負整數就不送，讓橋接當作未知。 */
export function questRunRequest(dryRun: boolean, level: string, reputation: string, human: boolean): WineQuestRunRequest {
  const num = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : undefined);
  const out: WineQuestRunRequest = { dryRun };
  const lv = num(level);
  const rep = num(reputation);
  if (lv !== undefined) out.level = lv;
  if (rep !== undefined) out.reputation = rep;
  if (human) out.race = 'H';
  return out;
}
