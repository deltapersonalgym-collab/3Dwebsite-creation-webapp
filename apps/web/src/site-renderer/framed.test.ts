import { describe, expect, it } from 'vitest';
import { framedHref, framedPage } from './framed';

describe('links of a site inside another page', () => {
  it('name the page to open', () => {
    expect(framedPage(framedHref('pg_home000001'))).toBe('pg_home000001');
  });

  it('are told apart from sections and other addresses', () => {
    for (const href of ['#faq', 'https://example.com/#page:x', '/contact', '', null, undefined])
      expect(framedPage(href), String(href)).toBeNull();
  });
});
