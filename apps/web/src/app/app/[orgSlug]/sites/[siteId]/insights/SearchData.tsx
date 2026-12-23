'use client';

import { useEffect, useState } from 'react';
import { useConfirm } from '@/components/Dialog';
import { Notice } from '@/components/Notice';
import { useAction } from '@/components/useAction';
import { useData, Waiting } from '@/components/useData';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch } from '@/lib/api-client';
import { Figures, Part, Ranking } from './parts';
import type { Insights, Metrics } from './types';

interface Property {
  siteUrl: string;
  permissionLevel: string;
  matchesSite: boolean;
}

/** How the visit to Google ended, as its address tells */
const RESULT: Record<string, { ok: boolean; text: MessageKey }> = {
  choose: { ok: true, text: 'extend.insights.searchResult.choose' },
  denied: { ok: false, text: 'extend.insights.searchResult.denied' },
  failed: { ok: false, text: 'extend.insights.searchResult.failed' },
  unavailable: { ok: false, text: 'extend.insights.searchResult.unavailable' },
};
const REFRESH_MS = 5000;

/** How the site appears in search results, once the owner has connected Google Search Console */
export function SearchData({
  base,
  data: s,
  canManage,
  archived,
  result,
  reload,
}: {
  base: string;
  data: Insights['search'];
  canManage: boolean;
  /** Then the connection can be ended, but not made */
  archived: boolean;
  result: string | null;
  reload: () => Promise<unknown>;
}) {
  const t = useT();
  const format = useFormat();
  const n = (v: number) => format.number(v);
  const oneDigit = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
  const { ask, element } = useConfirm();
  const { run, pending, message } = useAction({ reload });
  const [arrival, setArrival] = useState(result ? (RESULT[result] ?? null) : null);
  const importing = s.state === 'connected' && s.dataState === 'no_data' && !s.lastSyncedAt;

  // The result belongs to this visit, not to the address that a person keeps or reloads
  useEffect(() => {
    if (result) window.history.replaceState(null, '', window.location.pathname);
  }, [result]);
  useEffect(() => {
    if (!importing) return;
    const timer = setInterval(() => void reload().catch(() => undefined), REFRESH_MS);
    return () => clearInterval(timer);
  }, [importing, reload]);

  const act = (fn: Parameters<typeof run>[0]) => {
    setArrival(null);
    run(fn);
  };
  const connect = () =>
    act(async () => {
      const r = await apiFetch<{ authorizeUrl: string }>(`${base}/search-console/connect`, {
        method: 'POST',
      });
      window.location.assign(r.authorizeUrl);
    });
  const choose = (property: string) =>
    act(async () => {
      await apiFetch(`${base}/search-console/property`, { method: 'PUT', body: { property } });
      return t('extend.insights.notice.connected');
    });
  const disconnect = async () => {
    const sure = await ask({
      title: t('extend.insights.notice.disconnectTitle'),
      text: t('extend.insights.notice.disconnectText'),
      action: t('extend.insights.search.disconnect'),
      danger: true,
    });
    if (sure)
      act(async () => {
        await apiFetch(`${base}/search-console`, { method: 'DELETE' });
        return t('extend.insights.notice.disconnected');
      });
  };

  const columns = [
    t('extend.insights.search.colImpressions'),
    t('extend.insights.search.colClicks'),
    t('extend.insights.search.colPosition'),
  ];
  const row = (name: string, m: Metrics) => ({
    key: name,
    name,
    share: m.impressions / s.impressions,
    values: [n(m.impressions), n(m.clicks), format.number(m.position, oneDigit)],
  });

  return (
    <Part
      title={t('extend.insights.search.heading')}
      state={s.dataState === 'measured' && s.simulated ? 'simulated' : s.dataState}
      source={
        <>
          <span>{t('extend.insights.search.source')}</span>
          {s.property && <span>{s.property}</span>}
          {s.dataTo && <span>{t('extend.insights.search.importedUntil', { date: s.dataTo })}</span>}
        </>
      }
      action={
        canManage &&
        (s.state === 'connected' || s.state === 'pending_property') && (
          <button
            type="button"
            className="adm-btn adm-btn--small"
            disabled={pending}
            onClick={() => void disconnect()}
          >
            {t('extend.insights.search.disconnect')}
          </button>
        )
      }
      testId="search-card"
    >
      {arrival && <Notice kind={arrival.ok ? 'ok' : 'error'}>{t(arrival.text)}</Notice>}
      {message}
      {s.error && (
        <div className="adm-alert adm-alert--warn" role="status">
          {s.error.message}
        </div>
      )}
      {s.state === 'not_connected' || s.state === 'error' ? (
        <>
          <p>
            {s.available
              ? t('extend.insights.search.intro')
              : t('extend.insights.search.unavailable')}
          </p>
          {s.available && canManage && !archived && (
            <div className="insights__connect">
              <button type="button" className="adm-btn" disabled={pending} onClick={connect}>
                {s.state === 'error'
                  ? t('extend.insights.search.reconnect')
                  : t('extend.insights.search.connect')}
              </button>
              {s.simulated && (
                <span className="adm-muted">{t('extend.insights.search.simulatedConnection')}</span>
              )}
            </div>
          )}
        </>
      ) : s.state === 'pending_property' ? (
        canManage && !archived ? (
          <Properties base={base} busy={pending} onChoose={choose} />
        ) : (
          <p>{t('extend.insights.search.notChosen')}</p>
        )
      ) : s.dataState === 'no_data' ? (
        <p>
          {s.lastSyncedAt
            ? t('extend.insights.search.noDataSynced', {
                at: format.dateTime(s.lastSyncedAt, { style: 'short' }),
              })
            : t('extend.insights.search.importing')}
        </p>
      ) : (
        <>
          <Figures
            items={[
              {
                label: t('extend.insights.search.impressions'),
                value: n(s.impressions),
                testId: 'impressions',
              },
              { label: t('extend.insights.search.clicks'), value: n(s.clicks) },
              {
                label: t('extend.insights.search.ctr'),
                value:
                  s.ctr === null ? '—' : format.number(s.ctr, { style: 'percent', ...oneDigit }),
              },
              {
                label: t('extend.insights.search.position'),
                value: s.position === null ? '—' : format.number(s.position, oneDigit),
              },
            ]}
          />
          <div className="insights__rankings">
            <Ranking
              title={t('extend.insights.search.topQueries')}
              columns={columns}
              rows={s.topQueries.map((q) => row(q.query, q))}
              testId="queries"
            />
            <Ranking
              title={t('extend.insights.search.topPages')}
              columns={columns}
              rows={s.topPages.map((p) => row(p.path, p))}
            />
          </div>
        </>
      )}
      {element}
    </Part>
  );
}

/** The sites that the connected Google account may read. One of them is this site */
function Properties({
  base,
  busy,
  onChoose,
}: {
  base: string;
  busy: boolean;
  onChoose: (property: string) => void;
}) {
  const t = useT();
  const list = useData<{ properties: Property[] }>(`${base}/search-console/properties`);
  if (!list.data) return <Waiting on={[list]} rows={2} />;
  const { properties } = list.data;
  if (properties.length === 0) return <p>{t('extend.insights.search.noProperties')}</p>;
  return (
    <>
      <p>{t('extend.insights.search.chooseProperty')}</p>
      <ul className="insights__properties" data-testid="properties">
        {properties.map((p) => (
          <li key={p.siteUrl}>
            <button type="button" disabled={busy} onClick={() => onChoose(p.siteUrl)}>
              <span>{p.siteUrl}</span>
              {p.matchesSite ? (
                <span className="adm-badge adm-badge--ok">
                  {t('extend.insights.search.thisSite')}
                </span>
              ) : (
                <span className="adm-badge">{t('extend.insights.search.otherHost')}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
