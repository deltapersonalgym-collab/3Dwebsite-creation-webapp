import type { UiLocale } from '@/i18n/locales';
import { textsOf } from '../texts';

/** What the product does once a site is online. */
export function Operations({ locale }: { locale: UiLocale }) {
  const { heading, items, note } = textsOf(locale).operations;
  return (
    <section className="home-part home-split">
      <header className="home-split__side">
        <h2>{heading}</h2>
      </header>
      <div>
        <dl className="home-list">
          {Object.entries(items).map(([key, { title, text }]) => (
            <div key={key}>
              <dt>{title}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p className="home-note">{note}</p>
      </div>
    </section>
  );
}
