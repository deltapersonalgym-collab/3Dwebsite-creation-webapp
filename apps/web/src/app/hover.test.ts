import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SRC = path.join(process.cwd(), 'src');

/** The selectors that speak of hovering outside of `@media (hover: hover)` */
function unguarded(css: string): string[] {
  const found: string[] = [];
  const open: string[] = [];
  let from = 0;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === ';') from = i + 1;
    if (c === '}') {
      open.pop();
      from = i + 1;
    }
    if (c !== '{') continue;
    const selector = text.slice(from, i).trim();
    if (selector.includes(':hover') && !open.some((o) => o.includes('(hover: hover)')))
      found.push(selector);
    open.push(selector);
    from = i + 1;
  }
  return found;
}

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
