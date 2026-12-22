'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog } from '@/components/Dialog';
import {
  IntervalSwitch,
  PlanChange,
  type BillingOverview,
  type PlanChangePreview,
} from '@/components/PlanChange';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { money, overLimitText, perMonthText, planLabel, priceText } from '@/i18n/plan-text';
import { apiFetch, ApiError } from '@/lib/api-client';
import {
  isPaidPlanKey,
  PLAN_FEATURES,
  type BillingInterval,
  type PaidPlanKey,
} from '@/server/billing/plans';

type State = BillingOverview['account']['state'];
type PlanCard = BillingOverview['plans'][number];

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
const isInvoiceStatus = (s: string | null): s is InvoiceStatus =>
  !!s && Object.hasOwn(INVOICE_STATUS, s);

/** 日付は日本時間で表示する（サーバーの描画と画面の表示で同じ日付にする） */
function useDate() {
  const fmt = useFormat();
  return (s: string | null) => (s ? fmt.dateTime(s, { style: 'long', dateOnly: true }) : '—');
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
      if (a.source === 'manual') return <p>{t('org.billing.explain.manual')}</p>;
      return a.scheduled ? (
        <p>
          {t('org.billing.explain.scheduled', {
            date: date(a.scheduled.at),
            plan: planLabel(t, a.scheduled.plan, a.scheduled.interval),
          })}
        </p>
      ) : (
        <p>{t('org.billing.explain.active', { date: date(a.periodEnd) })}</p>
      );
    case 'canceling':
      return (
        <p>
          {t(
            a.freeAfterEnd ? 'org.billing.explain.cancelingFree' : 'org.billing.explain.canceling',
            {
              date: date(a.periodEnd),
            },
          )}
        </p>
      );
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

/**
 * Cancel at the end of the period, or change what happens after it. The owner chooses between continuing on Free and
 * leaving, because leaving takes the public sites offline and deletes the data later.
 */
function CancelDialog({
  o,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  o: BillingOverview;
  busy: boolean;
  error: string | null;
  onConfirm: (continueFree: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const date = useDate();
  const a = o.account;
  const scheduled = a.state === 'canceling';
  const over = o.plans.find((p) => p.key === 'free')?.overLimits ?? [];
  const [free, setFree] = useState(scheduled ? a.freeAfterEnd : over.length === 0);
  return (
    <Dialog
      title={t(scheduled ? 'org.billing.cancel.change' : 'org.billing.cancel.title')}
      locked={busy}
      onClose={onClose}
    >
      <form
        className="adm-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(free);
        }}
      >
        {error && (
          <div role="alert" className="adm-alert adm-alert--error">
            {error}
          </div>
        )}
        {!scheduled && (
          <p style={{ margin: 0 }}>
            {t('org.billing.cancel.until', { date: date(a.periodEnd) })}
            {a.scheduled && ` ${t('org.billing.cancel.dropsChange')}`}
          </p>
        )}
        <fieldset className="adm-stack" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend>{t('org.billing.cancel.after')}</legend>
          <div>
            <label className="adm-row">
              <input
                type="radio"
                name="after"
                checked={free}
                disabled={busy || over.length > 0}
                onChange={() => setFree(true)}
                aria-describedby="cancel-free-note"
              />
              {t('org.billing.cancel.free')}
            </label>
            <p id="cancel-free-note" className="adm-muted" style={{ margin: 0 }}>
              {over.length > 0
                ? t('org.billing.cancel.freeBlocked', { items: overLimitText(t, over) })
                : t('org.billing.cancel.freeNote')}
            </p>
          </div>
          <div>
            <label className="adm-row">
              <input
                type="radio"
                name="after"
                checked={!free}
                disabled={busy}
                onChange={() => setFree(false)}
                aria-describedby="cancel-end-note"
              />
              {t('org.billing.cancel.end')}
            </label>
            <p id="cancel-end-note" className="adm-muted" style={{ margin: 0 }}>
              {t('org.billing.cancel.endNote', { days: o.retentionDays })}
            </p>
          </div>
        </fieldset>
        <div className="adm-row">
          <button
            type="submit"
            className={`adm-btn ${scheduled ? 'adm-btn--primary' : 'adm-btn--danger'}`}
            disabled={busy}
          >
            {t(scheduled ? 'org.billing.cancel.save' : 'org.billing.cancel.confirm')}
          </button>
          <button type="button" className="adm-btn" disabled={busy} onClick={onClose}>
            {t(scheduled ? 'common.cancel' : 'org.billing.cancel.keep')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** The price of a plan for the chosen interval, or why there is none */
function PlanPriceText({ plan, interval }: { plan: PlanCard; interval: BillingInterval }) {
  const t = useT();
  const locale = useLocale();
  if (plan.key === 'free') return <p className="billing__price">{t('org.billing.freePrice')}</p>;
  if (!plan.prices) return <p className="billing__price">{t('org.billing.contractPrice')}</p>;
  const price = plan.prices[interval];
  if (price.state !== 'available')
    return <p className="billing__price">{t('org.billing.priceUnavailable')}</p>;
  const perMonth = perMonthText(t, locale, price);
  return (
    <div>
      <p className="billing__price">{priceText(t, locale, price)}</p>
      {perMonth && (
        <p className="adm-muted" style={{ margin: 0 }}>
          {perMonth}
        </p>
      )}
    </div>
  );
}

/** What a plan includes. The same list for every plan, so that two plans can be compared line by line */
function PlanContents({ plan }: { plan: PlanCard }) {
  const t = useT();
  const l = plan.limits;
  return (
    <ul className="billing__limits">
      <li>{t('org.billing.limits.sites', { n: l.sites })}</li>
      <li>
        {l.customDomains === 0
          ? t('org.billing.limits.domainsNone')
          : t('org.billing.limits.domains', { n: l.customDomains })}
      </li>
      <li>{t('org.billing.limits.members', { n: l.members })}</li>
      <li>{t('org.billing.limits.storage', { gb: l.storageMb / 1000 })}</li>
      <li>{t('org.billing.limits.languages', { n: l.languages })}</li>
      <li>{t('org.billing.limits.ai', { yen: l.aiMonthlyBudgetYen })}</li>
      {!plan.features.removeBadge && <li>{t('org.billing.features.badge')}</li>}
      {PLAN_FEATURES.filter((f) => plan.features[f]).map((f) => (
        <li key={f}>{t(`org.billing.features.${f}`)}</li>
      ))}
    </ul>
  );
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
  const [o, setO] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(
    null,
  );
  const [interval, setInterval] = useState<BillingInterval>(initial.account.interval ?? 'month');
  const [dialog, setDialog] = useState<
    { kind: 'cancel' } | { kind: 'change'; plan: PaidPlanKey; interval: BillingInterval } | null
  >(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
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

  const checkout = (plan: PaidPlanKey, every: BillingInterval) =>
    act(`checkout:${plan}`, async () => {
      const r = await apiFetch<{ url: string }>(`${base}/checkout`, {
        body: { plan, interval: every },
      });
      window.location.assign(r.url);
      return null;
    });

  const changed = (
    to: { plan: PaidPlanKey; interval: BillingInterval },
    overview: BillingOverview,
    change: PlanChangePreview | null,
  ) => {
    setO(overview);
    setDialog(null);
    const plan = planLabel(t, to.plan, to.interval);
    if (change)
      setMessage({
        kind: 'ok',
        text:
          change.mode === 'immediate'
            ? t('org.billing.changed', { plan })
            : t('org.billing.change.scheduled', { plan, date: date(change.effectiveAt) }),
      });
  };

  const withdrawChange = () =>
    act('withdraw', async () => {
      setO(await apiFetch<BillingOverview>(`${base}/plan`, { method: 'DELETE' }));
      return t('org.billing.change.withdrawn');
    });

  /** Schedule the cancellation, or change what happens after a scheduled one. Errors stay in the dialog */
  async function cancel(continueFree: boolean) {
    const again = a.state === 'canceling';
    setBusy('cancel');
    setDialogError(null);
    setMessage(null);
    try {
      const overview = await apiFetch<BillingOverview>(`${base}/cancel`, {
        body: { cancel: true, continueFree },
      });
      setO(overview);
      setDialog(null);
      setMessage({
        kind: 'ok',
        text: again
          ? t('org.billing.cancel.saved')
          : t('org.billing.cancelScheduled', { date: date(overview.account.periodEnd) }),
      });
    } catch (e) {
      setDialogError(e instanceof ApiError ? e.message : t('org.billing.failed'));
      if (e instanceof ApiError && e.status !== 0) await reload().catch(() => null);
    } finally {
      setBusy(null);
    }
  }

  const resume = () =>
    act('resume', async () => {
      setO(await apiFetch<BillingOverview>(`${base}/cancel`, { body: { cancel: false } }));
      return t('org.billing.cancelWithdrawn');
    });

  const continueFree = () =>
    act('free', async () => {
      setO(await apiFetch<BillingOverview>(`${base}/free`, { body: {} }));
      return t('org.billing.continuedFree');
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
  const unpaid = a.state === 'past_due' || a.state === 'restricted';
  const yearly = o.plans.some((p) => p.prices && p.prices.year.state !== 'not_offered');
  const freeOver = o.plans.find((p) => p.key === 'free')?.overLimits ?? [];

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
                {a.state === 'ended'
                  ? t('org.billing.noPlanEnded')
                  : planLabel(t, a.plan, paid ? a.interval : null)}
              </strong>,
            )}
            {manual && <span className="adm-badge"> {t('org.billing.manualBadge')}</span>}
          </p>
        )}
        <StateExplanation o={o} />
        {o.managed && !o.canManage && <p className="adm-muted">{t('org.billing.ownerOnly')}</p>}
        {canAct && (
          <div className="adm-row">
            {unpaid && (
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
                onClick={() => void resume()}
              >
                {t('org.billing.resume')}
              </button>
            )}
            {a.state === 'canceling' && (
              <button
                className="adm-btn"
                disabled={!!busy}
                onClick={() => {
                  setDialogError(null);
                  setDialog({ kind: 'cancel' });
                }}
              >
                {t('org.billing.cancel.change')}
              </button>
            )}
            {a.scheduled && a.state === 'active' && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void withdrawChange()}>
                {t('org.billing.change.withdraw')}
              </button>
            )}
            {a.hasPaymentAccount && !unpaid && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void portal()}>
                {t('org.billing.portal')}
              </button>
            )}
            {(a.state === 'active' || unpaid) && (
              <button
                className="adm-btn adm-btn--danger"
                disabled={!!busy}
                onClick={() => {
                  setDialogError(null);
                  setDialog({ kind: 'cancel' });
                }}
              >
                {t('org.billing.cancelAtPeriodEnd')}
              </button>
            )}
          </div>
        )}
        {canAct && a.state === 'ended' && (
          <div className="adm-stack">
            <p style={{ margin: 0 }}>
              {freeOver.length > 0
                ? t('org.billing.continueFreeBlocked', { items: overLimitText(t, freeOver) })
                : t('org.billing.continueFreeNote')}
            </p>
            {freeOver.length === 0 && (
              <div className="adm-row">
                <button className="adm-btn" disabled={!!busy} onClick={() => void continueFree()}>
                  {t('org.billing.continueFree')}
                </button>
              </div>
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
          {yearly && <IntervalSwitch value={interval} onChange={setInterval} disabled={!!busy} />}
          {canAct && (a.state === 'canceling' || unpaid) && (
            <p className="adm-muted" style={{ margin: 0 }}>
              {t(
                unpaid ? 'org.billing.changeBlocked.unpaid' : 'org.billing.changeBlocked.canceling',
              )}
            </p>
          )}
          <ul className="billing__plans">
            {o.plans.map((p) => {
              const inUse = p.key === a.plan && a.state !== 'ended';
              const buyable = isPaidPlanKey(p.key) ? p.key : null;
              // A plan without a yearly price keeps its monthly one when "yearly" is chosen
              const every: BillingInterval =
                p.prices?.[interval].state === 'not_offered' ? 'month' : interval;
              const available = p.prices?.[every].state === 'available';
              const sameInterval = !paid || manual || (a.interval ?? 'month') === every;
              const scheduled = a.scheduled?.plan === p.key && a.scheduled.interval === every;
              return (
                <li
                  key={p.key}
                  className={`adm-card adm-stack billing__plan${inUse ? ' billing__plan--current' : ''}`}
                  data-testid={`plan-${p.key}`}
                >
                  <div className="adm-row" style={{ justifyContent: 'space-between' }}>
                    <h3 className="adm-h2" style={{ margin: 0 }}>
                      {p.name}
                    </h3>
                    {inUse && (
                      <span className="adm-badge adm-badge--ok">
                        {a.interval && paid
                          ? t('org.billing.inUseInterval', {
                              interval: t(`org.billing.intervalName.${a.interval}`),
                            })
                          : t('org.billing.inUse')}
                      </span>
                    )}
                    {scheduled && (
                      <span className="adm-badge adm-badge--accent">
                        {t('org.billing.scheduledPlan')}
                      </span>
                    )}
                  </div>
                  <PlanPriceText plan={p} interval={every} />
                  {buyable && yearly && interval !== every && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('org.billing.monthlyOnly')}
                    </p>
                  )}
                  <p className="adm-muted" style={{ margin: 0 }}>
                    {t(`org.billing.plans.${p.key}.description`)}
                  </p>
                  <PlanContents plan={p} />
                  {canAct && buyable && paid && !inUse && p.overLimits.length > 0 && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('org.billing.overLimits', { items: overLimitText(t, p.overLimits) })}
                    </p>
                  )}
                  {canAct && buyable && !paid && (
                    <button
                      className="adm-btn adm-btn--primary"
                      disabled={!!busy || !available}
                      onClick={() => void checkout(buyable, every)}
                    >
                      {busy === `checkout:${p.key}`
                        ? t('org.billing.preparingCheckout')
                        : t('org.billing.subscribe', { plan: p.name })}
                    </button>
                  )}
                  {canAct && buyable && paid && !(inUse && sameInterval) && !scheduled && (
                    <button
                      className="adm-btn"
                      disabled={
                        !!busy ||
                        !available ||
                        unpaid ||
                        a.state === 'canceling' ||
                        (!inUse && p.overLimits.length > 0)
                      }
                      onClick={() => {
                        setMessage(null);
                        setDialog({ kind: 'change', plan: buyable, interval: every });
                      }}
                    >
                      {inUse
                        ? t(`org.billing.changeInterval.${every}`)
                        : t('org.billing.changeTo', { plan: p.name })}
                    </button>
                  )}
                  {canAct && p.key === 'free' && a.state === 'active' && (
                    <p className="adm-muted" style={{ margin: 0 }}>
                      {t('org.billing.freeDowngrade')}
                    </p>
                  )}
                  {p.key === 'enterprise' && !inUse && (
                    <a className="adm-btn" href="/enterprise">
                      {t('org.billing.contact')}
                    </a>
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

      {dialog?.kind === 'cancel' && (
        <CancelDialog
          o={o}
          busy={busy === 'cancel'}
          error={dialogError}
          onConfirm={(free) => void cancel(free)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'change' && (
        <Dialog
          title={t('org.billing.change.title', {
            plan: planLabel(t, dialog.plan, dialog.interval),
          })}
          locked={busy === 'change'}
          onClose={() => setDialog(null)}
        >
          <PlanChange
            orgId={orgId}
            plan={dialog.plan}
            interval={dialog.interval}
            onDone={(overview, change) => changed(dialog, overview, change)}
            onKeep={() => setDialog(null)}
            onBusy={(on) => setBusy(on ? 'change' : null)}
          />
        </Dialog>
      )}
    </div>
  );
}
