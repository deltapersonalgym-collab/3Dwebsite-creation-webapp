import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import subsetFont from 'subset-font';
import { describe, expect, it } from 'vitest';
import { fontNames, renameFont } from '@/server/fonts/rename';
import { UI_LOCALES } from '@/i18n/locales';
import { HEADLINE_FONTS } from './headline-fonts';
import { headlineLetters } from './texts';

const dir = 'public/fonts';
const urls = Object.values(HEADLINE_FONTS).flatMap((f) => f.urls);
const outdated = 'The headlines have changed: run `pnpm fonts:build`';
const plain = (file: string) =>
  subsetFont(readFileSync(file), '', { targetFormat: 'truetype', keepAllGlyphs: true } as object);

describe('headline typefaces', () => {
  it.each(UI_LOCALES)('hold exactly the letters of the headlines in %s', (locale) => {
    expect(HEADLINE_FONTS[locale].letters, outdated).toBe(headlineLetters(locale));
  });

  it('are named after what is in them, so that browsers can keep them', () => {
    for (const url of urls) {
      const hash = createHash('sha256')
        .update(readFileSync(`public${url}`))
        .digest('hex');
      expect(url).toContain(`-${hash.slice(0, 10)}.woff2`);
    }
    const files = readdirSync(dir).filter((f) => f.endsWith('.woff2'));
    expect(files.map((f) => `/fonts/${f}`).sort()).toEqual([...urls].sort());
  });

  it('are the files that the style sheet loads', () => {
    const css = readFileSync('src/marketing/headline-fonts.css', 'utf8');
    for (const locale of UI_LOCALES)
      for (const url of HEADLINE_FONTS[locale].urls)
        expect(css, outdated).toContain(
          `font-family: 'Voxigon Headline ${locale}';\n  src: url('${url}')`,
        );
  });

  it('come with their licence and without the names their authors reserved', async () => {
    const files = [
      ...urls.map((url) => `public${url}`),
      'src/fonts/mona-sans-text.woff2',
      'src/fonts/mona-sans-display.woff2',
    ];
    for (const file of files) {
      const names = fontNames(await plain(file));
      expect(names.get(0), file).toMatch(/copyright|©/i);
      for (const [id, text] of names)
        if (id !== 0) expect(text, `${file}, name ${id}`).not.toMatch(/mona|pretendard|seed/i);
    }
    for (const url of urls)
      expect(
        readFileSync(`public${url.replace(/-\w+\.woff2$/, '.LICENSE.txt')}`, 'utf8'),
      ).toContain('SIL OPEN FONT LICENSE');
  });
});

describe('renameFont', () => {
  it('changes the names and nothing else', async () => {
    const before = await plain(`public${HEADLINE_FONTS.ko.urls.at(-1)}`);
    const after = renameFont(before, 'Another Name');
    expect(fontNames(after).get(1)).toBe('Another Name');
    expect(fontNames(after).get(6)).toBe('AnotherName');
    expect(fontNames(after).get(0)).toBe(fontNames(before).get(0));
    expect(renameFont(after, 'Voxigon Headline')).toEqual(
      renameFont(renameFont(before, 'Voxigon Headline'), 'Voxigon Headline'),
    );
    // The sum over a whole font file is always this number
    let sum = 0;
    for (let i = 0; i < after.length; i += 4) sum = (sum + after.readUInt32BE(i)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });
});
