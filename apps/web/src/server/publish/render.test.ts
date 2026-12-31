import { createStarterDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../ai/fixtures';
import { scriptJson } from '@/site-renderer/SitePage';
import { renderNotFoundPage, renderPublishedPage } from './render';

const runtime = {
  script: '/_m/r/site.js',
  styles: ['/_m/r/style.css'],
  vendorBase: '/_m/r/vendor/x/',
};
const assets = { url: () => null, illustrative: () => false };

describe('公開ページの静的HTML', () => {
  it('本文・メタ情報を HTML に出し、3D演出がなければ JavaScript を読まない', () => {
    const doc = createStarterDocument({ name: '株式会社<テスト>' });
    const page = doc.pages[0]!;
    page.seo = { description: '説明 "引用" & 記号' };
    const html = renderPublishedPage({ doc, page, assets, runtime });
    expect(html.startsWith('<!DOCTYPE html><html lang="ja"')).toBe(true);
    expect(html).toContain('<title>株式会社&lt;テスト&gt;</title>');
    expect(html).toContain('content="説明 &quot;引用&quot; &amp; 記号"');
    expect(html).toContain('<link rel="stylesheet" href="/_m/r/style.css">');
    // 実行するスクリプトはない（構造化データの JSON-LD だけ）
    expect(html.match(/<script[^>]*>/g)).toEqual(['<script type="application/ld+json">']);
    expect(html).toContain('株式会社&lt;テスト&gt;');
  });

  it('3D演出の枠には目印と初期値（スクリプトとして実行されない JSON）を埋め込む', () => {
    const doc = editFixtureDoc();
    const page = doc.pages.find((p) => p.scene)!;
    const html = renderPublishedPage({ doc, page, assets, runtime });
    expect(html).toContain(
      '<script type="module" src="/_m/r/site.js" fetchpriority="low"></script>',
    );
    expect(html).toContain('data-voxigon-island="scene"');
    expect(html).toMatch(/<script type="application\/json" data-voxigon-island-props="">\{/);
    expect(html).toContain('data-voxigon-vendor="/_m/r/vendor/x/"');
  });

  it('names the files of the 3D on its script, which comes after all that is seen before it', () => {
    const doc = editFixtureDoc();
    const withScene = doc.pages.find((p) => p.scene)!;
    const files = {
      ...runtime,
      imports: ['/_m/r/chunks/a.js', '/_m/r/chunks/b.js'],
      parts: { engine: ['/_m/r/chunks/engine.js', '/_m/r/chunks/three.js'] },
    };
    const html = renderPublishedPage({ doc, page: withScene, assets, runtime: files });
    expect(html.slice(html.indexOf('<script type="module"'))).toBe(
      '<script type="module" src="/_m/r/site.js" fetchpriority="low" data-scene-files="/_m/r/chunks/engine.js /_m/r/chunks/three.js"></script>' +
        '<script type="module" src="/_m/r/chunks/a.js" fetchpriority="low"></script>' +
        '<script type="module" src="/_m/r/chunks/b.js" fetchpriority="low"></script></body></html>',
    );
    const without = { ...withScene, scene: undefined };
    expect(renderPublishedPage({ doc, page: without, assets, runtime: files })).not.toMatch(
      /type="module"|scene-files/,
    );
    // Safari never asks again for a file that such a link did not get
    expect(html).not.toContain('modulepreload');
  });

  it('埋め込む JSON は </script> などで抜け出せない', () => {
    const s = scriptJson({ a: '</script><script>alert(1)</script>', b: ' &' });
    expect(s).not.toContain('<');
    expect(s).not.toContain('>');
    expect(s).not.toContain('&');
    expect(JSON.parse(s)).toEqual({ a: '</script><script>alert(1)</script>', b: ' &' });
  });

  it('404 ページはサイトの見た目で、検索に載せない', () => {
    const doc = createStarterDocument({ name: 'サイト' });
    const html = renderNotFoundPage({ doc, assets, runtime });
    expect(html).toContain('ページが見つかりません');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('トップページへ');
  });
});
