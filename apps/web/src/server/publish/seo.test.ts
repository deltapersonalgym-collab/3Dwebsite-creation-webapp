import { createStarterDocument, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../ai/fixtures';
import type { PublicationManifest } from '../db/schema';
import { factChecks, seoChecks, type CheckFact } from './checks';
import { renderPublishedPage } from './render';
import {
  computeRedirects,
  ORIGIN_MARK,
  pageDescription,
  robotsTxt,
  seoSummary,
  sitemapXml,
  structuredData,
} from './seo';

const runtime = { script: '/_m/r/site.js', styles: ['/_m/r/style.css'], vendorBase: '/_m/r/v/' };
const assets = {
  url: (ref: { assetId: string }) => `/_m/a/${ref.assetId}.png`,
  illustrative: () => false,
};

function jsonLd(html: string): { '@graph': Record<string, unknown>[] } {
  const m = /<script type="application\/ld\+json">(.*?)<\/script>/.exec(html);
  return JSON.parse(m![1]!);
}

const page = (doc: SiteDocument, slug: string) => doc.pages.find((p) => p.slug === slug)!;

describe('構造化データ', () => {
  it('製品ページは本文の仕様と同じ値を載せ、価格は本文になければ載せない', () => {
    const doc = editFixtureDoc();
    const product = page(doc, 'ring-light');
    const html = renderPublishedPage({ doc, page: product, assets, runtime });
    const graph = jsonLd(html)['@graph'];
    const types = graph.map((g) => g['@type']);
    expect(types).toEqual(['Organization', 'WebSite', 'WebPage', 'BreadcrumbList', 'Product']);
    const p = graph.find((g) => g['@type'] === 'Product')!;
    const spec = product.sections.find((s) => s.type === 'specs')!;
    expect(p.additionalProperty).toEqual(
      spec.type === 'specs'
        ? spec.props.rows.map((r) => ({ '@type': 'PropertyValue', name: r.label, value: r.value }))
        : [],
    );
    expect(p).not.toHaveProperty('offers');
    // 本文にも同じ値がある
    expect(html).toContain('消費電力');
    expect(html).toContain('24W');
    // URL は配信時に置き換える目印から始まる
    expect(p.url).toBe(`${ORIGIN_MARK}/ring-light`);
    expect(graph.find((g) => g['@type'] === 'BreadcrumbList')).toMatchObject({
      itemListElement: [{ item: `${ORIGIN_MARK}/` }, { item: `${ORIGIN_MARK}/ring-light` }],
    });
  });

  it('よくある質問は FAQPage、検索に載せないページには構造化データを出さない', () => {
    const doc = createStarterDocument({ name: 'テスト' });
    const home = doc.pages[0]!;
    home.sections.push({
      id: 'sec_faq0000001',
      type: 'faq',
      props: { items: [{ id: 'itm_faq0000001', question: '納期は？', answer: '2週間です。' }] },
    });
    const graph = structuredData({ doc, page: home, assetPath: () => null });
    expect(graph.find((g) => (g as { '@type': string })['@type'] === 'FAQPage')).toMatchObject({
      mainEntity: [{ name: '納期は？', acceptedAnswer: { text: '2週間です。' } }],
    });
    home.seo = { noindex: true };
    const html = renderPublishedPage({ doc, page: home, assets, runtime });
    expect(html).not.toContain('application/ld+json');
  });

  it('説明文がなければ本文から作り、設定があればそれを使う', () => {
    const doc = editFixtureDoc();
    const product = page(doc, 'ring-light');
    product.description = undefined;
    product.seo = undefined;
    const d = pageDescription(doc, product);
    expect(d.source).toBe('generated');
    expect(d.text!.length).toBeLessThanOrEqual(120);
    expect(d.text).toContain(product.title);
    product.seo = { description: '手で書いた説明' };
    expect(pageDescription(doc, product)).toEqual({ text: '手で書いた説明', source: 'seo' });
    const summary = seoSummary(doc).find((s) => s.path === '/ring-light')!;
    expect(summary).toMatchObject({
      indexable: true,
      types: ['WebPage', 'BreadcrumbList', 'Product'],
    });
  });
});

describe('サイトマップ・robots.txt・旧URL', () => {
  const file = { key: 'k', contentType: 'text/html', size: 1, etag: 'e' };
  const manifest = (pages: Record<string, { pageId: string; noindex?: boolean }>) =>
    ({
      version: 1,
      pages: Object.fromEntries(
        Object.entries(pages).map(([slug, p]) => [
          slug,
          { ...file, title: slug, lastmod: '2026-12-01T00:00:00Z', ...p },
        ]),
      ),
      notFound: file,
      files: {},
      revisionNumber: 1,
      builtAt: '2026-12-08T00:00:00Z',
      rendererVersion: 't',
    }) as PublicationManifest;

  it('サイトマップは検索に載せるページだけを正規のURLで並べる', () => {
    const xml = sitemapXml(
      manifest({
        about: { pageId: 'b' },
        '': { pageId: 'a' },
        thanks: { pageId: 'c', noindex: true },
      }),
      'https://shop.example.com',
    );
    expect(xml).toContain('<loc>https://shop.example.com/</loc><lastmod>2026-12-01</lastmod>');
    expect(xml).toContain('<loc>https://shop.example.com/about</loc>');
    expect(xml).not.toContain('thanks');
    expect(xml.indexOf('.com/<')).toBeLessThan(xml.indexOf('/about'));
    expect(robotsTxt('https://shop.example.com')).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://shop.example.com/sitemap.xml\n',
    );
  });

  it('URL を変えたページへ旧URLから転送し、連鎖させず、削除・再利用されたURLは外す', () => {
    const m1 = manifest({ '': { pageId: 'home' }, old: { pageId: 'p' }, gone: { pageId: 'x' } });
    const r2 = computeRedirects(
      [m1],
      [
        { id: 'home', slug: '' },
        { id: 'p', slug: 'mid' },
      ],
    );
    expect(r2).toEqual({ old: 'p' });
    const m2 = { ...manifest({ '': { pageId: 'home' }, mid: { pageId: 'p' } }), redirects: r2 };
    const r3 = computeRedirects(
      [m2],
      [
        { id: 'home', slug: '' },
        { id: 'p', slug: 'new' },
      ],
    );
    expect(r3).toEqual({ old: 'p', mid: 'p' });
    // 旧URLを別のページが使うようになったら転送しない
    const m3 = { ...manifest({ '': { pageId: 'home' }, new: { pageId: 'p' } }), redirects: r3 };
    const r4 = computeRedirects(
      [m3],
      [
        { id: 'home', slug: '' },
        { id: 'p', slug: 'new' },
        { id: 'q', slug: 'old' },
      ],
    );
    expect(r4).toEqual({ mid: 'p' });
  });
});

describe('検索向けの検査', () => {
  it('トップの noindex・重複タイトル・孤立ページ・製品の仕様不足を知らせる', () => {
    const doc = editFixtureDoc();
    expect(seoChecks(doc).map((c) => c.code)).toEqual([]);
    const home = page(doc, '');
    home.seo = { noindex: true };
    const product = page(doc, 'ring-light');
    product.seo = { title: 'ヒカリ照明' };
    page(doc, 'contact').seo = { title: 'ヒカリ照明' };
    product.sections = product.sections.filter((s) => s.type !== 'specs');
    doc.navigation.items = doc.navigation.items.filter((n) => n.pageId !== product.id);
    const codes = seoChecks(doc).map((c) => c.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'seo_home_noindex',
        'seo_title_duplicate',
        'seo_orphan_page',
        'seo_product_specs_missing',
      ]),
    );
  });

  it('本文が参照する事業情報：未確認は注意、却下は公開不可、確認済みと違う値は不一致', () => {
    const doc = editFixtureDoc();
    const fact = (status: CheckFact['status'], value = '24W'): CheckFact[] => [
      { key: 'product.r1.power', label: '消費電力', value, status, category: 'offering' },
    ];
    expect(factChecks(doc, fact('verified'))).toEqual([]);
    expect(factChecks(doc, fact('unverified'))).toMatchObject([
      { level: 'warning', code: 'fact_unverified' },
    ]);
    expect(factChecks(doc, fact('rejected'))).toMatchObject([
      { level: 'error', code: 'fact_rejected' },
    ]);
    expect(factChecks(doc, fact('verified', '18W'))).toMatchObject([
      { level: 'warning', code: 'fact_mismatch', message: expect.stringContaining('18W') },
    ]);
    expect(factChecks(doc, [])).toMatchObject([{ code: 'fact_missing' }]);
  });
});
