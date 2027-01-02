import { Fragment, type ReactNode } from 'react';
import { formatDateTime } from '@/i18n/format';
import type { Place } from '../place';
import { PublicPage } from '../PublicPage';
import { fill, textsOf } from '../texts';
import { DISCLOSURE } from './disclosure';
import { legalFacts } from './facts';
import { PRIVACY } from './privacy';
import { TERMS } from './terms';
import type { LegalBlock, LegalDocument } from './text';
import './legal.css';

/** The three documents, and the day from which the present text applies. */
const DOCUMENTS = {
  terms: { text: TERMS, since: '2026-12-22' },
  privacy: { text: PRIVACY, since: '2026-12-22' },
  disclosure: { text: DISCLOSURE, since: null },
} satisfies Record<string, { text: LegalDocument; since: string | null }>;

export function LegalPage({ place, name }: { place: Place; name: keyof typeof DOCUMENTS }) {
  const { locale, href } = place;
  const { legal } = textsOf(locale);
  const { heading, article } = legal[name];
  const { text, since } = DOCUMENTS[name];
  const { lead, sections } = text[locale](legalFacts());
  return (
    <PublicPage place={place}>
      <article className="legal">
        <header>
          <h1>{heading}</h1>
          {lead && <p>{lead}</p>}
        </header>
        {sections.map((section, i) => (
          <section key={i} id={section.heading && `${i + 1}`}>
            {section.heading && (
              <h2>{fill(article, { n: String(i + 1), title: section.heading })}</h2>
            )}
            <div>
              {section.blocks.map((block, j) => (
                <Block key={j} block={block} href={href} />
              ))}
            </div>
          </section>
        ))}
        {since && (
          <p className="legal__since">
            {fill(legal.since, {
              date: formatDateTime(since, locale, {
                style: 'long',
                dateOnly: true,
                timeZone: 'UTC',
              }),
            })}
          </p>
        )}
      </article>
    </PublicPage>
  );
}

function Block({ block, href }: { block: LegalBlock; href: Place['href'] }) {
  if (typeof block === 'string') return <p>{linked(block, href)}</p>;
  if ('rows' in block)
    return (
      <dl>
        {block.rows.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{linked(text, href)}</dd>
          </div>
        ))}
      </dl>
    );
  const [List, items] =
    'steps' in block ? (['ol', block.steps] as const) : (['ul', block.points] as const);
  return (
    <List>
      {items.map((text) => (
        <li key={text}>{linked(text, href)}</li>
      ))}
    </List>
  );
}

/** `[words](/path)` becomes a link in the language of the page. */
function linked(text: string, href: Place['href']): ReactNode {
  return text.split(/(\[[^\]]+\]\(\/[a-z]*\))/).map((part, i) => {
    const [, words, path] = /^\[([^\]]+)\]\((\/[a-z]*)\)$/.exec(part) ?? [];
    return path ? (
      <a key={i} className="mk-link" href={href(path)}>
        {words}
      </a>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    );
  });
}
