import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { SITE_LANGS } from '@mirai/site-schema';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { STILL_KINDS, stillFrames, stillSource } from '@/site-renderer/scene/stills';
import { buildTemplate, TEMPLATE_KEYS } from './index';
import { TEMPLATE_STILLS, templateStill } from './stills';

const dir = path.resolve('public/stills/templates');
const outdated = 'Run `pnpm stills:build templates` in apps/web';

describe('pictures of the templates', () => {
  it.each(TEMPLATE_KEYS)('%s shows its scene as it is now, in every language', (key) => {
    for (const lang of SITE_LANGS) {
      const doc = buildTemplate(key, { name: lang, lang });
      const { scene, sections } = doc.pages[0]!;
      const page = { scene: scene!, sections };
      for (const kind of STILL_KINDS) {
        const source = stillSource(page, doc.theme.colors, {}, kind);
        const hash = createHash('sha256').update(source).digest('hex').slice(0, 12);
        const { width, height } = stillFrames(page)[kind];
        expect(TEMPLATE_STILLS[key][kind], outdated).toEqual([hash, width, height]);
      }
    }
  });

  it('exist with the size the page expects, and nothing else is shipped', async () => {
    const files: string[] = [];
    for (const key of TEMPLATE_KEYS)
      for (const kind of STILL_KINDS) {
        const { url, width, height } = templateStill(key, kind);
        const file = await readFile(path.join('public', url));
        expect(await sharp(file).metadata(), url).toMatchObject({ format: 'webp', width, height });
        expect(file.length, url).toBeLessThan(80_000);
        files.push(path.basename(url));
      }
    expect((await readdir(dir)).sort()).toEqual(files.sort());
  });
});
