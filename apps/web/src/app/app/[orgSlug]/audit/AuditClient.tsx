'use client';

import { useRef, useState } from 'react';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useIntlLocale, useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { PLANS } from '@/server/billing/plans';

interface AuditEvent {
  id: string;
  createdAt: string;
  action: string;
  label: string;
  actorUserId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  targetType: string;
  targetId: string | null;
  siteName: string | null;
  revisionNumber: number | null;
  data: Record<string, unknown>;
}

interface Page {
  events: AuditEvent[];
  nextCursor: string | null;
  actors: { userId: string; name: string | null; email: string | null }[];
  categories: { key: string; label: string }[];
  /** The plan no longer includes the audit log: entries up to here stay readable */
  readableUntil: string | null;
}

interface Filters {
  category: string;
  actorUserId: string;
  siteId: string;
  from: string;
  to: string;
}

const EMPTY: Filters = { category: '', actorUserId: '', siteId: '', from: '', to: '' };

const time = (iso: string, intlLocale: string) =>
  new Date(iso).toLocaleString(intlLocale, {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

function query(f: Filters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v) p.set(k, v);
  return p.toString();
}

/** 辞書にあればその文言、なければ代わりの文言（サーバーから届く、辞書にないコード用） */
function known(t: Translate, key: string, fallback: string): string {
  const text = t(key as MessageKey);
  return text === key ? fallback : text;
}

/** 詳細の主な値（版・公開版・役割など）を短く表示する */
function detail(e: AuditEvent, t: Translate): string {
  const d = e.data as Record<string, unknown>;
  const parts: string[] = [];
  if (e.revisionNumber != null)
    parts.push(t('org.audit.detail.revision', { number: String(e.revisionNumber) }));
  if (e.targetType === 'site' && typeof d.number === 'number')
    parts.push(t('org.audit.detail.publication', { number: String(d.number) }));
  if (typeof d.role === 'string') parts.push(t('org.audit.detail.role', { role: d.role }));
  if (typeof d.email === 'string') parts.push(String(d.email));
  if (typeof d.note === 'string' && d.note)
    parts.push(t('org.audit.detail.note', { note: d.note }));
  if (typeof d.approvedBy === 'string') parts.push(t('org.audit.detail.approved'));
  return parts.join(t('org.audit.detail.separator'));
}

export function AuditClient(props: {
  orgId: string;
  initial: Page;
  sites: { id: string; name: string }[];
  missing: PlanFeatureDetails | null;
}) {
  const t = useT();
  const fmt = useFormat();
  const upgrade = useUpgradePrompt(props.orgId);
  const intlLocale = useIntlLocale();
  // 操作の表示名・分類の名前はコードから引く（辞書にないものはサーバーの表示名のまま）
  const actionLabel = (e: AuditEvent) =>
    known(t, `org.audit.actions.${e.action.replace(/\./g, '_')}`, e.label);
  const categoryLabel = (c: { key: string; label: string }) =>
    known(t, `org.audit.categories.${c.key}`, c.label);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState<Page>(props.initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/v1/orgs/${props.orgId}/audit-events`;

  // 最後の読み込みだけを表示に使う（条件を続けて変えたとき、遅れて届いた前の条件の結果で上書きしない）
  const latest = useRef(0);

  const load = async (f: Filters, cursor?: string) => {
    const seq = ++latest.current;
    setPending(true);
    setError(null);
    try {
      const next = await apiFetch<Page>(`${base}?${query(f, cursor ? { cursor } : {})}`);
      if (seq !== latest.current) return;
      setPage((prev) => (cursor ? { ...next, events: [...prev.events, ...next.events] } : next));
    } catch (e) {
      if (seq !== latest.current) return;
      setError(e instanceof ApiError ? e.message : t('org.audit.loadFailed'));
    } finally {
      if (seq === latest.current) setPending(false);
    }
  };

  const set = (k: keyof Filters, v: string) => {
    const f = { ...filters, [k]: v };
    setFilters(f);
    void load(f);
  };

  return (
    <div className="adm-stack">
      {upgrade.element}
      <form
        className="adm-card adm-row"
        style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}
        aria-label={t('org.audit.filters')}
        onSubmit={(e) => e.preventDefault()}
      >
        <label className="adm-field">
          <span>{t('org.audit.category')}</span>
          <select
            className="adm-input"
            value={filters.category}
            onChange={(e) => set('category', e.target.value)}
          >
            <option value="">{t('org.audit.all')}</option>
            {page.categories.map((c) => (
              <option key={c.key} value={c.key}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>{t('org.audit.site')}</span>
          <select
            className="adm-input"
            value={filters.siteId}
            onChange={(e) => set('siteId', e.target.value)}
          >
            <option value="">{t('org.audit.all')}</option>
            {props.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>{t('org.audit.actor')}</span>
          <select
            className="adm-input"
            value={filters.actorUserId}
            onChange={(e) => set('actorUserId', e.target.value)}
          >
            <option value="">{t('org.audit.all')}</option>
            {page.actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name ?? a.email ?? a.userId}
              </option>
            ))}
          </select>
        </label>
        <label className="adm-field">
          <span>{t('org.audit.from')}</span>
          <input
            className="adm-input"
            type="date"
            value={filters.from}
            onChange={(e) => set('from', e.target.value)}
          />
        </label>
        <label className="adm-field">
          <span>{t('org.audit.to')}</span>
          <input
            className="adm-input"
            type="date"
            value={filters.to}
            onChange={(e) => set('to', e.target.value)}
          />
        </label>
        <a className="adm-btn" href={`${base}/csv?${query(filters)}`} data-testid="audit-csv">
          {t('org.audit.csv')}
        </a>
      </form>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {page.readableUntil && props.missing && (
        <div className="adm-row" data-testid="audit-limited">
          <span>
            {t('org.audit.limited', {
              date: fmt.dateTime(page.readableUntil, { style: 'long' }),
              plan: PLANS[props.missing.requiredPlan].name,
            })}
          </span>
          <button
            type="button"
            className="adm-btn vx-upgrade__open"
            onClick={() => upgrade.show(props.missing)}
          >
            {t('upgrade.see')}
          </button>
        </div>
      )}
      <div className="adm-card adm-scroll">
        <table className="adm-table" data-testid="audit-table">
          <thead>
            <tr>
              <th>{t('org.audit.colTime')}</th>
              <th>{t('org.audit.actor')}</th>
              <th>{t('org.audit.colAction')}</th>
              <th>{t('org.audit.site')}</th>
              <th>{t('org.audit.colDetail')}</th>
            </tr>
          </thead>
          <tbody>
            {page.events.length === 0 && (
              <tr>
                <td colSpan={5} className="adm-muted">
                  {t('org.audit.empty')}
                </td>
              </tr>
            )}
            {page.events.map((e) => (
              <tr key={e.id}>
                <td style={{ whiteSpace: 'nowrap' }}>{time(e.createdAt, intlLocale)}</td>
                <td>
                  {e.actorName ??
                    (e.actorUserId ? t('org.audit.unknownActor') : t('org.audit.system'))}
                  {e.actorEmail && (
                    <div className="adm-muted" style={{ fontSize: 12 }}>
                      {e.actorEmail}
                    </div>
                  )}
                </td>
                <td>
                  {actionLabel(e)}
                  <div className="adm-muted" style={{ fontSize: 12 }}>
                    {e.action}
                  </div>
                </td>
                <td>{e.siteName ?? ''}</td>
                <td>{detail(e, t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {page.nextCursor && (
        <div className="adm-row">
          <button
            className="adm-btn"
            disabled={pending}
            onClick={() => load(filters, page.nextCursor!)}
          >
            {pending ? t('common.loading') : t('org.audit.loadMore')}
          </button>
        </div>
      )}
    </div>
  );
}
