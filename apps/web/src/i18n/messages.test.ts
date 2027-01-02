import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from './locales';
import { ALL_MESSAGES, messagesFor } from './messages';
import { WITHOUT_AI } from './messages/without-ai';
import { OFFICIAL_TEXTS } from './official-extensions';
import { TEXTS } from '@/marketing/texts';
import { SERVER_ERRORS } from '@/server/error-texts';

type Tree = { [k: string]: string | Tree };
const leaves = (tree: Tree, path = ''): [string, string][] =>
  Object.entries(tree).flatMap(([k, v]) =>
    typeof v === 'string' ? [[`${path}${k}`, v] as [string, string]] : leaves(v, `${path}${k}.`),
  );
/** The braces inside a plural form hold text, not values: `{count, plural, one {place} other {# places}}` */
const PLURAL = /\{(\w+), plural, (?:[=\w]+ \{[^{}]*\}\s*)+\}/g;
/** The values a text needs: `{plan}`, `{max, plural, …}` */
const params = (text: string) =>
  [
    ...new Set(
      [...text.replace(PLURAL, '{$1}').matchAll(/\{([A-Za-z]\w*)\s*[,}]/g)].map((m) => m[1]!),
    ),
  ].sort();

describe('messages', () => {
  it('need the same values in every language', () => {
    const wrong: string[] = [];
    for (const [name, m] of Object.entries({
      ...ALL_MESSAGES,
      marketing: TEXTS,
      server: SERVER_ERRORS,
      official: OFFICIAL_TEXTS,
    })) {
      const ja = new Map(leaves(m.ja as Tree));
      for (const locale of UI_LOCALES)
        for (const [key, text] of leaves(m[locale] as Tree))
          if (params(text).join() !== params(ja.get(key)!).join())
            wrong.push(`${locale} ${name}.${key}: ${params(text)} ≠ ${params(ja.get(key)!)}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('messages of a product without AI', () => {
  /** What is only there with AI, by the beginning of its key */
  const ONLY_WITH_AI = [
    'errors.ai_',
    'errors.email_unverified',
    'studio.ai.',
    'studio.history.source.ai',
    'studio.lang.translating',
    'studio.lang.retranslate',
    'canvas.view.suggestion',
    'canvas.part.ai',
    'panels.title.ai',
    'panels.ai.',
    'panels.languages.translate',
    'panels.languages.ask',
    'inspector.ai.',
    'editor.ai.',
    'demo.account.ai.',
    'demo.account.draft.',
    'demo.account.translate.',
    'upgrade.title.ai',
    'upgrade.ai',
    'org.billing.usage.ai',
    'org.billing.rows.ai',
    'org.audit.categories.ai',
    'org.audit.actions.site_revision_ai',
    'org.audit.actions.ai_',
    'content.facts.source.ai_suggested',
    'marketing.stage.brief.',
    'marketing.plans.rows.ai',
    'marketing.pricingPage.questions.ai.',
    'server.ai_',
  ];
  /** Visits that an AI assistant sends to a published site. That is not ours */
  const OTHERS = ['extend.insights.trafficSource.ai'];

  const AI = /\bAI(?![a-z])/;
  const speaking = new Set(
    Object.entries({ ...ALL_MESSAGES, marketing: TEXTS, server: SERVER_ERRORS }).flatMap(
      ([name, m]) =>
        UI_LOCALES.flatMap((l) =>
          leaves(m[l] as Tree)
            .filter(([, text]) => AI.test(text))
            .map(([key]) => `${name}.${key}`),
        ),
    ),
  );

  it('do not speak of it, but for what is only there with it', () => {
    const known = [...Object.keys(WITHOUT_AI), ...OTHERS];
    const rest = [...speaking].filter(
      (key) => !known.includes(key) && !ONLY_WITH_AI.some((start) => key.startsWith(start)),
    );
    expect(rest).toEqual([]);
  });

  it('are other texts only where the usual one speaks of it', () => {
    expect(Object.keys(WITHOUT_AI).filter((key) => !speaking.has(key))).toEqual([]);
    expect(
      ONLY_WITH_AI.filter((start) => ![...speaking].some((key) => key.startsWith(start))),
    ).toEqual([]);
    for (const locale of UI_LOCALES) {
      const usual = new Map(leaves(messagesFor(locale, { ai: true })));
      const without = leaves(messagesFor(locale, { ai: false }));
      expect(without).toHaveLength(usual.size);
      for (const [key, text] of without)
        if (key in WITHOUT_AI) {
          expect(text, `${locale} ${key}`).not.toMatch(AI);
          expect(params(text), `${locale} ${key}`).toEqual(params(usual.get(key)!));
        } else expect(text, `${locale} ${key}`).toBe(usual.get(key));
    }
  });
});
