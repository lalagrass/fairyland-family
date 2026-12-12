import React, { useEffect, useState } from 'react';
import type { WineBridgeClient, WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { safeText } from '../wine/acceptance';
import {
  collectKindLabel,
  countRows,
  describeCollectState,
  describeExpPerHour,
  type WineCollectSession,
} from '../wine/officialCollect';

const SESSIONS_POLL_MS = 15000;

/**
 * F33 (#135)／F34 (#138)：官方資料收集的唯讀進度（狀態、本次筆數、各場摘要）。
 * 沒有開關、沒有核准鈕：收集在登入後自動開始，匯入由 fairyland 自動開 PR。舊橋接（`/status` 沒有 officialCollect）不呼叫任何新端點。
 */
export function WineOfficialCollect({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [sessions, setSessions] = useState<WineCollectSession[] | null>(null);
  const oc = connected ? snap.status?.officialCollect ?? null : null;
  const supported = oc !== null;

  useEffect(() => {
    setSessions(null);
  }, [client, snap.baseUrl, connected]);

  useEffect(() => {
    if (!supported) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const list = await client.officialCollectSessions();
        if (alive) setSessions(list);
      } catch {
        // 讀不到就維持上一份，下一輪再試
      }
      if (alive) timer = setTimeout(() => void poll(), SESSIONS_POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [client, snap.baseUrl, supported]);

  let body: React.ReactNode;
  if (!connected) {
    body = <div className="muted" data-testid="official-collect-offline">尚未連上本機橋接。</div>;
  } else if (!oc) {
    body = <div className="muted" data-testid="official-collect-unsupported">橋接尚未支援（請更新 fairyland）。</div>;
  } else {
    const unavailable = Object.entries(oc.unavailable ?? {});
    body = (
      <>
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
        {sessions ? (
          <div data-testid="official-collect-sessions">
            <div className="muted">{sessions.length === 0 ? '還沒有任何收集紀錄。' : '各場收集結果（匯入由 fairyland 自動開 PR，不用在這裡核准）。'}</div>
            <ul>
              {sessions.map(s => {
                const sum = s.summary;
                return (
                  <li key={s.session} data-testid={`official-collect-session-${s.session}`}>
                    <strong>{safeText(s.session)}</strong>
                    {`　${s.active ? '收集中' : sum ? '已結束' : '沒有摘要'}`}
                    {sum ? (
                      <>
                        <div>{countRows(sum.counts).join('、')}</div>
                        <div>{`${describeExpPerHour(sum)}　與現有資料衝突 ${sum.conflicts?.length ?? 0} 項`}</div>
                        {sum.synthetic ? <div className="muted">示範資料。</div> : null}
                      </>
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
    </div>
  );
}
