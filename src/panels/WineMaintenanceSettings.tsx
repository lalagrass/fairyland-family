import React, { useEffect, useState } from 'react';
import type { WineBgConfig, WineBridgeStatus } from '../wine/wineBridgeClient';
import { quickKeyChoices, type WineQuickKey } from '../wine/quickKeys';
import {
  MAINTENANCE_DEFAULTS,
  MAINTENANCE_RANGES,
  MAINTENANCE_STEP_LABELS,
  bridgeSupportsMaintenance,
  bridgeSupportsTurnPacing,
  parseMaintenanceStatus,
  pickMaintenanceConfig,
  type WineEncounterTrigger,
} from '../wine/maintenanceSettings';
import type { GatherLoopRunner, PotionDryAction } from '../wine/gatherLoop';
import { saveGatherConfig } from './WineGatherPanel';

export function WineMaintenanceStatusLine({ status }: { status: WineBridgeStatus | null }) {
  const m = parseMaintenanceStatus(status?.maintenance);
  if (!m) return null;
  const parts = [
    `維護${m.gate ? '開' : '關'}`,
    m.holding ? `暫停中：${MAINTENANCE_STEP_LABELS[m.step ?? ''] ?? m.step ?? '—'}${m.heldMs ? `（${Math.round(m.heldMs / 1000)} 秒）` : ''}` : '未暫停',
  ];
  if (m.potionDry && m.potionDry.limit > 0) {
    parts.push(`補藥無效 血 ${m.potionDry.hpMisses}／魔 ${m.potionDry.mpMisses}（上限 ${m.potionDry.limit}）`);
    if (m.potionDry.dry) parts.push(m.potionDry.dry === 'hp' ? '補血藥已判定耗盡' : '補魔藥已判定耗盡');
  }
  if (m.encounterTrigger === 'summon_hotkey') {
    parts.push(`召怪 ${m.summons ?? '—'} 次`);
    if (m.summonCooldownLeftMs) parts.push(`冷卻 ${Math.ceil(m.summonCooldownLeftMs / 1000)} 秒`);
  }
  if (m.hotkeyDelivery) {
    parts.push(`按鍵送法 ${m.hotkeyDelivery === 'hold_wm' ? '按住＋視窗訊息' : m.hotkeyDelivery === 'tap' ? '短按' : '預設'}`);
  }
  return <div className="muted" data-testid="wine-maint-status">{parts.join('；')}</div>;
}

/** 藥水耗盡後要做什麼。「自動補給」走 F17 練功補給循環，只有橋接回報補給能力時可選。 */
function PotionDryActionSelect({ runner, supported }: { runner: GatherLoopRunner; supported: boolean }) {
  const [snap, setSnap] = useState(() => runner.getSnapshot());
  useEffect(() => {
    setSnap(runner.getSnapshot());
    return runner.subscribe(setSnap);
  }, [runner]);
  const value = snap.config.onPotionDry;
  return <>
    <label>藥水耗盡時
      <select data-testid="wine-potion-dry-action" value={supported ? value : 'stop'} onChange={e => {
        const next = { ...snap.config, onPotionDry: e.currentTarget.value as PotionDryAction };
        runner.setConfig(next);
        saveGatherConfig(next);
      }}>
        <option value="stop">停機</option>
        <option value="resupply" disabled={!supported}>{supported ? '自動補給（F17）' : '自動補給（橋接尚未支援）'}</option>
      </select>
    </label>
    <span className="muted" data-testid="wine-potion-dry-note">
      自動補給只在「視窗採集與補給」分頁的「練功補給」循環執行中生效，只處理補血藥，每次循環最多一次；其餘情況停機。
    </span>
  </>;
}

export type MaintenanceSection = 'encounter' | 'pacing' | 'maint' | 'heal' | 'pet' | 'extra';

/** F27：同一組設定依練功步驟分段顯示。 */
export function WineMaintenanceSettings({ section, draft, patch, status, runner }: {
  section: MaintenanceSection;
  draft: WineBgConfig;
  patch: (p: Partial<WineBgConfig>) => void;
  /** 已連線時的 `/status`；未連線給 null。 */
  status: WineBridgeStatus | null;
  runner?: GatherLoopRunner;
}) {
  if (!status) return null;
  const maint = bridgeSupportsMaintenance(status.config);
  const pacing = bridgeSupportsTurnPacing(status.config);
  const v = { ...MAINTENANCE_DEFAULTS, ...pickMaintenanceConfig(status.config), ...pickMaintenanceConfig(draft) };

  const number = (key: keyof typeof MAINTENANCE_RANGES, testId: string) => {
    const { label, unit, max } = MAINTENANCE_RANGES[key];
    return <label>{label}
      <input type="number" min={0} max={max / unit} data-testid={testId} value={v[key] / unit}
        onChange={e => patch({ [key]: Math.max(0, Math.round((Number(e.currentTarget.value) || 0) * unit)) })} />
    </label>;
  };
  const keys = quickKeyChoices(status);
  const keySelect = (key: 'foodKey' | 'restKey' | 'summonKey' | 'healHotkey', label: string, testId: string) => {
    const chosen = key === 'healHotkey' ? draft.healHotkey : v[key];
    return <label>{label}
      <select data-testid={testId} value={chosen && keys.includes(chosen) ? chosen : ''}
        onChange={e => patch({ [key]: (e.currentTarget.value || null) as WineQuickKey | null })}>
        <option value="">未選</option>
        {keys.map(k => <option key={k} value={k}>{k}</option>)}
      </select>
    </label>;
  };

  const unsupported = (testId: string, text: string) => <p className="muted" data-testid={testId}>{text}</p>;
  const body = {
    pacing: pacing ? (
      <div className="wine-form-grid">
        {number('turnPacingAt', 'wine-turn-pacing')}
        <span className="muted">0＝立刻出手。要橋接讀得到並驗證過回合欄位才會等，否則仍立刻出手。</span>
      </div>
    ) : unsupported('wine-pacing-unsupported', '回合出手節流：橋接尚未支援'),
    encounter: maint ? (
      <div className="wine-form-grid">
        <label>遇敵方式
          <select data-testid="wine-encounter" value={v.encounterTrigger}
            onChange={e => patch({ encounterTrigger: e.currentTarget.value as WineEncounterTrigger })}>
            <option value="patrol">自走巡邏</option>
            <option value="summon_hotkey">召怪熱鍵（原地不走）</option>
          </select>
        </label>
        {v.encounterTrigger === 'summon_hotkey' && <>
          {keySelect('summonKey', '召怪熱鍵', 'wine-summon-key')}
          {number('summonCooldownMs', 'wine-summon-cooldown')}
        </>}
      </div>
    ) : unsupported('wine-maint-unsupported', '召怪熱鍵、戰前維護與藥水耗盡保護：橋接尚未支援'),
    maint: maint ? (
      <>
        <div className="wine-form-grid">
          <label className="wine-inline-check">
            <input type="checkbox" data-testid="wine-maint-gate" checked={v.maintGate}
              onChange={e => patch({ maintGate: e.currentTarget.checked })} />
            戰前維護（血、魔未高於待機補血／補魔線就暫停遇敵）
          </label>
          {number('maintHoldTimeoutMs', 'wine-maint-timeout')}
          {keySelect('foodKey', '食物熱鍵', 'wine-food-key')}
          {number('foodIntervalMs', 'wine-food-interval')}
          {number('foodHoldMs', 'wine-food-hold')}
          {keySelect('restKey', '休息／祈禱熱鍵', 'wine-rest-key')}
          {number('restIntervalMs', 'wine-rest-interval')}
          {number('restHoldMs', 'wine-rest-hold')}
        </div>
        <p className="muted">飽食度與藥性不讀取：食物、休息／祈禱只按間隔送鍵。</p>
      </>
    ) : unsupported('wine-gate-unsupported', '戰前維護：橋接尚未支援'),
    heal: maint ? (
      <div className="wine-form-grid">
        {keySelect('healHotkey', '戰中補血熱鍵', 'wine-heal-hotkey')}
        <label className="wine-inline-check">
          <input type="checkbox" data-testid="wine-heal-potion" checked={draft.healUsesPotion ?? false}
            onChange={e => patch({ healUsesPotion: e.currentTarget.checked })} />
          戰中補血熱鍵是藥水
        </label>
        {number('potionDryLimit', 'wine-dry-limit')}
        {number('potionVerifyMs', 'wine-dry-verify')}
        {runner && <PotionDryActionSelect runner={runner} supported={status.supply != null} />}
      </div>
    ) : unsupported('wine-dry-unsupported', '藥水耗盡保護：橋接尚未支援'),
    pet: unsupported('wine-pet-unsupported', '帶寵戰鬥模式、寵物技能與戰後寵物補血／重召：橋接尚未支援'),
    extra: unsupported('wine-extra-unsupported', '解毒、戰鬥策略模式與特殊怪例外（視窗練功）：橋接尚未支援'),
  }[section];

  return <div className="wine-maint" data-testid={`wine-maint-${section}`}>{body}</div>;
}
