'use client';

import { useId, type CSSProperties, type ReactNode } from 'react';
import { useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import type { DataState } from './types';

const STATE: Record<DataState | 'simulated', { label: MessageKey; look: string }> = {
  measured: { label: 'extend.insights.state.measured', look: ' adm-badge--ok' },
  no_data: { label: 'extend.insights.state.no_data', look: '' },
  not_connected: { label: 'extend.insights.state.not_connected', look: '' },
  simulated: { label: 'extend.insights.state.simulated', look: ' adm-badge--warn' },
};

/** What one source of data says, whether it says anything yet, and which source it is */
export function Part({
  title,
  state,
  source,
  action,
  testId,
  children,
}: {
  title: string;
  state: DataState | 'simulated';
  source: ReactNode;
  action?: ReactNode;
  testId: string;
  children: ReactNode;
}) {
  const t = useT();
  const id = useId();
  return (
    <section className="adm-part" aria-labelledby={id} data-testid={testId}>
      <div className="adm-part__head">
        <h2 className="adm-h2" id={id}>
          {title}
        </h2>
        <span className={`adm-badge${STATE[state].look}`} data-state={state}>
          {t(STATE[state].label)}
        </span>
        {action}
      </div>
      <div className="adm-meta insights__source">{source}</div>
      {children}
    </section>
  );
}

export function Figures({
  items,
}: {
  items: { label: string; value: ReactNode; note?: ReactNode; testId?: string }[];
}) {
  return (
    <dl className="insights__figures">
      {items.map((x) => (
        <div key={x.label}>
          <dt>{x.label}</dt>
          <dd data-testid={x.testId}>{x.value}</dd>
          {x.note && <dd className="adm-sub">{x.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** Names with their numbers, the largest first. The line under a row is as long as its share of the whole */
export function Ranking({
  title,
  columns,
  rows,
  testId,
}: {
  title: string;
  columns: string[];
  rows: { key: string; name: ReactNode; share: number; values: string[] }[];
  testId?: string;
}) {
  return (
    <table className="adm-table insights__ranking" aria-label={title} data-testid={testId}>
      <thead>
        <tr>
          <th scope="col">{title}</th>
          {columns.map((c) => (
            <th key={c} scope="col" className="adm-num">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            <td style={{ '--share': `${Math.min(r.share, 1) * 100}%` } as CSSProperties}>
              {r.name}
            </td>
            {r.values.map((v, i) => (
              <td key={columns[i]} className="adm-num">
                {v}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
