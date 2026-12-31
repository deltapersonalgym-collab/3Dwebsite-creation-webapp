'use client';

import { useRef, useState } from 'react';
import { Field } from '@/components/Form';
import { useUpgradePrompt } from '@/components/UpgradePrompt';
import { useFormat, useIntlLocale, useT } from '@/i18n/client';
import type { MessageKey, Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanFeatureDetails } from '@/server/billing/entitlements';
import { isPlanKey, PLANS } from '@/server/billing/plans';

interface AuditEvent {
  id: string;
  createdAt: string;
  action: string;
  label: string;
  /** The team that runs voxigon */
  byOperator: boolean;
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
function details(e: AuditEvent, t: Translate, people: Record<string, string>): string[] {
  const d = e.data as Record<string, unknown>;
  const role = (code: string) => known(t, `org.members.roles.${code}`, code);
  const parts: string[] = [];
  if (e.targetType === 'membership' && e.targetId && people[e.targetId])
    parts.push(people[e.targetId]!);
  // Which fact, domain, extension or search property it was about
  for (const name of [d.key, d.hostname, d.extension, d.slug, d.property])
    if (typeof name === 'string') parts.push(name);
  if (typeof d.version === 'string' || typeof d.version === 'number')
    parts.push(t('org.audit.detail.revision', { number: String(d.version) }));
  if (e.revisionNumber != null)
    parts.push(t('org.audit.detail.revision', { number: String(e.revisionNumber) }));
  if (e.targetType === 'site' && typeof d.number === 'number')
    parts.push(t('org.audit.detail.publication', { number: String(d.number) }));
  if (typeof d.role === 'string') parts.push(t('org.audit.detail.role', { role: role(d.role) }));
  const change = (name: (code: string) => string) =>
    t('org.audit.detail.change', { from: name(String(d.from)), to: name(String(d.to)) });
  const plan = (code: string) => (isPlanKey(code) ? PLANS[code].name : code);
  if (e.action === 'member.role_change') parts.push(change(role));
  if (['site.subdomain.update', 'member.rename'].includes(e.action)) parts.push(change(String));
  // The same plan twice: only monthly or yearly payment was changed
  if (e.action === 'billing.plan_change_requested')
    parts.push(d.from === d.to ? plan(String(d.to)) : change(plan));
  if (typeof d.plan === 'string') parts.push(plan(d.plan));
  if (typeof d.email === 'string') parts.push(d.email);
  if (typeof d.note === 'string' && d.note)
    parts.push(t('org.audit.detail.note', { note: d.note }));
  if (typeof d.approvedBy === 'string') parts.push(t('org.audit.detail.approved'));
  return parts;
}

export function AuditClient(props: {
  orgId: string;
  initial: Page;
  sites: { id: string; name: string }[];
  missing: PlanFeatureDetails | null;
  /** Names of the members, for entries about one of them */
  people: Record<string, string>;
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
        method="post"
        className="audit__filters"
        aria-label={t('org.audit.filters')}
        onSubmit={(e) => e.preventDefault()}
      >
        <Field label={t('org.audit.category')}>
          <select value={filters.category} onChange={(e) => set('category', e.target.value)}>
            <option value="">{t('org.audit.all')}</option>
            {page.categories.map((c) => (
              <option key={c.key} value={c.key}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('org.audit.site')}>
          <select value={filters.siteId} onChange={(e) => set('siteId', e.target.value)}>
            <option value="">{t('org.audit.all')}</option>
            {props.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('org.audit.actor')}>
          <select value={filters.actorUserId} onChange={(e) => set('actorUserId', e.target.value)}>
            <option value="">{t('org.audit.all')}</option>
            {page.actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.name ?? a.email ?? a.userId}
              </option>
            ))}
            <option value="operator">{t('org.support.operator')}</option>
          </select>
        </Field>
        <Field label={t('org.audit.from')}>
          <input type="date" value={filters.from} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label={t('org.audit.to')}>
          <input type="date" value={filters.to} onChange={(e) => set('to', e.target.value)} />
        </Field>
        <a
          className="adm-btn"
          href={`${base}/csv?${query(filters)}`}
          download
          data-testid="audit-csv"
        >
          {t('org.audit.csv')}
        </a>
      </form>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error}
        </div>
      )}
      {page.readableUntil && props.missing && (
        <div className="adm-alert audit__limited" data-testid="audit-limited">
          <span>
            {t('org.audit.limited', {
              date: fmt.dateTime(page.readableUntil, { style: 'long' }),
              plan: PLANS[props.missing.requiredPlan].name,
            })}
          </span>
          <button
            type="button"
            className="adm-btn adm-btn--small"
            onClick={() => upgrade.show(props.missing)}
          >
            {t('upgrade.see')}
          </button>
        </div>
      )}
      <table
        className="adm-table adm-table--stack audit__table"
        data-testid="audit-table"
        aria-busy={pending}
      >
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
              <td className="adm-muted">{time(e.createdAt, intlLocale)}</td>
              <td>
                {e.byOperator
                  ? t('org.support.operator')
                  : (e.actorName ??
                    (e.actorUserId ? t('org.audit.unknownActor') : t('org.audit.system')))}
                {e.actorEmail && <span className="adm-sub">{e.actorEmail}</span>}
              </td>
              <td>{actionLabel(e)}</td>
              <td>{e.siteName}</td>
              <td className="audit__details">
                {details(e, t, props.people).map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.nextCursor && (
        <button
          type="button"
          className="adm-btn"
          disabled={pending}
          onClick={() => load(filters, page.nextCursor!)}
        >
          {pending ? t('common.loading') : t('org.audit.loadMore')}
        </button>
      )}
    </div>
  );
}
