import { SITE_LANGS, SiteDocument, validateDocument, type SiteLang } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { runPublishChecks } from '@/server/publish/checks';
import { renderPublishedPage } from '@/server/publish/render';
import { isWebFont, nearestWeight, weightsOf } from '@/site-renderer/fonts';
import { buildTemplate, TEMPLATE_KEYS, TEMPLATE_NAMES } from './index';

const runtime = { script: '/s.js', styles: ['/s.css'], vendorBase: '/v/' };
const assets = { url: () => null, illustrative: () => false };
const each = TEMPLATE_KEYS.flatMap((key) => SITE_LANGS.map((lang) => [key, lang] as const));

/** Everything a visitor can read. */
function words(doc: SiteDocument): string {
  const out: string[] = [];
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string' && !/^(id|.*Id|slug|type|kind|key|preset|color|glow)$/.test(key))
      out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k));
  };
  walk([doc.pages, doc.navigation]);
  return out.join('\n');
}
const BANNED =
  /革新|シームレス|次世代|解き放|実現します|最先端|究極|revolution|seamless|next-gen|unleash|elevate|혁신|차세대|최첨단/i;

describe('templates', () => {
  it('have a name in every language', () => {
    for (const key of TEMPLATE_KEYS) expect(TEMPLATE_NAMES[key].every(Boolean)).toBe(true);
  });

  it.each(each)('%s (%s) is a valid site that can be published as it is', (key, lang) => {
    const doc = buildTemplate(key, { name: 'Acme', lang });
    expect(validateDocument(doc)).toMatchObject({ ok: true });
    const checks = runPublishChecks(doc, () => undefined, [], {
      notifyEmails: 1,
      waitingEmails: 0,
      webhook: false,
      documentSections: [],
    });
    expect(checks.filter((c) => c.level === 'error')).toEqual([]);
    expect(checks.filter((c) => c.code === 'link_placeholder')).toEqual([]);
    expect(doc.navigation.items.map((n) => n.pageId)).toEqual(doc.pages.map((p) => p.id));
  });

  it.each(each)('%s (%s) speaks one language and makes no loud promises', (key, lang) => {
    const text = words(buildTemplate(key, { name: 'Acme', lang }));
    const foreign: Record<SiteLang, RegExp> = {
      ja: /[\uac00-\ud7a3]/,
      en: /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7a3]/,
      ko: /[\u3040-\u30ff\u4e00-\u9fff]/,
    };
    expect(text.match(foreign[lang])).toBeNull();
    expect(text.match(BANNED)).toBeNull();
    expect(text).not.toContain('{name}');
  });

  it.each(TEMPLATE_KEYS)('%s renders its text as HTML in front of the 3D', (key) => {
    const doc = SiteDocument.parse(buildTemplate(key, { name: 'Acme', lang: 'en' }));
    for (const page of doc.pages) {
      const html = renderPublishedPage({ doc, page, assets, runtime });
      expect(html.match(/<h1/g), page.slug).toHaveLength(1);
      expect(html).toContain('</html>');
    }
    const html = renderPublishedPage({ doc, page: doc.pages[0]!, assets, runtime });
    expect(html).toContain(`aria-label="${doc.pages[0]!.scene!.alt}`);
    expect(html).toMatch(/class="site-(stage|story)"/);
  });

  it('are set in typefaces that every visitor sees, each in its own', () => {
    const voices = TEMPLATE_KEYS.map((key) => {
      const { typography } = buildTemplate(key, { name: 'Acme' }).theme;
      const { headingFont, bodyFont, headingWeight = 700 } = typography;
      if (!isWebFont(headingFont)) throw new Error(`${key} depends on the device`);
      expect(isWebFont(bodyFont), key).toBe(true);
      // Korean typefaces have fewer weights. A heading must not come out much lighter or bolder
      for (const lang of SITE_LANGS) {
        const real = nearestWeight(weightsOf(headingFont, lang), headingWeight);
        expect(Math.abs(real - headingWeight), key).toBeLessThanOrEqual(lang === 'ko' ? 100 : 0);
      }
      return `${headingFont} ${bodyFont}`;
    });
    expect(new Set(voices).size).toBe(TEMPLATE_KEYS.length);
  });

  it('gives every new site its own IDs', () => {
    const ids = () =>
      JSON.stringify(buildTemplate('launch', { name: 'A' })).match(/"\w+_\w{10,}"/g);
    const [a, b] = [new Set(ids()), new Set(ids())];
    expect(a.size).toBeGreaterThan(10);
    expect([...a].filter((x) => b.has(x))).toEqual([]);
  });
});
