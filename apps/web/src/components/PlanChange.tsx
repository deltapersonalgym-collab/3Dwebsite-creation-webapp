'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useFormat, useLocale, useT } from '@/i18n/client';
import { money, planLabel } from '@/i18n/plan-text';
import { apiFetch, ApiError } from '@/lib/api-client';
import type { Json } from '@/lib/json';
import { BILLING_INTERVALS, type BillingInterval, type PaidPlanKey } from '@/server/billing/plans';
import type {
  BillingOverview as Overview,
  PlanChangePreview as Preview,
} from '@/server/services/billing';

export type BillingOverview = Json<Overview>;
export type PlanChangePreview = Json<Preview>;

/** Choice between monthly and yearly payment */
export function IntervalSwitch({
  value,
  onChange,
  disabled,
  className = 'adm-row',
}: {
  value: BillingInterval;
  onChange: (interval: BillingInterval) => void;
  disabled?: boolean;
  className?: string;
}) {
  const t = useT();
  const name = useId();
  return (
    <fieldset className={className} style={{ border: 0, padding: 0, margin: 0 }}>
      <legend>{t('org.billing.intervalLegend')}</legend>
      {BILLING_INTERVALS.map((i) => (
        <label key={i} className="adm-row">
          <input
            type="radio"
            name={name}
            value={i}
            checked={value === i}
            disabled={disabled}
            onChange={() => onChange(i)}
          />
          {t(`org.billing.intervalName.${i}`)}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Confirm a change of plan or interval on a running subscription: what Stripe charges now, when the change applies and
 * what follows. The button comes only after the amounts. Shown in a dialog by the billing page and the upgrade prompt.
 */
export function PlanChange({
  orgId,
  plan,
  interval,
  onDone,
  onKeep,
  onBusy,
}: {
  orgId: string;
  plan: PaidPlanKey;
  interval: BillingInterval;
  /** `change` is null if there was nothing to change (done in another window) */
  onDone: (overview: BillingOverview, change: PlanChangePreview | null) => void;
  onKeep: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const fmt = useFormat();
  const base = `/api/v1/orgs/${orgId}/billing`;
  const [preview, setPreview] = useState<PlanChangePreview | null>(null);
  const [error, setError] = useState<{ text: string; payUrl: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  // One ID per amount shown: a confirmation that is repeated after a lost connection is charged once
  const requestId = useRef('');
  const done = useRef<typeof onDone | null>(null);
  useEffect(() => {
    done.current = onDone;
    // After the dialog is closed, a late answer changes nothing any more
    return () => void (done.current = null);
  }, [onDone]);

  const show = useCallback(
    (e: unknown) => {
      const payUrl =
        e instanceof ApiError ? (e.details as { payUrl?: string | null } | null)?.payUrl : null;
      setError({
        text: e instanceof ApiError ? e.message : t('org.billing.failed'),
        payUrl: payUrl ?? null,
      });
    },
    [t],
  );

  const load = useCallback(async () => {
    setPreview(null);
    const { preview: p } = await apiFetch<{ preview: PlanChangePreview | null }>(
      `${base}/plan/preview`,
      { body: { plan, interval } },
    );
    if (!done.current) return;
    if (!p) {
      const overview = await apiFetch<BillingOverview>(base);
      return done.current?.(overview, null);
    }
    requestId.current = crypto.randomUUID();
    setPreview(p);
  }, [base, plan, interval]);

  useEffect(() => {
    setError(null);
    load().catch(show);
  }, [load, show]);

  async function confirm(p: PlanChangePreview) {
    setBusy(true);
    onBusy?.(true);
    setError(null);
    try {
      const overview = await apiFetch<BillingOverview>(`${base}/plan`, {
        body: {
          plan,
          interval,
          mode: p.mode,
          prorationDate: p.prorationDate ?? undefined,
          requestId: requestId.current,
        },
      });
      done.current?.(overview, p);
    } catch (e) {
      show(e);
      // The answer was a clear no: calculate again. After a lost connection the same confirmation can be repeated
      if (e instanceof ApiError && (e.status === 402 || e.status === 409))
        await load().catch(() => null);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  }

  const to = planLabel(t, plan, interval);
  const date = (s: string) => fmt.dateTime(s, { style: 'long', dateOnly: true });
  const amount = (n: number) => money(n, preview!.currency, locale);
  const label = (p: PlanChangePreview) =>
    p.mode === 'period_end'
      ? t('org.billing.change.schedule')
      : p.dueNow > 0
        ? t('org.billing.change.pay', { amount: amount(p.dueNow) })
        : t('org.billing.change.apply');

  return (
    <div className="adm-stack" aria-busy={busy || (!preview && !error)}>
      {error && (
        <div role="alert" className="adm-alert adm-alert--error">
          {error.text}{' '}
          {error.payUrl && (
            <a href={error.payUrl} target="_blank" rel="noreferrer noopener">
              {t('org.billing.change.openInvoice')}
            </a>
          )}
        </div>
      )}
      {!preview && !error && <p role="status">{t('org.billing.change.loading')}</p>}
      {preview && (
        <>
          <p style={{ margin: 0 }}>
            {preview.mode === 'immediate'
              ? t('org.billing.change.effectNow', { plan: to })
              : t('org.billing.change.effectLater', {
                  plan: to,
                  current: planLabel(t, preview.from.plan, preview.from.interval),
                  date: date(preview.effectiveAt),
                })}
          </p>
          <table className="adm-table" data-testid="change-amounts">
            <tbody>
              <tr>
                <th scope="row">{t('org.billing.change.dueNow')}</th>
                <td>
                  <strong data-testid="due-now">{amount(preview.dueNow)}</strong>
                </td>
              </tr>
              {preview.credit > 0 && (
                <tr>
                  <th scope="row">
                    {t('org.billing.change.credit', {
                      current: planLabel(t, preview.from.plan, preview.from.interval),
                    })}
                  </th>
                  <td>{amount(-preview.credit)}</td>
                </tr>
              )}
              {preview.next.at && (
                <tr>
                  <th scope="row">{t('org.billing.change.next')}</th>
                  <td>
                    {t('org.billing.change.nextValue', {
                      date: date(preview.next.at),
                      amount: amount(preview.next.amount),
                    })}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {preview.creditLeft > 0 && (
            <p style={{ margin: 0 }}>
              {t('org.billing.change.creditLeft', { amount: amount(preview.creditLeft) })}
            </p>
          )}
        </>
      )}
      <div className="adm-row">
        {preview && (
          <button
            type="button"
            className="adm-btn adm-btn--primary"
            disabled={busy}
            onClick={() => void confirm(preview)}
          >
            {busy ? t('org.billing.changing') : label(preview)}
          </button>
        )}
        <button type="button" className="adm-btn" disabled={busy} onClick={onKeep}>
          {t('org.billing.change.keep')}
        </button>
      </div>
    </div>
  );
}
