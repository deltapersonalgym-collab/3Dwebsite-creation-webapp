// Written by `pnpm shots:build`. Do not edit.
import type { UiLocale } from '@/i18n/locales';
import type { TemplateKey } from '@/templates';

export type ShareShot = 'home' | TemplateKey;
export type StudioShot = 'phone' | 'wide';

/** What a shared link shows: the hashes in the names of the files in public/stills/share. */
export const SHARE_SHOTS: Record<ShareShot, Record<UiLocale, string>> = {
  home: { ja: 'c4febcb52941', en: 'cdea23a7c0b0', ko: '94178a470be3' },
  launch: { ja: '41493274e463', en: 'b7d397f30b8f', ko: 'a5f96720e77b' },
  story: { ja: '2c3456fca2f4', en: 'e8802932f9ae', ko: '0cb56cb4f035' },
  app: { ja: '276ced775585', en: '06c89bcd366c', ko: '3c40ac882435' },
  shop: { ja: 'df070acd65a8', en: 'fe2988601649', ko: 'caa5ba4feb70' },
  studio: { ja: 'f4513d029cee', en: 'b0fe790b414f', ko: '4d3aa0d88d9b' },
  corporate: { ja: '02da773b6b16', en: 'fdb3e927ad32', ko: '445cebb79c8b' },
  showroom: { ja: '398ebe89435d', en: '85f672eada11', ko: '23fc43cecce3' },
  event: { ja: '3c632887a49a', en: 'dc0838dbd9f6', ko: '7549575a9f5a' },
};

/** The editor, with an object selected. */
export const STUDIO_SHOTS: Record<
  StudioShot,
  Record<UiLocale, [hash: string, width: number, height: number]>
> = {
  phone: {
    ja: ['05ab745cc412', 390, 740],
    en: ['e16711156c62', 390, 740],
    ko: ['3a3d7db1725d', 390, 740],
  },
  wide: {
    ja: ['2e00d0a896c5', 1280, 800],
    en: ['40f583d78958', 1280, 800],
    ko: ['23f5d2e9e99d', 1280, 800],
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
