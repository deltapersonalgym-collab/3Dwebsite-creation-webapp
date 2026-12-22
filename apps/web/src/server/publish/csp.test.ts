import { describe, expect, it } from 'vitest';
import { pageFeatures, publishedPageCsp } from './csp';

const NONE = { scene: false, evalDecoder: false, form: false, styles: [] };
const csp = (...args: Parameters<typeof publishedPageCsp>) => publishedPageCsp(...args).split('; ');

describe('policy of a published page', () => {
  it('a page of text and images runs no scripts at all', () => {
    expect(csp(NONE)).toEqual([
      "default-src 'self'",
      "script-src 'none'",
      "worker-src 'none'",
      "style-src 'self' 'unsafe-inline'",
      "style-src-elem 'self'",
      "style-src-attr 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'none'",
      "font-src 'self'",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
    ]);
  });

  it('a page with a 3D scene gets WebAssembly, blob: workers and textures', () => {
    expect(csp({ ...NONE, scene: true })).toEqual([
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "style-src-elem 'self'",
      "style-src-attr 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "connect-src 'self' data: blob:",
      "font-src 'self'",
      "frame-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
    ]);
  });

  it('measurement, forms, Google Analytics and extension frames each add only their own sources', () => {
    const measured = csp(NONE, { script: true, ga4: false, frameOrigins: [] });
    expect(measured).toContain("script-src 'self'");
    expect(measured).toContain("connect-src 'self'");
    expect(measured).toContain("worker-src 'none'");
    expect(csp({ ...NONE, form: true })).toContain("form-action 'self'");
    const ga = csp(NONE, { script: true, ga4: true, frameOrigins: [] });
    expect(ga).toContain("script-src 'self' https://*.googletagmanager.com");
    expect(ga).toContain(
      "connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
    );
    expect(ga).toContain(
      "img-src 'self' data: https://*.google-analytics.com https://*.googletagmanager.com",
    );
    expect(
      csp(NONE, {
        script: true,
        ga4: false,
        frameOrigins: ['https://a.example', 'https://b.example'],
      }),
    ).toContain("frame-src 'self' https://a.example https://b.example");
  });

  it('never allows inline scripts or eval', () => {
    for (const scene of [false, true])
      for (const ga4 of [false, true]) {
        const script = csp(
          { scene, evalDecoder: false, form: true, styles: [] },
          { script: true, ga4, frameOrigins: [] },
        )[1]!;
        expect(script).toMatch(/^script-src /);
        expect(script).not.toContain("'unsafe-inline'");
        expect(script).not.toContain("'unsafe-eval'");
      }
  });

  it('reads the features from tags, not from text', () => {
    const page = (vendor: string) =>
      pageFeatures(
        `<!DOCTYPE html><html lang="ja" data-mirai-vendor="/_m/r/vendor/${vendor}/"><body>` +
          '<script type="module" src="/_m/r/a.js"></script><form action="/_m/f/x">',
      );
    expect(page('three-0.187.0-noeval-0123456789')).toEqual({
      scene: true,
      evalDecoder: false,
      form: true,
      styles: [],
    });
    // What a customer writes arrives escaped
    expect(
      pageFeatures(
        '<p>&lt;form&gt; &lt;script type=&quot;module&quot;&gt;</p>' +
          '<script type="application/ld+json">{"name":"\\u003cscript type=\\"module\\"\\u003e\\u003cform"}</script>',
      ),
    ).toEqual(NONE);
    // A publication from before the KTX2 decoder worked without eval keeps its own decoder
    const older = page('three-0.187.0-0123456789');
    expect(older.evalDecoder).toBe(true);
    expect(csp(older)[1]).toBe("script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'");
  });

  it('a style element applies by its hash, and no other one does', () => {
    // openssl dgst -sha256 -binary | base64
    const red = "'sha256-6hWWMOcF+mJesSJGYhmK2lkIIEw9Xc5XKGLPVzh8yxs='";
    const page = pageFeatures(
      '<head><style>a{color:red}</style></head><body><style media="(width < 40em)">\n@media (width<9em){}\n</style>',
    );
    expect(page.styles).toHaveLength(2);
    expect(page.styles[0]).toBe(red);
    expect(csp(page)).toContain(`style-src-elem 'self' ${page.styles.join(' ')}`);
    expect(csp(page).join().split('style-src-elem')[1]).not.toMatch(/^[^,]*'unsafe-inline'/);
    // The Google tag writes style elements of its own
    expect(csp(page, { script: true, ga4: true, frameOrigins: [] }).join()).not.toContain(
      'style-src-elem',
    );
  });
});
