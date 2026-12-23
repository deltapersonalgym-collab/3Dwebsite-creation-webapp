import type { UiLocale } from '@/i18n/locales';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { SitePage } from '@/site-renderer/SitePage';
import { buildTemplate } from '@/templates';
import { templateStill } from '@/templates/stills';
import { MEASURED } from '../measured';
import { fill, textsOf } from '../texts';
import { Arrival } from './Arrival';

/** The first screen of a published page twice: when it can be read, and once its 3D runs. */
export function Publishing({ locale }: { locale: UiLocale }) {
  const { publishing, templates } = textsOf(locale);
  const { template } = MEASURED;
  const doc = buildTemplate(template, { name: templates.company, lang: locale });
  const home = doc.pages[0]!;
  const number = (n: number, digits = 0) =>
    formatNumber(n, locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const screen = (
    <SitePage
      ctx={{
        doc,
        page: { ...home, sections: home.sections.slice(0, 1) },
        lang: locale,
        mode: 'published',
        framed: true,
        part: true,
        assetUrl: () => null,
        stills: () => ({
          wide: templateStill(template, 'wide'),
          phone: templateStill(template, 'phone'),
        }),
        pageHref: () => '#',
      }}
    />
  );
  return (
    <section className="home-part home-split home-arrival">
      <header className="home-split__side">
        <h2>{publishing.heading}</h2>
        <p>{publishing.text}</p>
      </header>
      <Arrival
        still={screen}
        live={screen}
        words={{
          still: [
            fill(publishing.still, { seconds: number(MEASURED.seconds, 1) }),
            publishing.stillText,
          ],
          live: [publishing.live, publishing.liveText],
        }}
      />
      <div className="home-arrival__facts">
        <dl>
          <div>
            <dt>{publishing.before}</dt>
            <dd>{fill(publishing.kilobytes, { n: number(MEASURED.before) })}</dd>
          </div>
          <div>
            <dt>{publishing.after}</dt>
            <dd>{fill(publishing.kilobytes, { n: number(MEASURED.after) })}</dd>
          </div>
        </dl>
        <p className="home-note">
          {fill(publishing.conditions, {
            template: templates.names[template],
            down: number(MEASURED.down, 1),
            rtt: MEASURED.rtt,
            cpu: MEASURED.cpu,
            runs: MEASURED.runs,
            date: formatDateTime(new Date(`${MEASURED.date}T00:00:00Z`), locale, {
              style: 'long',
              dateOnly: true,
              timeZone: 'UTC',
            }),
          })}
        </p>
      </div>
    </section>
  );
}
