'use client';

import { useEffect, useRef, useState } from 'react';
import { SettingsSection } from '@/components/Settings';
import { useEarlyText } from '@/components/useEarlyText';
import { useT } from '@/i18n/client';
import { apiFetch } from '@/lib/api-client';
import { num, PastReviews, ReviewBadge, useWhen, type Acts } from './parts';
import type { DraftApproval, ReviewSummary } from './types';

/** Somebody else looks at the draft before it is published */
export function Approval({
  acts,
  base,
  summary,
  approval: { current, outdated, replacedAssets },
  revision,
  meId,
  canEdit,
  canApprove,
  reload,
}: {
  acts: Acts;
  base: string;
  summary: ReviewSummary;
  approval: DraftApproval;
  revision: { id: string; number: number };
  meId: string;
  canEdit: boolean;
  canApprove: boolean;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const when = useWhen();
  const [note, setNote] = useState('');
  const early = useEarlyText(setNote);
  const pending = current?.status === 'pending' ? current : null;
  const mine = !!pending && pending.requestedBy === meId;
  const eligibility = pending ? summary.eligibility : null;
  // Where no approval is needed, publishing is the main action of the page
  const main = `adm-btn${summary.required ? ' adm-btn--primary' : ''}`;
  const canRequest =
    canEdit && (!current || !['pending', 'approved'].includes(current.status) || !!outdated);

  // Mails and the list of open requests link to this part, which is not there when the page opens
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current) return;
    arrived.current = true;
    if (window.location.hash === '#review') document.getElementById('review')?.scrollIntoView();
  }, []);

  const send = (path: string, body: unknown, done: string) =>
    acts.act('review', async () => {
      try {
        await apiFetch(`${base}/reviews${path}`, { method: 'POST', body });
        setNote('');
      } finally {
        await reload();
      }
      return done;
    });

  const noteField = (label: string, placeholder?: string) => (
    <label className="adm-field">
      <span>{label}</span>
      <textarea
        ref={early}
        rows={2}
        maxLength={1000}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
  const request = (
    <>
      {noteField(t('publish.review.noteLabel'), t('publish.review.notePlaceholder'))}
      <div className="adm-actions">
        <button
          type="button"
          className={main}
          disabled={acts.busy}
          onClick={() =>
            send(
              '',
              { revisionId: revision.id, note: note || undefined },
              t('publish.review.requestedNotice', { number: num(revision.number) }),
            )
          }
        >
          {t('publish.review.request')}
        </button>
      </div>
    </>
  );

  return (
    <SettingsSection
      id="review"
      testId="review-panel"
      title={t('publish.review.title')}
      help={t(summary.required ? 'publish.review.required' : 'publish.review.optional')}
    >
      <div className="publish-state" data-testid="review-status">
        <ReviewBadge status={current?.status ?? null} />
        <span className="adm-meta">
          <span>{t('publish.version', { number: num(revision.number) })}</span>
          {current && (
            <span>
              {t('publish.review.requested', {
                name: current.requestedByName,
                when: when(current.createdAt),
              })}
            </span>
          )}
          {current?.decidedByName && (
            <span>
              {t(
                current.status === 'approved'
                  ? 'publish.review.decidedApproved'
                  : 'publish.review.decided',
                { name: current.decidedByName, when: when(current.decidedAt) },
              )}
            </span>
          )}
        </span>
      </div>
      {current?.requestNote && (
        <p>{t('publish.review.requestNote', { note: current.requestNote })}</p>
      )}
      {current?.decisionNote && (
        <p>
          {t(
            current.status === 'rejected'
              ? 'publish.review.rejectReason'
              : 'publish.review.comment',
            { note: current.decisionNote },
          )}
        </p>
      )}
      {mine && canApprove && <p className="adm-muted">{t('publish.review.selfRequested')}</p>}
      {eligibility && eligibility.contributors.length > 0 && (
        <p className="adm-muted" data-testid="review-contributors">
          {t('publish.review.contributors', {
            names: eligibility.contributors.join(t('publish.listSeparator')),
          })}
        </p>
      )}
      {eligibility && eligibility.unknownProvenance > 0 && (
        <div
          className="adm-alert adm-alert--warn"
          role="status"
          data-testid="review-unknown-provenance"
        >
          <p>
            {t('publish.review.unknownProvenance', { count: num(eligibility.unknownProvenance) })}
          </p>
          <ul>
            {eligibility.unknownChanges.map((u) => (
              <li key={`${u.kind}:${u.ref}:${u.version ?? ''}`}>
                {u.kind === 'asset'
                  ? t('publish.review.unknownAsset', {
                      name: u.name,
                      version: num(u.version ?? 1),
                    })
                  : t('publish.review.unknownRevision', { number: u.ref, summary: u.name })}
              </li>
            ))}
          </ul>
          <p>{t('publish.review.unknownRecovery')}</p>
        </div>
      )}
      {eligibility?.reason === 'contributor' && (
        <div className="adm-alert adm-alert--warn" role="status" data-testid="review-ineligible">
          {t('publish.review.ineligible')}
        </div>
      )}
      {outdated && (
        <div className="adm-alert adm-alert--warn" role="status" data-testid="review-outdated">
          {outdated === 'live_changed'
            ? t('publish.review.outdatedLive')
            : outdated === 'no_baseline'
              ? t('publish.review.outdatedNoBaseline')
              : t('publish.review.outdated', { count: num(replacedAssets) })}
        </div>
      )}
      {canRequest &&
        (summary.required || current ? (
          request
        ) : (
          <details className="adm-fold publish-review__optional">
            <summary>{t('publish.review.ask')}</summary>
            {request}
          </details>
        ))}
      {pending && canApprove && !mine && (
        <>
          <p className="adm-muted">{t('publish.review.diffHint')}</p>
          {noteField(t('publish.review.decisionLabel'))}
        </>
      )}
      {pending && (mine || canApprove) && (
        <div className="adm-actions">
          {canApprove && !mine && (
            <>
              <button
                type="button"
                className={main}
                disabled={acts.busy || eligibility?.canApprove === false}
                onClick={() =>
                  send(
                    `/${pending.id}/decision`,
                    { decision: 'approve', note: note || undefined },
                    t('publish.review.approvedNotice', { number: num(pending.revisionNumber) }),
                  )
                }
              >
                {t('publish.review.approve')}
              </button>
              <button
                type="button"
                className="adm-btn"
                disabled={acts.busy}
                onClick={() =>
                  send(
                    `/${pending.id}/decision`,
                    { decision: 'reject', note },
                    t('publish.review.rejectedNotice', { number: num(pending.revisionNumber) }),
                  )
                }
              >
                {t('publish.review.reject')}
              </button>
            </>
          )}
          <button
            type="button"
            className="adm-btn adm-btn--ghost"
            disabled={acts.busy}
            onClick={() =>
              send(`/${pending.id}/withdraw`, undefined, t('publish.review.withdrawnNotice'))
            }
          >
            {t('publish.review.withdraw')}
          </button>
        </div>
      )}
      {acts.messageAt('review')}
      {summary.history.length > 0 && (
        <details className="adm-fold">
          <summary>{t('publish.review.history', { count: summary.history.length })}</summary>
          <PastReviews reviews={summary.history} label={t('publish.review.historyList')}>
            {(r) => t('publish.version', { number: num(r.revisionNumber) })}
          </PastReviews>
        </details>
      )}
    </SettingsSection>
  );
}
