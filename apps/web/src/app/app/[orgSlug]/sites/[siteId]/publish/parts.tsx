'use client';

import { useState, type ReactNode } from 'react';
import { useAction } from '@/components/useAction';
import { useFormat, useT } from '@/i18n/client';
import type { Publication, Review, ReviewStatus } from './types';

type Place = 'review' | 'run' | 'history' | 'subdomain' | 'domains' | `domain:${string}` | 'shares';

/** What the parts of the page share: one request at a time, and one message, which stands where something was done */
export interface Acts {
  busy: boolean;
  /** Makes a request. What `fn` returns is said afterwards */
  act: (place: Place, fn: () => Promise<ReactNode | void>) => void;
  messageAt: (place: Place) => ReactNode;
}

/** Every action reads again what it has changed, so there is nothing more to do */
const nothing = async () => undefined;

export function useActs(onError: (e: unknown) => boolean): Acts {
  const { run, pending, message } = useAction({ reload: nothing, onError });
  const [last, setLast] = useState<Place | null>(null);
  return {
    busy: pending,
    act: (place, fn) => {
      setLast(place);
      run(fn);
    },
    messageAt: (place) => place === last && message,
  };
}

/** A time in the language of the screen, empty if there is none */
export function useWhen() {
  const format = useFormat();
  return (iso: string | null) => (iso ? format.dateTime(iso) : '');
}

/** Numbers of versions are names: no thousands separator */
export const num = (n: number | null) => String(n);

/** How a request to go back names the versions it is about */
export function useVersionNames(publications: Publication[]) {
  const t = useT();
  const when = useWhen();
  const publishedAt = (id: string | null) => {
    const p = publications.find((x) => x.id === id);
    return p ? when(p.finishedAt ?? p.createdAt) : '—';
  };
  return {
    publishedAt,
    /** The version that was live when the request was made */
    liveThen: (r: Review) =>
      r.livePublicationNumber
        ? t('publish.restoreReview.live', {
            number: num(r.livePublicationNumber),
            when: publishedAt(r.livePublicationId),
          })
        : t('publish.restoreReview.noLive'),
  };
}

const LOOK: Record<ReviewStatus, string> = {
  pending: ' adm-badge--warn',
  approved: ' adm-badge--ok',
  rejected: ' adm-badge--danger',
  withdrawn: '',
  superseded: '',
};
export function ReviewBadge({ status }: { status: ReviewStatus | null }) {
  const t = useT();
  return (
    <span className={`adm-badge${status ? LOOK[status] : ''}`}>
      {status ? t(`publish.review.status.${status}`) : t('publish.review.none')}
    </span>
  );
}

/** Requests of the past: what they were for, how they ended, and who took part */
export function PastReviews({
  reviews,
  label,
  testId,
  children,
}: {
  reviews: Review[];
  label: string;
  testId?: string;
  /** What a request was for */
  children: (r: Review) => string;
}) {
  const t = useT();
  const when = useWhen();
  return (
    <ul className="publish-log" aria-label={label} data-testid={testId}>
      {reviews.map((r) => (
        <li key={r.id}>
          <span className="publish-state">
            <span>{children(r)}</span>
            <ReviewBadge status={r.status} />
          </span>
          <span className="adm-meta">
            <span>
              {t('publish.review.requested', { name: r.requestedByName, when: when(r.createdAt) })}
            </span>
            {r.decidedByName && (
              <span>
                {t(
                  r.status === 'rejected'
                    ? 'publish.review.decided'
                    : 'publish.review.decidedApproved',
                  { name: r.decidedByName, when: when(r.decidedAt) },
                )}
              </span>
            )}
            {r.decisionNote && <span>{t('publish.review.quoted', { note: r.decisionNote })}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
