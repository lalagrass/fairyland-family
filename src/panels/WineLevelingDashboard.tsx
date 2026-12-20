import React from 'react';
import type { WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { UNAVAILABLE_TEXT, levelingDashboardModel } from '../wine/levelingDashboard';

/**
 * F37 (#143)：練級儀表板。唯讀：沒有任何按鈕，也不送任何請求；數字只顯示橋接 `/status.leveling`／`hospitalTrip` 回的值。
 * 開關與讓手仍在既有的 autopilot 與停止鈕。
 */
export function WineLevelingDashboard({ snap, connected }: { snap: WineBridgeSnapshot; connected: boolean }) {
  const st = connected ? (snap.status as unknown as Record<string, unknown> | null) : null;
  const model = st ? levelingDashboardModel({
    leveling: st.leveling, hospitalTrip: st.hospitalTrip, nav: snap.status?.nav ?? null, patrolAnchor: st.patrolAnchor,
  }) : null;

  let body: React.ReactNode;
  if (!connected || !model) {
    body = <div className="muted" data-testid="leveling-offline">尚未連上本機橋接。</div>;
  } else if (!model.supported) {
    body = <div className="muted" data-testid="leveling-unsupported">橋接尚未提供練級統計（請更新 fairyland）。</div>;
  } else {
    body = (
      <>
        {!model.started && <div className="muted" data-testid="leveling-not-started">這次登入宿主還沒有開始練級統計。</div>}
        <dl className="leveling-rows" data-testid="leveling-rows">
          {model.rows.map(r => (
            <React.Fragment key={r.key}>
              <dt>{r.label}</dt>
              <dd data-testid={`leveling-${r.key}`}>{r.value}</dd>
            </React.Fragment>
          ))}
        </dl>
        {model.started && (
          <div data-testid="leveling-stops">
            <strong>停手原因（本次登入累計）</strong>
            {model.stops.length === 0
              ? <div className="muted">沒有</div>
              : <ul>{model.stops.map(s => <li key={s.code} data-testid={`leveling-stop-${s.code}`}>{`${s.text} ×${s.count}`}</li>)}</ul>}
          </div>
        )}
        <div data-testid="leveling-zones">
          <strong>等級帶練功區</strong>
          <div className="muted">{`${UNAVAILABLE_TEXT}：宿主的 /status 尚未提供練功區巡檢結果，這裡不自己補數值。`}</div>
        </div>
      </>
    );
  }

  return (
    <div className="quest-rec leveling-dashboard" data-testid="leveling-dashboard">
      <strong>練級儀表板（唯讀）</strong>
      <div className="muted">數字都由 fairyland 宿主回報；宿主回報無法取得就顯示「無法取得」，這裡不估算。開關與停止在原本的位置。</div>
      {body}
    </div>
  );
}
