import React, { useState } from 'react';
import type { WineBgConfig, WineBridgeStatus } from '../wine/wineBridgeClient';
import { quickKeyChoices, type WineQuickKey } from '../wine/quickKeys';
import {
  BATTLE_MODE_LABELS,
  COMBAT_RANGES,
  MONSTER_LIST_MAX,
  bridgeBattleModes,
  bridgeSupportsCapture,
  bridgeSupportsPet,
  captureMissing,
  combatStatusLines,
  enemiesSeen,
  mergedCombatConfig,
  type CombatNumberKey,
  type WineBattleMode,
  type WineMonsterAction,
  type WineMonsterId,
} from '../wine/combatSettings';
import { MONSTER_ACTION_LABELS } from './TrainingPolicies';

type KeyField = 'petHealKey' | 'transferKey' | 'rebeastKey' | 'detoxKey' | 'prayKey' | 'buffHotkey' | 'trainHotkey' | 'sealHotkey' | 'weakenHotkey';

export function WineCombatStatus({ status }: { status: WineBridgeStatus | null }) {
  const lines = combatStatusLines(status);
  if (!lines.length) return null;
  return <div className="muted" data-testid="wine-combat-status">{lines.map(l => <div key={l}>{l}</div>)}</div>;
}

/** 使用者自填的怪物編號清單；`action` 有值時是特殊怪規則。 */
function MonsterIdList<T extends WineMonsterId>({ testId, rows, seen, make, change, render }: {
  testId: string;
  rows: T[];
  seen: WineMonsterId[];
  make: (id: WineMonsterId) => T;
  change: (rows: T[]) => void;
  render?: (row: T, set: (row: T) => void, index: number) => React.ReactNode;
}) {
  const [group, setGroup] = useState('');
  const [num, setNum] = useState('');
  const full = rows.length >= MONSTER_LIST_MAX;
  const ready = /^\d+$/.test(group) && /^\d+$/.test(num) && !full;
  const add = (id: WineMonsterId) => change([...rows, make(id)]);
  return <div data-testid={testId}>
    {rows.map((r, i) => <div className="f10-policy-row" key={`${i}-${r.group}-${r.number}`}>
      <span data-testid={`${testId}-row-${i}`}>{`群組 ${r.group}・編號 ${r.number}`}</span>
      {render?.(r, next => change(rows.map((x, j) => j === i ? next : x)), i)}
      <button type="button" className="item" data-testid={`${testId}-remove-${i}`} onClick={() => change(rows.filter((_, j) => j !== i))}>移除</button>
    </div>)}
    <div className="f10-controls">
      <label>群組<input type="number" min={0} data-testid={`${testId}-group`} value={group} onChange={e => setGroup(e.currentTarget.value)} /></label>
      <label>編號<input type="number" min={0} data-testid={`${testId}-number`} value={num} onChange={e => setNum(e.currentTarget.value)} /></label>
      <button type="button" className="item" data-testid={`${testId}-add`} disabled={!ready}
        onClick={() => { add({ group: Number(group), number: Number(num) }); setGroup(''); setNum(''); }}>加入</button>
    </div>
    {seen.map(s => <button type="button" className="item" key={`${s.group}-${s.number}`} disabled={full}
      onClick={() => add(s)}>{`加入最近遇到的 ${s.group}・${s.number}`}</button>)}
  </div>;
}

export type CombatSection = 'battle' | 'heal' | 'maint' | 'capture';

/** F26：帶寵、戰後照顧、戰鬥模式與抓寵，依練功步驟分段顯示。 */
export function WineCombatSettings({ section, draft, patch, status }: {
  section: CombatSection;
  draft: WineBgConfig;
  patch: (p: Partial<WineBgConfig>) => void;
  /** 已連線時的 `/status`；未連線給 null。 */
  status: WineBridgeStatus | null;
}) {
  if (!status) return null;
  const pet = bridgeSupportsPet(status);
  const modes = bridgeBattleModes(status);
  const v = mergedCombatConfig(draft, status);
  const keys = quickKeyChoices(status);
  const id = (field: string) => `wine-c-${field}`;

  const number = (key: CombatNumberKey) => {
    const { label, unit, max } = COMBAT_RANGES[key];
    return <label>{label}
      <input type="number" min={0} max={max / unit} step={unit > 1 ? 0.1 : 1} data-testid={id(key)} value={v[key] / unit}
        onChange={e => patch({ [key]: Math.max(0, Math.round((Number(e.currentTarget.value) || 0) * unit)) })} />
    </label>;
  };
  const keySelect = (key: KeyField, label: string) => <label>{label}
    <select data-testid={id(key)} value={v[key] && keys.includes(v[key]) ? v[key] : ''}
      onChange={e => patch({ [key]: (e.currentTarget.value || null) as WineQuickKey | null })}>
      <option value="">未選</option>
      {keys.map(k => <option key={k} value={k}>{k}</option>)}
    </select>
  </label>;
  const state = (key: 'beastState' | 'prayState', label: string) => <label>{label}
    <input type="number" min={0} data-testid={id(key)} value={v[key] ?? ''} placeholder="未填"
      onChange={e => {
        const raw = e.currentTarget.value;
        patch({ [key]: raw === '' ? null : Math.max(0, Math.round(Number(raw) || 0)) });
      }} />
  </label>;
  const unsupported = (testId: string, text: string) => <p className="muted" data-testid={testId}>{text}</p>;

  const body = {
    battle: <>
      {modes.length ? <>
        <div className="f10-controls">
          <label>戰鬥模式
            <select data-testid={id('battleMode')} value={v.battleMode}
              onChange={e => patch({ battleMode: e.currentTarget.value as WineBattleMode })}>
              {modes.map(m => <option key={m} value={m}>{BATTLE_MODE_LABELS[m]}</option>)}
            </select>
          </label>
          {v.battleMode === 'buff_every' && <>{keySelect('buffHotkey', '強化熱鍵')}{number('buffEveryTurns')}</>}
          {v.battleMode === 'skill_train' && <>{keySelect('trainHotkey', '練技熱鍵')}{number('trainMaxEnemies')}{number('trainMpFloorPct')}</>}
        </div>
        {v.battleMode === 'buff_every' && <p className="muted">只有我方只看到一格且沒有設定寵物指令時才會對自己施放。</p>}
        {v.battleMode === 'capture' && <p className="muted">抓寵目標與封印石在「抓寵目標」步驟設定。</p>}
        <h5>特殊怪例外</h5>
        <p className="muted">任何模式都適用。怪物編號由你自己填；要橋接讀得到已核對的敵人表才生效。</p>
        <MonsterIdList testId="wine-monster-rules" rows={v.monsterRules} seen={enemiesSeen(status)}
          make={m => ({ ...m, action: 'defend' as WineMonsterAction })} change={monsterRules => patch({ monsterRules })}
          render={(row, set, i) => <select aria-label="動作" data-testid={`wine-monster-rules-action-${i}`} value={row.action}
            onChange={e => set({ ...row, action: e.currentTarget.value as WineMonsterAction })}>
            <option value="defend">{MONSTER_ACTION_LABELS.DEFEND}</option>
            <option value="flee">{MONSTER_ACTION_LABELS.FLEE}</option>
          </select>} />
      </> : unsupported('wine-extra-unsupported', '戰鬥模式與特殊怪例外（視窗練功）：橋接尚未支援')}
      {pet && <>
        <h5>帶寵戰鬥</h5>
        <div className="f10-controls">
          <label>寵物指令
            <select data-testid={id('petCommand')} value={v.petCommand ?? ''}
              onChange={e => patch({ petCommand: (e.currentTarget.value || null) as 'attack' | 'defend' | null })}>
              <option value="">不下指令</option>
              <option value="attack">攻擊</option>
              <option value="defend">防禦</option>
            </select>
          </label>
          <label>寵物攻擊目標
            <select data-testid={id('petTarget')} value={v.petTarget} onChange={e => patch({ petTarget: e.currentTarget.value })}>
              <option value="same">跟人物同一隻</option>
              <option value="other">另一隻</option>
              {Array.from({ length: 10 }, (_, i) => <option key={i} value={`enemy:${i + 1}`}>{`敵方第 ${i + 1} 格`}</option>)}
            </select>
          </label>
          {number('petStepGapMs')}
        </div>
        <p className="muted">抓寵模式下寵物一律防禦。</p>
      </>}
    </>,
    heal: pet ? <>
      <h5>寵物與解毒</h5>
      <div className="f10-controls">
        {keySelect('petHealKey', '寵物回春熱鍵')}
        {number('petHealAtPct')}
        {keySelect('transferKey', '轉換補人血熱鍵')}
        {number('transferAtPct')}
        {keySelect('rebeastKey', '重新獸化／重召熱鍵')}
        {state('beastState', '「獸化中」狀態值（自行核對）')}
        {keySelect('detoxKey', '解毒熱鍵')}
        {number('toxicityAt')}
      </div>
      <p className="muted">沒選熱鍵的規則不送鍵。寵物血量、藥性要橋接讀得到已核對的欄位才會觸發。</p>
    </> : unsupported('wine-pet-unsupported', '帶寵戰鬥模式、寵物技能、戰後寵物補血／重召與解毒：橋接尚未支援'),
    maint: pet ? <>
      <h5>飽食度、藥性與祈禱</h5>
      <div className="f10-controls">
        {number('satietyAt')}
        {keySelect('prayKey', '祈禱熱鍵')}
        {number('toxicityTo')}
        {number('prayAtMpPct')}
        {number('prayUntilMpPct')}
        {state('prayState', '「祈禱中」狀態值（自行核對）')}
        {number('prayTimeoutMs')}
        {number('potionRestEvery')}
        {number('potionRestMs')}
        {number('upkeepHoldMs')}
        {number('upkeepRetryLimit')}
        {number('upkeepTimeoutMs')}
      </div>
      <p className="muted">飽食度吃的是上面的食物熱鍵；藥性門檻在「補血補魔」步驟。讀不到的欄位不觸發。</p>
    </> : unsupported('wine-upkeep-unsupported', '飽食度／藥性門檻與祈禱：橋接尚未支援'),
    capture: bridgeSupportsCapture(status) ? <>
      <label className="wine-inline-check">
        <input type="checkbox" data-testid="wine-capture-enable" checked={v.battleMode === 'capture'}
          onChange={e => patch({ battleMode: e.currentTarget.checked ? 'capture' : 'attack' })} />
        使用抓寵模式（取代目前的戰鬥模式）
      </label>
      <p className="muted">先普攻清掉非目標怪，再把目標削到門檻丟封印石。削血不估傷害，可能直接打死目標。抓到了不會自動停，只靠次數上限。</p>
      <MonsterIdList testId="wine-capture-targets" rows={v.captureTargets} seen={enemiesSeen(status)}
        make={m => m} change={captureTargets => patch({ captureTargets })} />
      <div className="f10-controls">
        {keySelect('sealHotkey', '封印石熱鍵')}
        {keySelect('weakenHotkey', '削血技能熱鍵（未選＝普攻）')}
        {number('captureAtHp')}
        {number('captureMaxAttempts')}
        <label>沒有目標怪時
          <select data-testid={id('captureElse')} value={v.captureElse}
            onChange={e => patch({ captureElse: e.currentTarget.value as 'attack' | 'flee' })}>
            <option value="attack">照常練功</option>
            <option value="flee">逃跑</option>
          </select>
        </label>
      </div>
      {v.battleMode === 'capture' && captureMissing(draft, status).length > 0 && (
        <p className="err" data-testid="wine-capture-missing">{`還缺 ${captureMissing(draft, status).join('、')}；缺任何一項會在第一回合防禦後停機。`}</p>
      )}
    </> : unsupported('wine-capture-unsupported', '視窗抓寵：橋接尚未支援'),
  }[section];

  return <div className="wine-maint" data-testid={`wine-combat-${section}`}>{body}</div>;
}
