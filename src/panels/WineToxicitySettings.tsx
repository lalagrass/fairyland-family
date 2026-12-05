import React, { useState } from 'react';
import type { WineBridgeClient, WineBridgeStatus } from '../wine/wineBridgeClient';
import { WINE_QUICK_KEYS, type WineQuickKey } from '../wine/quickKeys';
import {
  EMPTY_TOXICITY_ROW,
  TOXICITY_KINDS,
  TOXICITY_KIND_LABELS,
  TOXICITY_MAX_COUNT,
  TOXICITY_MAX_ITEMS,
  bridgeSupportsToxicity,
  completeToxicityItems,
  readToxicityConfig,
  toxicityPlanLines,
  type ToxicityRow,
  type WineToxicityConfig,
  type WineToxicityKind,
} from '../wine/toxicity';

/** 藥性觀測的兩個開關：「觀測」與「消耗道具」，都預設關閉。每次變更直接寫進橋接 `/config`。 */
export function WineToxicitySettings({ client, status, disabled, onSaving }: {
  client: WineBridgeClient;
  /** 已連線時的 `/status`；未連線給 null。 */
  status: WineBridgeStatus | null;
  disabled: boolean;
  onSaving: (saving: boolean) => void;
}) {
  const [draftRows, setDraftRows] = useState<ToxicityRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (!status) return null;
  if (!bridgeSupportsToxicity(status.config)) {
    return <div className="muted" data-testid="wine-toxicity-unsupported">藥性觀測：橋接尚未支援</div>;
  }
  const cfg = readToxicityConfig(status.config);
  const rows: ToxicityRow[] = draftRows ?? (cfg.toxicityItems.length ? cfg.toxicityItems : [EMPTY_TOXICITY_ROW]);
  const locked = disabled || saving;

  const save = async (patch: WineToxicityConfig) => {
    setMsg(null);
    setSaving(true);
    onSaving(true);
    try {
      await client.setToxicityConfig(patch);
    } catch (err) {
      setDraftRows(null);
      setMsg(`儲存失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
      onSaving(false);
    }
  };
  const setRows = (next: ToxicityRow[]) => {
    setDraftRows(next);
    void save({ toxicityItems: completeToxicityItems(next) });
  };
  const setRow = (i: number, p: Partial<ToxicityRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));

  return (
    <div className="wine-toxicity" data-testid="wine-toxicity">
      <label className="wine-inline-check">
        <input type="checkbox" data-testid="wine-toxicity-observe" checked={cfg.toxicityObserve} disabled={locked}
          // 關掉觀測時一併關掉消耗道具，下次再開觀測不會直接用掉道具。
          onChange={e => void save(e.currentTarget.checked ? { toxicityObserve: true } : { toxicityObserve: false, toxicityUseItems: false })} />
        藥性觀測（驗收的戰鬥後加做）
      </label>
      {cfg.toxicityObserve ? (
        <>
          <label className="wine-inline-check">
            <input type="checkbox" data-testid="wine-toxicity-use" checked={cfg.toxicityUseItems} disabled={locked}
              onChange={e => void save({ toxicityUseItems: e.currentTarget.checked, toxicityItems: completeToxicityItems(rows) })} />
            消耗道具（會真的用掉快捷列上的道具）
          </label>
          {cfg.toxicityUseItems ? (
            <div data-testid="wine-toxicity-items">
              <div className="muted">先在遊戲快捷列 F5–F12 放道具，再在這裡選按鍵、種類與最多使用個數。沒選完整的列不會使用。</div>
              {rows.map((r, i) => (
                <div className="wine-form-grid" key={i}>
                  <label>道具按鍵
                    <select data-testid={`wine-toxicity-key-${i}`} value={r.key} disabled={locked}
                      onChange={e => setRow(i, { key: e.currentTarget.value as WineQuickKey | '' })}>
                      <option value="">未選</option>
                      {WINE_QUICK_KEYS.map(k => <option key={k} value={k} disabled={rows.some((o, j) => j !== i && o.key === k)}>{k}</option>)}
                    </select>
                  </label>
                  <label>種類
                    <select data-testid={`wine-toxicity-kind-${i}`} value={r.kind} disabled={locked}
                      onChange={e => setRow(i, { kind: e.currentTarget.value as WineToxicityKind | '' })}>
                      <option value="">未選</option>
                      {TOXICITY_KINDS.map(k => <option key={k} value={k}>{TOXICITY_KIND_LABELS[k]}</option>)}
                    </select>
                  </label>
                  <label>最多使用個數
                    <input type="number" min={1} max={TOXICITY_MAX_COUNT} data-testid={`wine-toxicity-count-${i}`} value={r.count} disabled={locked}
                      onChange={e => setRow(i, { count: Math.max(1, Math.min(TOXICITY_MAX_COUNT, Math.round(Number(e.currentTarget.value) || 1))) })} />
                  </label>
                  {rows.length > 1 ? (
                    <button type="button" disabled={locked} onClick={() => setRows(rows.filter((_, j) => j !== i))}>移除</button>
                  ) : null}
                </div>
              ))}
              <button type="button" data-testid="wine-toxicity-add" disabled={locked || rows.length >= TOXICITY_MAX_ITEMS}
                onClick={() => setDraftRows([...rows, EMPTY_TOXICITY_ROW])}>
                新增道具
              </button>
            </div>
          ) : null}
          <div data-testid="wine-toxicity-plan">
            {toxicityPlanLines(status.config).map(line => <div key={line}>{line}</div>)}
          </div>
        </>
      ) : null}
      {msg && <div className="muted" data-testid="wine-toxicity-msg">{msg}</div>}
    </div>
  );
}
