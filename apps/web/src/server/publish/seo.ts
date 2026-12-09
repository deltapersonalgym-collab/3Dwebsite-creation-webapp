/**
 * 検索エンジン・AI 向けの情報（説明文、構造化データ、サイトマップ、robots.txt、旧URLの転送）。
 * 構造化データは本文と同じ設計データからだけ作る。本文に出ていない事実を構造化データだけに載せない。
 */
import { SITE_LANGS, type AssetRef, type Page, type SiteDocument } from '@mirai/site-schema';
import type { PublicationManifest } from '../db/schema';

/**
 * 公開HTML内の「配信時のオリジン」の目印。正規のホスト名は配信時に決まるため、
 * 絶対URLが必要な箇所（構造化データ・og:image）にはこの目印を書き、配信時に置き換える。
 */
export const ORIGIN_MARK = '__MIRAI_ORIGIN_9f2c__';

export function pagePath(slug: string): string {
  return slug ? `/${slug}` : '/';
}

export function pageTitle(doc: SiteDocument, page: Page): string {
  if (page.seo?.title) return page.seo.title;
  return page.slug === '' ? doc.meta.name : `${page.title}｜${doc.meta.name}`;
}

export type DescriptionSource = 'seo' | 'page' | 'generated' | 'none';

const DESCRIPTION_MAX = 120;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  // 文の区切りで切れるならそこで切る
  const cut = flat.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('．'), cut.lastIndexOf('！'));
  return stop >= max * 0.5 ? cut.slice(0, stop + 1) : `${cut.slice(0, max - 1)}…`;
}

/**
 * ページの説明文。設定がなければ本文（メインビジュアルの副見出し・最初の文章・特徴・仕様）から作る。
 * 本文にない内容は足さない。
 */
export function pageDescription(
  doc: SiteDocument,
  page: Page,
): { text: string | null; source: DescriptionSource } {
  if (page.seo?.description) return { text: page.seo.description, source: 'seo' };
  if (page.description) return { text: page.description, source: 'page' };
  const parts: string[] = [];
  for (const s of page.sections) {
    if (s.type === 'hero') {
      if (s.props.subheading) parts.push(s.props.subheading);
    } else if (s.type === 'text') {
      parts.push(s.props.body);
    } else if (s.type === 'features' && s.props.items.length > 0) {
      parts.push(s.props.items.map((i) => i.title).join('、'));
    } else if (s.type === 'specs' && s.props.rows.length > 0) {
      parts.push(
        s.props.rows
          .slice(0, 4)
          .map((r) => `${r.label}：${r.value}`)
          .join('、'),
      );
    }
    if (parts.join(' ').length >= DESCRIPTION_MAX) break;
  }
  const text = parts.join(' ').trim();
  if (!text) return { text: null, source: 'none' };
  const lead = page.slug === '' ? '' : `${page.title}｜`;
  return { text: clip(`${lead}${text}`, DESCRIPTION_MAX), source: 'generated' };
}

/** ページを代表する画像（メインビジュアル → 3Dの代替画像 → ロゴ） */
export function representativeImage(doc: SiteDocument, page: Page): AssetRef | undefined {
  for (const s of page.sections) {
    if (s.type === 'hero' && s.props.media) return s.props.media;
  }
  return page.scene?.fallbackImage ?? doc.theme.logo;
}

const PAGE_TYPES: Partial<Record<Page['kind'], string>> = {
  about: 'AboutPage',
  contact: 'ContactPage',
};

export interface StructuredDataInput {
  doc: SiteDocument;
  page: Page;
  /** 素材の配信パス（/_m/a/...）。公開されない素材は null */
  assetPath: (ref: AssetRef) => string | null;
  /** ページの言語（省略時は ja） */
  lang?: string;
  /** ページの URL（言語の接頭辞つき。省略時は pagePath） */
  pathOf?: (slug: string) => string;
}

/** 構造化データ（JSON-LD の @graph）。URL は ORIGIN_MARK からの絶対URL */
export function structuredData({
  doc,
  page,
  assetPath,
  lang = 'ja',
  pathOf = pagePath,
}: StructuredDataInput): object[] {
  const origin = ORIGIN_MARK;
  const url = `${origin}${pathOf(page.slug)}`;
  const orgId = `${origin}/#organization`;
  const siteId = `${origin}/#website`;
  const abs = (ref: AssetRef | undefined) => {
    const p = ref ? assetPath(ref) : null;
    return p ? `${origin}${p}` : undefined;
  };
  const description = pageDescription(doc, page).text ?? undefined;
  const graph: object[] = [];

  graph.push({
    '@type': 'Organization',
    '@id': orgId,
    name: doc.meta.name,
    url: `${origin}/`,
    ...(abs(doc.theme.logo) ? { logo: abs(doc.theme.logo) } : {}),
  });
  graph.push({
    '@type': 'WebSite',
    '@id': siteId,
    url: `${origin}/`,
    name: doc.meta.name,
    inLanguage: lang,
    publisher: { '@id': orgId },
  });

  const home = doc.pages.find((p) => p.slug === '');
  const breadcrumbId = `${url}#breadcrumb`;
  const isHome = page.slug === '';
  graph.push({
    '@type': PAGE_TYPES[page.kind] ?? 'WebPage',
    '@id': `${url}#webpage`,
    url,
    name: pageTitle(doc, page),
    ...(description ? { description } : {}),
    inLanguage: lang,
    isPartOf: { '@id': siteId },
    ...(abs(representativeImage(doc, page))
      ? { primaryImageOfPage: abs(representativeImage(doc, page)) }
      : {}),
    ...(isHome ? {} : { breadcrumb: { '@id': breadcrumbId } }),
  });
  if (!isHome) {
    graph.push({
      '@type': 'BreadcrumbList',
      '@id': breadcrumbId,
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: home?.title ?? doc.meta.name,
          item: `${origin}${pathOf('')}`,
        },
        { '@type': 'ListItem', position: 2, name: page.title, item: url },
      ],
    });
  }

  const hero = page.sections.find((s) => s.type === 'hero');
  const mainName = hero?.type === 'hero' ? hero.props.heading : page.title;
  if (page.kind === 'product') {
    // 仕様は本文の表と同じ値だけを載せる（価格・在庫は本文の仕様にない限り載せない）
    const properties = page.sections.flatMap((s) =>
      s.type === 'specs'
        ? s.props.rows.map((r) => ({ '@type': 'PropertyValue', name: r.label, value: r.value }))
        : [],
    );
    graph.push({
      '@type': 'Product',
      '@id': `${url}#product`,
      name: mainName,
      ...(description ? { description } : {}),
      ...(abs(representativeImage(doc, page))
        ? { image: abs(representativeImage(doc, page)) }
        : {}),
      ...(properties.length > 0 ? { additionalProperty: properties } : {}),
      url,
    });
  } else if (page.kind === 'service') {
    graph.push({
      '@type': 'Service',
      '@id': `${url}#service`,
      name: mainName,
      ...(description ? { description } : {}),
      provider: { '@id': orgId },
      url,
    });
  }

  const faqs = page.sections.flatMap((s) => (s.type === 'faq' ? s.props.items : []));
  if (faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${url}#faq`,
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: { '@type': 'Answer', text: f.answer },
      })),
    });
  }
  return graph;
}

/** 検索に載せるページか（noindex でなく、トップか通常のページ） */
export const indexable = (page: Page) => !page.seo?.noindex;

/** 旧URLの転送の上限（古いものから捨てる） */
const MAX_REDIRECTS = 500;

/** 転送の照合に使う公開版のページ（ID・URL・言語）。lang は追加の言語だけ（既定の言語は空） */
export interface RedirectPage {
  id: string;
  slug: string;
  lang?: string;
}

type ManifestPage = PublicationManifest['pages'][string];

/** 公開版のページの言語（追加の言語の URL だけ。既定の言語・単一言語の公開版は空） */
export const langKeyOf = (path: string, f: Pick<ManifestPage, 'lang' | 'baseSlug'>) =>
  f.lang && f.baseSlug !== undefined && f.baseSlug !== path ? f.lang : '';

/**
 * 転送表の書き方の版。2 からは、値は既定の言語なら「ページID」、追加の言語なら「言語:ページID」と確定している。
 * 版の記録がない公開版（以前の書き手）は、追加の言語のページの旧URL（/ko/旧URL）も言語なしで記録していた。
 */
export const REDIRECTS_VERSION = 2;

type RedirectManifest = Pick<PublicationManifest, 'pages'> & { redirectsVersion?: number };

/**
 * 以前の書き手の値の言語の証拠：過去の公開版で、その旧URLが「転送先と同じページ」の、どの言語のページだったか。
 * '' は既定の言語のページ、'ko' などはその言語のページ、undefined は記録がない。
 */
export type RedirectEvidence = (path: string, pageId: string) => string | undefined;

/** 多言語の公開版でわかる既定の言語（単一言語の公開版では不明） */
const knownDefaultLang = (m: RedirectManifest) =>
  Object.entries(m.pages).find(([p, f]) => f.lang && langKeyOf(p, f) === '')?.[1].lang;

/**
 * 以前の書き手の値（ページIDだけ）で、旧URLの先頭がサイトの言語のコード（ja・en・ko）のもの。
 * 既定の言語の URL か、その言語の URL かを、値だけからは決められない（証拠が要る）。
 */
export function needsRedirectEvidence(m: RedirectManifest, path: string, value: string): boolean {
  if ((m.redirectsVersion ?? 1) >= REDIRECTS_VERSION || value.includes(':')) return false;
  const head = path.split('/')[0]!;
  return (SITE_LANGS as readonly string[]).includes(head) && knownDefaultLang(m) !== head;
}

/**
 * 転送表の値を読む。言語を確かめられないときは null（転送しない：別の言語のページへ 301 で送るおそれがあるため 404 にする）。
 * 以前の書き手の値で旧URLの先頭が言語のコードのものは、その転送と転送先のページに固有の証拠だけで言語を決める：
 * 1) 過去の公開版の記録（その旧URLが転送先のページの、どの言語のページだったか）
 * 2) 転送先のページ自身が、既定の言語でその名前の下にある（例：/ko/new という日本語のページ。日本語の旧URL /ko/old と同じ並び）
 * 同じ公開版のほかのページ（例：/ko という日本語のページ）は証拠にしない。公開済みの版は書き換えない。
 */
export function parseRedirect(
  path: string,
  value: string,
  m: RedirectManifest,
  evidence?: RedirectEvidence,
): { lang: string; pageId: string } | null {
  const i = value.indexOf(':');
  if (i > 0) return { lang: value.slice(0, i), pageId: value.slice(i + 1) };
  if (!needsRedirectEvidence(m, path, value)) return { lang: '', pageId: value };
  const fromHistory = evidence?.(path, value);
  if (fromHistory !== undefined) return { lang: fromHistory, pageId: value };
  const head = path.split('/')[0]!;
  const ownPathUnderHead = Object.entries(m.pages).some(
    ([p, f]) =>
      f.pageId === value && langKeyOf(p, f) === '' && (p === head || p.startsWith(`${head}/`)),
  );
  return ownPathUnderHead ? { lang: '', pageId: value } : null;
}

/** 転送先の URL（同じ言語の、公開版にあるページだけ。言語を確かめられない・ページがなければ null） */
export function redirectTarget(
  m: RedirectManifest,
  path: string,
  value: string,
  evidence?: RedirectEvidence,
): string | null {
  const to = parseRedirect(path, value, m, evidence);
  if (!to) return null;
  const hit = Object.entries(m.pages).find(
    ([p, f]) => f.pageId === to.pageId && langKeyOf(p, f) === to.lang,
  );
  return hit && hit[0] !== path ? hit[0] : null;
}

/**
 * 旧URL → 転送先（同じ言語のページ）の転送表。以前の公開版の URL が変わったページへ転送する。
 * 書き出す公開版には redirectsVersion: REDIRECTS_VERSION を付ける（値の言語が確定している印）。
 * 言語ごとに照合し、別の言語のページ・削除されたページ・今のページと同じ URL への転送は作らない。
 * 公開をやめた言語の旧URLは保留として残すが、配信では転送しない（redirectTarget が同じ言語のページだけを返す）。
 * 転送の連鎖は作らず、常に今の URL へ向ける（転送先は公開版のページだけなので、行き先も循環もサイトの外に出ない）。
 * @param previous 以前の公開版（古い順。配信中の公開版を最後に）
 * @param current 新しい公開版のページ（ID・URL・言語）
 */
export function computeRedirects(
  previous: (Pick<PublicationManifest, 'pages' | 'redirects' | 'redirectsVersion'> | null)[],
  current: RedirectPage[],
  /** 以前の書き手の値の言語の証拠（過去の公開版の記録）。言語を確かめられない値は引き継がない */
  evidence?: RedirectEvidence,
): Record<string, string> {
  const pathOf = new Map(current.map((p) => [`${p.lang ?? ''}:${p.id}`, p.slug]));
  const liveSlugs = new Set(current.map((p) => p.slug));
  const liveLangs = new Set(current.map((p) => p.lang ?? ''));
  const liveIds = new Set(current.map((p) => p.id));
  const out = new Map<string, string>();
  const add = (slug: string, lang: string, pageId: string) => {
    if (liveSlugs.has(slug)) return;
    const now = pathOf.get(`${lang}:${pageId}`);
    // 公開をやめた言語の旧URLは保留する（配信では転送しない。その言語の公開を戻したときに使う）
    const dormant = now === undefined && !!lang && !liveLangs.has(lang) && liveIds.has(pageId);
    if (!dormant && (now === undefined || now === slug)) return;
    out.delete(slug); // 新しい対応を後ろに置く（上限を超えたら古いものから捨てる）
    out.set(slug, lang ? `${lang}:${pageId}` : pageId);
  };
  for (const m of previous) {
    if (!m) continue;
    for (const [slug, value] of Object.entries(m.redirects ?? {})) {
      const r = parseRedirect(slug, value, m, evidence);
      if (r) add(slug, r.lang, r.pageId);
    }
    for (const [slug, f] of Object.entries(m.pages)) add(slug, langKeyOf(slug, f), f.pageId);
  }
  return Object.fromEntries([...out].slice(-MAX_REDIRECTS));
}

/** 公開版のページ（ID・URL・言語） */
export const manifestPages = (m: Pick<PublicationManifest, 'pages'>): RedirectPage[] =>
  Object.entries(m.pages).map(([slug, f]) => ({ id: f.pageId, slug, lang: langKeyOf(slug, f) }));

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * サイトマップ（公開版の検索に載せるページだけ。下書き・限定共有・未公開の言語の URL は含めない）。
 * 多言語の公開版では、各 URL に同じページの各言語版（xhtml:link hreflang）を添える。
 */
export function sitemapXml(manifest: PublicationManifest, origin: string): string {
  const pages = Object.entries(manifest.pages)
    .filter(([, f]) => !f.noindex)
    .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const multi = pages.some(([, f]) => f.alternates && Object.keys(f.alternates).length > 1);
  const urls = pages.map(([slug, f]) => {
    const lastmod = (f.lastmod ?? manifest.builtAt).slice(0, 10);
    const alt = f.alternates
      ? Object.entries(f.alternates)
          .map(
            ([l, path]) =>
              `<xhtml:link rel="alternate" hreflang="${l}" href="${xmlEscape(`${origin}${pagePath(path)}`)}"/>`,
          )
          .join('')
      : '';
    return `<url><loc>${xmlEscape(`${origin}${pagePath(slug)}`)}</loc><lastmod>${lastmod}</lastmod>${alt}</url>`;
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${multi ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ''}>${urls.join('')}</urlset>\n`
  );
}

/** robots.txt。ページの除外は noindex で行い、クロールは止めない（止めると noindex が読まれない） */
export function robotsTxt(origin: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`;
}

export interface PageSeoSummary {
  pageId: string;
  path: string;
  title: string;
  description: string | null;
  descriptionSource: DescriptionSource;
  indexable: boolean;
  /** 構造化データの種類（WebPage・Product・FAQPage など） */
  types: string[];
}

/** 公開画面で確認する、ページごとの検索向けの情報 */
export function seoSummary(doc: SiteDocument): PageSeoSummary[] {
  return doc.pages.map((page) => {
    const d = pageDescription(doc, page);
    const graph = indexable(page) ? structuredData({ doc, page, assetPath: () => null }) : [];
    return {
      pageId: page.id,
      path: pagePath(page.slug),
      title: pageTitle(doc, page),
      description: d.text,
      descriptionSource: d.source,
      indexable: indexable(page),
      types: graph
        .map((g) => (g as { '@type': string })['@type'])
        .filter((t) => t !== 'Organization' && t !== 'WebSite'),
    };
  });
}
