import { afterEach, describe, expect, it, vi } from 'vitest';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { TEMPLATE_KEYS } from '@/templates';
import { inLanguage, languageAddress, PUBLIC_PAGES } from './public-pages';

const settings = vi.hoisted(() => ({
  APP_ENV: 'production',
  APP_BASE_URL: 'https://app.example.jp',
}));
vi.mock('@/server/config', () => ({ getConfig: () => settings }));
afterEach(() => void (settings.APP_ENV = 'production'));

describe('the public pages for search engines', () => {
  it('are listed once per language, with all their languages', () => {
    const entries = sitemap();
    expect(entries).toHaveLength((PUBLIC_PAGES.length + TEMPLATE_KEYS.length) * 3);
    expect(new Set(entries.map((e) => e.url)).size).toBe(entries.length);
    expect(entries.find((e) => e.url === 'https://app.example.jp/ko/pricing')?.alternates).toEqual({
      languages: {
        ja: 'https://app.example.jp/ja/pricing',
        en: 'https://app.example.jp/en/pricing',
        ko: 'https://app.example.jp/ko/pricing',
        'x-default': 'https://app.example.jp/pricing',
      },
    });
    // Every address in the list is one that the server answers in that language
    for (const { url } of entries) {
      const { pathname } = new URL(url);
      const page = languageAddress(pathname);
      expect(page?.kind, url).toBe('page');
      expect(inLanguage(page!.locale, page!.pathname)).toBe(pathname);
    }
  });

  it('are open to crawlers in production only', () => {
    expect(robots()).toEqual({
      rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/app/', '/ops/'] },
      sitemap: 'https://app.example.jp/sitemap.xml',
    });
    settings.APP_ENV = 'staging';
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });
});
