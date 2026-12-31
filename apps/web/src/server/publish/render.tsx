import {
  defaultLang,
  langPath,
  type AssetRef,
  type Page,
  type Scene,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { renderToString } from 'react-dom/server';
import type { Stills } from '@/site-renderer/scene/stills';
import { scriptJson, SitePage } from '@/site-renderer/SitePage';
import { colorScheme } from '@/site-renderer/tone';
import { HEAD_MARK } from './constants';
import type { PageFonts } from './fonts';
import { ICON_SIZES } from './icon';
import type { RuntimeUrls } from './runtime';
import { filesOf } from './scene-files';
import {
  ORIGIN_MARK,
  pageDescription,
  pageImage,
  pagePath,
  pageTitle,
  structuredData,
} from './seo';

/** 描画の規則が変わったら上げる（公開版に記録し、どの描画で作ったかを追えるようにする） */
export const RENDERER_VERSION = 'static-2026-12-31.12-again';

export interface PublishedAssets {
  url(ref: AssetRef): string | null;
  illustrative(ref: AssetRef): boolean;
  /** 写真の幅違いの版（srcset の値）。版がなければ null */
  srcSet?(ref: AssetRef): string | null;
  /** A picture for an object of the 3D, if the usual one is larger than a screen shows it there */
  texture?(ref: AssetRef): string | null;
  /** Pictures of a scene for the moment before the 3D runs */
  stills?(sceneId: string): Stills | null;
  /** Picture of a scene in the size that shared links show */
  sceneCard?(sceneId: string): string | null;
  /** Of the site, for tabs and for the home screen of a phone */
  icon?: { tab: string; touch: string };
}

export interface PageRenderInput {
  doc: SiteDocument;
  page: Page;
  assets: PublishedAssets;
  /** 実行ファイル（/_m/r/...）のURL */
  runtime: RuntimeUrls;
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

/**
 * What runs the 3D, with the names of all that it will need: scene/ahead.ts asks for these files when the 3D starts.
 * It stands at the end of the page and lets everything else go first. In the head it held back the picture that is
 * seen until then.
 *
 * What it imports is asked for beside it, by scripts and not by `modulepreload`: a file that such a link did not get
 * stays lost in Safari, however often the page is loaded again.
 */
function sceneScript(scene: Scene, runtime: RuntimeUrls): string {
  const files = filesOf(scene, runtime.parts ?? {});
  const names = files.length ? ` data-scene-files="${escapeHtml(files.join(' '))}"` : '';
  const script = (src: string, more = '') =>
    `<script type="module" src="${escapeHtml(src)}" fetchpriority="low"${more}></script>`;
  return [script(runtime.script, names), ...(runtime.imports ?? []).map((f) => script(f))].join('');
}

function head(input: PageRenderInput, fonts?: PageFonts): string {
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
    ...(assets.icon
      ? [
          `<link rel="icon" type="image/png" sizes="${ICON_SIZES.tab}x${ICON_SIZES.tab}" href="${escapeHtml(assets.icon.tab)}">`,
          `<link rel="apple-touch-icon" href="${escapeHtml(assets.icon.touch)}">`,
        ]
      : []),
    // The browser finds out which typefaces it needs only after the styles have arrived
    ...(fonts?.first ?? []).map(
      (href) =>
        `<link rel="preload" href="${escapeHtml(href)}" as="font" type="font/woff2" crossorigin>`,
    ),
    ...runtime.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    fonts?.css ? `<style>${fonts.css}</style>` : '',
    graph.length > 0
      ? `<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': graph })}</script>`
      : '',
  ];
  return tags.filter(Boolean).join('');
}

/** The page without what is around it: which typefaces it needs shows in its text */
export function renderPageBody(input: PageRenderInput): string {
  const { doc, page, assets } = input;
  const lang = input.lang ?? defaultLang(doc);
  const isDefault = lang === defaultLang(doc);
  const langs = input.publishedLangs ?? [lang];
  return renderToString(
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
        textureUrl: (ref) => assets.texture?.(ref) ?? null,
        stills: (id) => assets.stills?.(id) ?? null,
        isIllustrative: (ref) => assets.illustrative(ref),
        pageHref: (id) => pathIn(input, lang, doc.pages.find((p) => p.id === id)?.slug ?? ''),
        formAction: (sectionId) => `/_m/f/${sectionId}${isDefault ? '' : `?l=${lang}`}`,
      }}
    />,
  );
}

export function pageHtml(input: PageRenderInput, body: string, fonts?: PageFonts): string {
  const { doc, page, runtime } = input;
  // Seen beyond the ends of the page, and behind it before the styles arrive
  const { background } = doc.theme.colors;
  const canvas = `background:${background};color-scheme:${colorScheme(background)}`;
  return (
    `<!DOCTYPE html><html lang="${input.lang ?? defaultLang(doc)}" data-voxigon-vendor="${escapeHtml(runtime.vendorBase)}" style="${escapeHtml(canvas)}">` +
    `${HEAD_MARK}${head(input, fonts)}</head><body>${body}${page.scene ? sceneScript(page.scene, runtime) : ''}</body></html>`
  );
}

/**
 * 公開ページを1枚の静的HTMLにする。本文・リンク・フォームは JavaScript なしで読める。
 * 3D演出があるページだけ、演出の枠を動かす実行ファイルを読み込む。
 * Without the files of the typefaces (publish/fonts.ts) the page shows those of the device
 */
export const renderPublishedPage = (input: PageRenderInput): string =>
  pageHtml(input, renderPageBody(input));

const LOST: Record<SiteLang, { title: string; text: string; home: string }> = {
  ja: {
    title: 'ページが見つかりません',
    text: 'お探しのページは移動または削除された可能性があります。\n\nトップページからお探しください。',
    home: 'トップページへ',
  },
  en: {
    title: 'Page not found',
    text: 'The page may have been moved or deleted.\n\nPlease look for it from the home page.',
    home: 'Go to the home page',
  },
  ko: {
    title: '페이지를 찾을 수 없습니다',
    text: '찾으시는 페이지가 이동되었거나 삭제되었을 수 있습니다.\n\n홈페이지에서 다시 찾아 주세요.',
    home: '홈페이지로 이동',
  },
};

/** 見つからないページ（404）。サイトの見た目で、トップへのリンクを出す */
export function notFoundPage(doc: SiteDocument, lang: SiteLang): Page {
  const text = LOST[lang];
  const home = doc.pages.find((p) => p.slug === '') ?? doc.pages[0]!;
  return {
    id: 'pg_notfound',
    slug: '',
    title: text.title,
    kind: 'custom',
    // Without an address of its own it would have the title of the home page
    seo: { title: pageTitle(doc, { slug: 'x', title: text.title } as Page), noindex: true },
    sections: [
      {
        id: 'notfound',
        type: 'text',
        props: {
          heading: text.title,
          body: text.text,
        },
      },
      {
        id: 'notfound_cta',
        type: 'cta',
        props: {
          heading: doc.meta.name,
          primary: { label: text.home, action: { type: 'page', pageId: home.id } },
        },
      },
    ],
  } as Page;
}

export const renderNotFoundPage = (input: Omit<PageRenderInput, 'page'>): string =>
  renderPublishedPage({
    ...input,
    page: notFoundPage(input.doc, input.lang ?? defaultLang(input.doc)),
  });
