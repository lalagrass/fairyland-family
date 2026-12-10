import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { safeText } from '../wine/acceptance';
import { copyTextToClipboard } from '../wine/diagnosticReport';
import {
  VERIFY_POLL_IDLE_MS,
  VERIFY_POLL_RUNNING_MS,
  describeGate,
  describeOverall,
  describeVerifyError,
  isNumberedGate,
  verifyBlockedReason,
  type BridgeSupport,
  type WineVerifyGate,
  type WineVerifyStatus,
} from '../wine/liveVerify';

/** F33 (#135)：M5 九關一鍵實機驗收。關卡與判定全在橋接，這裡只送開始／停止並顯示回報。 */
export function WineLiveVerify({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [verify, setVerify] = useState<WineVerifyStatus | null>(null);
  const [support, setSupport] = useState<BridgeSupport>('unknown');
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copyFallback, setCopyFallback] = useState(false);
  /** 比這次新的回應已經套用過時，丟掉較舊的輪詢結果。 */
  const seq = useRef(0);

  const apply = useCallback((n: number, next: WineVerifyStatus) => {
    if (n !== seq.current) return;
    setVerify(next);
    setSupport('supported');
  }, []);

  useEffect(() => {
    seq.current++;
    setVerify(null);
    setSupport('unknown');
  }, [client, snap.baseUrl, connected]);

  const running = verify?.running === true;
  useEffect(() => {
    if (!connected || support === 'unsupported') return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const n = seq.current;
      try {
        const next = await client.liveVerifyStatus();
        if (alive) apply(n, next);
      } catch (err) {
        if (alive && err instanceof Error && err.message === 'not found') {
          setSupport('unsupported');
          return;
        }
      }
      if (alive) timer = setTimeout(() => void poll(), running ? VERIFY_POLL_RUNNING_MS : VERIFY_POLL_IDLE_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [client, snap.baseUrl, connected, support === 'unsupported', running, apply]);

  const send = async (label: string, fn: () => Promise<WineVerifyStatus>) => {
    setMsg(null);
    setCopyFallback(false);
    setPending(true);
    const n = ++seq.current;
    try {
      apply(n, await fn());
    } catch (err) {
      setMsg(`${label}失敗：${describeVerifyError(err instanceof Error ? err.message : String(err))}`);
    } finally {
      setPending(false);
    }
  };

  const view = connected ? verify : null;
  const gates = view?.gates ?? [];
  const numbered = gates.filter(isNumberedGate);
  const others = gates.filter(g => !isNumberedGate(g));
  const blockedFor = (list: WineVerifyGate[]) => verifyBlockedReason({ connected, support, status: snap.status, verify: view, gates: list, pending });
  const common = blockedFor([]);
  const allBlocked = blockedFor(numbered);
  const start = (list: WineVerifyGate[]) => void send('啟動', () => client.liveVerifyStart(list.map(g => g.id)));
  const markdown = view && !view.running && view.markdown ? safeText(view.markdown) : null;
  const copy = async () => {
    if (!markdown) return;
    const ok = await copyTextToClipboard(markdown);
    setCopyFallback(!ok);
    setMsg(ok ? '已複製 Markdown 報告。' : '無法寫入剪貼簿，請從下面的框手動複製。');
  };

  const row = (g: WineVerifyGate) => {
    const blocked = blockedFor([g]);
    return (
      <li key={g.id} data-testid={`live-verify-gate-${g.id}`} data-state={g.state ?? ''}>
        <button type="button" data-testid={`live-verify-start-${g.id}`} disabled={blocked !== null} title={blocked ?? ''} onClick={() => start([g])}>
          開始
        </button>
        {` ${safeText(g.label ?? g.id)}：`}
        <strong>{describeGate(g)}</strong>
        {g.sendsInput ? <span className="muted">　會操作角色</span> : null}
        {g.manualPart ? <div className="muted">{`無法全自動通過，仍需人工：${safeText(g.manualPart)}`}</div> : null}
        {g.reason ? <div data-testid={`live-verify-reason-${g.id}`}>{safeText(g.reason)}</div> : null}
        {blocked !== null && common === null ? <div className="muted">{blocked}</div> : null}
      </li>
    );
  };

  return (
    <div className="wine-live-verify" data-testid="live-verify">
      <strong>M5 九關一鍵驗收</strong>
      {connected && support === 'unsupported' ? (
        <div className="muted" data-testid="live-verify-hint">橋接尚未支援（請更新 fairyland）。</div>
      ) : (
        <>
          <div className="muted">按下開始就代表同意橋接在實機上執行該關卡；隨時可按「停止驗收」。</div>
          <div className="quest-rec-actions">
            <button type="button" className="item" data-testid="live-verify-all" disabled={allBlocked !== null || numbered.length === 0} onClick={() => start(numbered)}>
              依序全部跑
            </button>
            {/* 停止鈕不受 pending 影響：隨時要能停。 */}
            <button type="button" className="item" data-testid="live-verify-stop" disabled={!connected || support !== 'supported'} onClick={() => void send('停止', () => client.liveVerifyStop())}>
              停止驗收
            </button>
            {markdown ? <button type="button" className="item" data-testid="live-verify-copy" onClick={() => void copy()}>複製 Markdown 報告</button> : null}
          </div>
          {allBlocked !== null ? <div className="muted" data-testid="live-verify-hint">{allBlocked}</div> : null}
          {view?.demo ? <div className="muted">橋接是示範模式（非實機）。</div> : null}
          {view ? (
            <div data-testid="live-verify-summary">
              {view.running
                ? `進行中${view.stopRequested ? '（停止中）' : ''}`
                : view.overall ? `本輪結果：${describeOverall(view.overall)}` : '尚未執行'}
              {view.evidenceName ? `　證據包：${safeText(view.evidenceName)}` : ''}
              {view.reportError ? `　報告沒有寫成（${safeText(view.reportError)}）` : ''}
            </div>
          ) : null}
          <ol data-testid="live-verify-gates">{numbered.map(row)}</ol>
          {others.length > 0 ? (
            <details>
              <summary>前置階段</summary>
              <ul>{others.map(row)}</ul>
            </details>
          ) : null}
        </>
      )}
      {msg ? <div className="muted" data-testid="live-verify-msg">{msg}</div> : null}
      {copyFallback && markdown ? <textarea readOnly rows={8} data-testid="live-verify-markdown" value={markdown} /> : null}
    </div>
  );
}
