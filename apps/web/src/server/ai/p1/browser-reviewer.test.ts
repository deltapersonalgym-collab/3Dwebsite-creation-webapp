import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import { BrowserRenderer } from './browser-reviewer';

/**
 * 実際のブラウザで確かめる試験は、Chromium と公開用の 3D 実行部品（pnpm build の dist/site-runtime）があるときだけ
 * 動かす。CI の統合試験の段（ビルドと Chromium の導入の後）では REQUIRE_BROWSER_TESTS=1 で、ないときは失敗にする
 */
const RUNTIME = 'dist/site-runtime';
const browserReady =
  existsSync(path.join(RUNTIME, 'manifest.json')) &&
  existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH ?? chromium.executablePath());
if (process.env.REQUIRE_BROWSER_TESTS === '1' && !browserReady)
  throw new Error('REQUIRE_BROWSER_TESTS=1 ですが、Chromium か dist/site-runtime がありません');

describe('描画の確認のブラウザ（BrowserRenderer）', () => {
  const saved = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const dirs: string[] = [];
  afterEach(async () => {
    if (saved === undefined) delete process.env.PLAYWRIGHT_CHROMIUM_PATH;
    else process.env.PLAYWRIGHT_CHROMIUM_PATH = saved;
    await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
  });

  it('ブラウザを起動できなければ失敗を返し、描画の口を閉じる（やり直すたびに口が残らない）', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'runtime-'));
    dirs.push(dir);
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        version: 1,
        three: '0.0.0',
        script: 'site.js',
        styles: ['site.css'],
        vendorBase: 'vendor',
        files: [
          { path: 'site.js', contentType: 'text/javascript', size: 0, sha256: '0'.repeat(64) },
        ],
      }),
    );
    process.env.PLAYWRIGHT_CHROMIUM_PATH = path.join(dir, 'no-such-browser');
    const r = new BrowserRenderer(dir);
    const internals = r as unknown as { server: unknown };
    for (let i = 0; i < 2; i++) {
      // 実行部品は読めて（描画の口を開いた後）、ブラウザの起動で失敗する
      await expect(r.start()).rejects.toThrow(/no-such-browser/);
      expect(internals.server).toBeNull();
    }
  });
});

describe.skipIf(!browserReady)(
  '描画の確認のブラウザの中止と後片付け（P1-A-005、実際の Chromium）',
  () => {
    const r = new BrowserRenderer(RUNTIME);
    afterAll(() => r.close());
    const doc = editFixtureDoc();

    it('中止されていなければ全ページを測り、文脈とページを片付ける', async () => {
      const issues = await r.review(doc, 'ja');
      expect(Array.isArray(issues)).toBe(true);
      expect(r.openContexts).toBe(0);
      expect(r.loadedPages).toBe(0);
    });

    it('測っている途中で中止されたら、開いている文脈を閉じて失敗にし、次の確認ではブラウザを使い回す', async () => {
      const ctl = new AbortController();
      const p = r.review(doc, 'ja', ctl.signal);
      // 文脈を開いた（ページの読み込み・測定の途中）ところで中止する
      await new Promise<void>((resolve) => {
        const t = setInterval(() => {
          if (r.openContexts > 0) {
            clearInterval(t);
            resolve();
          }
        }, 2);
      });
      ctl.abort(new Error('期限'));
      await expect(p).rejects.toThrow('期限');
      expect(r.openContexts).toBe(0);
      expect(r.loadedPages).toBe(0);
      // ブラウザは閉じない（次の確認で使い回す）
      await expect(r.review(doc, 'ja')).resolves.toBeInstanceOf(Array);
      expect(r.openContexts).toBe(0);
    });

    it('中止済みの合図では、ページを置かず文脈も開かない', async () => {
      const ctl = new AbortController();
      ctl.abort(new Error('中止済み'));
      await expect(r.review(doc, 'ja', ctl.signal)).rejects.toThrow('中止済み');
      expect(r.openContexts).toBe(0);
      expect(r.loadedPages).toBe(0);
    });
  },
);
