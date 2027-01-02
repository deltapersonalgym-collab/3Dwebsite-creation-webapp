import type { AssetRef, Page, SiteDocument, SiteLang } from '@mirai/site-schema';
import type { SceneEngine } from './scene/engine';
import type { Stills } from './scene/stills';

export interface RenderContext {
  doc: SiteDocument;
  page: Page;
  /** 素材参照を配信URLへ解決する（管理画面のプレビューと公開版で異なる） */
  assetUrl: (ref: AssetRef) => string | null;
  /** 写真の幅違いの版（img の srcset）。公開版だけ。なければ null */
  assetSrcSet?: (ref: AssetRef) => string | null;
  /** A smaller version of a picture, for an object of the 3D. Without one it gets that of assetUrl. */
  textureUrl?: (ref: AssetRef) => string | null;
  /** Pictures of a scene, by its ID, for the moment before the 3D runs. */
  stills?: (sceneId: string) => Stills | null;
  /** ページIDからリンク先URLを作る */
  pageHref: (pageId: string) => string;
  /** 汎用素材など「イメージ」表示が必要な素材 */
  isIllustrative?: (ref: AssetRef) => boolean;
  /** preview: 管理画面内のプレビュー（フォーム送信しない）。published: 公開版 */
  mode: 'preview' | 'published';
  /** フォームの送信先（公開版のみ。M06 で実装） */
  formAction?: (sectionId: string) => string | undefined;
  /**
   * 公開ビルド（静的HTML）用。3D演出の枠に目印と初期値を埋め込み、公開版の小さな実行ファイルが
   * その部分だけを動かす（ページ全体は JavaScript なしで読める）。
   */
  islands?: boolean;
  /**
   * 一覧の縮小表示（管理画面のサイト一覧）。3Dは読み込まず代替画像か仮の形だけを描く。
   */
  thumbnail?: boolean;
  /**
   * 制作スタジオのキャンバス。編集できる要素に目印（data-vx-*）を付ける。公開版・公開前プレビューでは付けない。
   */
  editing?: boolean;
  /** Studio only: receives the 3D engine of the page, or null when it goes away. */
  onEngine?: (engine: SceneEngine | null, goTo: (step: number) => void) => void;
  /** Studio only: tells which step of a story is on screen. */
  onStep?: (step: number) => void;
  /** Studio only: the 3D stands still at its authored place, because someone works on it. */
  still?: boolean;
  /** The page is drawn inside another one, so nothing of it may open above that page. */
  framed?: boolean;
  /**
   * One of several pages in frames that have the shape of the window: a phone shows phones. None of
   * them is needed at once. Goes with `framed`.
   */
  sample?: boolean;
  /** Only the sections, at their own size: the page around them brings the header and the footer. */
  bare?: boolean;
  /** With `bare`: the first section fills the window all the same, so upright ones may arrange it anew. */
  whole?: boolean;
  /**
   * The page around the sections leads the steps of their 3D (SceneWatch.progress), which can therefore explain
   * something behind a single section. No customer has such a page.
   */
  led?: boolean;
  /** The page around the sections has its title elsewhere: none of these headings is it. */
  part?: boolean;
  /** The page around it brings the typefaces: it shows many sites at once. */
  typeset?: boolean;
  /**
   * 描く言語（doc・page はこの言語の訳を当てたもの）。省略時は既定の言語。
   * 決まった文言（本文へ移動・必須 など）と html の lang に使う。
   */
  lang?: SiteLang;
  /** 言語の切り替え（同じページの各言語版）。公開している言語だけを渡す */
  languages?: { lang: SiteLang; href: string }[];
}
