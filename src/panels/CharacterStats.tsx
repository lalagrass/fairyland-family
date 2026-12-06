import React from 'react';
import type { SnapshotCharacter } from '../protocol/types';

export interface StatRow {
  label: string;
  value: React.ReactNode;
  testid?: string;
  data?: Record<`data-${string}`, string>;
}

/** 角色數值只列這一張表。只顯示宿主快照已有的欄位，沒有的欄位不補數字。 */
export function CharacterStats(props: { character: SnapshotCharacter; rows: StatRow[]; devMode?: boolean }) {
  const c = props.character;
  const rows: StatRow[] = [
    { label: '等級', testid: 'level', value: c.level === null ? '—' : String(c.level) },
    { label: 'HP', value: `${c.hp ?? '—'}/${c.maxHp ?? '—'}` },
    { label: 'MP', value: `${c.mp ?? '—'}/${c.maxMp ?? '—'}` },
    ...props.rows,
    // 快照沒有的欄位只在開發者模式列出。
    ...(props.devMode ? [
      { label: '屬性', value: '快照沒有這欄' },
      { label: '經驗', value: '快照沒有這欄' },
      { label: '裝備', value: '快照沒有裝備欄' },
    ] : []),
  ];
  return (
    <table className="fm7-stats" data-testid="character-stats">
      <tbody>
        {rows.map(row => (
          <tr key={row.label} data-testid={row.testid} {...row.data}>
            <th>{`${row.label} `}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
