/**
 * 枠（iframe）の中で動くスクリプト。SDK のブラウザー向けの関数で、表示できたことと高さを公開ページに知らせる。
 * 10秒以内に notifyBlockReady() を呼ばないと、公開ページはサイト側の代わりの表示に戻す。
 */
import { notifyBlockReady, resizeBlock } from '@voxigon/extension-sdk/browser';

const main = document.getElementById('calendar');
const height = () => Math.ceil((main?.getBoundingClientRect().height ?? 0) + 8);

notifyBlockReady({ height: height() });

if (main && typeof ResizeObserver !== 'undefined') {
  let last = height();
  new ResizeObserver(() => {
    const h = height();
    if (Math.abs(h - last) >= 4) {
      last = h;
      resizeBlock(h);
    }
  }).observe(main);
}
