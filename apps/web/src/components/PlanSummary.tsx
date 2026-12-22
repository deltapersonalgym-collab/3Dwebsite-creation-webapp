'use client';

import { useLocale, useT } from '@/i18n/client';
import { perMonthText, planContents, priceText } from '@/i18n/plan-text';
import type { BillingInterval } from '@/server/billing/plans';
import type { BillingOverview } from './PlanChange';

/** A plan as the billing API describes it to an organization */
export type PlanCard = BillingOverview['plans'][number];

/** The price of a plan for the chosen interval, or why there is none */
export function PlanPriceText({ plan, interval }: { plan: PlanCard; interval: BillingInterval }) {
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

/** What a plan includes */
export function PlanContents({
  plan,
  className = 'billing__limits',
}: {
  plan: PlanCard;
  className?: string;
}) {
  const t = useT();
  return (
    <ul className={className}>
      {planContents(t, plan).map((row) => (
        <li key={row.key}>{row.text}</li>
      ))}
    </ul>
  );
}
