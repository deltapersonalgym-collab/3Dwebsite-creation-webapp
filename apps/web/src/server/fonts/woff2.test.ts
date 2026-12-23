import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import { fontLibrary } from './library';
import { packageFonts } from './packages';
import { glyphsOf } from './sfnt';
import { packWoff2, unpackWoff2 } from './woff2';

const lettersOf = (text: string) =>
  [...new Set([...text].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);

test('files that are packed at the same time do not damage each other', async () => {
  const library = fontLibrary(packageFonts());
  const texts = [
    'Hello',
    'The quick brown fox jumps over the lazy dog 0123456789',
    'voxigon.',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ];
  const cuts = await Promise.all(texts.map((t) => library.cut('calm-la-400', lettersOf(t))));
  const alone: Buffer[] = [];
  for (const cut of cuts) alone.push(await packWoff2(cut));

  const together = await Promise.all(cuts.map(packWoff2));
  expect(together.map((file, i) => file.equals(alone[i]!))).toEqual(texts.map(() => true));
  const unpacked = await Promise.all(together.map(unpackWoff2));
  expect(unpacked.map((font) => [...glyphsOf(font).keys()])).toEqual(texts.map(lettersOf));
});

test('files that are unpacked at the same time do not damage each other', async () => {
  const fileOf = (weight: number) =>
    readFile(
      path.resolve(
        `node_modules/@fontsource/pretendard/files/pretendard-latin-${weight}-normal.woff2`,
      ),
    );
  const files = await Promise.all([300, 400, 500, 700].map(fileOf));
  const alone: Buffer[] = [];
  for (const file of files) alone.push(await unpackWoff2(file));
  const together = await Promise.all(files.map(unpackWoff2));
  expect(together.map((font, i) => font.equals(alone[i]!))).toEqual(files.map(() => true));
});

test('a file that cannot be read does not stop the ones after it', async () => {
  const broken = unpackWoff2(Buffer.from('not a typeface'));
  const library = fontLibrary(packageFonts());
  const cut = await library.cut('calm-la-400', lettersOf('Hello'));
  await expect(broken).rejects.toThrow();
  expect((await packWoff2(cut)).toString('latin1', 0, 4)).toBe('wOF2');
});
