import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cssRules } from '../../test/css';

const SRC = path.join(process.cwd(), 'src');
const sources = (...endings: string[]) =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => endings.some((e) => f.endsWith(e)) && !/\.test\.|\/eval\//.test(f))
    .map((file) => ({ file, text: readFileSync(path.join(SRC, file), 'utf8') }));

/** The selectors that speak of hovering outside of `@media (hover: hover)` */
const unguarded = (css: string) =>
  cssRules(css)
    .filter(({ selector }) => selector.includes(':hover'))
    .filter(({ around }) => !around.some((rule) => rule.includes('(hover: hover)')))
    .map(({ selector }) => selector);

// A finger does not hover: the browser gives what it has touched last the look of :hover, and the button stays like that
it('looks for hovering are only for devices that can hover', () => {
  const files = sources('.css');
  expect(files.length).toBeGreaterThan(20);
  expect(files.flatMap(({ file, text }) => unguarded(text).map((s) => `${file}: ${s}`))).toEqual(
    [],
  );
  expect(unguarded('a:hover { } @media (hover: hover) { b:hover { } } c:hover { }')).toEqual([
    'a:hover',
    'c:hover',
  ]);
});

// WebKit solves it wrongly as soon as a length depends on the box around it. No other browser shows that
it('a ratio of two lengths goes through the typed angle of .vx-fit', () => {
  const wrong = /tan\(\s*atan2\(/;
  expect(
    sources('.css', '.tsx', '.ts')
      .filter(({ text }) => wrong.test(text))
      .map((f) => f.file),
  ).toEqual([]);
  expect('scale(tan(atan2(100cqw, 1280px)))').toMatch(wrong);
});

// A registered name means the same everywhere, also on the pages of customers that are drawn inside of ours
it('names with a type of their own begin with --vx-', () => {
  const names = sources('.css').flatMap(({ text }) =>
    [...text.matchAll(/@property\s+(--[\w-]+)/g)].map((m) => m[1]!),
  );
  expect(names).toContain('--vx-angle');
  expect(names.filter((name) => !name.startsWith('--vx-'))).toEqual([]);
});
