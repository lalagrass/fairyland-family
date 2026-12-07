import React, { useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { describeQuestRunError, questRunRequest, type WineQuestRunPlan } from '../wine/questRun';

/** 官方版一鍵解任務（fairyland#307）：先列清單（不送輸入），按「一鍵解任務」才動作。 */
export function WineQuestRun({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [level, setLevel] = useState('');
  const [reputation, setReputation] = useState('');
  const [human, setHuman] = useState(false);
  const [preview, setPreview] = useState<WineQuestRunPlan | null>(null);
  const qr = connected ? snap.status?.questRun ?? null : null;

  const run = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    setPending(true);
    try {
      await fn();
    } catch (err) {
      setMsg(describeQuestRunError(err instanceof Error ? err.message : String(err)));
    } finally {
      setPending(false);
    }
  };

  let body: React.ReactNode;
  if (!connected) {
    body = <div className="muted" data-testid="quest-run-offline">尚未連上本機橋接。</div>;
  } else if (!qr) {
    body = <div className="muted" data-testid="quest-run-unsupported">一鍵解任務：橋接尚未支援（請更新 fairyland）。</div>;
  } else {
    const running = qr.running === true;
    const plan = running ? qr.plan ?? null : preview ?? qr.plan ?? null;
    const current = qr.current;
    body = (
      <>
        <div className="quest-rec-actions">
          <label>等級 <input data-testid="quest-run-level" inputMode="numeric" size={4} value={level} onChange={e => { setLevel(e.currentTarget.value); setPreview(null); }} /></label>
          <label>聲望 <input data-testid="quest-run-reputation" inputMode="numeric" size={6} value={reputation} onChange={e => { setReputation(e.currentTarget.value); setPreview(null); }} /></label>
          <label><input type="checkbox" data-testid="quest-run-human" checked={human} onChange={e => { setHuman(e.currentTarget.checked); setPreview(null); }} /> 人類角色</label>
        </div>
        <div className="quest-rec-actions">
          <button type="button" className="item" data-testid="quest-run-preview" disabled={pending || running}
            onClick={() => void run(async () => setPreview(await client.questRunStart(questRunRequest(true, level, reputation, human))))}>只列清單</button>
          <button type="button" className="item" data-testid="quest-run-start" disabled={pending || running}
            onClick={() => void run(async () => { setPreview(null); await client.questRunStart(questRunRequest(false, level, reputation, human)); })}>一鍵解任務</button>
          <button type="button" className="item" data-testid="quest-run-stop" disabled={pending || !running}
            onClick={() => void run(() => client.questRunStop())}>停止解任務</button>
        </div>
        <div data-testid="quest-run-status">
          <div>{`狀態：${running ? '執行中' : '未執行'}　對話走完 ${qr.walked?.length ?? 0} 件`}</div>
          {current ? <div>{`${current.title ?? ''}（${current.talk ?? '?'}/${current.talks ?? '?'}）：${current.npcName ?? ''}　${current.description ?? ''}`}</div> : null}
          {qr.stopReason ? <div className="err">{`停在這一步：${qr.stopReason}`}</div> : null}
        </div>
        {plan ? (
          <div data-testid="quest-run-plan">
            <div>{`會依序跑 ${plan.order?.length ?? 0} 件`}</div>
            <ol>{(plan.order ?? []).map(q => <li key={q.questId}>{`${q.title}：${(q.talks ?? []).map(t => t.npcName).join(' → ')}`}</li>)}</ol>
            <details>
              <summary>{`不跑 ${plan.blocked?.length ?? 0} 件`}</summary>
              <ul>{(plan.blocked ?? []).map(q => <li key={q.questId}>{`${q.title}：${q.reason}`}</li>)}</ul>
            </details>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="quest-rec" data-testid="quest-run">
      <strong>官方版一鍵解任務（舊實驗面板，逐步由 F29 接手）</strong>
      <div className="muted">
        完成對話框與選項座標校準後，可直接由「任務鏈（F29）」透過統一協定推進對話／選項任務；此舊面板保留相容，實機驗收後退役。
      </div>
      {body}
      {msg ? <div className="muted" data-testid="quest-run-msg">{msg}</div> : null}
    </div>
  );
}
