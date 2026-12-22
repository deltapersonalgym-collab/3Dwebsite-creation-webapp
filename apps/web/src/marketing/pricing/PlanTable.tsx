import type { CSSProperties, ReactNode } from 'react';
import type { UiLocale } from '@/i18n/locales';
import { formatNumber, formatYen } from '@/i18n/format';
import { getPublicPlans, type PublicPlan } from '@/server/billing/public-plans';
import type { Place } from '../place';
import { Price } from '../Price';
import { fill, textsOf } from '../texts';

const INTERVALS = ['month', 'year'] as const;
type Interval = (typeof INTERVALS)[number];

/** The address that starts a plan: the account first, for those who have none. */
const startOf = ({ known, href }: Place, plan: PublicPlan['key'], every: Interval) => {
  const billing = `/app?plan=${plan}&every=${every}`;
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
            {plan.price.kind === 'listed' ? (
              INTERVALS.map((every) => (
                <Every key={every} every={every}>
                  <a className="mk-button" href={startOf(place, plan.key, every)}>
                    {fill(words.choose, { plan: plan.name })}
                  </a>
                </Every>
              ))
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

type Row = keyof ReturnType<typeof textsOf>['plans']['rows'];

/** Name of the line, value, and whether the plan is without it. */
function rowsOf(
  { limits: l, features: f, price }: PublicPlan,
  locale: UiLocale,
): [Row, string, boolean?][] {
  const { yes, no, from } = textsOf(locale).plans;
  // Limits of an individual contract are where the talk begins. A narrow column breaks after the number
  const most = (n: string) => (price.kind === 'contract' ? fill(from, { n: `${n}\u200b` }) : n);
  const number = (n: number) => formatNumber(n, locale);
  const has = (on: boolean): [string, boolean] => [on ? yes : no, !on];
  const size =
    l.storageMb < 1000 ? `${number(l.storageMb)} MB` : `${number(l.storageMb / 1000)} GB`;
  return [
    ['sites', most(number(l.sites))],
    [
      'customDomains',
      ...(l.customDomains ? ([most(number(l.customDomains))] as const) : has(false)),
    ],
    ['members', most(number(l.members))],
    ['storageMb', most(size)],
    ['languages', number(l.languages)],
    [
      'ai',
      ...(l.aiMonthlyBudgetYen
        ? ([most(formatYen(l.aiMonthlyBudgetYen, locale))] as const)
        : has(false)),
    ],
    ['badge', f.removeBadge ? no : yes],
    ['approvals', ...has(f.approvals)],
    ['auditLog', ...has(f.auditLog)],
    ['extensions', ...has(f.extensions)],
  ];
}
