'use client';

import { useState } from 'react';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { num, useVersionNames, useWhen, type Acts } from './parts';
import type { Publication, ReviewSummary } from './types';

/** Going back to an earlier version needs the approval of somebody else, too */
export function RestoreApproval({
  acts,
  base,
  restore: { pending, approved, approvedOutdated },
  publications,
  waiting,
  meId,
  canPublish,
  canApprove,
  onGoBack,
  reload,
}: {
  acts: Acts;
  base: string;
  restore: ReviewSummary['restore'];
  publications: Publication[];
  waiting: boolean;
  meId: string;
  canPublish: boolean;
  canApprove: boolean;
  onGoBack: (p: Publication) => void;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const when = useWhen();
  const { publishedAt, liveThen } = useVersionNames(publications);
  const [note, setNote] = useState('');
  const mine = pending?.requestedBy === meId;
  const target = publications.find((p) => p.id === approved?.targetPublicationId);

  const send = (path: string, body: unknown, done: string) =>
    acts.act('history', async () => {
      try {
        await apiFetch(`${base}/reviews/${pending!.id}/${path}`, { method: 'POST', body });
        setNote('');
      } finally {
        await reload();
      }
      return done;
    });

  return (
    <div className="publish-restore" data-testid="restore-review">
      <h3 className="publish-restore__title">{t('publish.restoreReview.title')}</h3>
      {pending && (
        <>
          <p data-testid="restore-review-pending">
            {t('publish.restoreReview.pending', {
              target: num(pending.targetPublicationNumber),
              published: publishedAt(pending.targetPublicationId),
              live: liveThen(pending),
            })}
          </p>
          <p className="adm-muted">
            {t('publish.review.requested', {
              name: pending.requestedByName,
              when: when(pending.createdAt),
            })}
          </p>
          {pending.requestNote && (
            <p>{t('publish.review.requestNote', { note: pending.requestNote })}</p>
          )}
          {canApprove && mine && (
            <p className="adm-muted">{t('publish.restoreReview.selfRequested')}</p>
          )}
          {canApprove && !mine && (
            <label className="adm-field">
              <span>{t('publish.review.decisionLabel')}</span>
              <textarea
                rows={2}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          )}
          {(canApprove || mine) && (
            <div className="adm-actions">
              {canApprove && !mine && (
                <>
                  <button
                    type="button"
                    className="adm-btn"
                    disabled={acts.busy}
                    onClick={() =>
                      send(
                        'decision',
                        { decision: 'approve', note: note || undefined },
                        t('publish.restoreReview.approvedNotice', {
                          number: num(pending.targetPublicationNumber),
                        }),
                      )
                    }
                  >
                    {t('publish.restoreReview.approve')}
                  </button>
                  <button
                    type="button"
                    className="adm-btn"
                    disabled={acts.busy}
                    onClick={() =>
                      send(
                        'decision',
                        { decision: 'reject', note },
                        t('publish.restoreReview.rejectedNotice'),
                      )
                    }
                  >
                    {t('publish.review.reject')}
                  </button>
                </>
              )}
              <button
                type="button"
                className={`adm-btn${mine ? '' : ' adm-btn--ghost'}`}
                disabled={acts.busy}
                onClick={() => send('withdraw', undefined, t('publish.review.withdrawnNotice'))}
              >
                {t('publish.review.withdraw')}
              </button>
            </div>
          )}
        </>
      )}
      {approved && (
        <>
          <p data-testid="restore-review-approved">
            {t('publish.restoreReview.approved', {
              target: num(approved.targetPublicationNumber),
              published: publishedAt(approved.targetPublicationId),
              name: approved.decidedByName ?? '',
            })}
          </p>
          {approvedOutdated && (
            <div className="adm-alert adm-alert--warn" role="status" data-testid="restore-outdated">
              {t('publish.restoreReview.outdated')}
            </div>
          )}
          {canPublish && target && (
            <div className="adm-actions">
              <button
                type="button"
                className="adm-btn"
                data-testid={approvedOutdated ? undefined : 'restore-execute'}
                disabled={acts.busy || waiting}
                onClick={() => onGoBack(target)}
              >
                {t(
                  approvedOutdated
                    ? 'publish.restoreReview.requestAgain'
                    : 'publish.restoreReview.execute',
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
