'use client';

import { useState } from 'react';
import { useData, Waiting } from '@/components/useData';
import { useT } from '@/i18n/client';
import { Completions } from './Completions';
import { Proposals } from './Proposals';
import { SearchData } from './SearchData';
import { Traffic } from './Traffic';
import type { Insights } from './types';

const PERIODS = [7, 28, 90];

export function InsightsClient({
  orgId,
  orgSlug,
  siteId,
  canManage,
  canEdit,
  archived,
  searchResult,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canManage: boolean;
  canEdit: boolean;
  /** The figures stay, but nothing about the site can be set or changed */
  archived: boolean;
  searchResult: string | null;
}) {
  const t = useT();
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const siteHref = `/app/${orgSlug}/sites/${siteId}`;
  const [days, setDays] = useState(28);
  const page = useData<{ insights: Insights }>(`${base}/insights?days=${days}`);
  const insights = page.data?.insights;

  return (
    <>
      <div className="insights__period">
        <div className="adm-tabs" role="group" aria-label={t('extend.insights.period.group')}>
          {PERIODS.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>
              {t('extend.insights.period.lastDays', { days: d })}
            </button>
          ))}
        </div>
        {insights && (
          <span className="adm-muted" data-testid="period">
            {t('extend.insights.period.range', {
              start: insights.period.start,
              end: insights.period.end,
            })}
          </span>
        )}
      </div>
      {(!insights || page.failed) && <Waiting on={[page]} rows={6} tall />}
      {insights && (
        <div className="insights" aria-busy={insights.period.days !== days}>
          <Traffic
            base={base}
            data={insights.analytics}
            canManage={canManage}
            archived={archived}
            reload={page.reload}
          />
          <Completions data={insights.forms} formsHref={`${siteHref}/forms`} />
          <SearchData
            base={base}
            data={insights.search}
            canManage={canManage}
            archived={archived}
            result={searchResult}
            reload={page.reload}
          />
          <Proposals
            base={base}
            siteHref={siteHref}
            insights={insights}
            canEdit={canEdit && !archived}
            reload={page.reload}
          />
        </div>
      )}
    </>
  );
}
