import React from 'react';
import { Badge } from '@radix-ui/themes';
import type { OverviewColumn } from '../shell/attention';

export interface OverviewEntry {
  key: string;
  name: string;
  source: 'game' | 'official';
  column: OverviewColumn;
  attention: boolean;
  doing: string;
  open: () => void;
}

const COLUMNS: ReadonlyArray<{ id: OverviewColumn; label: string }> = [
  { id: 'running', label: '執行中' },
  { id: 'waiting', label: '等待中' },
  { id: 'idle', label: '閒置或需要處理' },
];

/** 家族總覽三欄。只排列名冊已經算好的狀態。 */
export function FamilyOverview({ entries }: { entries: readonly OverviewEntry[] }) {
  return (
    <div className="overview-columns" data-testid="family-overview">
      {COLUMNS.map(col => {
        const rows = entries.filter(e => e.column === col.id).sort((a, b) => Number(b.attention) - Number(a.attention));
        return (
          <section key={col.id} data-testid={`overview-column-${col.id}`}>
            <h2>{`${col.label}（${rows.length}）`}</h2>
            {rows.length === 0 && <div className="muted">（無）</div>}
            {rows.map(e => (
              <button type="button" key={e.key} className="item overview-item" data-testid="overview-item" data-key={e.key} onClick={e.open}>
                <span className="overview-item-head">
                  <b>{e.name}</b>
                  <Badge size="1" color="blue">{e.source === 'game' ? '遊戲' : '官方'}</Badge>
                  {e.attention && <Badge size="1" color="amber">需要處理</Badge>}
                </span>
                <span className="muted">{e.doing}</span>
              </button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
