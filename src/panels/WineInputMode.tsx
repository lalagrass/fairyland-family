import React, { useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import {
  describeInputMode,
  describeVariant,
  describeStateSource,
  INPUT_TOGGLE_TAKES_EFFECT,
  inputToggleBlockedReason,
} from '../wine/inputMode';

/** F21：輸入模式（代理 DLL）狀態與一鍵切換。橋接沒有 /status.input 或設定端點時只顯示「未知」並停用開關。 */
export function WineInputMode({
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
  const input = snap.status?.input ?? null;
  const view = describeInputMode(input);
  const blocked = inputToggleBlockedReason(input, connected, running) ?? (pending ? '切換中…' : null);
  const wanted = input?.setting === 'proxy';
  const sourceRaw = snap.status?.state?.source;

  const onToggle = async () => {
    setMsg(null);
    setPending(true);
    try {
      await client.setInputMode(wanted ? 'off' : 'proxy');
      setMsg(`已設為${wanted ? '關閉' : '開啟'}。${INPUT_TOGGLE_TAKES_EFFECT}`);
    } catch (err) {
      setMsg(`切換失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="wine-input-mode" data-testid="wine-input-mode">
      <div>
        <strong>輸入模式</strong>
        {' '}
        <span data-testid="wine-input-state" data-state={view.state}>{view.label}</span>
        {input?.dllVersion ? <span className="muted" data-testid="wine-input-version">{`　DLL 版本 ${input.dllVersion}`}</span> : null}
        {input?.variant ? <span className="muted" data-testid="wine-input-variant">{`　送法 ${describeVariant(input.variant)}`}</span> : null}
        {sourceRaw ? <span className="muted" data-testid="wine-state-source">{`　狀態來源 ${describeStateSource(sourceRaw)}`}</span> : null}
      </div>
      {input?.fallback ? (
        <div className="muted" data-testid="wine-input-fallback">{`代理不可用，目前改用舊送法：${input.fallback}`}</div>
      ) : null}
      <label>
        <input
          type="checkbox"
          data-testid="wine-input-toggle"
          checked={wanted}
          disabled={blocked !== null}
          onChange={() => void onToggle()}
        />
        {' 背景輸入（代理 DLL）'}
      </label>
      <div className="muted" data-testid="wine-input-hint">
        {blocked ?? `目前設定：${wanted ? '開' : '關'}。${INPUT_TOGGLE_TAKES_EFFECT}`}
      </div>
      {msg && <div className="muted" data-testid="wine-input-msg">{msg}</div>}
    </div>
  );
}
