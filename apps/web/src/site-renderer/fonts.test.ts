import { HEADING_FONTS, SYSTEM_FONTS, TEXT_FONTS, Theme, type SiteLang } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import {
  deviceStack,
  fontStack,
  forHeadingsOnly,
  isWebFont,
  nearestWeight,
  PAGE_LANGS,
  pageLangCode,
  partsOf,
  setsKanaWide,
  WEB_FONTS,
  weightsOf,
} from './fonts';

const LANGS: SiteLang[] = ['ja', 'en', 'ko'];
const alone = (lang: SiteLang) => ({ lang, own: lang });

describe('typefaces of the device', () => {
  it('are asked for as they were before there were others', () => {
    const [gothic, mincho, rounded] = [
      "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans JP', 'Yu Gothic', 'Meiryo', sans-serif",
      "'Hiragino Mincho ProN', 'Noto Serif JP', 'Yu Mincho', serif",
      "'Hiragino Maru Gothic ProN', 'M PLUS Rounded 1c', 'Noto Sans JP', sans-serif",
    ];
    const korean = "'Apple SD Gothic Neo', 'Noto Sans KR', 'Malgun Gothic', ";
    const expected: Record<SiteLang, string[]> = {
      ja: [gothic, mincho, rounded],
      en: [
        `system-ui, -apple-system, 'Segoe UI', 'Helvetica Neue', Arial, ${gothic}`,
        `Georgia, 'Times New Roman', ${mincho}`,
        `ui-rounded, 'SF Pro Rounded', system-ui, ${rounded}`,
      ],
      ko: [
        korean + gothic,
        `'AppleMyungjo', 'Noto Serif KR', 'Batang', ${mincho}`,
        korean + rounded,
      ],
    };
    for (const page of PAGE_LANGS)
      expect(SYSTEM_FONTS.map((font) => fontStack(font, page))).toEqual(expected[page.lang]);
  });

  it('offer all weights', () => {
    for (const lang of LANGS)
      for (const font of SYSTEM_FONTS)
        expect(weightsOf(font, lang)).toEqual([300, 400, 500, 600, 700, 800, 900]);
  });
});

describe('sets of web typefaces', () => {
  it('are the ones a document can name', () => {
    expect(WEB_FONTS).toEqual([...TEXT_FONTS, ...HEADING_FONTS]);
    expect(SYSTEM_FONTS.some(isWebFont)).toBe(false);
    expect(WEB_FONTS.filter(forHeadingsOnly)).toEqual([...HEADING_FONTS]);
    // The schema refuses the heavy ones for running text
    const typography = (bodyFont: string) =>
      Theme.shape.typography.safeParse({ headingFont: 'wide', bodyFont, baseSize: 16 }).success;
    expect(TEXT_FONTS.every(typography)).toBe(true);
    expect(HEADING_FONTS.some(typography)).toBe(false);
  });

  it('put the Latin family first, then the one of the language, then the device', () => {
    expect(fontStack('zen-kaku', alone('ja'))).toBe(
      `'vx-calm-ja-1', 'vx-calm-ja-2', 'vx-calm-ja-d', ${deviceStack('gothic', 'ja')}`,
    );
    const families = (font: (typeof WEB_FONTS)[number], lang: SiteLang) =>
      partsOf(font, alone(lang)).map((p) => (p.latin ? `${p.family} (Latin)` : p.family));
    expect(families('zen-kaku', 'ja')).toEqual(['calm-la (Latin)', 'calm-ja']);
    expect(families('zen-kaku', 'ko')).toEqual(['calm-la (Latin)', 'clear-ko']);
    expect(families('zen-kaku', 'en')).toEqual(['calm-la (Latin)']);
    // LINE Seed has Latin letters of its own in both
    expect(families('seed', 'ja')).toEqual(['geo-ja']);
    expect(families('seed', 'ko')).toEqual(['geo-ko']);
    expect(fontStack('shippori', alone('ko'))).toContain(deviceStack('mincho', 'ko'));
    expect(fontStack('maru', alone('en'))).toContain(deviceStack('rounded', 'en'));
  });

  it('keep the typeface of the site’s own language on its other pages', () => {
    const families = (lang: SiteLang, own: SiteLang) =>
      partsOf('zen-kaku', { lang, own }).map((p) => p.family);
    expect(families('ko', 'ja')).toEqual(['calm-la', 'clear-ko', 'calm-ja']);
    expect(families('en', 'ko')).toEqual(['calm-la', 'clear-ko']);
    expect(families('ja', 'en')).toEqual(['calm-la', 'calm-ja']);
    expect(PAGE_LANGS.map(pageLangCode).sort()).toEqual(
      ['en', 'en-ja', 'en-ko', 'ja', 'ja-ko', 'ko', 'ko-ja'].sort(),
    );
  });

  it('show the nearest weight for one they do not have', () => {
    expect(weightsOf('biz', 'ja')).toEqual([400, 700]);
    expect([300, 500, 600, 900].map((w) => nearestWeight([400, 700], w))).toEqual([
      400, 400, 700, 700,
    ]);
    // Between two, the heavier
    expect(nearestWeight([400, 700, 900], 800)).toBe(900);
    expect(nearestWeight(weightsOf('dela', 'ko'), 300)).toBe(900);
    expect(nearestWeight(weightsOf('shippori', 'ko'), 600)).toBe(700);
  });

  it('set Japanese text solid, and headings tight where the typeface can', () => {
    const wide = (where: 'headings' | 'text') => WEB_FONTS.filter((f) => setsKanaWide(f, where));
    // The kana and commas of BIZ UDPGothic are narrow by design
    expect(WEB_FONTS.filter((f) => !wide('text').includes(f))).toEqual(['biz']);
    expect(WEB_FONTS.filter((f) => !wide('headings').includes(f))).toEqual([
      'noto',
      'plex',
      'biz',
      'shippori',
    ]);
    for (const font of SYSTEM_FONTS)
      expect([setsKanaWide(font, 'headings'), setsKanaWide(font, 'text')]).toEqual([false, false]);
  });
});
