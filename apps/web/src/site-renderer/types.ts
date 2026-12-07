import type { AssetRef, Page, SiteDocument } from '@mirai/site-schema';

export interface RenderContext {
  doc: SiteDocument;
  page: Page;
  /** 素材参照を配信URLへ解決する（管理画面のプレビューと公開版で異なる） */
  assetUrl: (ref: AssetRef) => string | null;
  /** ページIDからリンク先URLを作る */
  pageHref: (pageId: string) => string;
  /** 汎用素材など「イメージ」表示が必要な素材 */
  isIllustrative?: (ref: AssetRef) => boolean;
  /** preview: 管理画面内のプレビュー（フォーム送信しない）。published: 公開版 */
  mode: 'preview' | 'published';
  /** フォームの送信先（公開版のみ。M06 で実装） */
  formAction?: (sectionId: string) => string | undefined;
}
