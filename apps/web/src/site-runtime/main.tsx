// 公開版の実行ファイル。静的HTMLのうち 3D演出の枠（data-voxigon-island="scene"）だけを
// 管理画面のプレビューと同じ部品で引き継いで動かす。本文・リンク・フォームは HTML のまま読める。
import { hydrateRoot } from 'react-dom/client';
import { reloadFor3d } from '../site-renderer/scene/graphics';
import { SceneBlock, type SceneBlockProps } from '../site-renderer/scene/SceneBlock';

function start() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-voxigon-island="scene"]')) {
    const data = el.nextElementSibling;
    if (!data || !data.hasAttribute('data-voxigon-island-props')) continue;
    try {
      const props = JSON.parse(data.textContent ?? '') as SceneBlockProps;
      hydrateRoot(el, <SceneBlock {...props} reload={reloadFor3d} />, {
        onRecoverableError: () => {
          // 引き継ぎに失敗しても HTML（代替画像・説明）は残る
        },
      });
    } catch {
      // 初期値が読めない枠は静的な表示のままにする
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
