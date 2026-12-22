import { readdirSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { TEMPLATE_KEYS } from '@/templates';
import { shareShot, studioShot, type ShareShot } from './shots';

const SHARED: ShareShot[] = ['home', ...TEMPLATE_KEYS];
const share = UI_LOCALES.flatMap((l) => SHARED.map((name) => shareShot(name, l)));
const studio = UI_LOCALES.flatMap((l) =>
  (['phone', 'wide'] as const).map((kind) => studioShot(kind, l)),
);

describe('photographs of the app (`pnpm shots:build`)', () => {
  it('every named picture is there, and no other', () => {
    for (const [dir, shots] of [
      ['share', share],
      ['studio', studio],
    ] as const)
      expect(readdirSync(`public/stills/${dir}`).sort()).toEqual(
        shots.map((s) => s.url.split('/').at(-1)).sort(),
      );
  });

  it('pictures for shared links have the size and weight that every service takes', async () => {
    for (const { url, width, height } of share) {
      const { format, size, ...it } = await sharp(`public${url}`).metadata();
      expect([it.width, it.height, format], url).toEqual([width, height, 'jpeg']);
      // WhatsApp leaves larger ones out
      if (size) expect(size, url).toBeLessThan(300 * 1024);
    }
  });

  it('pictures of the editor are twice as fine as they are shown', async () => {
    for (const { url, width, height } of studio) {
      const it = await sharp(`public${url}`).metadata();
      expect([it.width, it.height, it.format], url).toEqual([width * 2, height * 2, 'webp']);
    }
  });
});
