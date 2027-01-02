import type { CSSProperties, ReactNode } from 'react';
import { withChoice, type PlanChoice } from '@/lib/plan-choice';
import {
  BILLING_INTERVALS as INTERVALS,
  isPaidPlanKey,
  type BillingInterval as Interval,
  type PaidPlanKey,
} from '@/server/billing/plans';
import { getPublicPlans, type PublicPlan } from '@/server/billing/public-plans';
import type { Place } from '../place';
import { Price } from '../Price';
import { fill, textsOf } from '../texts';
import { rowsOf } from './rows';

/** The address that starts a plan: the account first, for those who have none. */
const startOf = ({ known, href }: Place, choice: PlanChoice) => {
  const billing = withChoice('/app', choice);
  return known ? billing : `${href('/signup')}?next=${encodeURIComponent(billing)}`;
};

/**
 * What each plan costs and contains. The lines of the four stand side by side at every width: below
 * their plan on large screens, under one name for all four on phones.
 */
export async function PlanTable({ place }: { place: Place }) {
  const { locale, known, href } = place;
  const { plans: words, header } = textsOf(locale);
  const plans = await getPublicPlans(locale);
  const yearly = plans.some(({ price: p }) => p.kind === 'listed' && p.year.state === 'available');
  return (
    <div className="pricing" data-every={yearly ? undefined : 'month'}>
      {yearly && (
        <fieldset className="pricing-every">
          <legend className="vx-visually-hidden">{words.interval}</legend>
          {INTERVALS.map((every) => (
            <label key={every}>
              <input type="radio" name="every" value={every} defaultChecked={every === 'month'} />
              <span>{words[every]}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="pricing-plans">
        <p className="pricing-names" aria-hidden>
          {plans.map(({ key, name }) => (
            <span key={key}>{name}</span>
          ))}
        </p>
        {plans.map((plan, i) => (
          <section
            key={plan.key}
            aria-labelledby={`plan-${plan.key}`}
            style={{ '--plan': i + 1 } as CSSProperties}
          >
            <h2 id={`plan-${plan.key}`}>{plan.name}</h2>
            {plan.price.kind === 'listed' ? (
              INTERVALS.map((every) => (
                <Every key={every} every={every}>
                  <Listed price={plan.price} every={every} yearly={words.yearly} />
                </Every>
              ))
            ) : (
              <p className="mk-price">
                <Price price={plan.price} />
              </p>
            )}
            <p className="pricing-who">{words.who[plan.key]}</p>
            {isPaidPlanKey(plan.key) ? (
              <Choose
                place={place}
                plan={plan.key}
                label={fill(words.choose, { plan: plan.name })}
              />
            ) : plan.price.kind === 'contract' ? (
              <a className="mk-button" href={href('/enterprise')}>
                {words.contact}
              </a>
            ) : (
              <a className="mk-button" href={known ? '/app' : href('/signup')}>
                {known ? header.workspace : words.start}
              </a>
            )}
            <dl>
              {rowsOf(plan, locale).map(([key, value, off], row) => (
                <div
                  key={key}
                  data-off={off || undefined}
                  style={{ '--row': row } as CSSProperties}
                >
                  <dt>{words.rows[key]}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}

function Choose({ place, plan, label }: { place: Place; plan: PaidPlanKey; label: string }) {
  return INTERVALS.map((every) => (
    <Every key={every} every={every}>
      <a className="mk-button" href={startOf(place, { plan, every })}>
        {label}
      </a>
    </Every>
  ));
}

/** Shown while this way of paying is chosen. */
function Every({ every, children }: { every: Interval; children: ReactNode }) {
  return (
    <div className="pricing-one" data-for={every}>
      {children}
    </div>
  );
}

function Listed({
  price,
  every,
  yearly,
}: {
  price: PublicPlan['price'];
  every: Interval;
  yearly: string;
}) {
  if (price.kind !== 'listed') return null;
  const { year, yearlySaving } = price;
  const perMonth = year.state === 'available' ? year.perMonthText : null;
  const note = every === 'year' ? yearlySaving?.text : perMonth && fill(yearly, { perMonth });
  return (
    <>
      <p className="mk-price">
        <Price price={price} interval={every} />
      </p>
      {note && <p className="pricing-note">{note}</p>}
    </>
  );
}
