'use client';

import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { useAction } from '@/components/useAction';
import { useT } from '@/i18n/client';
import { changeText, linkText, metricText, suggestionText } from '@/i18n/insight-text';
import type { MessageKey } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import type { EvidenceSource, Proposal } from '@/server/insights/proposals';
import type { Insights } from './types';

const SOURCE: Record<EvidenceSource, MessageKey> = {
  site_analytics: 'extend.insights.evidenceSource.site_analytics',
  search_console: 'extend.insights.evidenceSource.search_console',
  forms: 'extend.insights.evidenceSource.forms',
};

/** What the numbers of the period suggest to change, with the numbers themselves */
export function Proposals({
  base,
  siteHref,
  insights,
  canEdit,
  reload,
}: {
  base: string;
  siteHref: string;
  insights: Insights;
  canEdit: boolean;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { run, pending, message } = useAction({ reload, floating: true });

  const apply = (p: Proposal, text: Record<string, string>) =>
    run(async () => {
      await apiFetch(`${base}/insights/apply`, {
        body: {
          proposalId: p.id,
          days: insights.period.days,
          baseRevisionId: insights.draftRevisionId,
          title: text['seo.title'],
          description: text['seo.description'],
        },
      });
      // The suggestion goes away together with the button that had the focus
      heading.current?.focus({ preventScroll: true });
      return t('extend.insights.notice.applied', { title: suggestionText(t, p).title });
    });

  return (
    <section className="adm-part" aria-labelledby={id} data-testid="proposals">
      <div className="adm-part__head">
        <h2 className="adm-h2" id={id} ref={heading} tabIndex={-1}>
          {t('extend.insights.proposals.heading')}
        </h2>
      </div>
      {insights.proposals.length === 0 ? (
        <p data-testid="proposals-empty">{t('extend.insights.proposals.empty')}</p>
      ) : (
        <>
          <p className="adm-part__lead">{t('extend.insights.proposals.lead')}</p>
          {insights.proposals.map((p) => (
            <Suggestion
              key={p.id}
              proposal={p}
              siteHref={siteHref}
              canEdit={canEdit && Boolean(insights.draftRevisionId)}
              busy={pending}
              onApply={(text) => apply(p, text)}
            />
          ))}
        </>
      )}
      {message}
    </section>
  );
}

function Suggestion({
  proposal: p,
  siteHref,
  canEdit,
  busy,
  onApply,
}: {
  proposal: Proposal;
  siteHref: string;
  canEdit: boolean;
  busy: boolean;
  onApply: (text: Record<string, string>) => void;
}) {
  const t = useT();
  const [text, setText] = useState<Record<string, string>>({});
  const editable = p.changes.filter((c) => c.editable);
  const changed = editable.some((c) => (text[c.field] ?? c.to) !== c.from);
  const { title, reason, expectedAction } = suggestionText(t, p);
  const href = { forms: `${siteHref}/forms`, studio: siteHref };

  return (
    <article className="insights__proposal" data-testid="proposal" data-kind={p.kind}>
      <div className="insights__argument">
        <h3 className="insights__title">{title}</h3>
        {p.simulated && (
          <span className="adm-badge adm-badge--warn">
            {t('extend.insights.proposals.simulated')}
          </span>
        )}
        <p>{reason}</p>
        <p className="adm-muted">
          {t('extend.insights.proposals.expectedAction')}
          {expectedAction}
        </p>
      </div>
      <table className="adm-table insights__evidence">
        <caption>
          {t('extend.insights.proposals.evidence', { start: p.period.start, end: p.period.end })}
        </caption>
        <thead className="vx-visually-hidden">
          <tr>
            <th scope="col">{t('extend.insights.proposals.colItem')}</th>
            <th scope="col">{t('extend.insights.proposals.colValue')}</th>
            <th scope="col">{t('extend.insights.proposals.colSource')}</th>
          </tr>
        </thead>
        <tbody>
          {p.evidence.map((e) => (
            <tr key={e.metric}>
              <td>{metricText(t, e)}</td>
              <td className="adm-num">{e.value}</td>
              <td>
                {t(SOURCE[e.source])}
                {e.simulated && t('extend.insights.proposals.simulatedMark')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        method="post"
        className="insights__change"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(text);
        }}
      >
        {p.changes.map((c) => {
          const value = text[c.field] ?? c.to;
          const { label, from, to } = changeText(t, p, c);
          const field = {
            value,
            onChange: (e: { target: { value: string } }) =>
              setText({ ...text, [c.field]: e.target.value }),
          };
          return c.editable && canEdit ? (
            <label key={c.field} className="adm-field">
              <span>{t('extend.insights.proposals.newText', { label })}</span>
              {c.field === 'seo.description' ? (
                <textarea rows={3} maxLength={300} {...field} />
              ) : (
                <input maxLength={120} {...field} />
              )}
              {value !== c.from && (
                <span className="adm-sub">
                  {t('extend.insights.proposals.current')}
                  {from || t('extend.insights.proposals.emptyValue')}
                </span>
              )}
            </label>
          ) : (
            <div key={c.field}>
              <p className="adm-sub">{label}</p>
              <p className="adm-muted">
                {t('extend.insights.proposals.current')}
                {from || t('extend.insights.proposals.emptyValue')}
              </p>
              {!c.editable && (
                <p>
                  {t('extend.insights.proposals.after')}
                  {to}
                </p>
              )}
            </div>
          );
        })}
        <div className="adm-actions">
          {p.ops && canEdit && (
            <button
              type="submit"
              className="adm-btn"
              disabled={busy || (editable.length > 0 && !changed)}
            >
              {t('extend.insights.proposals.apply')}
            </button>
          )}
          {p.link && (
            <Link className="adm-btn" href={href[p.link.kind]}>
              {linkText(t, p.link)}
            </Link>
          )}
          {canEdit && editable.length > 0 && !changed && (
            <span className="adm-sub">{t('extend.insights.proposals.editHint')}</span>
          )}
        </div>
      </form>
    </article>
  );
}
