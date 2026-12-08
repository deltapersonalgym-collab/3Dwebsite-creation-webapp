import type { AssetRef, Page, SiteDocument } from '@mirai/site-schema';
import { renderToString } from 'react-dom/server';
import { scriptJson, SitePage } from '@/site-renderer/SitePage';
import { HEAD_MARK } from './constants';
import {
  ORIGIN_MARK,
  pageDescription,
  pagePath,
  pageTitle,
  representativeImage,
  structuredData,
} from './seo';

/** 描画の規則が変わったら上げる（公開版に記録し、どの描画で作ったかを追えるようにする） */
export const RENDERER_VERSION = 'static-2026-12-08.4';

export interface PublishedAssets {
  url(ref: AssetRef): string | null;
  illustrative(ref: AssetRef): boolean;
  /** 写真の幅違いの版（srcset の値）。版がなければ null */
  srcSet?(ref: AssetRef): string | null;
}

export interface PageRenderInput {
  doc: SiteDocument;
  page: Page;
  assets: PublishedAssets;
  /** 実行ファイル（/_m/r/...）のURL */
  runtime: { script: string; styles: string[]; vendorBase: string };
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
  const imageRef = representativeImage(doc, page);
  const imagePath = imageRef ? assets.url(imageRef) : null;
  const image = imagePath ? `${ORIGIN_MARK}${imagePath}` : null;
  const graph = page.seo?.noindex
    ? []
    : structuredData({ doc, page, assetPath: (ref) => assets.url(ref) });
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
    '<meta property="og:locale" content="ja_JP">',
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="theme-color" content="${escapeHtml(doc.theme.colors.primary)}">`,
    ...runtime.styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`),
    graph.length > 0
      ? `<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': graph })}</script>`
      : '',
    ...extra,
  ];
  return tags.filter(Boolean).join('');
}

function documentHtml(input: PageRenderInput, body: string, extraHead: string[] = []): string {
  return (
    `<!DOCTYPE html><html lang="ja" data-mirai-vendor="${escapeHtml(input.runtime.vendorBase)}">` +
    `${HEAD_MARK}${head(input, extraHead)}</head><body>${body}</body></html>`
  );
}

/**
 * 公開ページを1枚の静的HTMLにする。本文・リンク・フォームは JavaScript なしで読める。
 * 3D演出があるページだけ、演出の枠を動かす実行ファイルを読み込む。
 */
export function renderPublishedPage(input: PageRenderInput): string {
  const { doc, page, assets } = input;
  const body = renderToString(
    <SitePage
      ctx={{
        doc,
        page,
        mode: 'published',
        islands: true,
        assetUrl: (ref) => assets.url(ref),
        assetSrcSet: (ref) => assets.srcSet?.(ref) ?? null,
        isIllustrative: (ref) => assets.illustrative(ref),
        pageHref: (id) => pagePath(doc.pages.find((p) => p.id === id)?.slug ?? ''),
        formAction: (sectionId) => `/_m/f/${sectionId}`,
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
