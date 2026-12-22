'use client';

import type { Change } from '@mirai/site-schema';
import { useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import { useLabels } from '@/i18n/labels';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { RevisionMeta } from '../../studio-types';
import { useDoc, useStudio } from '../context';
import { MenuButton, type MenuItem } from '../popover';
import { Icon } from '@/components/Icon';

/** Every saved revision: who changed what and when. Any of them can be taken back or returned to. */
export function HistoryPanel() {
  const t = useT();
  const { state } = useDoc();
  if (!state.revisions.length)
    return (
      <ol className="vx-history" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="vx-history__wait" />
        ))}
      </ol>
    );
  return (
    <ol className="vx-history" aria-label={t('studio.history.list')} reversed>
      {state.revisions.map((r) => (
        <Revision key={r.id} revision={r} current={r.id === state.head.id} />
      ))}
    </ol>
  );
}

function Revision({ revision: r, current }: { revision: RevisionMeta; current: boolean }) {
  const t = useT();
  const f = useFormat();
  const labels = useLabels();
  const s = useStudio();
  const [changes, setChanges] = useState<Change[] | 'loading' | null>(null);
  const open = async () => {
    if (changes) return setChanges(null);
    setChanges('loading');
    try {
      const d = await apiFetch<{ changes: Change[] }>(`${s.api}/revisions/${r.id}`);
      setChanges(d.changes);
    } catch (e) {
      setChanges(null);
      s.say({
        tone: 'error',
        text: e instanceof ApiError ? e.message : t('common.unexpectedError'),
      });
    }
  };
  const items: MenuItem[] = [
    ...(r.undoable && !r.undone
      ? [{ label: t('studio.history.undoThis'), run: () => void s.store.undoRevision(r) }]
      : []),
    ...(current
      ? []
      : [{ label: t('studio.history.restore'), run: () => void s.store.restoreRevision(r) }]),
  ];
  return (
    <li
      data-source={r.source}
      data-current={current || undefined}
      data-undone={r.undone || undefined}
    >
      <div className="vx-history__row">
        <button
          type="button"
          className="vx-history__open"
          aria-expanded={!!changes}
          onClick={() => void open()}
        >
          <span className="vx-history__what">
            {r.summary || t(`studio.history.source.${r.source}`)}
          </span>
          <span className="vx-history__meta">
            <span>{t('studio.history.version', { number: r.number })}</span>
            <time dateTime={r.createdAt} title={f.dateTime(r.createdAt)}>
              {f.relative(r.createdAt)}
            </time>
            {r.source !== 'manual' && <span>{t(`studio.history.source.${r.source}`)}</span>}
            {r.undone && <span>{t('studio.history.undone')}</span>}
          </span>
        </button>
        {s.canEdit && items.length > 0 && (
          <MenuButton
            label={t('panels.history.menu', { number: r.number })}
            title={t('common.more')}
            items={items}
            className="vx-iconbtn vx-iconbtn--s"
          >
            <Icon name="more" size={14} />
          </MenuButton>
        )}
      </div>
      {Array.isArray(changes) && (
        <ul className="vx-changes" aria-label={t('panels.history.changes', { number: r.number })}>
          {changes.length === 0 ? (
            <li>{t('studio.history.noDiff')}</li>
          ) : (
            changes.map((c, i) => <li key={i}>{labels.change(c)}</li>)
          )}
        </ul>
      )}
    </li>
  );
}
