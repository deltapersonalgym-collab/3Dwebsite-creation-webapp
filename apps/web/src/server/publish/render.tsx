import {
  defaultLang,
  langPath,
  type AssetRef,
  type Page,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { renderToString } from 'react-dom/server';
import type { Stills } from '@/site-renderer/scene/stills';
import { scriptJson, SitePage } from '@/site-renderer/SitePage';
import { colorScheme } from '@/site-renderer/tone';
import { HEAD_MARK } from './constants';
import {
  ORIGIN_MARK,
  pageDescription,
  pageImage,
  pagePath,
  pageTitle,
  structuredData,
} from './seo';

/** 描画の規則が変わったら上げる（公開版に記録し、どの描画で作ったかを追えるようにする） */
export const RENDERER_VERSION = 'static-2026-12-22.2-stills';

export interface PublishedAssets {
  url(ref: AssetRef): string | null;
  illustrative(ref: AssetRef): boolean;
  /** 写真の幅違いの版（srcset の値）。版がなければ null */
  srcSet?(ref: AssetRef): string | null;
  /** Pictures of a scene for the moment before the 3D runs */
  stills?(sceneId: string): Stills | null;
  /** Picture of a scene in the size that shared links show */
  sceneCard?(sceneId: string): string | null;
}

export interface PageRenderInput {
  doc: SiteDocument;
  page: Page;
  assets: PublishedAssets;
  /** 実行ファイル（/_m/r/...）のURL */
  runtime: { script: string; styles: string[]; vendorBase: string };
  /** 描く言語（doc・page はこの言語の訳を当てたもの）。省略時は既定の言語 */
  lang?: SiteLang;
  /** 公開する言語の一覧（同じページの各言語版の URL・hreflang・言語の切り替えに使う） */
  publishedLangs?: SiteLang[];
}

const OG_LOCALE: Record<SiteLang, string> = { ja: 'ja_JP', en: 'en_US', ko: 'ko_KR' };

/** 公開する言語での、このページの URL（先頭の / つき） */
function pathIn(input: PageRenderInput, lang: SiteLang, slug: string): string {
  return pagePath(langPath(input.doc, lang, slug));
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export { pagePath, pageTitle };

function head(input: PageRenderInput, extra: string[]): string {
  const { doc, page, runtime, assets } = input;
  const title = pageTitle(doc, page);
  const description = pageDescription(doc, page).text;
  const imagePath = pageImage(doc, page, assets);
  const image = imagePath ? `${ORIGIN_MARK}${imagePath}` : null;
  const lang = input.lang ?? defaultLang(doc);
  const langs = input.publishedLangs ?? [lang];
  const graph = page.seo?.noindex
    ? []
    : structuredData({
        doc,
        page,
        assets,
        lang,
        pathOf: (slug) => pathIn(input, lang, slug),
      });
  // 同じページの各言語版（公開する言語だけ）。x-default は既定の言語の版
  const alternates =
    langs.length > 1 && !page.seo?.noindex
      ? [
          ...langs.map(
            (l) =>
              `<link rel="alternate" hreflang="${l}" href="${ORIGIN_MARK}${escapeHtml(pathIn(input, l, page.slug))}">`,
          ),
          `<link rel="alternate" hreflang="x-default" href="${ORIGIN_MARK}${escapeHtml(pathIn(input, defaultLang(doc), page.slug))}">`,
        ]
      : [];
  const tags = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    description ? `<meta name="description" content="${escapeHtml(description)}">` : '',
    page.seo?.noindex ? '<meta name="robots" content="noindex">' : '',
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    description ? `<meta property="og:description" content="${escapeHtml(description)}">` : '',
    `<meta property="og:site_name" content="${escapeHtml(doc.meta.name)}">`,
    `<meta property="og:type" content="${page.slug === '' ? 'website' : 'article'}">`,
    `<meta property="og:locale" content="${OG_LOCALE[lang]}">`,
    ...langs
      .filter((l) => l !== lang)
      .map((l) => `<meta property="og:locale:alternate" content="${OG_LOCALE[l]}">`),
    ...alternates,
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="theme-color" content="${escapeHtml(doc.theme.colors.background)}">`,
    ...runtime.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    graph.length > 0
      ? `<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': graph })}</script>`
      : '',
    ...extra,
  ];
  return tags.filter(Boolean).join('');
}

function documentHtml(input: PageRenderInput, body: string, extraHead: string[] = []): string {
  // Seen beyond the ends of the page, and behind it before the styles arrive
  const { background } = input.doc.theme.colors;
  const canvas = `background:${background};color-scheme:${colorScheme(background)}`;
  return (
    `<!DOCTYPE html><html lang="${input.lang ?? defaultLang(input.doc)}" data-mirai-vendor="${escapeHtml(input.runtime.vendorBase)}" style="${escapeHtml(canvas)}">` +
    `${HEAD_MARK}${head(input, extraHead)}</head><body>${body}</body></html>`
  );
}

/**
 * 公開ページを1枚の静的HTMLにする。本文・リンク・フォームは JavaScript なしで読める。
 * 3D演出があるページだけ、演出の枠を動かす実行ファイルを読み込む。
 */
export function renderPublishedPage(input: PageRenderInput): string {
  const { doc, page, assets } = input;
  const lang = input.lang ?? defaultLang(doc);
  const isDefault = lang === defaultLang(doc);
  const langs = input.publishedLangs ?? [lang];
  const body = renderToString(
    <SitePage
      ctx={{
        doc,
        page,
        mode: 'published',
        islands: true,
        lang,
        languages: langs.map((l) => ({ lang: l, href: pathIn(input, l, page.slug) })),
        assetUrl: (ref) => assets.url(ref),
        assetSrcSet: (ref) => assets.srcSet?.(ref) ?? null,
        stills: (id) => assets.stills?.(id) ?? null,
        isIllustrative: (ref) => assets.illustrative(ref),
        pageHref: (id) => pathIn(input, lang, doc.pages.find((p) => p.id === id)?.slug ?? ''),
        formAction: (sectionId) => `/_m/f/${sectionId}${isDefault ? '' : `?l=${lang}`}`,
      }}
    />,
  );
  const script = page.scene
    ? [`<script type="module" src="${escapeHtml(input.runtime.script)}"></script>`]
    : [];
  return documentHtml(input, body, script);
}

/** 見つからないページ（404）。サイトの見た目で、トップへのリンクを出す */
export function renderNotFoundPage(input: Omit<PageRenderInput, 'page'>): string {
  const { doc } = input;
  const home = doc.pages.find((p) => p.slug === '') ?? doc.pages[0]!;
  const page: Page = {
    id: 'pg_notfound',
    slug: '',
    title: 'ページが見つかりません',
    kind: 'custom',
    seo: { noindex: true },
    sections: [
      {
        id: 'notfound',
        type: 'text',
        props: {
          heading: 'ページが見つかりません',
          body: 'お探しのページは移動または削除された可能性があります。\n\nトップページからお探しください。',
        },
      },
      {
        id: 'notfound_cta',
        type: 'cta',
        props: {
          heading: doc.meta.name,
          primary: { label: 'トップページへ', action: { type: 'page', pageId: home.id } },
        },
      },
    ],
  } as Page;
  return renderPublishedPage({ ...input, page });
}
