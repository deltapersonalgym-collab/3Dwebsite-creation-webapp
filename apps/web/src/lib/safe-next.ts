/** ログイン・2段階認証の設定の後に進める先（同じサイト内の管理画面・運営者の画面・招待・検索データの接続の戻り先だけ） */
const NEXT = /^\/(app|ops|invite|api\/v1\/integrations\/search-console\/callback)([/?]|$)/;

export const START_PAGE = '/app';

/** `next` comes from the address bar. Anything but a page of this app (another site, "//host") becomes the start page */
export const safeNext = (next: string | string[] | undefined): string =>
  typeof next === 'string' && NEXT.test(next) ? next : START_PAGE;

/** A link between the login pages that keeps where the person was going */
export const withNext = (page: string, next: string): string =>
  next === START_PAGE ? page : `${page}?next=${encodeURIComponent(next)}`;
