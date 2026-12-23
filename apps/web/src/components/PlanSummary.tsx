'use client';

import { useLocale, useT } from '@/i18n/client';
import { perMonthText, planRows, priceParts } from '@/i18n/plan-text';
import type { BillingInterval } from '@/server/billing/plans';
import { Icon } from './Icon';
import type { BillingOverview } from './PlanChange';

/** A plan as the billing API describes it to an organization */
export type PlanCard = BillingOverview['plans'][number];

/** What follows an amount. "/month" stays with it; the note about the tax moves to the next line in one piece */
function PriceUnit({ children }: { children: string }) {
  const [, unit, note] = /^([^（(]*)(.*)$/.exec(children)!;
  return (
    <>
      {unit}
      {note && <span>{note}</span>}
    </>
  );
}

/** The price of a plan for the chosen interval, or why there is none */
export function PlanPriceText({ plan, interval }: { plan: PlanCard; interval: BillingInterval }) {
  const t = useT();
  const locale = useLocale();
  if (plan.key === 'free') {
    const [, amount, after] = /^(\D*\d+)(.*)$/.exec(t('org.billing.freePrice'))!;
    return (
      <p className="billing__price">
        <strong>{amount}</strong>
        {after}
      </p>
    );
  }
  if (!plan.prices) return <p className="billing__price">{t('org.billing.contractPrice')}</p>;
  const price = plan.prices[interval];
  if (price.state !== 'available')
    return <p className="billing__price">{t('org.billing.priceUnavailable')}</p>;
  const { before, amount, after } = priceParts(t, locale, price);
  const perMonth = perMonthText(t, locale, price);
  return (
    <div className="billing__price">
      <p>
        {before}
        <strong>{amount}</strong>
        <PriceUnit>{after}</PriceUnit>
      </p>
      {perMonth && <p>{perMonth}</p>}
    </div>
  );
}

export function PlanValue({ value }: { value: string | boolean }) {
  const t = useT();
  if (typeof value === 'string') return value;
  return (
    <>
      {value ? <Icon name="check" size={16} /> : <span aria-hidden="true">—</span>}
      <span className="vx-visually-hidden">
        {t(value ? 'org.billing.rows.included' : 'org.billing.rows.notIncluded')}
      </span>
    </>
  );
}

/** What a plan includes. The row that somebody came for goes first */
export function PlanContents({ plan, first }: { plan: PlanCard; first?: string }) {
  const t = useT();
  const locale = useLocale();
  const rows = planRows(t, locale, plan).filter((r) => r.value !== false);
  const top = rows.filter((r) => r.key === first);
  return (
    <dl className="adm-rows adm-rows--amounts vx-upgrade__contents">
      {[...top, ...rows.filter((r) => r.key !== first)].map((r) => (
        <div key={r.key} data-first={r.key === first || undefined}>
          <dt>{r.name}</dt>
          <dd>
            <PlanValue value={r.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
