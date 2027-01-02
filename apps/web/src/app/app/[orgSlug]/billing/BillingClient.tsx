'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { Meter } from '@/components/Meter';
import { Notice } from '@/components/Notice';
import {
  IntervalSwitch,
  PlanChange,
  type BillingOverview,
  type PlanChangePreview,
} from '@/components/PlanChange';
import { PlanPriceText, PlanValue } from '@/components/PlanSummary';
import { SettingsSection } from '@/components/Settings';
import { withParts } from '@/components/withParts';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { formatStorage } from '@/i18n/format';
import { money, onlyMembersOver, overLimitText, planLabel, planRows } from '@/i18n/plan-text';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { PlanChoice } from '@/lib/plan-choice';
import {
  isPaidPlanKey,
  PLANS,
  type BillingInterval,
  type PaidPlanKey,
} from '@/server/billing/plans';

type State = BillingOverview['account']['state'];
const isUnpaid = (s: State) => s === 'past_due' || s === 'restricted';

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
  return (s: string | null, style: 'medium' | 'long' = 'long') =>
    s ? fmt.dateTime(s, { style, dateOnly: true }) : '—';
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
  unit: 'count' | 'people' | 'storage' | 'yen';
}) {
  const t = useT();
  const locale = useLocale();
  if (max === 0 && used === 0) {
    // プランの対象外（例：Free プランの独自ドメイン）。上限に達したようには見せない
    return (
      <tr>
        <th scope="row">{label}</th>
        <td>
          <span className="adm-muted">{t('org.billing.usage.notInPlan')}</span>
        </td>
      </tr>
    );
  }
  const amount = (n: number) =>
    unit === 'storage' ? formatStorage(n, locale) : t(`org.billing.unit.${unit}`, { n });
  const limit = t('org.billing.usage.limit', { max: amount(max) });
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>
        <span className={used > max ? 'billing__over' : undefined}>{amount(used)}</span>
        <span className="adm-muted">{limit}</span>
        <Meter
          label={t('org.billing.usage.meter', { label })}
          value={used}
          max={max}
          text={`${amount(used)} ${limit}`}
        />
      </td>
    </tr>
  );
}

/** 契約の状態ごとの説明（公開サイト・管理画面がどうなっているか） */
function StateExplanation({ o, orgSlug }: { o: BillingOverview; orgSlug: string }) {
  const t = useT();
  const date = useDate();
  const a = o.account;
  switch (a.state) {
    case 'unmanaged':
      return <p>{t('org.billing.explain.unmanaged')}</p>;
    case 'free':
      return <p>{t('org.billing.explain.free')}</p>;
    case 'active':
      if (a.source === 'manual')
        return (
          <p>
            {withParts(t('org.billing.explain.manual'), {
              link: <a href={`/app/${orgSlug}/support`}>{t('org.billing.manualNoteLink')}</a>,
            })}
          </p>
        );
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
    case 'restricted':
      return (
        <>
          <p role="alert">
            {a.state === 'past_due'
              ? t('org.billing.explain.pastDue', { date: date(a.graceUntil) })
              : t('org.billing.explain.restricted')}
          </p>
          {a.cancelAtPeriodEnd ? (
            <p>
              {t(
                a.freeAfterEnd
                  ? 'org.billing.explain.cancelingFree'
                  : 'org.billing.explain.cancelingUnpaid',
                { date: date(a.periodEnd) },
              )}
            </p>
          ) : (
            a.scheduled && (
              <p>
                {t('org.billing.explain.scheduledUnpaid', {
                  date: date(a.scheduled.at),
                  plan: planLabel(t, a.scheduled.plan, a.scheduled.interval),
                })}
              </p>
            )
          )}
        </>
      );
    case 'ended':
      return a.purged ? (
        <p role="alert">{t('org.billing.explain.purged')}</p>
      ) : (
        <p role="alert">
          {withParts(t('org.billing.explain.ended', { endedAt: date(a.endedAt) }), {
            purgeAfter: <strong className="billing__date">{date(a.purgeAfter)}</strong>,
          })}
        </p>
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
  const locale = useLocale();
  const date = useDate();
  const a = o.account;
  const scheduled = a.cancelAtPeriodEnd;
  const over = o.plans.find((p) => p.key === 'free')?.overLimits ?? [];
  const [free, setFree] = useState(scheduled ? a.freeAfterEnd : over.length === 0);
  return (
    <Dialog
      title={t(scheduled ? 'org.billing.cancel.change' : 'org.billing.cancel.title')}
      locked={busy}
      onClose={onClose}
    >
      <form
        method="post"
        className="adm-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(free);
        }}
      >
        {error && <p role="alert">{error}</p>}
        {!scheduled && (
          <p className="adm-dialog__text">
            {t(isUnpaid(a.state) ? 'org.billing.cancel.untilUnpaid' : 'org.billing.cancel.until', {
              date: date(a.periodEnd),
            })}
            {a.scheduled && ` ${t('org.billing.cancel.dropsChange')}`}
          </p>
        )}
        <fieldset className="adm-choices">
          <legend>{t('org.billing.cancel.after')}</legend>
          <label className="adm-choice">
            <input
              type="radio"
              name="after"
              checked={free}
              disabled={busy || over.length > 0}
              onChange={() => setFree(true)}
              aria-labelledby="cancel-free"
              aria-describedby="cancel-free-note"
            />
            <span id="cancel-free">{t('org.billing.cancel.free')}</span>
            <small id="cancel-free-note">
              {over.length > 0
                ? t('org.billing.cancel.freeBlocked', { items: overLimitText(t, locale, over) })
                : t('org.billing.cancel.freeNote')}
            </small>
          </label>
          <label className="adm-choice">
            <input
              type="radio"
              name="after"
              checked={!free}
              disabled={busy}
              onChange={() => setFree(false)}
              aria-labelledby="cancel-end"
              aria-describedby="cancel-end-note"
            />
            <span id="cancel-end">{t('org.billing.cancel.end')}</span>
            <small id="cancel-end-note">
              {t('org.billing.cancel.endNote', { days: o.retentionDays })}
            </small>
          </label>
        </fieldset>
        <div className="adm-actions">
          <button
            type="submit"
            className={`adm-btn ${scheduled || free ? 'adm-btn--primary' : 'adm-btn--danger'}`}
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

export function BillingClient({
  orgId,
  orgSlug,
  initial,
  aiUsedYen,
  chosen,
}: {
  orgId: string;
  orgSlug: string;
  initial: BillingOverview;
  aiUsedYen: number;
  /** What the person chose on the pricing page */
  chosen: PlanChoice | null;
}) {
  const t = useT();
  const locale = useLocale();
  const date = useDate();
  const router = useRouter();
  const [o, setO] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(
    null,
  );
  const [interval, setInterval] = useState<BillingInterval>(
    chosen?.every ?? initial.account.interval ?? 'month',
  );
  const [dialog, setDialog] = useState<
    { kind: 'cancel' } | { kind: 'change'; plan: PaidPlanKey; interval: BillingInterval } | null
  >(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const base = `/api/v1/orgs/${orgId}/billing`;
  const a = o.account;

  /** The notice above every page comes from the server, which draws it again */
  const take = (now: BillingOverview) => {
    setO(now);
    router.refresh();
  };
  const reload = async () => take(await apiFetch<BillingOverview>(base));

  /** The customer may have chosen another card. It pays the latest invoice right away, so say how that went */
  async function backFromPortal() {
    setBusy('portal-return');
    try {
      const now = await apiFetch<BillingOverview>(`${base}/refresh`, { body: {} });
      take(now);
      if (!isUnpaid(initial.account.state)) return;
      if (isUnpaid(now.account.state)) {
        setMessage({ kind: 'warn', text: t('org.billing.stillUnpaid') });
      } else {
        setMessage({ kind: 'ok', text: t('org.billing.paymentConfirmed') });
      }
    } catch {
      // The page shows the last known state, and the notification of the payment service will change it
    } finally {
      setBusy(null);
    }
  }

  // 決済画面から戻ったとき：通知を待たずに契約を取り直す
  const returned = useRef(false);
  useEffect(() => {
    if (returned.current) return;
    returned.current = true;
    const q = new URLSearchParams(window.location.search);
    if (q.get('portal') === 'return') {
      window.history.replaceState(null, '', `/app/${orgSlug}/billing`);
      void backFromPortal();
      return;
    }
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

  const plans = useRef<HTMLElement>(null);
  useEffect(() => {
    if (chosen) plans.current?.scrollIntoView();
  }, [chosen]);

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
    take(overview);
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
      take(await apiFetch<BillingOverview>(`${base}/plan`, { method: 'DELETE' }));
      return t('org.billing.change.withdrawn');
    });

  /** Schedule the cancellation, or change what happens after a scheduled one. Errors stay in the dialog */
  async function cancel(continueFree: boolean) {
    const again = a.cancelAtPeriodEnd;
    setBusy('cancel');
    setDialogError(null);
    setMessage(null);
    try {
      const overview = await apiFetch<BillingOverview>(`${base}/cancel`, {
        body: { cancel: true, continueFree },
      });
      take(overview);
      setDialog(null);
      setMessage({
        kind: 'ok',
        text: again
          ? t('org.billing.cancel.saved')
          : t(
              isUnpaid(overview.account.state)
                ? 'org.billing.cancelScheduledUnpaid'
                : 'org.billing.cancelScheduled',
              { date: date(overview.account.periodEnd) },
            ),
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
      take(await apiFetch<BillingOverview>(`${base}/cancel`, { body: { cancel: false } }));
      return t('org.billing.cancelWithdrawn');
    });

  const continueFree = () =>
    act('free', async () => {
      take(await apiFetch<BillingOverview>(`${base}/free`, { body: {} }));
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
  const unpaid = isUnpaid(a.state);
  const yearly = o.plans.some((p) => p.prices && p.prices.year.state !== 'not_offered');
  const freeOver = o.plans.find((p) => p.key === 'free')?.overLimits ?? [];

  // Without a running contract the state says it all
  const title = ['unmanaged', 'free', 'ended'].includes(a.state)
    ? null
    : planLabel(t, a.plan, paid ? a.interval : null);
  const state = t(`org.billing.stateLabel.${a.state}`);
  const openCancel = () => {
    setDialogError(null);
    setMessage(null);
    setDialog({ kind: 'cancel' });
  };
  /** On sale, but too small for what is there now */
  const tooSmall = o.plans.filter((p) => isPaidPlanKey(p.key) && p.overLimits.length > 0);
  const canBuy = canAct && !paid;
  /** After the end of a contract these need fewer members, and nothing larger first */
  const afterMembers =
    a.state === 'ended' ? tooSmall.filter((p) => onlyMembersOver(p.overLimits)) : [];
  /** The plan to go to first. The others are as good, but a page has one main action */
  const mainOffer =
    canBuy && (!chosen || tooSmall.some((p) => p.key === chosen.plan))
      ? !afterMembers.length && (o.fittingPlan ?? 'enterprise')
      : chosen?.plan;
  const names = (plans: { name: string }[]) =>
    plans.map((p) => p.name).join(t('org.billing.listSeparator'));
  const offer = (key: string) => `adm-btn ${key === mainOffer ? 'adm-btn--primary' : ''}`.trim();

  return (
    <>
      {message && <Notice kind={message.kind}>{message.text}</Notice>}
      {busy === 'confirm' && <Notice kind="warn">{t('org.billing.confirming')}</Notice>}
      {busy === 'portal-return' && unpaid && (
        <Notice kind="warn">{t('org.billing.checkingPayment')}</Notice>
      )}

      <SettingsSection title={t('org.billing.current')}>
        <p className="billing__state">
          {title && <strong data-testid="billing-plan">{title}</strong>}
          {title ? (
            <span className={`adm-badge ${STATE_BADGE[a.state]}`} data-testid="billing-state">
              {state}
            </span>
          ) : (
            <strong data-testid="billing-state">{state}</strong>
          )}
        </p>
        <StateExplanation o={o} orgSlug={orgSlug} />
        {o.managed && !o.canManage && <p className="adm-muted">{t('org.billing.ownerOnly')}</p>}
        {canAct && a.state === 'ended' && (
          <p>
            {freeOver.length > 0
              ? t(
                  onlyMembersOver(freeOver)
                    ? 'org.billing.continueFreeMembers'
                    : 'org.billing.continueFreeBlocked',
                  { items: overLimitText(t, locale, freeOver) },
                )
              : t('org.billing.continueFreeNote')}
          </p>
        )}
        {canAct && a.state !== 'free' && (
          <div className="adm-actions">
            {a.state === 'ended' && freeOver.length === 0 && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void continueFree()}>
                {t('org.billing.continueFree')}
              </button>
            )}
            {unpaid && (
              <button
                className="adm-btn adm-btn--primary"
                disabled={!!busy}
                onClick={() => void portal()}
              >
                {t('org.billing.updatePayment')}
              </button>
            )}
            {a.cancelAtPeriodEnd && (
              <>
                <button
                  className={`adm-btn ${unpaid ? '' : 'adm-btn--primary'}`.trim()}
                  disabled={!!busy}
                  onClick={() => void resume()}
                >
                  {t('org.billing.resume')}
                </button>
                <button className="adm-btn" disabled={!!busy} onClick={openCancel}>
                  {t('org.billing.cancel.change')}
                </button>
              </>
            )}
            {a.scheduled && !a.cancelAtPeriodEnd && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void withdrawChange()}>
                {t('org.billing.change.withdraw')}
              </button>
            )}
            {a.hasPaymentAccount && !unpaid && (
              <button className="adm-btn" disabled={!!busy} onClick={() => void portal()}>
                {t('org.billing.portal')}
              </button>
            )}
          </div>
        )}
      </SettingsSection>

      {o.managed && (
        <SettingsSection
          title={t('org.billing.usage.heading')}
          // It says that editing goes on, which is not so after the end of a contract
          help={a.readOnly ? undefined : t('org.billing.usage.note')}
        >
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
                unit="storage"
              />
              {limits.aiMonthlyBudgetYen !== null && (
                <UsageRow
                  label={t('org.billing.usage.ai')}
                  used={Math.ceil(aiUsedYen)}
                  max={limits.aiMonthlyBudgetYen}
                  unit="yen"
                />
              )}
            </tbody>
          </table>
        </SettingsSection>
      )}

      {o.managed && (
        <section className="billing__compare" aria-labelledby="billing-plans" ref={plans}>
          <div className="billing__grid">
            <div className="billing__compare-head">
              <h2 id="billing-plans" className="adm-h2">
                {t('org.billing.plansHeading')}
              </h2>
              {yearly && (
                <IntervalSwitch value={interval} onChange={setInterval} disabled={!!busy} />
              )}
              {canAct && (a.state === 'canceling' || unpaid) && (
                <p className="adm-muted">
                  {t(
                    unpaid
                      ? 'org.billing.changeBlocked.unpaid'
                      : 'org.billing.changeBlocked.canceling',
                  )}
                </p>
              )}
              {canBuy && !o.fittingPlan && (
                <p className="adm-muted">{t('org.billing.noPlanFits')}</p>
              )}
              {canAct && afterMembers.length > 0 && (
                <p className="adm-muted">
                  {t('org.billing.endedMembers', { plan: names(afterMembers) })}
                </p>
              )}
              {canAct &&
                a.state === 'ended' &&
                o.fittingPlan &&
                tooSmall.length > 0 &&
                !afterMembers.length && (
                  <p className="adm-muted">
                    {t('org.billing.endedOver', {
                      plan: PLANS[o.fittingPlan].name,
                      lower: names(tooSmall),
                    })}
                  </p>
                )}
            </div>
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
                    className="billing__plan"
                    data-current={inUse || undefined}
                    data-testid={`plan-${p.key}`}
                  >
                    <h3 className="adm-h2">{p.name}</h3>
                    <p>{t(`org.billing.plans.${p.key}.description`)}</p>
                    <div>
                      <PlanPriceText plan={p} interval={every} />
                      {buyable && yearly && interval !== every && (
                        <p className="billing__price">{t('org.billing.monthlyOnly')}</p>
                      )}
                    </div>
                    <div className="billing__action">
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
                      {canBuy && buyable && (
                        <button
                          className={offer(p.key)}
                          disabled={!!busy || !available || p.overLimits.length > 0}
                          onClick={() => void checkout(buyable, every)}
                        >
                          {busy === `checkout:${p.key}`
                            ? t('org.billing.preparingCheckout')
                            : t('org.billing.subscribe', { plan: p.name })}
                        </button>
                      )}
                      {canAct && buyable && paid && !(inUse && sameInterval) && !scheduled && (
                        <button
                          className={offer(p.key)}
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
                        <button className="adm-btn" disabled={!!busy} onClick={openCancel}>
                          {t('org.billing.changeTo', { plan: p.name })}
                        </button>
                      )}
                      {p.key === 'enterprise' && !inUse && (
                        <a className={offer(p.key)} href="/enterprise">
                          {t('org.billing.contact')}
                        </a>
                      )}
                      {canAct && buyable && !inUse && p.overLimits.length > 0 && (
                        <span>
                          {t('org.billing.overLimits', {
                            items: overLimitText(t, locale, p.overLimits),
                          })}
                        </span>
                      )}
                    </div>
                    <dl className="billing__rows">
                      {planRows(t, locale, p, { agreed: inUse }).map((r) => (
                        <div key={r.key}>
                          <dt>{r.name}</dt>
                          <dd>
                            <PlanValue value={r.value} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      {o.managed && (
        <SettingsSection title={t('org.billing.invoices')} list>
          {!o.invoices ? (
            <p className="adm-muted" data-testid="invoices-restricted">
              {t('org.billing.invoicesRestricted')}
            </p>
          ) : o.invoices.length === 0 ? (
            <p className="adm-muted">{t('org.billing.noInvoices')}</p>
          ) : (
            <table className="adm-table adm-table--stack">
              <thead>
                <tr>
                  <th>{t('org.billing.colIssued')}</th>
                  <th>{t('org.billing.colNumber')}</th>
                  <th>{t('org.billing.colStatus')}</th>
                  <th className="adm-num">{t('org.billing.colAmount')}</th>
                  <th>
                    <span className="vx-visually-hidden">{t('org.billing.colDocument')}</span>
                  </th>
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
                      <td className="adm-nowrap" data-label={t('org.billing.colIssued')}>
                        {date(i.issuedAt, 'medium')}
                      </td>
                      <td data-label={t('org.billing.colNumber')}>{i.number ?? '—'}</td>
                      <td data-label={t('org.billing.colStatus')}>
                        <span className={`adm-badge ${s.cls}`}>{s.label}</span>
                      </td>
                      <td className="adm-num" data-label={t('org.billing.colAmount')}>
                        <span>
                          {money(i.total, i.currency, locale)}
                          {i.refundedAmount > 0 && (
                            <span className="adm-muted">
                              {t('org.billing.refunded', {
                                amount: money(i.refundedAmount, i.currency, locale),
                              })}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="adm-table__actions">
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
        </SettingsSection>
      )}

      {o.managed && (
        <SettingsSection title={t('org.billing.paymentHeading')}>
          <p className="adm-muted">{t('org.billing.paymentNote', { grace: o.graceDays })}</p>
          <p className="adm-muted">{t('org.billing.cancelNote', { retention: o.retentionDays })}</p>
          {canAct && paid && !a.cancelAtPeriodEnd && (
            <button className="adm-btn" disabled={!!busy} onClick={openCancel}>
              {t('org.billing.cancelAtPeriodEnd')}
            </button>
          )}
        </SettingsSection>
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
    </>
  );
}
