import { createStarterDocument, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../ai/fixtures';
import type { PublicationManifest } from '../db/schema';
import { factChecks, seoChecks, type CheckFact } from './checks';
import { renderPublishedPage } from './render';
import {
  computeRedirects,
  manifestPages,
  ORIGIN_MARK,
  REDIRECTS_VERSION,
  redirectTarget,
  type RedirectEvidence,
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
    const graph = structuredData({ doc, page: home, assets: { url: () => null } });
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

  /**
   * 多言語の公開版（VX-A-003）：既定の言語 def と追加の言語 extra のページ（home・p）を、slug の URL で作る。
   * 既定の言語は接頭辞なし、追加の言語は /<lang>/ の下。
   */
  const multi = (def: string, extra: string[], slug: string) => {
    const pages: Record<string, { pageId: string; lang?: string; baseSlug?: string }> = {};
    for (const lang of [def, ...extra]) {
      const pre = lang === def ? '' : lang;
      pages[pre] = { pageId: 'home', lang, baseSlug: '' };
      pages[pre ? `${pre}/${slug}` : slug] = { pageId: 'p', lang, baseSlug: slug };
    }
    return manifest(pages as Record<string, { pageId: string }>);
  };

  it.each([
    ['ja', ['en', 'ko']],
    ['en', ['ja', 'ko']],
    ['ko', ['ja', 'en']],
  ])('多言語：既定の言語 %s・追加の言語 %j の旧URLは、同じ言語の新URLへ転送する', (def, extra) => {
    const m1 = multi(def, extra, 'old');
    const m2pages = multi(def, extra, 'new');
    const r2 = computeRedirects([m1], manifestPages(m2pages));
    const m2 = { ...m2pages, redirects: r2 };
    expect(redirectTarget(m2, 'old', r2.old!)).toBe('new');
    for (const l of extra) expect(redirectTarget(m2, `${l}/old`, r2[`${l}/old`]!)).toBe(`${l}/new`);
    // 言語のトップ（/ko など）は今のページなので転送しない
    for (const l of extra) expect(r2[l]).toBeUndefined();
    // 2回目の変更：最初の URL・途中の URL とも、連鎖させず今の URL へ
    const m3pages = multi(def, extra, 'third');
    const r3 = computeRedirects([m2], manifestPages(m3pages));
    const m3 = { ...m3pages, redirects: r3 };
    for (const l of extra)
      for (const from of ['old', 'new'])
        expect(redirectTarget(m3, `${l}/${from}`, r3[`${l}/${from}`]!)).toBe(`${l}/third`);
    expect(redirectTarget(m3, 'old', r3.old!)).toBe('third');
    // 転送先は転送元と同じにならない（循環しない）
    for (const [from, v] of Object.entries(r3)) expect(redirectTarget(m3, from, v)).not.toBe(from);
  });

  it('多言語：公開をやめた言語の旧URLは転送しない（別の言語のページへも送らない）', () => {
    const m1 = multi('ja', ['ko'], 'old');
    const jaOnly = manifest({
      '': { pageId: 'home' },
      new: { pageId: 'p' },
    });
    const r2 = computeRedirects([m1], manifestPages(jaOnly));
    const m2 = { ...jaOnly, redirects: r2 };
    expect(redirectTarget(m2, 'old', r2.old!)).toBe('new');
    // 韓国語の旧URLは保留（言語つき）として残るが、配信では転送先がない
    expect(r2['ko/old']).toBe('ko:p');
    expect(redirectTarget(m2, 'ko/old', r2['ko/old']!)).toBeNull();
    expect(redirectTarget(m2, 'ko', r2.ko!)).toBeNull();
    // 韓国語の公開を戻すと、保留していた旧URLから今の韓国語のページへ転送する
    const back = multi('ja', ['ko'], 'new');
    const r3 = computeRedirects([m2], manifestPages(back));
    const m3 = { ...back, redirects: r3 };
    expect(redirectTarget(m3, 'ko/old', r3['ko/old']!)).toBe('ko/new');
    expect(r3.ko).toBeUndefined();
  });

  /** 過去の公開版の記録（旧URL・ページID → その旧URLだったページの言語。'' は既定の言語） */
  const history =
    (rows: Record<string, string>): RedirectEvidence =>
    (path, pageId) =>
      rows[`${path}|${pageId}`];

  it('以前の書き手の公開版（日本語のページだけ＋言語なしの ko/old → p）：記録で韓国語と確かめ、公開していなければ転送しない（VX-A-003 再指摘）', () => {
    // 修正前の書き手は /ko/旧URL も言語なしで記録していた。韓国語の公開をやめた後の公開版にも残る
    const legacy = {
      ...manifest({ '': { pageId: 'home' }, new: { pageId: 'p' } }),
      redirects: { 'ko/old': 'p', old: 'p' },
    };
    const fromKorean = history({ 'ko/old|p': 'ko' });
    // 配信中の公開版をそのまま配信：韓国語の旧URLは日本語のページへ送らない。日本語の旧URLは従来どおり
    expect(redirectTarget(legacy, 'ko/old', 'p', fromKorean)).toBeNull();
    expect(redirectTarget(legacy, 'ko/old', 'p')).toBeNull();
    expect(redirectTarget(legacy, 'old', 'p')).toBe('new');
    // その公開版から作り直す（韓国語は公開しない）：言語つきの保留に直り、配信では転送しない
    const r1 = computeRedirects([legacy], manifestPages(legacy), fromKorean);
    expect(r1).toEqual({ 'ko/old': 'ko:p', old: 'p' });
    const rebuilt = { ...legacy, redirects: r1, redirectsVersion: REDIRECTS_VERSION };
    expect(redirectTarget(rebuilt, 'ko/old', r1['ko/old']!)).toBeNull();
    // 記録がなければ言語を確かめられないため引き継がない（別の言語のページへ送らない）
    expect(computeRedirects([legacy], manifestPages(legacy))).toEqual({ old: 'p' });
    // 韓国語を公開して作り直す：同じ言語の新URLへ
    const bilingual = multi('ja', ['ko'], 'new');
    const r2 = computeRedirects([legacy], manifestPages(bilingual), fromKorean);
    const m2 = { ...bilingual, redirects: r2, redirectsVersion: REDIRECTS_VERSION };
    expect(redirectTarget(m2, 'ko/old', r2['ko/old']!)).toBe('ko/new');
    expect(redirectTarget(m2, 'old', r2.old!)).toBe('new');
    // 公開済みの版（legacy）は書き換えない
    expect(legacy.redirects).toEqual({ 'ko/old': 'p', old: 'p' });
  });

  it('VX-A-003 再監査の固定例：日本語の /new（p）と無関係な日本語の /ko（g）、韓国語なし、以前の書き手の ko/old → p', () => {
    const legacy = {
      ...manifest({ '': { pageId: 'home' }, new: { pageId: 'p' }, ko: { pageId: 'g' } }),
      redirects: { 'ko/old': 'p' },
    };
    // 無関係なページ g（/ko）は、ページ p の旧URLの言語の証拠にしない
    expect(redirectTarget(legacy, 'ko/old', 'p')).toBeNull();
    expect(computeRedirects([legacy], manifestPages(legacy))).toEqual({});
    // 記録（ko/old は p の韓国語のページだった）があっても、韓国語を公開していなければ転送しない
    const fromKorean = history({ 'ko/old|p': 'ko' });
    expect(redirectTarget(legacy, 'ko/old', 'p', fromKorean)).toBeNull();
    const rebuilt = computeRedirects([legacy], manifestPages(legacy), fromKorean);
    expect(rebuilt).toEqual({ 'ko/old': 'ko:p' });
    const rebuiltManifest = { ...legacy, redirects: rebuilt, redirectsVersion: REDIRECTS_VERSION };
    expect(redirectTarget(rebuiltManifest, 'ko/old', rebuilt['ko/old']!)).toBeNull();
    // 韓国語を公開し直す（g は別の URL へ移す）：同じ言語の /ko/new へ
    const back = multi('ja', ['ko'], 'new');
    const r2 = computeRedirects([rebuiltManifest], manifestPages(back));
    const backManifest = { ...back, redirects: r2, redirectsVersion: REDIRECTS_VERSION };
    expect(redirectTarget(backManifest, 'ko/old', r2['ko/old']!)).toBe('ko/new');
    // 記録が「日本語のページだった」なら、日本語の /new へ（本物の日本語の旧URL）
    expect(redirectTarget(legacy, 'ko/old', 'p', history({ 'ko/old|p': '' }))).toBe('new');
  });

  it('新しい書き手の公開版（redirectsVersion 2）の言語なしの値は既定の言語と確定している（日本語の /ko/… の旧URL）', () => {
    const v2 = {
      ...manifest({ '': { pageId: 'home' }, new: { pageId: 'p' }, ko: { pageId: 'g' } }),
      redirects: { 'ko/old': 'p' },
      redirectsVersion: REDIRECTS_VERSION,
    };
    expect(redirectTarget(v2, 'ko/old', 'p')).toBe('new');
    expect(computeRedirects([v2], manifestPages(v2))).toEqual({ 'ko/old': 'p' });
  });

  it('日本語のページの URL が言語のコードで始まるサイト（/ko/guide など）は、以前の形式の値もページの URL として読む', () => {
    const literal = {
      ...manifest({
        '': { pageId: 'home' },
        'ko/guide': { pageId: 'g' },
        'ko/new': { pageId: 'p' },
      }),
      redirects: { 'ko/old': 'p' },
    };
    expect(redirectTarget(literal, 'ko/old', 'p')).toBe('ko/new');
    expect(computeRedirects([literal], manifestPages(literal))).toEqual({ 'ko/old': 'p' });
    // 既定の言語のコード（ja/…）は接頭辞にならない
    const jaPrefixed = {
      ...manifest({ '': { pageId: 'home' }, new: { pageId: 'p' } }),
      redirects: { 'ja/old': 'p' },
    };
    const m = multi('ja', ['ko'], 'new');
    const mJa = { ...m, redirects: { 'ja/old': 'p' } };
    expect(redirectTarget(mJa, 'ja/old', 'p')).toBe('new');
    expect(redirectTarget(jaPrefixed, 'en/old', 'p')).toBeNull();
  });

  it('以前の形式の転送表（値がページIDだけ）も、記録で言語を確かめて同じ言語へ転送する', () => {
    const m = multi('ja', ['ko'], 'new');
    const fromKorean = history({ 'ko/old|p': 'ko' });
    // 修正前の公開版の値：/ko/old → p（言語なし）。記録で韓国語と確かめれば韓国語の新URLへ、記録がなければ転送しない
    expect(redirectTarget(m, 'ko/old', 'p', fromKorean)).toBe('ko/new');
    expect(redirectTarget(m, 'ko/old', 'p')).toBeNull();
    expect(redirectTarget(m, 'old', 'p')).toBe('new');
    // 次の公開で、言語つきの値に直る
    const r = computeRedirects(
      [{ ...m, redirects: { 'ko/old': 'p', old: 'p' } }],
      manifestPages(m),
      fromKorean,
    );
    expect(r).toEqual({ 'ko/old': 'ko:p', old: 'p' });
    // 公開版にないページ・言語へは転送しない
    expect(redirectTarget(m, 'en/old', 'en:p')).toBeNull();
    expect(redirectTarget(m, 'x', 'gone')).toBeNull();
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
