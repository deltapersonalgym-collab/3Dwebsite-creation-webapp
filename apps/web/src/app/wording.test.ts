import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * docs/DESIGN.md, chapter 8: words that promise something without saying anything, and emoji.
 * The search goes over the source and not over the messages alone: a text can also stand in a component, a mail or a
 * script of a published page.
 */
const WORDS = [
  /革新|シームレス|次世代|解き放|実現します|最先端|究極|圧倒的|業界初|世界初|業界最|魔法のよう|ワンランク上|今すぐ始め|簡単 ?[3３] ?ステップ/,
  /revolution|seamless|next[- ]gen|unleash|unlock (?:your|the)\b|elevate|effortless|supercharge|empower|game[- ]chang|cutting[- ]edge|world[- ]class|blazing|get started today/i,
  /혁신|차세대|최첨단|끊김 ?없|지금 바로 시작|압도적/,
];
/** Signs that belong to a text are none: the marks of rights, arrows on keys, the notes and stars of a typeface. */
const EMOJI = /(?![©®™↔↕↩↪])\p{Extended_Pictographic}/u;

/** They hold these words to keep them out, or every character there is. */
const EXCEPT = [/^server\/ai\//, /^server\/fonts\/frequent\.ts$/, /\.test\.tsx?$/];

const SRC = path.resolve(import.meta.dirname, '..');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.split(path.sep).join('/'))
  .filter((file) => /\.(tsx?|css)$/.test(file) && !EXCEPT.some((e) => e.test(file)));

describe('the words of the product', () => {
  it('promise nothing empty, and come without emoji', () => {
    expect(files.length).toBeGreaterThan(600);
    const found: string[] = [];
    for (const file of files)
      readFileSync(path.join(SRC, file), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          const hit = [...WORDS, EMOJI].map((e) => line.match(e)?.[0]).find(Boolean);
          if (hit) found.push(`${file}:${i + 1} ${hit}`);
        });
    expect(found).toEqual([]);
  });

  it('are found where they are', () => {
    for (const text of ['シームレスな体験', 'Unleash your ideas', '차세대 웹', '公開しました🎉'])
      expect(
        [...WORDS, EMOJI].some((e) => e.test(text)),
        text,
      ).toBe(true);
    for (const text of ['Ask an owner to unlock them', '© voxigon', '次の世代の人へ'])
      expect(
        [...WORDS, EMOJI].some((e) => e.test(text)),
        text,
      ).toBe(false);
  });
});
