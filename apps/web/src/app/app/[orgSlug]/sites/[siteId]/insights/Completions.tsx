'use client';

import Link from 'next/link';
import { useFormat, useT } from '@/i18n/client';
import { Figures, Part, Ranking } from './parts';
import type { Insights } from './types';

/** Messages sent through the forms, and whether they reached everyone they should */
export function Completions({
  data: f,
  formsHref,
}: {
  data: Insights['forms'];
  formsHref: string;
}) {
  const t = useT();
  const format = useFormat();
  const n = (v: number) => format.number(v);
  const { total, sent, failed, waiting } = f.deliveries;
  return (
    <Part
      title={t('extend.insights.forms.heading')}
      state={f.state}
      source={<span>{t('extend.insights.forms.source')}</span>}
      testId="forms-card"
    >
      {f.state === 'not_connected' ? (
        <p>{t('extend.insights.forms.notConnected')}</p>
      ) : f.state === 'no_data' ? (
        <p>{t('extend.insights.forms.noData')}</p>
      ) : (
        <>
          <Figures
            items={[
              {
                label: t('extend.insights.forms.submissions'),
                value: n(f.submissions),
                note: t('extend.insights.forms.submissionsNote'),
                testId: 'submissions',
              },
              {
                label: t('extend.insights.forms.duplicates'),
                value: n(f.duplicates),
                note: t('extend.insights.forms.duplicatesNote'),
              },
              {
                label: t('extend.insights.forms.deliveries'),
                value: total === 0 ? '—' : `${n(sent)} / ${n(total)}`,
                note:
                  total === 0 ? (
                    t('extend.insights.forms.noDestinations')
                  ) : failed > 0 || waiting > 0 ? (
                    <span className="insights__undelivered">
                      {failed > 0 && (
                        <span className="adm-badge adm-badge--danger">
                          {t('extend.insights.forms.failed', { count: failed })}
                        </span>
                      )}
                      {waiting > 0 && (
                        <span className="adm-badge adm-badge--warn">
                          {t('extend.insights.forms.waiting', { count: waiting })}
                        </span>
                      )}
                      <Link href={formsHref}>{t('extend.insights.forms.issuesLink')}</Link>
                    </span>
                  ) : undefined,
                testId: 'delivery-rate',
              },
            ]}
          />
          <div className="insights__rankings">
            <Ranking
              title={t('extend.insights.forms.colForm')}
              columns={[t('extend.insights.forms.submissions')]}
              rows={f.byForm.map((x) => ({
                key: x.sectionId,
                name: x.heading,
                share: x.submissions / f.submissions,
                values: [n(x.submissions)],
              }))}
            />
          </div>
        </>
      )}
    </Part>
  );
}
