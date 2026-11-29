import React, { useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import {
  MEMSCAN_HINT,
  describeMemscanState,
  describeStateAge,
  describeStateReason,
  describeStateSource,
  memscanBlockedReason,
  memscanNote,
  memscanRunning,
  memscanState,
  normalizeFound,
} from '../wine/memscan';

/** F22：狀態來源與一鍵找記憶體位址。只顯示欄位名稱與狀態；橋接沒有端點時停用並說明。 */
export function WineMemscan({
  client,
  snap,
  connected,
  running,
}: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
  running: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const st = snap.status;
  const state = st?.state ?? null;
  const ms = st?.memscan ?? null;
  const scanning = memscanRunning(ms);
  const blocked = memscanBlockedReason(st, connected, running, pending);
  const found = normalizeFound(ms?.found);

  const run = async (fn: () => Promise<unknown>, fail: string) => {
    setMsg(null);
    setPending(true);
    try {
      await fn();
    } catch (err) {
      setMsg(`${fail}：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="wine-memscan" data-testid="wine-memscan">
      <div data-testid="wine-state-block">
        <strong>狀態來源</strong>
        {' '}
        <span data-testid="wine-state-source-label">{state ? describeStateSource(state.source) : '未知（橋接沒有回報）'}</span>
        {state ? <span className="muted" data-testid="wine-state-age">{`　資料 ${describeStateAge(state.ageMs)}`}</span> : null}
        {state && state.available === false ? (
          <div className="muted" data-testid="wine-state-reason">{`讀不到記憶體：${describeStateReason(state.reason)}`}</div>
        ) : null}
      </div>
      <div>
        <button
          type="button"
          data-testid="wine-memscan-start"
          disabled={blocked !== null || scanning}
          onClick={() => void run(() => client.memscanStart(), '啟動失敗')}
        >
          一鍵找記憶體位址
        </button>
        {scanning ? (
          <button type="button" data-testid="wine-memscan-stop" disabled={!connected || pending} onClick={() => void run(() => client.memscanStop(), '停止失敗')}>
            停止
          </button>
        ) : null}
      </div>
      <div className="muted" data-testid="wine-memscan-hint">{blocked ?? MEMSCAN_HINT}</div>
      {blocked !== null ? <div className="muted" data-testid="wine-memscan-hint2">{MEMSCAN_HINT}</div> : null}
      {ms ? (
        <div data-testid="wine-memscan-progress" data-state={memscanState(ms) ?? ''}>
          <div>{`狀態：${describeMemscanState(memscanState(ms))}${ms.phase ? `／階段 ${ms.phase}` : ''}`}</div>
          {ms.field ? <div data-testid="wine-memscan-field">{`正在找：${ms.field}`}</div> : null}
          {typeof ms.candidates === 'number' ? <div data-testid="wine-memscan-candidates">{`候選數：${ms.candidates}`}</div> : null}
          <div data-testid="wine-memscan-found">
            {`已找到：${found.length ? found.map(f => `${f.name}（${f.status}）`).join('、') : '無'}`}
          </div>
          {memscanNote(ms) ? <div className="muted" data-testid="wine-memscan-note">{memscanNote(ms)}</div> : null}
        </div>
      ) : null}
      {msg && <div className="muted" data-testid="wine-memscan-msg">{msg}</div>}
    </div>
  );
}
