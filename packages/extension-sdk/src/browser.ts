/**
 * ブロック（公開ページの枠）の中で使うブラウザー向けの関数。Node.js の機能は使わない。
 *
 *   import { notifyBlockReady, resizeBlock, blockContextToken } from '@voxigon/extension-sdk/browser';
 *
 * 枠は読み込み後10秒以内に notifyBlockReady() を呼ぶ。呼ばれなければ、公開ページは枠を外して
 * サイト側の「代わりの表示」に戻す（拡張のサーバーの障害でもページが崩れないようにするため）。
 */
import { BLOCK_CONTEXT_PARAM } from './constants';

export const BLOCK_READY_MESSAGE = 'voxigon:block-ready';
export const BLOCK_RESIZE_MESSAGE = 'voxigon:block-resize';
/** 公開ページから枠への問い合わせ。表示できていれば ready を送り直す（読み込みの順番で合図を取りこぼさないため） */
export const BLOCK_HELLO_MESSAGE = 'voxigon:block-hello';

function post(message: { type: string; height?: number }) {
  if (typeof window === 'undefined' || window.parent === window) return;
  // 秘密の値は含めない（送り先の公開ページのホスト名はサイトごとに違うため * で送る）
  window.parent.postMessage(message, '*');
}

let ready = false;
let lastHeight: number | undefined;
let listening = false;

function readyMessage() {
  return { type: BLOCK_READY_MESSAGE, ...(lastHeight ? { height: lastHeight } : {}) };
}

/** 表示できたことを知らせる。height（px、80〜2000）を渡すと枠の高さも合わせる */
export function notifyBlockReady(opts: { height?: number } = {}): void {
  ready = true;
  lastHeight = opts.height ?? lastHeight;
  post(readyMessage());
  if (listening || typeof window === 'undefined' || !window.addEventListener) return;
  listening = true;
  // 公開ページの見守りのスクリプトがこの合図より後に動いた場合に備え、問い合わせに答える
  window.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { type?: unknown } | null;
    if (ready && e.source === window.parent && d && d.type === BLOCK_HELLO_MESSAGE)
      post(readyMessage());
  });
}

/** 枠の高さを変える（px、80〜2000） */
export function resizeBlock(height: number): void {
  lastHeight = height;
  post({ type: BLOCK_RESIZE_MESSAGE, height });
}

/** 枠の URL の ?vx= の値。サーバーで verifyBlockContext() を使って確かめてから使う */
export function blockContextToken(
  search = typeof location === 'undefined' ? '' : location.search,
): string | null {
  return new URLSearchParams(search).get(BLOCK_CONTEXT_PARAM);
}
