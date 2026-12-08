'use client';

import type { Change } from '@mirai/site-schema';
import { useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { apiFetch } from '@/lib/api-client';
import type { RevisionMeta } from '../studio-types';

/** 版の履歴：だれが・いつ・何を変えたか。差分、その変更の取り消し、その版への復元 */
export function History(props: {
  base: string;
  revisions: RevisionMeta[];
  headId: string;
  readOnly: boolean;
  onUndo: (r: RevisionMeta) => void;
  onRestore: (r: RevisionMeta) => void;
}) {
  const t = useT();
  const f = useFormat();
  const labels = useLabels();
  const [detail, setDetail] = useState<{ id: string; changes: Change[] } | null>(null);
  return (
    <ol
      className="adm-list studio__history vx-history"
      aria-label={t('studio.history.list')}
      reversed
    >
      {props.revisions.map((r) => (
        <li key={r.id} data-source={r.source}>
          <div className="adm-row" style={{ justifyContent: 'space-between' }}>
            <strong>{t('studio.history.version', { number: r.number })}</strong>
            <span className="adm-badge">{t(`studio.history.source.${r.source}`)}</span>
          </div>
          <div className="vx-history__summary">{r.summary}</div>
          <div className="adm-muted">
            <time dateTime={r.createdAt}>{f.dateTime(r.createdAt)}</time>
          </div>
          {r.undone && (
            <span className="adm-badge adm-badge--warn">{t('studio.history.undone')}</span>
          )}
          <div className="adm-row" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="adm-btn adm-btn--small"
              onClick={async () => {
                if (detail?.id === r.id) return setDetail(null);
                const d = await apiFetch<{ changes: Change[] }>(`${props.base}/revisions/${r.id}`);
                setDetail({ id: r.id, changes: d.changes });
              }}
            >
              {t('studio.history.diff')}
            </button>
            {!props.readOnly && r.undoable && !r.undone && (
              <button
                type="button"
                className="adm-btn adm-btn--small"
                onClick={() => props.onUndo(r)}
              >
                {t('studio.history.undoThis')}
              </button>
            )}
            {!props.readOnly && r.id !== props.headId && (
              <button
                type="button"
                className="adm-btn adm-btn--small"
                onClick={() =>
                  confirm(t('studio.history.restoreConfirm', { number: r.number })) &&
                  props.onRestore(r)
                }
              >
                {t('studio.history.restore')}
              </button>
            )}
          </div>
          {detail?.id === r.id && (
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {detail.changes.length === 0 ? (
                <li className="adm-muted">{t('studio.history.noDiff')}</li>
              ) : (
                detail.changes.map((c, i) => <li key={i}>{labels.change(c)}</li>)
              )}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
