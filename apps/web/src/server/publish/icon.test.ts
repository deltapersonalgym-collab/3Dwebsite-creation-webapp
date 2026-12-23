import { createStarterDocument } from '@mirai/site-schema';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { fontLibrary } from '../fonts/library';
import { packageFonts } from '../fonts/packages';
import { siteIcon } from './icon';

const library = fontLibrary(packageFonts());
const fonts = async () => library;

const pixels = async (png: Buffer) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4).subarray(0, 4)];
  return { ...info, at };
};
const site = (name: string, change?: (doc: ReturnType<typeof createStarterDocument>) => void) => {
  const doc = createStarterDocument({ name, lang: 'ja' });
  doc.theme.colors.primary = '#1040c0';
  change?.(doc);
  return doc;
};
const BLUE = [16, 64, 192, 255];
const WHITE = [255, 255, 255, 255];

describe('the icon of a published site', () => {
  it('is the first letter of its name in its color, in both sizes', async () => {
    // The strokes of these go through the middle
    for (const [name, font] of [
      ['一番館', 'zen-kaku'],
      ['Iris', 'mincho'],
      ['Iris', 'wide'],
    ] as const) {
      const doc = site(name, (d) => (d.theme.typography.headingFont = font));
      const icon = (await siteIcon({ doc, fonts }))!;
      const tab = await pixels(icon.tab);
      expect([tab.width, tab.height]).toEqual([96, 96]);
      expect(tab.at(48, 48)).toEqual(WHITE);
      expect(tab.at(48, 6)).toEqual(BLUE);
      expect(tab.at(0, 0)[3]).toBe(0);
      // A phone cuts the corners by itself
      const touch = await pixels(icon.touch);
      expect([touch.width, touch.height]).toEqual([180, 180]);
      expect(touch.at(90, 90)).toEqual(WHITE);
      expect(touch.at(0, 0)).toEqual(BLUE);
      expect(icon.tab.length + icon.touch.length).toBeLessThan(8000);
    }
  });

  it('finds letters that the typeface of the site does not have, and has a mark for names without any', async () => {
    const plain = await siteIcon({ doc: site('★'), fonts });
    for (const name of ['鸞鳳堂', '빛나는 공방']) {
      const icon = await siteIcon({
        doc: site(name, (d) => (d.theme.typography.headingFont = 'dela')),
        fonts,
      });
      expect(icon!.tab.equals(plain!.tab), name).toBe(false);
    }
    expect((await pixels(plain!.tab)).at(48, 48)).toEqual(WHITE);
  });

  it('is the picture of the owner, whole and without its corners filled', async () => {
    const doc = site('灯台', (d) => (d.theme.colors.background = '#fff8e0'));
    const wide = await sharp({
      create: { width: 400, height: 200, channels: 4, background: '#d01020' },
    })
      .png()
      .toBuffer();
    const icon = (await siteIcon({ doc, picture: async () => wide, fonts }))!;
    const tab = await pixels(icon.tab);
    expect(tab.at(48, 48)).toEqual([208, 16, 32, 255]);
    expect(tab.at(48, 4)[3]).toBe(0);
    const touch = await pixels(icon.touch);
    expect(touch.at(90, 90)).toEqual([208, 16, 32, 255]);
    expect(touch.at(90, 4)).toEqual([255, 248, 224, 255]);
  });

  it('draws a small vector picture sharply', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path fill="#d01020" d="M0 0h8v16H0z"/><path fill="#1040c0" d="M8 0h8v16H8z"/></svg>',
    );
    const { touch } = (await siteIcon({
      doc: site('灯台'),
      picture: async () => svg,
      fonts,
    }))!;
    const { at } = await pixels(touch);
    // Blown up from 16 pixels, there would be a wide blur between the two colors
    expect(at(87, 90)).toEqual([208, 16, 32, 255]);
    expect(at(93, 90)).toEqual(BLUE);
  });

  it('does not stop a publication', async () => {
    const letter = (await siteIcon({ doc: site('灯台'), fonts }))!;
    for (const picture of [
      async () => Buffer.from('not a picture'),
      async () => null,
      () => Promise.reject(new Error('the storage is away')),
    ])
      expect((await siteIcon({ doc: site('灯台'), picture, fonts }))!.tab).toEqual(letter.tab);
    const none = () => Promise.reject(new Error('no typefaces'));
    expect(await siteIcon({ doc: site('灯台'), fonts: none })).toBeNull();
  });
});
