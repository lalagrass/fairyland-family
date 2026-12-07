/**
 * UA3（fairyland#321）：依 `HostCapabilities` 檢查對話與任務步驟的宿主能力，缺項時一致降級並拒絕盲點。
 * 純規則檢查，不含任何原版任務編號、NPC 或畫面座標。
 */
import type { HostCapabilities, SnapshotQuestStep } from '../protocol/index';

/** 開始自動推進任何對話／任務步驟前，檢查宿主是否已支援 `TALK_TO_NPC`。 */
export function questCommandUnsupportedReason(capabilities: HostCapabilities | null | undefined): string | null {
  if (capabilities == null) return null;
  if (!capabilities.supportedCommands.includes('TALK_TO_NPC')) {
    return '目前宿主尚未支援自動對話（TALK_TO_NPC）';
  }
  return null;
}

/** 檢查單一 v10 任務步驟在目前宿主能力下是否可安全執行；不可執行時回傳明確中文原因碼。 */
export function questStepUnsupportedReason(
  step: SnapshotQuestStep,
  capabilities: HostCapabilities | null | undefined,
): string | null {
  if (capabilities == null) return null;
  const cmds = capabilities.supportedCommands;
  const fields = capabilities.readableFields;

  switch (step.type) {
    case 'TALK_TO_NPC':
      if (!cmds.includes('TALK_TO_NPC')) return '目前宿主尚未支援自動對話（TALK_TO_NPC）';
      return null;
    case 'CHOOSE_OPTION':
      if (!cmds.includes('CHOOSE_DIALOG_OPTION')) return '目前宿主尚未支援對話選項點擊（CHOOSE_DIALOG_OPTION）';
      if (fields.dialogOptions === 'UNAVAILABLE') {
        return '尚未校準對話選項座標（dialogOptions: UNAVAILABLE），暫停於此步避免盲點';
      }
      return null;
    case 'DELIVER_ITEM':
      if (fields.inventory === 'UNAVAILABLE') {
        return '宿主無法讀取背包內容（inventory: UNAVAILABLE），無法自動執行交付步驟';
      }
      if (!cmds.includes('CHOOSE_DIALOG_OPTION')) return '目前宿主尚未支援交付選項（CHOOSE_DIALOG_OPTION）';
      return null;
    case 'HAVE_ITEMS':
      if (fields.inventory === 'UNAVAILABLE') {
        return '宿主無法讀取背包內容（inventory: UNAVAILABLE），無法確認持有物品數量';
      }
      return null;
    case 'PAY_COINS':
      if (fields.gold === 'UNAVAILABLE') {
        return '宿主無法讀取金錢（gold: UNAVAILABLE），無法自動執行付費步驟';
      }
      if (!cmds.includes('CHOOSE_DIALOG_OPTION')) return '目前宿主尚未支援付費對話選項（CHOOSE_DIALOG_OPTION）';
      return null;
    default:
      return null;
  }
}
