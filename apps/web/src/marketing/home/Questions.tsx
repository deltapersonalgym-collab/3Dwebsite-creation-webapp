import type { UiLocale } from '@/i18n/locales';
import { COUNTS } from '../pictures-document';
import { fill, textsOf } from '../texts';

export function Questions({
  heading,
  items,
}: {
  heading: string;
  items: Record<string, { q: string; a: string }>;
}) {
  return (
    <section className="home-part home-split">
      <header className="home-split__side">
        <h2>{heading}</h2>
      </header>
      <div className="home-list">
        {Object.entries(items).map(([key, { q, a }]) => (
          <details key={key}>
            <summary>{q}</summary>
            <p>{fill(a, COUNTS)}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function HomeQuestions({ locale }: { locale: UiLocale }) {
  return <Questions {...textsOf(locale).faq} />;
}
