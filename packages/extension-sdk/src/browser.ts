/**
 * ブロック（公開ページの枠）の中で使うブラウザー向けの関数。Node.js の機能は使わない。
 *
 *   import { notifyBlockReady, resizeBlock, blockContextToken } from '@mirai/extension-sdk/browser';
 *
 * 枠は読み込み後10秒以内に notifyBlockReady() を呼ぶ。呼ばれなければ、公開ページは枠を外して
 * サイト側の「代わりの表示」に戻す（拡張のサーバーの障害でもページが崩れないようにするため）。
 */
import { BLOCK_CONTEXT_PARAM } from './constants';

export const BLOCK_READY_MESSAGE = 'mirai:block-ready';
export const BLOCK_RESIZE_MESSAGE = 'mirai:block-resize';

function post(message: { type: string; height?: number }) {
  if (typeof window === 'undefined' || window.parent === window) return;
  // 秘密の値は含めない（送り先の公開ページのホスト名はサイトごとに違うため * で送る）
  window.parent.postMessage(message, '*');
}

/** 表示できたことを知らせる。height（px、80〜2000）を渡すと枠の高さも合わせる */
export function notifyBlockReady(opts: { height?: number } = {}): void {
  post({ type: BLOCK_READY_MESSAGE, ...(opts.height ? { height: opts.height } : {}) });
}

/** 枠の高さを変える（px、80〜2000） */
export function resizeBlock(height: number): void {
  post({ type: BLOCK_RESIZE_MESSAGE, height });
}

/** 枠の URL の ?mx= の値。サーバーで verifyBlockContext() を使って確かめてから使う */
export function blockContextToken(
  search = typeof location === 'undefined' ? '' : location.search,
): string | null {
  return new URLSearchParams(search).get(BLOCK_CONTEXT_PARAM);
}
