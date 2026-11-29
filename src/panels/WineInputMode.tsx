import React, { useEffect, useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import {
  describeInputMode,
  describeVariant,
  describeStateSource,
  INPUT_TOGGLE_TAKES_EFFECT,
  INPUT_DEFAULT_ON_TEXT,
  INPUT_OFF_TEXT,
  INPUT_TOGGLE_OFF_LABEL,
  INPUT_TOGGLE_ON_LABEL,
  INPUT_PASSTHROUGH_NOTE,
  inputToggleBlockedReason,
} from '../wine/inputMode';

/** 238：「N 秒前更新」。`now` 由外面每秒推進，純函式方便測。 */
export function describeAge(lastUpdatedAt: number | null | undefined, now: number): string {
  if (!lastUpdatedAt) return '尚未更新';
  const sec = Math.max(0, Math.round((now - lastUpdatedAt) / 1000));
  return sec < 60 ? `${sec} 秒前更新` : `${Math.floor(sec / 60)} 分鐘前更新`;
}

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
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    (t as unknown as { unref?: () => void }).unref?.();   // 不讓計時器拖住 Node（測試用 happy-dom 掛載整個 UI）
    return () => clearInterval(t);
  }, []);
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
      setMsg(`已設為${wanted ? '關閉' : '開啟'}背景輸入。${INPUT_TOGGLE_TAKES_EFFECT}`);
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
        <span className="muted" data-testid="wine-input-age">{`　${describeAge(snap.lastUpdatedAt, now)}`}</span>
        {sourceRaw ? <span className="muted" data-testid="wine-state-source">{`　狀態來源 ${describeStateSource(sourceRaw)}`}</span> : null}
      </div>
      {input?.fallback ? (
        <div className="muted" data-testid="wine-input-fallback">{`代理不可用，目前改用舊送法：${input.fallback}`}</div>
      ) : null}
      <div data-testid="wine-input-default" data-on={wanted ? '1' : '0'}>
        {wanted ? INPUT_DEFAULT_ON_TEXT : INPUT_OFF_TEXT}
      </div>
      <button
        type="button"
        data-testid="wine-input-toggle"
        aria-pressed={wanted}
        disabled={blocked !== null}
        onClick={() => void onToggle()}
      >
        {wanted ? INPUT_TOGGLE_OFF_LABEL : INPUT_TOGGLE_ON_LABEL}
      </button>
      <div className="muted" data-testid="wine-input-passthrough">{INPUT_PASSTHROUGH_NOTE}</div>
      {blocked ? <div className="muted" data-testid="wine-input-hint">{blocked}</div> : null}
      {msg && <div className="muted" data-testid="wine-input-msg">{msg}</div>}
    </div>
  );
}
