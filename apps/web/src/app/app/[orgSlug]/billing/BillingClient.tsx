'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { formatNumber } from '@/i18n/format';
import type { UiLocale } from '@/i18n/locales';
import type { Translate } from '@/i18n/t';
import { apiFetch, ApiError } from '@/lib/api-client';

type PlanKey = 'free' | 'starter' | 'business';
type State = 'unmanaged' | 'free' | 'active' | 'canceling' | 'past_due' | 'restricted' | 'ended';
interface Limits {
  sites: number;
  customDomains: number;
  members: number;
  storageMb: number;
  aiMonthlyBudgetYen: number;
}
interface Price {
  amount: number;
  currency: string;
  interval: 'day' | 'week' | 'month' | 'year';
  taxBehavior: 'inclusive' | 'exclusive' | 'unspecified';
}
export interface BillingOverview {
  managed: boolean;
  canManage: boolean;
  account: {
    state: State;
    stateLabel: string;
    plan: PlanKey;
    planName: string;
    source: 'stripe' | 'manual' | null;
    limits: Limits;
    canGrow: boolean;
    readOnly: boolean;
    servesPublicSites: boolean;
    periodEnd: string | null;
    graceUntil: string | null;
    endedAt: string | null;
    purgeAfter: string | null;
    purged: boolean;
    cancelAtPeriodEnd: boolean;
    hasPaymentAccount: boolean;
    syncedAt: string | null;
  };
  usage: { sites: number; customDomains: number; members: number; storageBytes: number };
  retentionDays: number;
  graceDays: number;
  plans: {
    key: PlanKey;
    name: string;
    description: string;
    limits: Limits;
    price: Price | null;
    overLimits: string[];
  }[];
  /** 請求書を見られる（所有者・管理者。D-14） */
  canViewInvoices: boolean;
  /** 所有者・管理者以外には null（一覧・金額・リンクを返さない） */
  invoices:
    | {
        id: string;
        number: string | null;
        status: string;
        currency: string;
        total: number;
        amountPaid: number;
        refundedAmount: number;
        periodStart: string | null;
        periodEnd: string | null;
        issuedAt: string;
        hostedInvoiceUrl: string | null;
      }[]
    | null;
}

const STATE_BADGE: Record<State, string> = {
  unmanaged: '',
  free: '',
  active: 'adm-badge--ok',
  canceling: 'adm-badge--warn',
  past_due: 'adm-badge--warn',
  restricted: 'adm-badge--danger',
  ended: 'adm-badge--danger',
};

/** 請求書の状態ごとの見た目（表示名は辞書の org.billing.invoiceStatus） */
const INVOICE_STATUS = {
  paid: 'adm-badge--ok',
  open: 'adm-badge--warn',
  uncollectible: 'adm-badge--danger',
  void: '',
  draft: '',
} as const;
type InvoiceStatus = keyof typeof INVOICE_STATUS;
const isInvoiceStatus = (s: string): s is InvoiceStatus => Object.hasOwn(INVOICE_STATUS, s);

/** 日付は日本時間で表示する（サーバーの描画と画面の表示で同じ日付にする） */
function useDate() {
  const fmt = useFormat();
  return (s: string | null) => (s ? fmt.dateTime(s, { style: 'long', dateOnly: true }) : '—');
}

function money(amount: number, currency: string, locale: UiLocale) {
  // 円は最小単位が1円。そのほかの通貨は決済サービスの最小単位（1/100）で届く
  const zeroDecimal = ['jpy', 'krw', 'vnd'].includes(currency.toLowerCase());
  return formatNumber(zeroDecimal ? amount : amount / 100, locale, {
    style: 'currency',
    currency: currency.toUpperCase(),
  });
}

function priceText(p: Price, t: Translate, locale: UiLocale) {
  return t(`org.billing.price.${p.taxBehavior}`, {
    amount: money(p.amount, p.currency, locale),
    interval: t(`org.billing.interval.${p.interval}`),
  });
}

/** 文言の中の差し込み位置で分け、そこに要素（強調・リンク）を置けるようにする（語順が言語ごとに違うため） */
const SLOT = '\u0000';
function withSlot(text: string, node: ReactNode) {
  const i = text.indexOf(SLOT);
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      {node}
      {text.slice(i + SLOT.length)}
    </>
  );
}

/** 今の利用量で収まらない項目（サーバーの overLimits と同じ判定。表示を利用者の言語にするため画面で組み立てる） */
function overLimitItems(t: Translate, l: Limits, usage: BillingOverview['usage']): string[] {
  const over: string[] = [];
  if (usage.sites > l.sites)
    over.push(t('org.billing.over.sites', { used: usage.sites, max: l.sites }));
  if (usage.customDomains > l.customDomains)
    over.push(
      t('org.billing.over.customDomains', { used: usage.customDomains, max: l.customDomains }),
    );
  if (usage.members > l.members)
    over.push(t('org.billing.over.members', { used: usage.members, max: l.members }));
  if (usage.storageBytes > l.storageMb * 1024 * 1024)
    over.push(
      t('org.billing.over.storage', {
        used: Math.ceil(usage.storageBytes / 1024 / 1024),
        max: l.storageMb,
      }),
    );
  return over;
}

const mb = (bytes: number) => Math.ceil(bytes / 1024 / 1024);

function UsageRow({
  label,
  used,
  max,
  unit,
}: {
  label: string;
  used: number;
  max: number;
  unit: 'count' | 'people' | 'mb' | 'yen';
}) {
  const t = useT();
  if (max === 0 && used === 0) {
    // プランの対象外（例：無料プランの独自ドメイン）。上限に達したようには見せない
    return (
      <tr>
        <th scope="row">{label}</th>
        <td className="adm-muted">{t('org.billing.usage.notInPlan')}</td>
      </tr>
    );
  }
  const over = used >= max;
  const amount = (n: number) => t(`org.billing.unit.${unit}`, { n });
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>
        <span className={over ? 'billing__over' : undefined}>{amount(used)}</span>{' '}
        <span className="adm-muted">{t('org.billing.usage.limit', { max: amount(max) })}</span>
        <meter
          className="billing__meter"
          min={0}
          max={Math.max(max, 1)}
          value={Math.min(used, Math.max(max, 1))}
          // 8割を超えたら注意（黄）、上限に達したら赤。文字の色（billing__over）とそろえる
          optimum={0}
          low={Math.max(max, 1) * 0.8}
          high={Math.max(max, 1) * 0.999}
          aria-label={t('org.billing.usage.meter', { label })}
        />
      </td>
    </tr>
  );
}

/** 契約の状態ごとの説明（公開サイト・管理画面がどうなっているか） */
function StateExplanation({ o }: { o: BillingOverview }) {
  const t = useT();
  const date = useDate();
  const a = o.account;
  switch (a.state) {
    case 'unmanaged':
      return <p className="adm-muted">{t('org.billing.explain.unmanaged')}</p>;
    case 'free':
      return <p>{t('org.billing.explain.free')}</p>;
    case 'active':
      return a.source === 'manual' ? (
        <p>{t('org.billing.explain.manual')}</p>
      ) : (
        <p>{t('org.billing.explain.active', { date: date(a.periodEnd) })}</p>
      );
    case 'canceling':
      return <p>{t('org.billing.explain.canceling', { date: date(a.periodEnd) })}</p>;
    case 'past_due':
      return (
        <div role="alert" className="adm-alert adm-alert--warn">
          {t('org.billing.explain.pastDue', { date: date(a.graceUntil) })}
        </div>
      );
    case 'restricted':
      return (
        <div role="alert" className="adm-alert adm-alert--error">
          {t('org.billing.explain.restricted')}
        </div>
      );
    case 'ended':
      return a.purged ? (
        <div role="alert" className="adm-alert adm-alert--error">
          {t('org.billing.explain.purged')}
        </div>
      ) : (
        <div role="alert" className="adm-alert adm-alert--error">
          {withSlot(
            t('org.billing.explain.ended', { endedAt: date(a.endedAt), purgeAfter: SLOT }),
            <strong>{date(a.purgeAfter)}</strong>,
          )}
        </div>
      );
  }
}

export function BillingClient({
  orgId,
  orgSlug,
  initial,
  aiUsedYen,
}: {
  orgId: string;
  orgSlug: string;
  initial: BillingOverview;
  aiUsedYen: number;
}) {
  const t = useT();
  const locale = useLocale();
  const date = useDate();
  const planName = (key: PlanKey) => t(`org.billing.plans.${key}.name`);
  const [o, setO] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(
    null,
  );
  const base = `/api/v1/orgs/${orgId}/billing`;
  const a = o.account;

  const reload = async () => setO(await apiFetch<BillingOverview>(base));

  // 決済画面から戻ったとき：通知を待たずに契約を取り直す
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current) return;
    returned.current = true;
    const q = new URLSearchParams(window.location.search);
    const result = q.get('checkout');
    if (!result) return;
    window.history.replaceState(null, '', `/app/${orgSlug}/billing`);
    if (result === 'canceled') {
      setMessage({ kind: 'warn', text: t('org.billing.checkoutCanceled') });
      return;
    }
    const sessionId = q.get('session_id');
    if (result !== 'success' || !sessionId) return;
    setBusy('confirm');
    apiFetch<{ status: string }>(`${base}/checkout/confirm`, { body: { sessionId } })
      .then(async (r) => {
        await reload();
        setMessage(
          r.status === 'complete'
            ? { kind: 'ok', text: t('org.billing.checkoutComplete') }
            : {
                kind: 'warn',
                text: t('org.billing.checkoutPending'),
              },
        );
      })
      .catch((e: unknown) =>
        setMessage({
          kind: 'error',
          text: e instanceof ApiError ? e.message : t('org.billing.checkoutCheckFailed'),
        }),
      )
      .finally(() => setBusy(null));
  }, []);

  // 決済画面から「戻る」で戻ったとき（ページが復元される）：準備中の表示を解く
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setBusy(null);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  async function act(key: string, fn: () => Promise<string | null>) {
    setBusy(key);
    setMessage(null);
    try {
      const ok = await fn();
      if (ok) setMessage({ kind: 'ok', text: ok });
    } catch (e) {
      setMessage({
        kind: 'error',
        text: e instanceof ApiError ? e.message : t('org.billing.failed'),
      });
      if (e instanceof ApiError && e.status !== 0) await reload().catch(() => null);
    } finally {
      setBusy(null);
    }
  }

  const checkout = (plan: PlanKey) =>
    act(`checkout:${plan}`, async () => {
      const r = await apiFetch<{ url: string }>(`${base}/checkout`, { body: { plan } });
      window.location.assign(r.url);
      return null;
    });

  const change = (plan: PlanKey, name: string) =>
    act(`change:${plan}`, async () => {
      if (!window.confirm(t('org.billing.changeConfirm', { plan: name }))) return null;
      setO(
        await apiFetch<BillingOverview>(`${base}/plan`, {
          body: { plan, requestId: crypto.randomUUID() },
        }),
      );
      return t('org.billing.changed', { plan: name });
    });

  const cancel = (on: boolean) =>
    act(on ? 'cancel' : 'resume', async () => {
      if (
        on &&
        !window.confirm(
          t('org.billing.cancelConfirm', { date: date(a.periodEnd), days: o.retentionDays }),
        )
      )
        return null;
      setO(await apiFetch<BillingOverview>(`${base}/cancel`, { body: { cancel: on } }));
      return on
        ? t('org.billing.cancelScheduled', { date: date(a.periodEnd) })
        : t('org.billing.cancelWithdrawn');
    });

  const portal = () =>
    act('portal', async () => {
      const r = await apiFetch<{ url: string }>(`${base}/portal`, { body: {} });
      window.location.assign(r.url);
      return null;
    });

  const paid = ['active', 'canceling', 'past_due', 'restricted'].includes(a.state);
  const manual = a.source === 'manual';
  const canAct = o.managed && o.canManage && !manual && !a.purged;
  const limits = a.limits;

  return (
    <div className="adm-stack">
      {message && (
        <div
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`adm-alert adm-alert--${message.kind}`}
        >
          {message.text}
        </div>
      )}
      {busy === 'confirm' && (
        <div role="status" className="adm-alert adm-alert--warn">
          {t('org.billing.confirming')}
        </div>
      )}

      <section className="adm-card adm-stack" aria-labelledby="billing-current">
        <div className="adm-row" style={{ justifyContent: 'space-between' }}>
          <h2 id="billing-current" className="adm-h2" style={{ margin: 0 }}>
            {t('org.billing.current')}
          </h2>
          <span className={`adm-badge ${STATE_BADGE[a.state]}`} data-testid="billing-state">
            {t(`org.billing.stateLabel.${a.state}`)}
          </span>
        </div>
        {o.managed && (
          <p style={{ margin: 0 }}>
            {withSlot(
              t('org.billing.plan', { plan: SLOT }),
              <strong data-testid="billing-plan">
                {a.state === 'ended' ? t('org.billing.noPlanEnded') : planName(a.plan)}
              </strong>,
            )}
            {manual && <span className="adm-badge"> {t('org.billing.manualBadge')}</span>}
          </p>
        )}
        <StateExplanation o={o} />
        {o.managed && !o.canManage && <p className="adm-muted">{t('org.billing.ownerOnly')}</p>}
        {canAct && (
          <div className="adm-row">
            {(a.state === 'past_due' || a.state === 'restricted') && (
              <button
                className="adm-btn adm-btn--primary"
                disabled={!!busy}
                onClick={() => void portal()}
              >
                {t('org.billing.updatePayment')}
              </button>
            )}
            {a.state === 'canceling' && (
              <button
                className="adm-btn adm-btn--primary"
                disabled={!!busy}
                onClick={() => void cancel(false)}
              >
                {t('org.billing.resume')}
              </button>
            )}
            {a.hasPaymentAccount && a.state !== 'past_due' && a.state !== 'restricted' && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void portal()}>
                {t('org.billing.portal')}
              </button>
            )}
            {(a.state === 'active' || a.state === 'past_due' || a.state === 'restricted') && (
              <button
                className="adm-btn adm-btn--danger"
                disabled={!!busy}
                onClick={() => void cancel(true)}
              >
                {t('org.billing.cancelAtPeriodEnd')}
              </button>
            )}
          </div>
        )}
      </section>

      {o.managed && (
        <section className="adm-card" aria-labelledby="billing-usage">
          <h2 id="billing-usage" className="adm-h2">
            {t('org.billing.usage.heading')}
          </h2>
          <table className="adm-table billing__usage">
            <tbody>
              <UsageRow
                label={t('org.billing.usage.sites')}
                used={o.usage.sites}
                max={limits.sites}
                unit="count"
              />
              <UsageRow
                label={t('org.billing.usage.customDomains')}
                used={o.usage.customDomains}
                max={limits.customDomains}
                unit="count"
              />
              <UsageRow
                label={t('org.billing.usage.members')}
                used={o.usage.members}
                max={limits.members}
                unit="people"
              />
              <UsageRow
                label={t('org.billing.usage.storage')}
                used={mb(o.usage.storageBytes)}
                max={limits.storageMb}
                unit="mb"
              />
              <UsageRow
                label={t('org.billing.usage.ai')}
                used={Math.ceil(aiUsedYen)}
                max={limits.aiMonthlyBudgetYen}
                unit="yen"
              />
            </tbody>
          </table>
          <p className="adm-muted" style={{ marginBottom: 0 }}>
            {t('org.billing.usage.note')}
          </p>
        </section>
      )}

      {o.managed && (
        <section aria-labelledby="billing-plans" className="adm-stack">
          <h2 id="billing-plans" className="adm-h2" style={{ margin: 0 }}>
            {t('org.billing.plansHeading')}
          </h2>
          <ul className="billing__plans">
            {o.plans.map((p) => {
              const current = p.key === a.plan && a.state !== 'ended';
              const paidPlan = p.key !== 'free';
              const name = planName(p.key);
              const over = overLimitItems(t, p.limits, o.usage);
              return (
                <li
                  key={p.key}
                  className={`adm-card adm-stack billing__plan${current ? ' billing__plan--current' : ''}`}
                  data-testid={`plan-${p.key}`}
                >
                  <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                    <h3 className="adm-h2" style={{ margin: 0 }}>
                      {name}
                    </h3>
                    {current && (
                      <span className="adm-badge adm-badge--ok">{t('org.billing.inUse')}</span>
                    )}
                  </div>
                  <p className="billing__price">
                    {!paidPlan
                      ? t('org.billing.freePrice')
                      : p.price
                        ? priceText(p.price, t, locale)
                        : t('org.billing.priceUnavailable')}
                  </p>
                  <p className="adm-muted" style={{ margin: 0 }}>
                    {t(`org.billing.plans.${p.key}.description`)}
                  </p>
                  <ul className="billing__limits">
                    <li>{t('org.billing.limits.sites', { n: p.limits.sites })}</li>
                    <li>
                      {p.limits.customDomains === 0
                        ? t('org.billing.limits.domainsNone')
                        : t('org.billing.limits.domains', { n: p.limits.customDomains })}
                    </li>
                    <li>{t('org.billing.limits.members', { n: p.limits.members })}</li>
                    <li>{t('org.billing.limits.storage', { gb: p.limits.storageMb / 1000 })}</li>
                    <li>{t('org.billing.limits.ai', { yen: p.limits.aiMonthlyBudgetYen })}</li>
                  </ul>
                  {canAct && paidPlan && !current && p.overLimits.length > 0 && paid && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('org.billing.overLimits', {
                        // 画面の判定と数が合わないとき（サーバーに新しい項目が増えた等）はサーバーの文言を出す
                        items: (over.length === p.overLimits.length ? over : p.overLimits).join(
                          t('org.billing.listSeparator'),
                        ),
                      })}
                    </p>
                  )}
                  {canAct && paidPlan && !paid && (
                    <button
                      className="adm-btn adm-btn--primary"
                      disabled={!!busy || !p.price}
                      onClick={() => void checkout(p.key)}
                    >
                      {busy === `checkout:${p.key}`
                        ? t('org.billing.preparingCheckout')
                        : t('org.billing.subscribe', { plan: name })}
                    </button>
                  )}
                  {canAct && paidPlan && paid && !current && (
                    <button
                      className="adm-btn"
                      disabled={
                        !!busy ||
                        !p.price ||
                        p.overLimits.length > 0 ||
                        a.state === 'past_due' ||
                        a.state === 'restricted'
                      }
                      onClick={() => void change(p.key, name)}
                    >
                      {busy === `change:${p.key}`
                        ? t('org.billing.changing')
                        : t('org.billing.changeTo', { plan: name })}
                    </button>
                  )}
                  {canAct && !paidPlan && a.state === 'active' && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('org.billing.freeDowngrade')}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {manual && (
            <p className="adm-muted">
              {withSlot(
                t('org.billing.manualNote', { link: SLOT }),
                <a href={`/app/${orgSlug}/support`}>{t('org.billing.manualNoteLink')}</a>,
              )}
            </p>
          )}
          <p className="adm-muted" style={{ margin: 0 }}>
            {t('org.billing.paymentNote', { retention: o.retentionDays, grace: o.graceDays })}
          </p>
        </section>
      )}

      {o.managed && (
        <section className="adm-card" aria-labelledby="billing-invoices">
          <h2 id="billing-invoices" className="adm-h2">
            {t('org.billing.invoices')}
          </h2>
          {!o.invoices ? (
            <p className="adm-muted" style={{ margin: 0 }} data-testid="invoices-restricted">
              {t('org.billing.invoicesRestricted')}
            </p>
          ) : o.invoices.length === 0 ? (
            <p className="adm-muted" style={{ margin: 0 }}>
              {t('org.billing.noInvoices')}
            </p>
          ) : (
            <table className="adm-table ext-table">
              <thead>
                <tr>
                  <th>{t('org.billing.colIssued')}</th>
                  <th>{t('org.billing.colNumber')}</th>
                  <th>{t('org.billing.colAmount')}</th>
                  <th>{t('org.billing.colStatus')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {o.invoices.map((i) => {
                  const s = isInvoiceStatus(i.status)
                    ? {
                        label: t(`org.billing.invoiceStatus.${i.status}`),
                        cls: INVOICE_STATUS[i.status],
                      }
                    : { label: i.status, cls: '' };
                  return (
                    <tr key={i.id}>
                      <td data-label={t('org.billing.colIssued')}>{date(i.issuedAt)}</td>
                      <td data-label={t('org.billing.colNumber')}>{i.number ?? '—'}</td>
                      <td data-label={t('org.billing.colAmount')}>
                        {money(i.total, i.currency, locale)}
                        {i.refundedAmount > 0 && (
                          <span className="adm-muted">
                            {t('org.billing.refunded', {
                              amount: money(i.refundedAmount, i.currency, locale),
                            })}
                          </span>
                        )}
                      </td>
                      <td data-label={t('org.billing.colStatus')}>
                        <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                      </td>
                      <td>
                        {i.hostedInvoiceUrl && (
                          <a href={i.hostedInvoiceUrl} target="_blank" rel="noreferrer noopener">
                            {t('org.billing.viewInvoice')}
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
