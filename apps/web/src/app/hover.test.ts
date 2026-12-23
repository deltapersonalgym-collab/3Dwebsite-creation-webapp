import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { cssRules } from '../../test/css';

const SRC = path.join(process.cwd(), 'src');

/** The selectors that speak of hovering outside of `@media (hover: hover)` */
const unguarded = (css: string) =>
  cssRules(css)
    .filter(({ selector }) => selector.includes(':hover'))
    .filter(({ around }) => !around.some((rule) => rule.includes('(hover: hover)')))
    .map(({ selector }) => selector);

// A finger does not hover: the browser gives what it has touched last the look of :hover, and the button stays like that
it('looks for hovering are only for devices that can hover', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) =>
    f.endsWith('.css'),
  );
  expect(files.length).toBeGreaterThan(20);
  const wrong = files.flatMap((f) =>
    unguarded(readFileSync(path.join(SRC, f), 'utf8')).map((s) => `${f}: ${s}`),
  );
  expect(wrong).toEqual([]);
  expect(unguarded('a:hover { } @media (hover: hover) { b:hover { } } c:hover { }')).toEqual([
    'a:hover',
    'c:hover',
  ]);
});
