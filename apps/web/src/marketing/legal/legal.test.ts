import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { legalProblems, parseProcessors, PROCESSOR_ROLES } from '@/lib/legal';
import { PUBLIC_PAGES } from '@/lib/public-pages';
import { parseConfig } from '@/server/config';
import { DISCLOSURE } from './disclosure';
import { legalFacts } from './facts';
import { PRIVACY } from './privacy';
import { TERMS } from './terms';
import type { LegalBlock, LegalText } from './text';

const COMPANIES = PROCESSOR_ROLES.map((role) => `${role}=Example ${role}, Inc. (US)`).join('; ');
const settings = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  SESSION_SECRET: 'x'.repeat(40),
  LEGAL_SELLER: 'Example Inc.',
  LEGAL_REPRESENTATIVE: 'Example Person',
  LEGAL_ADDRESS: 'Example Street 1',
  LEGAL_PHONE: '000-0000-0000',
  LEGAL_EMAIL: 'legal@example.com',
  LEGAL_PROCESSORS: COMPANIES,
  BILLING_GRACE_DAYS: '11',
  BILLING_RETENTION_DAYS: '31',
  ORG_DELETION_GRACE_DAYS: '13',
  EMAIL_RETENTION_DAYS: '91',
  ORG_EXPORT_RETENTION_DAYS: '17',
  SALES_INQUIRY_RETENTION_DAYS: '366',
  SESSION_MAX_HOURS: '456',
};
const facts = legalFacts(parseConfig(settings));
const withoutAi = legalFacts(parseConfig({ ...settings, AI_DRIVER: 'none' }));
const DOCUMENTS = { terms: TERMS, privacy: PRIVACY, disclosure: DISCLOSURE };

const wordsOf = (block: LegalBlock): string[] =>
  typeof block === 'string'
    ? [block]
    : 'rows' in block
      ? block.rows.flat()
      : 'steps' in block
        ? block.steps
        : block.points;
const allWords = ({ lead = '', sections }: LegalText) =>
  [lead, ...sections.flatMap((s) => [s.heading ?? '', ...s.blocks.flatMap(wordsOf)])].join('\n');
const shape = ({ lead, sections }: LegalText) => [
  !!lead,
  sections.map((s) => [
    !!s.heading,
    s.blocks.map((b) => [typeof b === 'string' ? 'text' : Object.keys(b)[0], wordsOf(b).length]),
  ]),
];

describe('the legal pages', () => {
  it.each(Object.entries(DOCUMENTS))('%s says the same in every language', (_, document) => {
    for (const f of [facts, withoutAi])
      for (const l of UI_LOCALES) expect(shape(document[l](f)), l).toEqual(shape(document.ja(f)));
  });

  it.each(UI_LOCALES)('do not speak of AI where the product has none (%s)', (l) => {
    expect(allWords(PRIVACY[l](facts))).toContain('AI');
    expect(allWords(PRIVACY[l](withoutAi))).not.toContain('AI');
    // What stays: customers' content is not used to train AI
    const about = (f: typeof facts) =>
      allWords(TERMS[l](f))
        .split('\n')
        .filter((w) => w.includes('AI'));
    expect(about(facts).length).toBeGreaterThan(4);
    expect(about(withoutAi)).toEqual([expect.stringMatching(/学習|train|학습/)]);
  });

  it.each(UI_LOCALES)(
    'name the company, its services and the periods of the settings (%s)',
    (l) => {
      const terms = allWords(TERMS[l](facts));
      for (const said of ['Example Inc.', 'legal@example.com', '11', '31'])
        expect(terms).toContain(said);
      const privacy = allWords(PRIVACY[l](facts));
      for (const role of PROCESSOR_ROLES) expect(privacy).toContain(`Example ${role}, Inc. (US)`);
      for (const said of [
        'Example Person',
        'Example Street 1',
        '13',
        '17',
        '19',
        '31',
        '91',
        '366',
      ])
        expect(privacy).toContain(said);
      const seller = allWords(DISCLOSURE[l](facts));
      for (const said of ['Example Inc.', 'Example Person', 'Example Street 1', '000-0000-0000'])
        expect(seller).toContain(said);
    },
  );

  it.each(UI_LOCALES)('lead to pages that exist, and name the screen as it is called (%s)', (l) => {
    const words = Object.values(DOCUMENTS)
      .map((d) => allWords(d[l](facts)))
      .join('\n');
    const links = [...words.matchAll(/\]\(([^)]*)\)/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(3);
    for (const link of links) expect(PUBLIC_PAGES).toContain(link);
    const { title } = messagesFor(l).org.billing;
    for (const document of [TERMS, DISCLOSURE])
      expect(allWords(document[l](facts))).toContain(title);
  });

  it('show which setting is missing', () => {
    const none = legalFacts(
      parseConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        SESSION_SECRET: 'x'.repeat(40),
      }),
    );
    expect(none.seller).toBe('[LEGAL_SELLER]');
    expect(none.processors.ai).toBe('[LEGAL_PROCESSORS: ai]');
  });
});

describe('the settings behind them', () => {
  it('name one company per role', () => {
    expect(parseProcessors(' hosting = A, Inc. (US) ;; mail=B (JP)=x; ')).toEqual({
      processors: { hosting: 'A, Inc. (US)', mail: 'B (JP)=x' },
      problems: [],
    });
    expect(parseProcessors('server=A; hosting=; mail=A; mail=B').problems).toHaveLength(3);
  });

  it('are complete before a public deployment starts', () => {
    expect(legalProblems({}).join('\n')).toMatch(
      /LEGAL_SELLER[\s\S]*LEGAL_REPRESENTATIVE[\s\S]*LEGAL_ADDRESS[\s\S]*LEGAL_PHONE[\s\S]*LEGAL_EMAIL[\s\S]*hosting・database・storage・mail・payments・ai/,
    );
    const whole = {
      LEGAL_SELLER: 'A',
      LEGAL_REPRESENTATIVE: 'B',
      LEGAL_ADDRESS: 'C',
      LEGAL_PHONE: 'D',
      LEGAL_EMAIL: 'E',
      LEGAL_PROCESSORS: COMPANIES,
    };
    expect(legalProblems(whole)).toEqual([]);
    expect(legalProblems({ ...whole, LEGAL_PROCESSORS: 'hosting=A' })).toHaveLength(1);
    const others = COMPANIES.replace(/; ai=.*/, '');
    expect(legalProblems({ ...whole, LEGAL_PROCESSORS: others }).join()).toContain('ai の事業者');
    expect(legalProblems({ ...whole, LEGAL_PROCESSORS: others, AI_DRIVER: 'none' })).toEqual([]);
    // The values of the example file, which nobody has replaced
    expect(legalProblems({ ...whole, LEGAL_SELLER: '<会社名>' })).toEqual([
      'LEGAL_SELLER に見本の <…> が残っています',
    ]);
  });
});
