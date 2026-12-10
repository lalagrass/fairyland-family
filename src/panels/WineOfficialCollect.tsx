import React, { useEffect, useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { safeText } from '../wine/acceptance';
import {
  collectKindLabel,
  countRows,
  describeCollectError,
  describeCollectState,
  describeExpPerHour,
  pendingSessions,
  type WineCollectSession,
} from '../wine/officialCollect';

/** F33 (#135)：官方資料收集的開關、本次筆數與待審清單。舊橋接（`/status` 沒有 officialCollect）不呼叫任何新端點。 */
export function WineOfficialCollect({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [sessions, setSessions] = useState<WineCollectSession[] | null>(null);
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const oc = connected ? snap.status?.officialCollect ?? null : null;

  useEffect(() => {
    setSessions(null);
    setMsg(null);
  }, [client, snap.baseUrl, connected]);

  const run = async (fn: () => Promise<unknown>) => {
    setMsg(null);
    setPending(true);
    try {
      await fn();
    } catch (err) {
      setMsg(describeCollectError(err instanceof Error ? err.message : String(err)));
    } finally {
      setPending(false);
    }
  };
  const load = async () => setSessions(await client.officialCollectSessions());
  const review = (list: WineCollectSession[], approved: boolean) =>
    void run(async () => {
      try {
        for (const s of list) await client.officialCollectReview(s.session, approved);
      } finally {
        await load();
      }
      setMsg(approved ? '已記錄核准（只寫紀錄，沒有匯入任何資料）。' : '已記錄略過。');
    });

  let body: React.ReactNode;
  if (!connected) {
    body = <div className="muted" data-testid="official-collect-offline">尚未連上本機橋接。</div>;
  } else if (!oc) {
    body = <div className="muted" data-testid="official-collect-unsupported">橋接尚未支援（請更新 fairyland）。</div>;
  } else {
    const waiting = pendingSessions(sessions ?? []);
    const approvable = waiting.filter(s => !s.summary?.synthetic);
    const unavailable = Object.entries(oc.unavailable ?? {});
    body = (
      <>
        <label>
          <input type="checkbox" data-testid="official-collect-toggle" checked={oc.enabled === true} disabled={pending}
            onChange={e => {
              const enabled = e.currentTarget.checked;
              void run(async () => {
                await client.officialCollectSet(enabled);
                if (sessions) await load();
              });
            }} />
          {' 偵測到登入後自動收集（唯讀）'}
        </label>
        <div data-testid="official-collect-state">
          {`狀態：${describeCollectState(oc.state)}`}
          {oc.session ? `　本次：${safeText(oc.session)}` : ''}
          {oc.synthetic ? '　示範資料' : ''}
        </div>
        {oc.error ? <div className="err">{`最近一次取樣失敗：${safeText(oc.error)}`}</div> : null}
        <ul data-testid="official-collect-counts">{countRows(oc.counts).map(line => <li key={line}>{line}</li>)}</ul>
        {unavailable.length > 0 ? (
          <details data-testid="official-collect-unavailable">
            <summary>{`沒有收集 ${unavailable.length} 項`}</summary>
            <ul>{unavailable.map(([k, why]) => <li key={k}>{`${collectKindLabel(k)}：${safeText(why)}`}</li>)}</ul>
          </details>
        ) : null}
        <div className="quest-rec-actions">
          <button type="button" className="item" data-testid="official-collect-review" disabled={pending} onClick={() => void run(load)}>
            {sessions ? '重新整理待審清單' : '看待審清單'}
          </button>
          {waiting.length > 1 ? (
            <>
              <button type="button" className="item" data-testid="official-collect-approve-all" disabled={pending || approvable.length === 0} onClick={() => review(approvable, true)}>
                {`全部核准（${approvable.length}）`}
              </button>
              <button type="button" className="item" data-testid="official-collect-skip-all" disabled={pending} onClick={() => review(waiting, false)}>
                {`全部略過（${waiting.length}）`}
              </button>
            </>
          ) : null}
        </div>
        {sessions ? (
          <div data-testid="official-collect-sessions">
            <div className="muted">{sessions.length === 0 ? '還沒有任何收集紀錄。' : `待審 ${waiting.length} 場。核准只是記錄你的決定，不會匯入資料。`}</div>
            <ul>
              {sessions.map(s => {
                const sum = s.summary;
                return (
                  <li key={s.session} data-testid={`official-collect-session-${s.session}`}>
                    <strong>{safeText(s.session)}</strong>
                    {`　${s.active ? '收集中' : s.approval ? (s.approval.approved ? '已核准' : '已略過') : sum ? '待審' : '沒有摘要'}`}
                    {sum ? (
                      <>
                        <div>{countRows(sum.counts).join('、')}</div>
                        <div>{`${describeExpPerHour(sum)}　與現有資料衝突 ${sum.conflicts?.length ?? 0} 項`}</div>
                        {sum.conflictCheck ? <div className="muted">{safeText(sum.conflictCheck)}</div> : null}
                        {sum.synthetic ? <div className="muted">示範資料不能核准。</div> : null}
                      </>
                    ) : null}
                    {sum && !s.active ? (
                      <div>
                        <button type="button" data-testid={`official-collect-approve-${s.session}`} disabled={pending || sum.synthetic === true || s.approval?.approved === true} onClick={() => review([s], true)}>核准</button>
                        <button type="button" data-testid={`official-collect-skip-${s.session}`} disabled={pending || s.approval?.approved === false} onClick={() => review([s], false)}>略過</button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <div className="wine-official-collect" data-testid="official-collect">
      <strong>官方資料收集</strong>
      {body}
      {msg ? <div className="muted" data-testid="official-collect-msg">{msg}</div> : null}
    </div>
  );
}
