import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { routes } from '../../test/app-routes';
import {
  API_CSP,
  appSecurityHeaders,
  CALLBACK_CSP,
  DEFAULT_HSTS_MAX_AGE,
  newNonce,
  routeClass,
  securityOptionsFromEnv,
  UPLOADED_FILE_CSP,
  type SecurityHeaderOptions,
} from './security-headers';

const NONCE = 'dGVzdC1ub25jZS0xMjM0NQ==';
const production: SecurityHeaderOptions = {
  https: true,
  cspMode: 'enforce',
  hstsMaxAge: DEFAULT_HSTS_MAX_AGE,
  hstsPreload: false,
  dev: false,
};
const headersOf = (pathname: string, over: Partial<SecurityHeaderOptions> = {}, proto = 'https') =>
  appSecurityHeaders(pathname, { ...production, ...over }, { nonce: NONCE, forwardedProto: proto });

const PERMISSIONS =
  'accelerometer=(), autoplay=(), browsing-topics=(), camera=(), display-capture=(), encrypted-media=(), ' +
  'geolocation=(), gyroscope=(), hid=(), magnetometer=(), microphone=(), midi=(), payment=(), ' +
  'publickey-credentials-create=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), ' +
  'xr-spatial-tracking=()';
const NO_STORE = 'private, no-cache, no-store, max-age=0, must-revalidate';
const COMMON = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-resource-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000',
};
const PAGE_CSP =
  `default-src 'self'; script-src 'self' 'nonce-${NONCE}' 'strict-dynamic'; ` +
  `style-src 'self' 'unsafe-inline'; style-src-elem 'self' 'nonce-${NONCE}'; style-src-attr 'unsafe-inline'; ` +
  "img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'none'; frame-src 'none'; object-src 'none'; " +
  "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; report-uri /api/csp-report";
const SCENE_CSP =
  `default-src 'self'; script-src 'self' 'nonce-${NONCE}' 'strict-dynamic' 'wasm-unsafe-eval'; ` +
  `style-src 'self' 'unsafe-inline'; style-src-elem 'self' 'nonce-${NONCE}'; style-src-attr 'unsafe-inline'; ` +
  "img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob: data:; worker-src blob:; " +
  "frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; " +
  'report-uri /api/csp-report';
const htmlHeaders = (csp: string) => ({
  ...COMMON,
  'content-security-policy': csp,
  'permissions-policy': PERMISSIONS,
  'cross-origin-opener-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'cache-control': NO_STORE,
});

describe('response headers of the app host', () => {
  it.each([
    ['/login', 'page'],
    ['/signup', 'page'],
    ['/pricing', 'page'],
    ['/', 'scene'],
    ['/templates/launch', 'scene'],
    ['/try', 'scene'],
    ['/trying', 'page'],
    ['/ops/customers', 'page'],
    ['/app/account', 'page'],
    ['/app/account/two-factor', 'page'],
    ['/no-such-page', 'page'],
    ['/app', 'scene'],
    ['/app/acme', 'scene'],
    ['/app/acme/sites/x/publish', 'scene'],
    ['/preview/x', 'scene'],
    ['/share/token', 'scene'],
    ['/app/accounting-firm', 'scene'],
    ['/api/v1/auth/me', 'api'],
    ['/api/health', 'api'],
    ['/api/v1/orgs/o/assets', 'api'],
    ['/api/v1/orgs/o/assets/a/versions', 'api'],
    ['/api/v1/orgs/o/assets/a/file', 'file'],
    ['/api/v1/share/t/assets/a', 'file'],
    ['/api/v1/orgs/o/sites/s/stills', 'api'],
    ['/api/v1/orgs/o/sites/s/stills/p', 'file'],
    ['/api/v1/share/t/stills/p', 'file'],
    ['/api/v1/integrations/search-console/callback', 'callback'],
    ['/_next/static/chunks/a.js', 'static'],
    ['/vendor/three/draco/draco_decoder.wasm', 'static'],
    ['/brand/voxigon-logo.svg', 'static'],
    ['/fonts/headline-ja-0123456789.woff2', 'static'],
    ['/studio/texts/ja', 'static'],
    ['/icon.svg', 'static'],
    ['/fonts/1/calm-ja-400-f0.woff', 'static'],
    ['/robots.txt', 'static'],
    ['/sitemap.xml', 'static'],
    ['/%61pp/acme', 'scene'],
    ['/api/v1/orgs/o/assets/a/%66ile', 'file'],
  ])('%s is a "%s" route', (pathname, cls) => {
    expect(routeClass(pathname)).toBe(cls);
  });

  it('page: no 3D, scripts only with the nonce, never stored, never framed', () => {
    const h = headersOf('/login');
    expect(h.response).toEqual(htmlHeaders(PAGE_CSP));
    expect(h.request).toEqual({ 'content-security-policy': PAGE_CSP });
  });

  it('scene: adds WebAssembly, blob: workers and textures, and nothing else', () => {
    const h = headersOf('/app/acme/sites/s1');
    expect(h.response).toEqual(htmlHeaders(SCENE_CSP));
    expect(h.request).toEqual({ 'content-security-policy': SCENE_CSP });
  });

  it('only pages without anything personal stay in the browser for the way back', () => {
    for (const p of ['/', '/pricing', '/terms', '/privacy', '/legal', '/templates/launch'])
      expect(headersOf(p).response['cache-control'], p).toBe('private, no-cache');
    for (const p of ['/enterprise', '/try', '/login', '/app', '/share/token', '/templates/a/b'])
      expect(headersOf(p).response['cache-control'], p).toBe(NO_STORE);
  });

  it('scripts can never be inline or built from text in production', () => {
    for (const p of ['/login', '/app/acme/sites/s1']) {
      const csp = headersOf(p).response['content-security-policy']!;
      const script = csp.split('; ').find((d) => d.startsWith('script-src '))!;
      expect(script).not.toContain("'unsafe-inline'");
      expect(script).not.toContain("'unsafe-eval'");
      expect(script).not.toMatch(/https?:|\*/);
    }
  });

  it('api: a minimal policy and no storing', () => {
    const h = headersOf('/api/v1/auth/me');
    expect(h.response).toEqual({
      ...COMMON,
      'content-security-policy':
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'cache-control': 'no-store',
    });
    expect(h.request).toEqual({});
  });

  it('file: uploaded files are sandboxed; the route decides about caching', () => {
    expect(headersOf('/api/v1/orgs/o/assets/a/file').response).toEqual({
      ...COMMON,
      'content-security-policy':
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; " +
        "form-action 'none'; frame-ancestors 'none'; sandbox",
    });
  });

  it('callback: the short HTML answer may use style attributes only', () => {
    expect(headersOf('/api/v1/integrations/search-console/callback').response).toEqual({
      ...COMMON,
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'cache-control': 'no-store',
    });
  });

  it('files named after their content are kept for good', () => {
    const kept = { ...COMMON, 'cache-control': 'public, max-age=31536000, immutable' };
    for (const file of [
      '/fonts/headline-ja-0123456789.woff2',
      '/stills/home/wide-0123456789ab.webp',
    ])
      expect(headersOf(file).response, file).toEqual(kept);
    for (const file of ['/fonts/headline-ja.LICENSE.txt', '/stills/solid.webp'])
      expect(headersOf(file).response, file).toEqual(COMMON);
  });

  it('only the pictures for shared links may be shown by other sites', () => {
    const policy = (file: string) => headersOf(file).response['cross-origin-resource-policy'];
    expect(policy('/stills/share/home-ja-0123456789ab.jpg')).toBe('cross-origin');
    for (const file of [
      '/stills/home/wide-0123456789ab.webp',
      '/stills/share/../home/wide-0123456789ab.webp',
      '/stills/share%2Fhome-ja-0123456789ab.jpg',
      '/share/token/home-ja-0123456789ab.jpg',
    ])
      expect(policy(file), file).toBe('same-origin');
  });

  it('static files keep the caching of Next', () => {
    expect(headersOf('/_next/static/chunks/a.js').response).toEqual(COMMON);
  });

  it('pages whose address carries a token send no referrer', () => {
    for (const p of ['/share/tok', '/invite', '/reset-password', '/verify-email', '/notifications'])
      expect(headersOf(p).response['referrer-policy']).toBe('no-referrer');
  });

  it('report-only mode reports for pages and still forbids framing', () => {
    const h = headersOf('/login', { cspMode: 'report-only' });
    expect(h.response).toEqual({
      ...COMMON,
      'content-security-policy-report-only': PAGE_CSP,
      'permissions-policy': PERMISSIONS,
      'cross-origin-opener-policy': 'same-origin',
      'x-frame-options': 'DENY',
      'cache-control': NO_STORE,
    });
    // Next also reads the nonce from this header
    expect(h.request).toEqual({ 'content-security-policy-report-only': PAGE_CSP });
    // The API has nothing to try out
    expect(
      headersOf('/api/v1/auth/me', { cspMode: 'report-only' }).response['content-security-policy'],
    ).toContain("default-src 'none'");
  });

  it('HSTS only over HTTPS; preload adds the subdomains and at least one year', () => {
    const hsts = 'strict-transport-security';
    expect(headersOf('/login', { https: false }).response[hsts]).toBeUndefined();
    // A proxy says that this request came in without TLS
    expect(headersOf('/login', {}, 'http').response[hsts]).toBeUndefined();
    expect(headersOf('/login', { hstsPreload: true, hstsMaxAge: 60 }).response[hsts]).toBe(
      'max-age=31536000; includeSubDomains; preload',
    );
    expect(headersOf('/login', { hstsMaxAge: 0 }).response[hsts]).toBe('max-age=0');
  });

  it('reads the options from the environment and falls back to the strict values', () => {
    expect(
      securityOptionsFromEnv({ APP_BASE_URL: 'https://app.example.jp', NODE_ENV: 'production' }),
    ).toEqual(production);
    expect(
      securityOptionsFromEnv({
        APP_BASE_URL: 'http://localhost:3000',
        CSP_MODE: 'off',
        HSTS_MAX_AGE: 'soon',
        HSTS_PRELOAD: 'yes',
        NODE_ENV: 'development',
      }),
    ).toEqual({ ...production, https: false, dev: true });
    expect(securityOptionsFromEnv({ CSP_MODE: 'report-only' }).cspMode).toBe('report-only');
  });

  it('the nonce is new for every response and has 128 bits', () => {
    const seen = new Set(Array.from({ length: 200 }, newNonce));
    expect(seen.size).toBe(200);
    for (const n of seen) expect(Buffer.from(n, 'base64')).toHaveLength(16);
    const [a, b] = [1, 2].map(
      () => appSecurityHeaders('/login', production).response['content-security-policy'],
    );
    expect(a).not.toBe(b);
  });
});

/**
 * The headers that a handler writes in vain, because proxy.ts has set them already: the browser gets the first value,
 * and nobody is told.
 */
function overruled(address: string, source: string): string[] {
  const { response } = headersOf(address);
  const named = Object.entries({ API_CSP, CALLBACK_CSP, UPLOADED_FILE_CSP });
  const own = [...source.matchAll(/(cache-control|content-security-policy)['"]\s*[:,]\s*/gi)].map(
    (m) => [m[1]!.toLowerCase(), source.slice(m.index + m[0].length)] as const,
  );
  if (/\bsendFile\(/.test(source))
    own.push(
      ['cache-control', 'as the caller says'],
      ['content-security-policy', 'UPLOADED_FILE_CSP'],
    );
  return own.flatMap(([name, value]) => {
    const sent = response[name];
    const same =
      sent === undefined ||
      value.startsWith(`'${sent}'`) ||
      named.some(([constant, policy]) => policy === sent && value.startsWith(constant));
    return same ? [] : [`${address}: ${name}`];
  });
}

describe('the routes that exist', () => {
  const src = path.resolve(import.meta.dirname, '..');
  const app = path.join(src, 'app');
  const filesIn = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath, e.name));

  it('what a handler says about caching and its policy reaches the browser', () => {
    // Published sites get their headers from publish/serve.ts alone
    const files = routes('route.ts').filter((r) => !r.address.startsWith('/site-host/'));
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((r) => overruled(r.address, r.source))).toEqual([]);
  });

  it('a header that would be lost is noticed', () => {
    const cached = "headers: { 'cache-control': 'private, no-cache' }";
    const sandboxed = "res.headers.set('Content-Security-Policy', UPLOADED_FILE_CSP)";
    expect(overruled('/api/v1/things', cached)).toEqual(['/api/v1/things: cache-control']);
    expect(overruled('/api/v1/things', sandboxed)).toHaveLength(1);
    expect(overruled('/api/v1/things', 'return sendFile(req, file, KEEP)')).toHaveLength(2);
    expect(overruled('/api/v1/things', "headers: { 'cache-control': 'no-store' }")).toEqual([]);
    expect(overruled('/api/v1/share/t/assets/a', cached + sandboxed)).toEqual([]);
  });

  it('files of /public keep the caching of static files', () => {
    const dir = path.resolve(src, '../public');
    const files = filesIn(dir).filter((f) => !path.basename(f).startsWith('.'));
    expect(files.length).toBeGreaterThan(4);
    for (const f of files) {
      const address = `/${path.relative(dir, f).split(path.sep).join('/')}`;
      expect(routeClass(address), address).toBe('static');
    }
  });

  it('pages without the 3D policy never navigate on the client (the next page would keep their policy)', () => {
    // The address of a file: route groups like "(auth)" are not part of it
    const routeOf = (file: string) =>
      `/${path
        .relative(app, path.dirname(file))
        .split(path.sep)
        .filter((s) => !s.startsWith('('))
        .join('/')}`;
    const local = (from: string, name: string) => {
      const base = name.startsWith('@/')
        ? path.join(src, name.slice(2))
        : path.resolve(path.dirname(from), name);
      return ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((e) => base + e).find(existsSync);
    };
    const pages = filesIn(app).filter(
      (f) => f.endsWith('.tsx') && routeClass(routeOf(f)) === 'page',
    );
    expect(pages.length).toBeGreaterThan(20);
    // Together with the components they use
    const seen = new Set(pages);
    const wrong: string[] = [];
    for (const file of seen) {
      const text = readFileSync(file, 'utf8');
      if (/ from 'next\/link'|\brouter\.(?:push|replace)\(/.test(text))
        wrong.push(path.relative(src, file));
      for (const [, imported] of text.matchAll(/ from '((?:@\/|\.{1,2}\/)[^']+)'/g)) {
        const found = local(file, imported!);
        if (found?.endsWith('.tsx')) seen.add(found);
      }
    }
    expect(wrong, 'use DocumentLink or window.location here').toEqual([]);
    expect(seen.size).toBeGreaterThan(pages.length);
  });
});
