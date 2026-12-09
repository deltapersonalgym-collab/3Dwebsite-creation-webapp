import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserRenderer } from './browser-reviewer';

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
