import React from 'react';
import type { WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { levelingDashboardModel } from '../wine/levelingDashboard';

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
          {model.zoneTable.state === 'unavailable'
            ? <div className="muted" data-testid="leveling-zones-unavailable">{model.zoneTable.text}</div>
            : (
              <>
                {model.zoneTable.rule && <div className="muted" data-testid="leveling-zones-rule">{model.zoneTable.rule}</div>}
                <table data-testid="leveling-zones-table">
                  <thead><tr><th>角色等級</th><th>練功區</th><th>怪物等級</th></tr></thead>
                  <tbody>
                    {model.zoneTable.rows.map(r => (
                      <tr key={r.key}><td>{r.levels}</td><td>{r.fallback ? `${r.zone}（宿主標為退路）` : r.zone}</td><td>{r.mobLevels}</td></tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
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
