import type { UiLocale } from '@/i18n/locales';
import { getPublicPlans } from '@/server/billing/public-plans';
import { Price } from '../Price';
import { textsOf } from '../texts';

/** The four plans side by side: what each costs and whom it suits. The pricing page compares them. */
export async function Plans({
  locale,
  href,
}: {
  locale: UiLocale;
  href: (path: string) => string;
}) {
  const { plans } = textsOf(locale);
  const list = await getPublicPlans(locale);
  return (
    <section className="home-part">
      <header className="home-part__head">
        <h2>{plans.heading}</h2>
        <p>{plans.text}</p>
      </header>
      <ul className="home-plans" role="list">
        {list.map(({ key, name, price }) => (
          <li key={key}>
            <h3>{name}</h3>
            <p className="mk-price">
              <Price price={price} />
            </p>
            <p className="home-plans__who">{plans.who[key]}</p>
          </li>
        ))}
      </ul>
      <a className="mk-button" href={href('/pricing')}>
        {plans.compare}
      </a>
    </section>
  );
}
