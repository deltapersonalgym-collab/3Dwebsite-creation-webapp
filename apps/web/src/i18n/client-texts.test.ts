import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '..');
const app = path.join(src, 'app');

const local = (from: string, name: string) => {
  const base = name.startsWith('@/')
    ? path.join(src, name.slice(2))
    : path.resolve(path.dirname(from), name);
  return ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((e) => base + e).find(existsSync);
};
/** Whether this file, or anything it draws with, asks for the texts in the browser. */
function asks(file: string, seen = new Set<string>()): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const text = readFileSync(file, 'utf8');
  if (/\buse(?:T|Locale|SetLocale|IntlLocale|Format|Labels)\(/.test(text)) return true;
  // What it draws gets the texts from it
  if (text.includes('<I18nProvider')) return false;
  return [...text.matchAll(/ from '((?:@\/|\.{1,2}\/)[^']+)'/g)].some(([, name]) => {
    const found = local(file, name!);
    return !!found?.endsWith('.tsx') && asks(found, seen);
  });
}
const layouts = (page: string): string[] => {
  const all: string[] = [];
  for (let dir = path.dirname(page); dir.startsWith(app); dir = path.dirname(dir)) {
    const file = path.join(dir, 'layout.tsx');
    if (existsSync(file)) all.push(file);
  }
  return all;
};

describe('texts for client components', () => {
  const pages = readdirSync(app, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && ['page.tsx', 'error.tsx', 'not-found.tsx'].includes(e.name))
    .map((e) => path.join(e.parentPath, e.name));

  it('are there for every page that asks for them, and not in the layout of all pages', () => {
    expect(readFileSync(path.join(app, 'layout.tsx'), 'utf8')).not.toContain('I18nProvider');
    const asking = pages.filter((p) => asks(p) || layouts(p).some((l) => asks(l)));
    expect(asking.length).toBeGreaterThan(20);
    const without = asking.filter(
      (p) => ![p, ...layouts(p)].some((f) => readFileSync(f, 'utf8').includes('<ClientTexts>')),
    );
    expect(without.map((p) => path.relative(app, p))).toEqual([]);
  });
});
