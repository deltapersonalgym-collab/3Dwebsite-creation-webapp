// Written by `pnpm shots:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';
import type { TemplateKey } from '@/templates';

export type ShareShot = 'home' | TemplateKey;
export type StudioShot = 'phone' | 'wide';

/** What a shared link shows: the hashes in the names of the files in public/stills/share. */
export const SHARE_SHOTS: Record<ShareShot, Record<UiLocale, string>> = {
  home: { ja: 'c4febcb52941', en: 'cdea23a7c0b0', ko: '94178a470be3' },
  launch: { ja: '616966115404', en: 'cd477c5290c5', ko: '3daa269bdb5c' },
  story: { ja: '210ef552870c', en: 'c460c846214d', ko: '7ddff4f37a42' },
  app: { ja: '97daa48e8115', en: '8bbdb707a73c', ko: '8359f35e6cf9' },
  shop: { ja: 'ab07e02dcda1', en: '9eaf66de0476', ko: '9a993fe43c4d' },
  studio: { ja: '4aa366e0c248', en: '5ea3b31c0a7c', ko: 'b6f7362bd234' },
  corporate: { ja: '61c94df92118', en: 'eeec2e448d53', ko: '80ca9e0ef183' },
  showroom: { ja: 'a1f37b62d41b', en: 'ca9ca0d7d578', ko: 'a82c8d392961' },
  event: { ja: 'a8b4756543e5', en: '2bed2c369364', ko: '88862aa69c3e' },
};

/** The editor, with an object selected. */
export const STUDIO_SHOTS: Record<
  StudioShot,
  Record<UiLocale, [hash: string, width: number, height: number]>
> = {
  phone: {
    ja: ['81f97a629d95', 390, 740],
    en: ['85dec4dd68ab', 390, 740],
    ko: ['9df9aa5a76c2', 390, 740],
  },
  wide: {
    ja: ['d84a2aaf9888', 1280, 800],
    en: ['b2b6e33e0177', 1280, 800],
    ko: ['aca972655ea2', 1280, 800],
  },
};

export const shareShot = (name: ShareShot, locale: UiLocale) => ({
  url: `/stills/share/${name}-${locale}-${SHARE_SHOTS[name][locale]}.jpg`,
  width: 1200,
  height: 630,
});

export function studioShot(name: StudioShot, locale: UiLocale) {
  const [hash, width, height] = STUDIO_SHOTS[name][locale];
  return { url: `/stills/studio/${name}-${locale}-${hash}.webp`, width, height };
}
