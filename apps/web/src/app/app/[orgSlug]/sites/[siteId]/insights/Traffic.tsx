'use client';

import { useState } from 'react';
import { useAction } from '@/components/useAction';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import { Figures, Part, Ranking } from './parts';
import type { Insights, Mode } from './types';

const MODES: { mode: Mode; label: MessageKey; help: MessageKey }[] = [
  {
    mode: 'off',
    label: 'extend.insights.mode.off.label',
    help: 'extend.insights.mode.off.help',
  },
  {
    mode: 'consent_required',
    label: 'extend.insights.mode.consent_required.label',
    help: 'extend.insights.mode.consent_required.help',
  },
  {
    mode: 'anonymous',
    label: 'extend.insights.mode.anonymous.label',
    help: 'extend.insights.mode.anonymous.help',
  },
];
const DEVICE: Record<string, MessageKey> = {
  mobile: 'extend.insights.device.mobile',
  desktop: 'extend.insights.device.desktop',
  unknown: 'extend.insights.device.unknown',
};
/** Where visitors come from. An unknown value keeps the name that the server gives it */
const TRAFFIC_SOURCE: Record<string, MessageKey> = {
  direct: 'extend.insights.trafficSource.direct',
  search: 'extend.insights.trafficSource.search',
  social: 'extend.insights.trafficSource.social',
  ai: 'extend.insights.trafficSource.ai',
  referral: 'extend.insights.trafficSource.referral',
  campaign: 'extend.insights.trafficSource.campaign',
  internal: 'extend.insights.trafficSource.internal',
};

/** Views of the published pages, and how they are counted */
export function Traffic({
  base,
  data: a,
  canManage,
  archived,
  reload,
}: {
  base: string;
  data: Insights['analytics'];
  canManage: boolean;
  /** Nobody can open its pages, so there is nothing to count and nothing to set */
  archived: boolean;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const format = useFormat();
  const n = (v: number) => format.number(v);
  const entrances = t('extend.insights.analytics.colEntrances');
  const views = t('extend.insights.analytics.colViews');

  return (
    <Part
      title={t('extend.insights.analytics.heading')}
      state={a.state}
      source={<span>{t('extend.insights.analytics.source')}</span>}
      testId="analytics-card"
    >
      {a.state === 'not_connected' ? (
        !archived && (
          <p>
            {t(
              canManage
                ? 'extend.insights.analytics.notConnected'
                : 'extend.insights.analytics.notConnectedReadOnly',
            )}
          </p>
        )
      ) : a.state === 'no_data' ? (
        <p>
          {a.since
            ? t('extend.insights.analytics.noDataSince', {
                since: format.dateTime(a.since, { style: 'short' }),
              })
            : t('extend.insights.analytics.noData')}
        </p>
      ) : (
        <>
          {a.mode === 'off' && (
            <p className="insights__remark">{t('extend.insights.analytics.stopped')}</p>
          )}
          <Figures
            items={[
              {
                label: entrances,
                value: n(a.entrances),
                note: t('extend.insights.analytics.entrancesNote'),
                testId: 'entrances',
              },
              {
                label: t('extend.insights.analytics.pageviews'),
                value: n(a.pageviews),
                testId: 'pageviews',
              },
              ...a.byDevice.map((d) => ({
                label: t('extend.insights.analytics.deviceViews', {
                  device: DEVICE[d.device] ? t(DEVICE[d.device]!) : d.device,
                }),
                value: n(d.pageviews),
              })),
            ]}
          />
          <div className="insights__rankings">
            <div>
              <Ranking
                title={t('extend.insights.analytics.colSource')}
                columns={[entrances]}
                rows={a.bySource.map((r) => ({
                  key: r.source,
                  name: TRAFFIC_SOURCE[r.source] ? t(TRAFFIC_SOURCE[r.source]!) : r.label,
                  share: r.entrances / a.entrances,
                  values: [n(r.entrances)],
                }))}
                testId="sources"
              />
              {a.byReferrer.length > 0 && (
                <Ranking
                  title={t('extend.insights.analytics.referrers')}
                  columns={[entrances]}
                  rows={a.byReferrer.map((r) => ({
                    key: r.host ?? 'others',
                    name: r.host ?? t('extend.insights.analytics.otherReferrers'),
                    share: r.entrances / a.entrances,
                    values: [n(r.entrances)],
                  }))}
                />
              )}
            </div>
            <div>
              <Ranking
                title={t('extend.insights.analytics.topPages')}
                columns={[views, entrances]}
                rows={a.byPage.map((r) => ({
                  key: r.path,
                  name: (
                    <>
                      {r.title ?? t('extend.insights.analytics.pageGone')}{' '}
                      <span className="insights__path">{r.path}</span>
                    </>
                  ),
                  share: r.pageviews / a.pageviews,
                  values: [n(r.pageviews), n(r.entrances)],
                }))}
              />
            </div>
          </div>
        </>
      )}
      {archived ? (
        <p>{t('extend.insights.analytics.archived')}</p>
      ) : (
        <Method base={base} current={a.mode} canManage={canManage} reload={reload} />
      )}
    </Part>
  );
}

/** How views are counted. Before the first count it is the next thing to do, later it is folded away */
function Method({
  base,
  current,
  canManage,
  reload,
}: {
  base: string;
  current: Mode;
  canManage: boolean;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const { run, pending, message } = useAction({ reload });
  const [chosen, setChosen] = useState<Mode | null>(null);
  const [firstTime] = useState(current === 'off');
  const mode = (pending && chosen) || current;
  const label = (m: Mode) => t(MODES.find((x) => x.mode === m)!.label);

  const choose = (next: Mode) => {
    setChosen(next);
    run(async () => {
      await apiFetch(`${base}/analytics-settings`, { method: 'PUT', body: { mode: next } });
      return next === 'off'
        ? t('extend.insights.notice.modeOff')
        : t('extend.insights.notice.modeSaved');
    });
  };

  if (!canManage)
    return current === 'off' ? null : (
      <p className="adm-muted insights__method">
        {t('extend.insights.analytics.modeSummary', { mode: label(current) })}{' '}
        {t('extend.insights.analytics.modeOwnersOnly')}
      </p>
    );

  const choices = (
    <>
      <fieldset className="adm-choices" aria-label={t('extend.insights.analytics.modeTitle')}>
        {MODES.map((x) => (
          <label key={x.mode} className="adm-choice">
            <input
              type="radio"
              name="analytics-mode"
              value={x.mode}
              checked={mode === x.mode}
              onChange={() => !pending && choose(x.mode)}
            />
            <span>{t(x.label)}</span>
            <small>{t(x.help)}</small>
          </label>
        ))}
      </fieldset>
      <p className="adm-sub">{t('extend.insights.analytics.modePrivacy')}</p>
      {message}
    </>
  );
  return firstTime ? (
    <div className="insights__method">{choices}</div>
  ) : (
    <details className="adm-fold insights__method">
      <summary>{t('extend.insights.analytics.modeSummary', { mode: label(current) })}</summary>
      {choices}
    </details>
  );
}
