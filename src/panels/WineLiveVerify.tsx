import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { safeText } from '../wine/acceptance';
import {
  AUTOPILOT_MODES,
  describeAutopilotMode,
  describeQueueState,
  gatesToRerun,
  gatesWaitingFix,
  isAutopilotMode,
  type AutopilotMode,
  type WineAutopilotStatus,
} from '../wine/autopilot';
import {
  VERIFY_POLL_IDLE_MS,
  VERIFY_POLL_RUNNING_MS,
  describeGate,
  describeOverall,
  describeVerifyError,
  isNumberedGate,
  type BridgeSupport,
  type WineVerifyGate,
  type WineVerifyStatus,
} from '../wine/liveVerify';

/**
 * F33 (#135)／F34 (#138)：登入後自動驗收的唯讀進度。關卡、順序、判定與重跑全在 fairyland（fl-autopilot），
 * 這裡只顯示橋接回報的狀態；沒有開始鈕。只留「停止」（隨時中止）與 autopilot 的開啟／暫停／關閉開關。
 */
export function WineLiveVerify({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [verify, setVerify] = useState<WineVerifyStatus | null>(null);
  const [support, setSupport] = useState<BridgeSupport>('unknown');
  const [autopilot, setAutopilot] = useState<WineAutopilotStatus | null>(null);
  const [autopilotSupported, setAutopilotSupported] = useState(true);
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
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
    setAutopilot(null);
    setAutopilotSupported(true);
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

  // autopilot：舊橋接沒有 `/autopilot`（404）就只問一次，之後不再呼叫。
  useEffect(() => {
    if (!connected || !autopilotSupported) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await client.autopilotStatus();
        if (alive) setAutopilot(next);
      } catch (err) {
        if (alive && err instanceof Error && err.message === 'not found') {
          setAutopilotSupported(false);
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
  }, [client, snap.baseUrl, connected, autopilotSupported, running]);

  const stop = async () => {
    setMsg(null);
    setPending(true);
    const n = ++seq.current;
    try {
      apply(n, await client.liveVerifyStop());
    } catch (err) {
      setMsg(`停止失敗：${describeVerifyError(err instanceof Error ? err.message : String(err))}`);
    } finally {
      setPending(false);
    }
  };
  const setMode = async (mode: AutopilotMode) => {
    setMsg(null);
    try {
      setAutopilot(await client.autopilotSet(mode));
    } catch (err) {
      setMsg(`切換失敗：${safeText(err instanceof Error ? err.message : String(err))}`);
    }
  };

  const view = connected ? verify : null;
  const gates = view?.gates ?? [];
  const numbered = gates.filter(isNumberedGate);
  const others = gates.filter(g => !isNumberedGate(g));
  const currentGate = view?.current ? gates.find(g => g.id === view.current) : undefined;
  const ap = connected && autopilotSupported ? autopilot : null;
  const rerun = gatesToRerun(ap?.gates);
  const waitingFix = gatesWaitingFix(ap?.gates);
  const labelOf = (id: string) => safeText(gates.find(g => g.id === id)?.label ?? id);

  const row = (g: WineVerifyGate) => (
    <li key={g.id} data-testid={`live-verify-gate-${g.id}`} data-state={g.state ?? ''}>
      {`${safeText(g.label ?? g.id)}：`}
      <strong>{describeGate(g)}</strong>
      {g.manualPart ? <div className="muted">{`無法全自動通過，仍需人工：${safeText(g.manualPart)}`}</div> : null}
      {g.reason ? <div data-testid={`live-verify-reason-${g.id}`}>{safeText(g.reason)}</div> : null}
    </li>
  );

  return (
    <div className="wine-live-verify" data-testid="live-verify">
      <strong>實機驗收進度</strong>
      {connected && support === 'unsupported' ? (
        <div className="muted" data-testid="live-verify-hint">橋接尚未支援（請更新 fairyland）。</div>
      ) : (
        <>
          <div className="muted">登入官方版後由 fairyland 自動驗收，這裡只看進度；要中止請按「停止」。</div>
          {ap ? (
            <div data-testid="autopilot-summary">
              {`自動驗收：${describeAutopilotMode(ap.mode)}　${ap.agentAlive ? `狀態：${safeText(ap.detail ?? ap.state ?? '—')}` : '沒有在執行（下次從啟動器開遊戲時會帶起來）'}`}
              <div className="quest-rec-actions" role="group" aria-label="自動驗收開關">
                {AUTOPILOT_MODES.map(m => (
                  <button key={m} type="button" className="item" data-testid={`autopilot-mode-${m}`} aria-pressed={isAutopilotMode(ap.mode) && ap.mode === m}
                    disabled={!connected} onClick={() => void setMode(m)}>
                    {describeAutopilotMode(m)}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <div className="quest-rec-actions">
            {/* 唯一的操作鈕，不受 pending 影響：隨時要能停。 */}
            <button type="button" className="item" data-testid="live-verify-stop" disabled={!connected || support !== 'supported'} aria-busy={pending} onClick={() => void stop()}>
              停止
            </button>
          </div>
          {view?.demo ? <div className="muted">橋接是示範模式（非實機）。</div> : null}
          {view ? (
            <div data-testid="live-verify-summary">
              {view.running
                ? `進行中${view.stopRequested ? '（停止中）' : ''}`
                : view.overall ? `本輪結果：${describeOverall(view.overall)}` : '尚未執行'}
              {view.running && view.current ? `　目前關卡：${safeText(currentGate?.label ?? view.current)}` : ''}
              {view.evidenceName ? `　證據包：${safeText(view.evidenceName)}` : ''}
              {view.reportError ? `　報告沒有寫成（${safeText(view.reportError)}）` : ''}
            </div>
          ) : null}
          {ap && Object.keys(ap.gates ?? {}).length > 0 ? (
            <div data-testid="autopilot-queue">
              <div data-testid="autopilot-rerun">
                {rerun.length > 0 ? `下次登入會重跑：${rerun.map(labelOf).join('、')}` : '下次登入沒有要重跑的關。'}
              </div>
              {waitingFix.length > 0 ? (
                <div className="muted" data-testid="autopilot-waiting-fix">{`等修正後才會重排：${waitingFix.map(labelOf).join('、')}`}</div>
              ) : null}
              <ul>{Object.entries(ap.gates ?? {}).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })).map(([id, st]) => (
                <li key={id} data-testid={`autopilot-gate-${id}`}>{`${labelOf(id)}：${describeQueueState(st)}`}</li>
              ))}</ul>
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
    </div>
  );
}
