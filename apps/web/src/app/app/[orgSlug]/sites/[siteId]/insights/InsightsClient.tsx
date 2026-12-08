'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useFormat, useT } from '@/i18n/client';
import type { MessageKey } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';

type DataState = 'measured' | 'no_data' | 'not_connected';
type Mode = 'off' | 'consent_required' | 'anonymous';
type EvidenceSource = 'site_analytics' | 'search_console' | 'forms';

interface Metrics {
  clicks: number;
  impressions: number;
  position: number;
}
interface Proposal {
  id: string;
  kind: string;
  title: string;
  pageTitle: string | null;
  reason: string;
  evidence: { label: string; value: string; source: EvidenceSource; simulated: boolean }[];
  period: { start: string; end: string };
  expectedAction: string;
  changes: { field: string; label: string; from: string; to: string; editable: boolean }[];
  ops: unknown[] | null;
  link: { kind: 'forms' | 'studio' | 'publish'; label: string } | null;
  simulated: boolean;
}
interface Insights {
  period: { start: string; end: string; days: number };
  analytics: {
    mode: Mode;
    since: string | null;
    state: DataState;
    pageviews: number;
    entrances: number;
    bySource: { source: string; label: string; entrances: number }[];
    byReferrer: { host: string; source: string; entrances: number }[];
    byPage: { path: string; title: string | null; pageviews: number; entrances: number }[];
    byDevice: { device: string; pageviews: number }[];
  };
  forms: {
    state: DataState;
    submissions: number;
    duplicates: number;
    byForm: { sectionId: string; heading: string; submissions: number }[];
    deliveries: { total: number; sent: number; failed: number; waiting: number };
  };
  search: {
    available: boolean;
    simulated: boolean;
    state: 'not_connected' | 'pending_property' | 'connected' | 'error';
    property: string | null;
    lastSyncedAt: string | null;
    dataFrom: string | null;
    dataTo: string | null;
    error: { code: string; message: string } | null;
    dataState: DataState;
    clicks: number;
    impressions: number;
    ctr: number | null;
    position: number | null;
    topQueries: (Metrics & { query: string })[];
    topPages: (Metrics & { path: string })[];
  };
  proposals: Proposal[];
  draftRevisionId: string | null;
}
interface Property {
  siteUrl: string;
  permissionLevel: string;
  matchesSite: boolean;
}

const STATE: Record<DataState, { label: MessageKey; cls: string }> = {
  measured: { label: 'extend.insights.state.measured', cls: 'adm-badge--ok' },
  no_data: { label: 'extend.insights.state.no_data', cls: 'adm-badge--warn' },
  not_connected: { label: 'extend.insights.state.not_connected', cls: '' },
};
const MODES: Record<Mode, { label: MessageKey; help: MessageKey }> = {
  off: { label: 'extend.insights.mode.off.label', help: 'extend.insights.mode.off.help' },
  consent_required: {
    label: 'extend.insights.mode.consent_required.label',
    help: 'extend.insights.mode.consent_required.help',
  },
  anonymous: {
    label: 'extend.insights.mode.anonymous.label',
    help: 'extend.insights.mode.anonymous.help',
  },
};
const SOURCE_LABEL: Record<EvidenceSource, MessageKey> = {
  site_analytics: 'extend.insights.evidenceSource.site_analytics',
  search_console: 'extend.insights.evidenceSource.search_console',
  forms: 'extend.insights.evidenceSource.forms',
};
const DEVICE: Record<string, MessageKey> = {
  mobile: 'extend.insights.device.mobile',
  desktop: 'extend.insights.device.desktop',
  unknown: 'extend.insights.device.unknown',
};
/** 流入元の種類（サーバーの source の値）。知らない値はサーバーの label をそのまま出す */
const TRAFFIC_SOURCE: Record<string, MessageKey> = {
  direct: 'extend.insights.trafficSource.direct',
  search: 'extend.insights.trafficSource.search',
  social: 'extend.insights.trafficSource.social',
  ai: 'extend.insights.trafficSource.ai',
  referral: 'extend.insights.trafficSource.referral',
  campaign: 'extend.insights.trafficSource.campaign',
  internal: 'extend.insights.trafficSource.internal',
};
const SEARCH_RESULT: Record<string, { ok: boolean; text: MessageKey }> = {
  choose: { ok: true, text: 'extend.insights.searchResult.choose' },
  denied: { ok: false, text: 'extend.insights.searchResult.denied' },
  failed: { ok: false, text: 'extend.insights.searchResult.failed' },
  unavailable: { ok: false, text: 'extend.insights.searchResult.unavailable' },
};

function StateBadge({ state, simulated }: { state: DataState; simulated?: boolean }) {
  const t = useT();
  if (state === 'measured' && simulated)
    return (
      <span className="adm-badge adm-badge--warn" data-state="simulated">
        {t('extend.insights.state.simulated')}
      </span>
    );
  return (
    <span className={`adm-badge ${STATE[state].cls}`} data-state={state}>
      {t(STATE[state].label)}
    </span>
  );
}

export function InsightsClient({
  orgId,
  orgSlug,
  siteId,
  canManage,
  canEdit,
  searchResult,
}: {
  orgId: string;
  orgSlug: string;
  siteId: string;
  canManage: boolean;
  canEdit: boolean;
  searchResult: string | null;
}) {
  const t = useT();
  const format = useFormat();
  const n = (v: number) => format.number(v);
  const pct = (v: number | null) =>
    v === null
      ? '—'
      : format.number(v, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const dec1 = (v: number) =>
    format.number(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmt = (v: string | null) => (v ? format.dateTime(v, { style: 'short' }) : '');
  const base = `/api/v1/orgs/${orgId}/sites/${siteId}`;
  const [days, setDays] = useState(28);
  const [data, setData] = useState<Insights | null>(null);
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    searchResult && SEARCH_RESULT[searchResult]?.ok ? t(SEARCH_RESULT[searchResult]!.text) : null,
  );
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});

  const load = useCallback(async () => {
    const r = await apiFetch<{ insights: Insights }>(`${base}/insights?days=${days}`);
    setData(r.insights);
    if (r.insights.search.state === 'pending_property' && canManage) {
      const p = await apiFetch<{ properties: Property[] }>(`${base}/search-console/properties`);
      setProperties(p.properties);
    } else setProperties(null);
  }, [base, days, canManage]);
  useEffect(() => {
    if (searchResult && SEARCH_RESULT[searchResult] && !SEARCH_RESULT[searchResult]!.ok)
      setError(t(SEARCH_RESULT[searchResult]!.text));
    load().catch((e) =>
      setError(e instanceof ApiError ? e.message : t('extend.shared.loadFailed')),
    );
  }, [load, searchResult, t]);

  async function act(fn: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('extend.shared.failed'));
    } finally {
      setBusy(false);
    }
  }

  const setMode = (mode: Mode) =>
    act(async () => {
      await apiFetch(`${base}/analytics-settings`, { method: 'PUT', body: { mode } });
      return mode === 'off'
        ? t('extend.insights.notice.modeOff')
        : t('extend.insights.notice.modeSaved');
    });

  const connect = () =>
    act(async () => {
      const r = await apiFetch<{ authorizeUrl: string }>(`${base}/search-console/connect`, {
        method: 'POST',
      });
      window.location.assign(r.authorizeUrl);
      return null;
    });

  const choose = (property: string) =>
    act(async () => {
      await apiFetch(`${base}/search-console/property`, { method: 'PUT', body: { property } });
      return t('extend.insights.notice.connected');
    });

  const disconnect = () =>
    act(async () => {
      if (!confirm(t('extend.insights.notice.disconnectConfirm'))) return null;
      await apiFetch(`${base}/search-console`, { method: 'DELETE' });
      return t('extend.insights.notice.disconnected');
    });

  const apply = (p: Proposal) =>
    act(async () => {
      if (!data?.draftRevisionId) return null;
      const e = edits[p.id] ?? {};
      await apiFetch(`${base}/insights/apply`, {
        body: {
          proposalId: p.id,
          days,
          baseRevisionId: data.draftRevisionId,
          title: e['seo.title'],
          description: e['seo.description'],
        },
      });
      return t('extend.insights.notice.applied', { title: p.title });
    });

  const a = data?.analytics;
  const f = data?.forms;
  const s = data?.search;

  return (
    <div className="adm-stack insights">
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="adm-alert adm-alert--ok">
          {notice}
        </div>
      )}

      <div className="adm-row" role="group" aria-label={t('extend.insights.period.group')}>
        {[7, 28, 90].map((d) => (
          <button
            key={d}
            className={`adm-btn adm-btn--small${days === d ? ' adm-btn--primary' : ''}`}
            aria-pressed={days === d}
            onClick={() => setDays(d)}
          >
            {t('extend.insights.period.lastDays', { days: d })}
          </button>
        ))}
        {data && (
          <span className="adm-muted" data-testid="period">
            {t('extend.insights.period.range', {
              start: data.period.start,
              end: data.period.end,
            })}
          </span>
        )}
      </div>

      {data === null || !a || !f || !s ? (
        <p className="adm-muted">{t('common.loading')}</p>
      ) : (
        <>
          <section
            className="adm-card adm-stack"
            aria-label={t('extend.insights.analytics.region')}
            data-testid="analytics-card"
          >
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                {t('extend.insights.analytics.heading')} <StateBadge state={a.state} />
              </h2>
              <span className="adm-muted">{t('extend.insights.analytics.source')}</span>
            </div>
            {a.state === 'not_connected' ? (
              <p className="adm-muted">{t('extend.insights.analytics.notConnected')}</p>
            ) : a.state === 'no_data' ? (
              <p className="adm-muted">
                {a.since
                  ? t('extend.insights.analytics.noDataSince', { since: fmt(a.since) })
                  : t('extend.insights.analytics.noData')}
              </p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>{t('extend.insights.analytics.entrances')}</dt>
                    <dd data-testid="entrances">{n(a.entrances)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.analytics.pageviews')}</dt>
                    <dd data-testid="pageviews">{n(a.pageviews)}</dd>
                  </div>
                  {a.byDevice.map((d) => {
                    const device = DEVICE[d.device];
                    return (
                      <div key={d.device}>
                        <dt>
                          {t('extend.insights.analytics.deviceViews', {
                            device: device ? t(device) : d.device,
                          })}
                        </dt>
                        <dd>{n(d.pageviews)}</dd>
                      </div>
                    );
                  })}
                </dl>
                {a.mode === 'off' && (
                  <p className="adm-muted">{t('extend.insights.analytics.stopped')}</p>
                )}
                <div className="insights__grid">
                  <table className="adm-table" data-testid="sources">
                    <caption>{t('extend.insights.analytics.sourcesCaption')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('extend.insights.analytics.colSource')}</th>
                        <th scope="col">{t('extend.insights.analytics.colEntrances')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.bySource.map((r) => {
                        const label = TRAFFIC_SOURCE[r.source];
                        return (
                          <tr key={r.source}>
                            <td>{label ? t(label) : r.label}</td>
                            <td>{n(r.entrances)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <table className="adm-table">
                    <caption>{t('extend.insights.analytics.topPages')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('extend.insights.analytics.colPage')}</th>
                        <th scope="col">{t('extend.insights.analytics.colViews')}</th>
                        <th scope="col">{t('extend.insights.analytics.colEntrances')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.byPage.map((r) => (
                        <tr key={r.path}>
                          <td>
                            {r.title ?? (
                              <span className="adm-muted">
                                {t('extend.insights.analytics.pageGone')}
                              </span>
                            )}
                            <div className="adm-muted">{r.path}</div>
                          </td>
                          <td>{n(r.pageviews)}</td>
                          <td>{n(r.entrances)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {a.byReferrer.length > 0 && (
                  <p className="adm-muted">
                    {t('extend.insights.analytics.referrers', {
                      list: a.byReferrer
                        .map((r) =>
                          t('extend.insights.analytics.referrerItem', {
                            host: r.host,
                            count: r.entrances,
                          }),
                        )
                        .join(t('extend.insights.analytics.referrerSeparator')),
                    })}
                  </p>
                )}
              </>
            )}
            <details open={a.mode === 'off'}>
              <summary>
                {t('extend.insights.analytics.modeSummary', { mode: t(MODES[a.mode].label) })}
              </summary>
              <fieldset className="adm-stack insights__modes" disabled={!canManage || busy}>
                <legend className="adm-muted">{t('extend.insights.analytics.modeLegend')}</legend>
                {(Object.keys(MODES) as Mode[]).map((m) => (
                  <label key={m} className="insights__mode">
                    <input
                      type="radio"
                      name="analytics-mode"
                      value={m}
                      checked={a.mode === m}
                      onChange={() => setMode(m)}
                    />
                    <span>
                      <strong>{t(MODES[m].label)}</strong>
                      <span className="adm-muted"> {t(MODES[m].help)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {!canManage && (
                <p className="adm-muted">{t('extend.insights.analytics.modeOwnersOnly')}</p>
              )}
            </details>
          </section>

          <section
            className="adm-card adm-stack"
            aria-label={t('extend.insights.forms.region')}
            data-testid="forms-card"
          >
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                {t('extend.insights.forms.heading')} <StateBadge state={f.state} />
              </h2>
              <span className="adm-muted">{t('extend.insights.forms.source')}</span>
            </div>
            {f.state === 'not_connected' ? (
              <p className="adm-muted">{t('extend.insights.forms.notConnected')}</p>
            ) : f.state === 'no_data' ? (
              <p className="adm-muted">{t('extend.insights.forms.noData')}</p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>{t('extend.insights.forms.submissions')}</dt>
                    <dd data-testid="submissions">{n(f.submissions)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.forms.duplicates')}</dt>
                    <dd>{n(f.duplicates)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.forms.deliveries')}</dt>
                    <dd data-testid="delivery-rate">
                      {f.deliveries.total === 0
                        ? t('extend.insights.forms.noDestinations')
                        : `${n(f.deliveries.sent)} / ${n(f.deliveries.total)}`}
                    </dd>
                  </div>
                </dl>
                <ul className="insights__list">
                  {f.byForm.map((x) => (
                    <li key={x.sectionId}>
                      {t('extend.insights.forms.perForm', {
                        heading: x.heading,
                        count: x.submissions,
                      })}
                    </li>
                  ))}
                </ul>
                {(f.deliveries.failed > 0 || f.deliveries.waiting > 0) && (
                  <p className="adm-muted">
                    {t('extend.insights.forms.issues', {
                      failed: f.deliveries.failed,
                      waiting: f.deliveries.waiting,
                    })}
                    <Link href={`/app/${orgSlug}/sites/${siteId}/forms`}>
                      {t('extend.insights.forms.issuesLink')}
                    </Link>
                    {t('extend.insights.forms.issuesAfter')}
                  </p>
                )}
              </>
            )}
          </section>

          <section
            className="adm-card adm-stack"
            aria-label={t('extend.insights.search.region')}
            data-testid="search-card"
          >
            <div className="adm-row" style={{ justifyContent: 'space-between' }}>
              <h2 className="adm-h2" style={{ margin: 0 }}>
                {t('extend.insights.search.heading')}{' '}
                <StateBadge state={s.dataState} simulated={s.simulated} />
              </h2>
              <span className="adm-muted">
                {t('extend.insights.search.source')}
                {s.property ? t('extend.insights.search.property', { property: s.property }) : ''}
                {s.dataTo ? t('extend.insights.search.importedUntil', { date: s.dataTo }) : ''}
              </span>
            </div>
            {s.error && (
              <div className="adm-alert adm-alert--warn" role="status">
                {s.error.message}
              </div>
            )}
            {s.state === 'not_connected' || s.state === 'error' ? (
              <>
                <p className="adm-muted">
                  {s.available
                    ? t('extend.insights.search.intro')
                    : t('extend.insights.search.unavailable')}
                </p>
                {s.available && canManage && (
                  <div>
                    <button className="adm-btn adm-btn--primary" disabled={busy} onClick={connect}>
                      {s.state === 'error'
                        ? t('extend.insights.search.reconnect')
                        : t('extend.insights.search.connect')}
                    </button>
                    {s.simulated && (
                      <span className="adm-muted">
                        {' '}
                        {t('extend.insights.search.simulatedConnection')}
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : s.state === 'pending_property' ? (
              <div className="adm-stack">
                <p>{t('extend.insights.search.chooseProperty')}</p>
                {properties === null ? (
                  <p className="adm-muted">{t('common.loading')}</p>
                ) : properties.length === 0 ? (
                  <p className="adm-muted">{t('extend.insights.search.noProperties')}</p>
                ) : (
                  <ul className="insights__list" data-testid="properties">
                    {properties.map((p) => (
                      <li key={p.siteUrl}>
                        <button
                          className="adm-btn adm-btn--small"
                          disabled={busy || !canManage}
                          onClick={() => choose(p.siteUrl)}
                        >
                          {p.siteUrl}
                        </button>{' '}
                        {p.matchesSite ? (
                          <span className="adm-badge adm-badge--ok">
                            {t('extend.insights.search.thisSite')}
                          </span>
                        ) : (
                          <span className="adm-muted">{t('extend.insights.search.otherHost')}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : s.dataState === 'no_data' ? (
              <p className="adm-muted">
                {s.lastSyncedAt
                  ? t('extend.insights.search.noDataSynced', { at: fmt(s.lastSyncedAt) })
                  : t('extend.insights.search.importing')}
              </p>
            ) : (
              <>
                <dl className="insights__figures">
                  <div>
                    <dt>{t('extend.insights.search.impressions')}</dt>
                    <dd data-testid="impressions">{n(s.impressions)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.search.clicks')}</dt>
                    <dd>{n(s.clicks)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.search.ctr')}</dt>
                    <dd>{pct(s.ctr)}</dd>
                  </div>
                  <div>
                    <dt>{t('extend.insights.search.position')}</dt>
                    <dd>{s.position === null ? '—' : dec1(s.position)}</dd>
                  </div>
                </dl>
                <table className="adm-table" data-testid="queries">
                  <caption>{t('extend.insights.search.topQueries')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('extend.insights.search.colQuery')}</th>
                      <th scope="col">{t('extend.insights.search.colImpressions')}</th>
                      <th scope="col">{t('extend.insights.search.colClicks')}</th>
                      <th scope="col">{t('extend.insights.search.colPosition')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.topQueries.map((q) => (
                      <tr key={q.query}>
                        <td>{q.query}</td>
                        <td>{n(q.impressions)}</td>
                        <td>{n(q.clicks)}</td>
                        <td>{dec1(q.position)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {canManage && (s.state === 'connected' || s.state === 'pending_property') && (
              <div>
                <button className="adm-btn adm-btn--small" disabled={busy} onClick={disconnect}>
                  {t('extend.insights.search.disconnect')}
                </button>
              </div>
            )}
          </section>

          <section
            className="adm-card adm-stack"
            aria-label={t('extend.insights.proposals.heading')}
            data-testid="proposals"
          >
            <h2 className="adm-h2">{t('extend.insights.proposals.heading')}</h2>
            {data.proposals.length === 0 ? (
              <p className="adm-muted" data-testid="proposals-empty">
                {t('extend.insights.proposals.empty')}
              </p>
            ) : (
              data.proposals.map((p) => (
                <article
                  key={p.id}
                  className="insights__proposal adm-stack"
                  data-testid="proposal"
                  data-kind={p.kind}
                >
                  <h3 className="insights__h3">
                    {p.title}
                    {p.simulated && (
                      <span className="adm-badge adm-badge--warn">
                        {' '}
                        {t('extend.insights.proposals.simulated')}
                      </span>
                    )}
                  </h3>
                  <p>{p.reason}</p>
                  <table className="adm-table insights__evidence">
                    <caption>
                      {t('extend.insights.proposals.evidence', {
                        start: p.period.start,
                        end: p.period.end,
                      })}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('extend.insights.proposals.colItem')}</th>
                        <th scope="col">{t('extend.insights.proposals.colValue')}</th>
                        <th scope="col">{t('extend.insights.proposals.colSource')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.evidence.map((e, i) => (
                        <tr key={i}>
                          <td>{e.label}</td>
                          <td>{e.value}</td>
                          <td>
                            {t(SOURCE_LABEL[e.source])}
                            {e.simulated && t('extend.insights.proposals.simulatedMark')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>
                    <strong>{t('extend.insights.proposals.expectedAction')}</strong>
                    {p.expectedAction}
                  </p>
                  {p.changes.length > 0 && (
                    <div className="adm-stack">
                      <strong>{t('extend.insights.proposals.changes')}</strong>
                      {p.changes.map((c) => (
                        <div key={c.field} className="insights__change">
                          <div className="adm-muted">{c.label}</div>
                          {c.editable ? (
                            <>
                              <div>
                                {t('extend.insights.proposals.current')}
                                <del>{c.from || t('extend.insights.proposals.emptyValue')}</del>
                              </div>
                              {c.field === 'seo.description' ? (
                                <textarea
                                  aria-label={t('extend.insights.proposals.newText', {
                                    label: c.label,
                                  })}
                                  defaultValue={c.to}
                                  rows={3}
                                  maxLength={300}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    setEdits({
                                      ...edits,
                                      [p.id]: { ...edits[p.id], [c.field]: e.target.value },
                                    })
                                  }
                                />
                              ) : (
                                <input
                                  aria-label={t('extend.insights.proposals.newText', {
                                    label: c.label,
                                  })}
                                  defaultValue={c.to}
                                  maxLength={120}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    setEdits({
                                      ...edits,
                                      [p.id]: { ...edits[p.id], [c.field]: e.target.value },
                                    })
                                  }
                                />
                              )}
                            </>
                          ) : (
                            <div>
                              <del>{c.from}</del> → <ins>{c.to}</ins>
                            </div>
                          )}
                        </div>
                      ))}
                      {p.changes.some((c) => c.editable) && (
                        <p className="adm-muted">{t('extend.insights.proposals.editHint')}</p>
                      )}
                    </div>
                  )}
                  <div className="adm-row">
                    {p.ops && canEdit && (
                      <button
                        className="adm-btn adm-btn--primary"
                        disabled={busy}
                        onClick={() => apply(p)}
                      >
                        {t('extend.insights.proposals.apply')}
                      </button>
                    )}
                    {p.link && (
                      <Link
                        className="adm-btn"
                        href={
                          p.link.kind === 'forms'
                            ? `/app/${orgSlug}/sites/${siteId}/forms`
                            : p.link.kind === 'publish'
                              ? `/app/${orgSlug}/sites/${siteId}/publish`
                              : `/app/${orgSlug}/sites/${siteId}`
                        }
                      >
                        {p.link.label}
                      </Link>
                    )}
                  </div>
                </article>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}
