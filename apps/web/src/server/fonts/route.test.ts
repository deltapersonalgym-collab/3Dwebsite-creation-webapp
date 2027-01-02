import { describe, expect, it } from 'vitest';
import { GET } from '@/app/fonts/[version]/[file]/route';
import { FONTS_VERSION, fontSheet } from '@/site-renderer/fonts';

const get = (address: string) => {
  const [, , version, file] = address.split('/') as [string, string, string, string];
  return GET(new Request(`http://localhost${address}`), {
    params: Promise.resolve({ version, file }),
  });
};

describe('/fonts', () => {
  it('sends stylesheets and pieces of typefaces that browsers keep', async () => {
    const page = { lang: 'ja', own: 'ja' } as const;
    const css = await get(fontSheet('zen-kaku', page));
    expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
    const [, file] = /url\((calm-ja-400-f0\.woff)\)/.exec(await css.text())!;

    const res = await get(`/fonts/${FONTS_VERSION}/${file}`);
    expect(res.headers.get('content-type')).toBe('font/woff');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    // Next.js would take this away, and the browser could not read the answer
    for (const { headers } of [css, res]) expect(headers.get('content-encoding')).toBeNull();
  });

  it('answers a page from before an update, but not for good', async () => {
    const res = await get('/fonts/0/samples.en.css');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('has nothing else', async () => {
    for (const file of ['calm.fr.css', 'manifest.json', 'harfbuzz.wasm', 'calm-ja-400.woff'])
      expect((await get(`/fonts/${FONTS_VERSION}/${file}`)).status).toBe(404);
  });
});
