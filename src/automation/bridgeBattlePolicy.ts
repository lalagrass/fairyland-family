/**
 * UA2（fairyland#320）：F24 統一戰鬥策略／能力的宿主轉接工具。
 * 僅傳遞使用者設定與能力判斷，不含任何原版遊戲資料、座標或數值。
 */
import type { BattleStrategy } from '../battler';
import type { HostCapabilities, PluginCommand, PluginCommandType } from '../protocol/index';
import type { WineCombatConfig } from '../wine/combatSettings';
import type { BattlePolicy } from './battlePolicy';

/** 宿主是否宣告由本地橋接執行低延遲戰鬥回合。 */
export function isBridgeLoopHost(capabilities: HostCapabilities | null | undefined): boolean {
  return capabilities?.battleExecution === 'bridge_loop';
}

/** 宿主是否宣告支援指定外掛指令；未收到能力宣告的舊模擬環境預設放行以維持相容。 */
export function hostSupportsCommand(capabilities: HostCapabilities | null | undefined, type: PluginCommandType): boolean {
  return capabilities == null || capabilities.supportedCommands.includes(type);
}

/** 將統一 F24 戰鬥策略（與選填的 Wine 熱鍵覆寫）包成標準 `GAME_COMMAND`（`SET_BATTLE_POLICY`）。 */
export function buildBridgeBattlePolicyCommand(
  strategy: BattleStrategy,
  policy: BattlePolicy,
  wineOverrides?: WineCombatConfig,
): PluginCommand {
  const command: { type: string; [k: string]: unknown } = {
    type: 'SET_BATTLE_POLICY',
    strategy,
    battlePolicy: policy,
  };
  if (wineOverrides && Object.keys(wineOverrides).length > 0) {
    command.wineCombat = wineOverrides;
  }
  return {
    type: 'GAME_COMMAND',
    command,
  };
}
