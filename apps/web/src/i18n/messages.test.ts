import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from './locales';
import { ALL_MESSAGES } from './messages';
import { TEXTS } from '@/marketing/texts';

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
    for (const [name, m] of Object.entries({ ...ALL_MESSAGES, marketing: TEXTS })) {
      const ja = new Map(leaves(m.ja as Tree));
      for (const locale of UI_LOCALES)
        for (const [key, text] of leaves(m[locale] as Tree))
          if (params(text).join() !== params(ja.get(key)!).join())
            wrong.push(`${locale} ${name}.${key}: ${params(text)} ≠ ${params(ja.get(key)!)}`);
    }
    expect(wrong).toEqual([]);
  });
});
