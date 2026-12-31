'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { RequestIds } from '@/lib/request-ids';
import { num, PastReviews, useVersionNames, useWhen, type Acts } from './parts';
import { RestoreApproval } from './RestoreApproval';
import { useServerText } from './server-text';
import type { Publication, PubStatus, ReviewSummary } from './types';

const SHOWN = 10;
const LOOK: Record<PubStatus, string> = {
  queued: ' adm-badge--warn',
  building: ' adm-badge--warn',
  succeeded: '',
  failed: ' adm-badge--danger',
  cancelled: '',
};

/** Everything that was published so far, and the way back to it */
export function History({
  acts,
  base,
  publications,
  live,
  waiting,
  review,
  meId,
  canPublish,
  canApprove,
  reload,
}: {
  acts: Acts;
  base: string;
  publications: Publication[];
  live: Publication | null;
  /** A version is being made: nothing else can go live until then */
  waiting: boolean;
  review: ReviewSummary;
  meId: string;
  canPublish: boolean;
  canApprove: boolean;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const when = useWhen();
  const say = useServerText();
  const { liveThen } = useVersionNames(publications);
  const confirm = useConfirm();
  const [all, setAll] = useState(false);
  const [requestIds] = useState(() => new RequestIds('pub'));
  const { required, restore } = review;
  const approvedId = restore.approvedOutdated ? null : restore.approved?.targetPublicationId;
  // Before a version is published the checks are shown. Nobody has seen them for one that somebody went back to
  const noDocument =
    live?.kind === 'restore' ? live.checks.filter((c) => c.code === 'form_document_missing') : [];
  const previous =
    live && publications.find((p) => p.status === 'succeeded' && !p.live && p.number < live.number);

  /** Goes back at once, or asks for the approval that this organization wants to see first */
  const goBack = async (p: Publication) => {
    const number = num(p.number);
    if (required && approvedId !== p.id) {
      const yes = await confirm.ask({
        title: t('publish.history.requestTitle', { number }),
        text: t('publish.history.requestText'),
        action: t('publish.history.requestAction'),
      });
      if (yes)
        acts.act('history', async () => {
          await apiFetch(`${base}/reviews/restore`, { body: { publicationId: p.id } });
          await reload();
          return t('publish.restoreReview.requestedNotice', { number });
        });
      return;
    }
    const yes = await confirm.ask({
      title: t('publish.history.restoreTitle', { number }),
      text: t('publish.history.restoreText'),
      action: t('publish.history.restoreAction'),
    });
    if (yes)
      acts.act('history', async () => {
        try {
          await apiFetch(`${base}/publications/restore`, {
            body: { requestId: requestIds.idFor(p.id), publicationId: p.id },
          });
          requestIds.done();
        } finally {
          await reload();
        }
        return t('publish.history.restoredNotice', { number });
      });
  };

  return (
    <section className="adm-part" aria-label={t('publish.history.title')}>
      {confirm.element}
      <div className="adm-part__head">
        <h2 className="adm-h2">{t('publish.history.title')}</h2>
        {canPublish && previous && (
          <button
            type="button"
            className="adm-btn"
            disabled={acts.busy || waiting}
            onClick={() => void goBack(previous)}
          >
            {t('publish.history.rollback')}
          </button>
        )}
      </div>
      {required && (restore.pending || restore.approved) && (
        <RestoreApproval
          acts={acts}
          base={base}
          restore={restore}
          publications={publications}
          waiting={waiting}
          meId={meId}
          canPublish={canPublish}
          canApprove={canApprove}
          onGoBack={(p) => void goBack(p)}
          reload={reload}
        />
      )}
      {acts.messageAt('history')}
      {noDocument.length > 0 && (
        <ul
          className="publish-checks publish-history__checks"
          aria-label={t('publish.history.checks')}
        >
          {noDocument.map((c, i) => (
            <li key={i} data-level={c.level}>
              {say.check(c)}
            </li>
          ))}
        </ul>
      )}
      <table className="adm-table publish-history" aria-label={t('publish.history.list')}>
        <thead>
          <tr>
            <th scope="col">{t('publish.history.colVersion')}</th>
            <th scope="col">{t('publish.history.colStatus')}</th>
            <th scope="col">{t('publish.history.colPeople')}</th>
            <th scope="col">{t('publish.history.colDate')}</th>
            {canPublish && (
              <th scope="col">
                <span className="vx-visually-hidden">{t('publish.history.colActions')}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {publications.slice(0, all ? undefined : SHOWN).map((p) => (
            <tr key={p.id} data-testid={`publication-${p.number}`}>
              <td>
                <strong>{t('publish.number', { number: num(p.number) })}</strong>
                <span className="adm-meta">
                  <span>
                    {p.kind === 'restore'
                      ? t('publish.history.restoredFrom', { number: num(p.sourceNumber) })
                      : t('publish.version', { number: num(p.revisionNumber) })}
                  </span>
                  {!!p.pageCount && (
                    <span>{t('publish.history.pages', { count: p.pageCount })}</span>
                  )}
                </span>
              </td>
              <td>
                <span className={`adm-badge${p.live ? ' adm-badge--ok' : LOOK[p.status]}`}>
                  {t(p.live ? 'publish.history.live' : `publish.history.status.${p.status}`)}
                </span>
                {p.status === 'failed' && p.error && (
                  <span className="adm-sub">{say.pubError(p.error)}</span>
                )}
              </td>
              <td>
                {p.createdByName && t('publish.history.publishedBy', { name: p.createdByName })}
                {p.approval && (
                  <span className="adm-sub" data-testid={`publication-${p.number}-approval`}>
                    {t('publish.history.approval', {
                      approver: p.approval.approvedByName ?? '',
                      requester: p.approval.requestedByName,
                    })}
                  </span>
                )}
              </td>
              <td className="adm-nowrap">{when(p.finishedAt ?? p.createdAt)}</td>
              {canPublish && (
                <td className="adm-table__actions">
                  {p.status === 'succeeded' && !p.live && (
                    <button
                      type="button"
                      className="adm-btn adm-btn--small adm-btn--ghost"
                      data-testid={`restore-${p.number}`}
                      disabled={acts.busy || waiting}
                      onClick={() => void goBack(p)}
                    >
                      {t(
                        !required
                          ? 'publish.history.restore'
                          : approvedId === p.id
                            ? 'publish.restoreReview.execute'
                            : 'publish.history.requestRestore',
                      )}
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!all && publications.length > SHOWN && (
        <button
          type="button"
          className="adm-btn adm-btn--small publish-history__more"
          onClick={() => setAll(true)}
        >
          {t('publish.history.showAll', { count: publications.length })}
        </button>
      )}
      {required && restore.history.length > 0 && (
        <details className="adm-fold publish-history__restores">
          <summary>{t('publish.restoreReview.history', { count: restore.history.length })}</summary>
          <PastReviews
            reviews={restore.history}
            label={t('publish.restoreReview.historyList')}
            testId="restore-review-history"
          >
            {(r) =>
              t('publish.restoreReview.historyItem', {
                target: num(r.targetPublicationNumber),
                live: liveThen(r),
              })
            }
          </PastReviews>
        </details>
      )}
    </section>
  );
}
