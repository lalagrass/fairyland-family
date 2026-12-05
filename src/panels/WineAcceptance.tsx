import React, { useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import {
  ACCEPTANCE_CONFIRM_LINES,
  ACCEPTANCE_DONE_LINE,
  acceptanceBlockedReason,
  acceptanceRunning,
  describeAcceptanceResult,
  describeStepState,
  safeText,
} from '../wine/acceptance';
import { toxicityPlanLines } from '../wine/toxicity';
import { WineToxicitySettings } from './WineToxicitySettings';

/** F23：實機一鍵驗收。逐步顯示前置檢查、找位址、10 場戰鬥的結果與中文原因；只顯示，不放任何位址或數值。停止沿用既有 /stop。 */
export function WineAcceptance({
  client,
  snap,
  connected,
  running,
  initialConfirming = false,
}: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
  running: boolean;
  initialConfirming?: boolean;
}) {
  const [confirming, setConfirming] = useState(initialConfirming);
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [savingToxicity, setSavingToxicity] = useState(false);
  const st = snap.status;
  const acc = st?.acceptance ?? null;
  const active = acceptanceRunning(acc);
  const blocked = acceptanceBlockedReason(st, connected, running, pending);
  const steps = Array.isArray(acc?.steps) ? acc.steps : [];
  const finished = Boolean(acc) && !active && acc?.state !== 'idle' && steps.length > 0;

  const start = async () => {
    setMsg(null);
    setPending(true);
    try {
      await client.acceptanceStart();
      setConfirming(false);
    } catch (err) {
      setMsg(`啟動失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPending(false);
    }
  };
  const stop = async () => {
    setMsg(null);
    setPending(true);
    try {
      await client.stop();
    } catch (err) {
      setMsg(`停止失敗：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="wine-acceptance" data-testid="wine-acceptance">
      <div>
        <strong>實機驗收</strong>
        {' '}
        <button type="button" data-testid="wine-acceptance-open" disabled={blocked !== null || confirming} onClick={() => setConfirming(true)}>
          實機驗收
        </button>
        {active ? (
          <button type="button" data-testid="wine-acceptance-stop" disabled={!connected || pending} onClick={() => void stop()}>
            停止
          </button>
        ) : null}
      </div>
      {blocked !== null ? <div className="muted" data-testid="wine-acceptance-hint">{blocked}</div> : null}
      <WineToxicitySettings client={client} status={connected ? st : null} disabled={active || pending} onSaving={setSavingToxicity} />
      {confirming && !active ? (
        <div data-testid="wine-acceptance-confirm">
          {ACCEPTANCE_CONFIRM_LINES.map(line => <div key={line}>{line}</div>)}
          {toxicityPlanLines(st?.config).map(line => <div key={line} data-testid="wine-acceptance-toxicity-plan">{line}</div>)}
          <button type="button" data-testid="wine-acceptance-go" disabled={blocked !== null || pending || savingToxicity} onClick={() => void start()}>
            開始驗收
          </button>
          <button type="button" data-testid="wine-acceptance-cancel" disabled={pending} onClick={() => setConfirming(false)}>
            取消
          </button>
        </div>
      ) : null}
      {acc && steps.length > 0 ? (
        <div data-testid="wine-acceptance-progress" data-state={acc.state ?? ''}>
          <div data-testid="wine-acceptance-result">{describeAcceptanceResult(acc.state)}</div>
          <ol className="wine-acceptance-steps">
            {steps.map((s, i) => (
              <li key={s.id ?? i} data-testid={`wine-acceptance-step-${s.id ?? i}`} data-state={s.state ?? ''}>
                <span>{`${s.label ?? (s.id === 'toxicity' ? '藥性觀測' : s.id) ?? `步驟 ${i + 1}`}：${describeStepState(s.state)}`}</span>
                {s.state === 'running' && s.progress?.text ? <span className="muted">{`　${safeText(s.progress.text)}`}</span> : null}
                {s.reason ? <div className="muted" data-testid={`wine-acceptance-reason-${s.id ?? i}`}>{safeText(s.reason)}</div> : null}
              </li>
            ))}
          </ol>
          {acc.toxicity ? (
            <div className="muted" data-testid="wine-acceptance-toxicity">
              {`藥性觀測：${safeText(acc.toxicity.plan)}；已使用 ${acc.toxicity.used ?? 0} 個`}
            </div>
          ) : null}
        </div>
      ) : null}
      {finished && acc?.evidenceName ? (
        <div data-testid="wine-acceptance-done">
          <div data-testid="wine-acceptance-evidence">{`證據包資料夾：${safeText(acc.evidenceName)}`}</div>
          <div>{ACCEPTANCE_DONE_LINE}</div>
        </div>
      ) : null}
      {msg && <div className="muted" data-testid="wine-acceptance-msg">{msg}</div>}
    </div>
  );
}
