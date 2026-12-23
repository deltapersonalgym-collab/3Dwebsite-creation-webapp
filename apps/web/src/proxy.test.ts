import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch as doesProxyMatch } from 'next/experimental/testing/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiHandlers, numberNamed } from '../test/app-routes';

type Proxy = typeof import('./proxy');
let mod: Proxy;

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  mod = await import('./proxy');
}

beforeEach(() =>
  load({
    APP_ENV: 'production',
    APP_BASE_URL: 'https://app.example.jp',
    SITES_BASE_DOMAIN: 'example-sites.jp',
  }),
);
afterEach(() => vi.unstubAllEnvs());

const call = (path: string, headers: Record<string, string> = {}) =>
  mod.proxy(
    new NextRequest(`https://app.example.jp${path}`, {
      headers: { host: 'app.example.jp', ...headers },
    }),
  );

describe('proxy', () => {
  it('gives Next the same policy as the browser, so that both use one nonce', () => {
    const res = call('/login');
    const csp = res.headers.get('content-security-policy')!;
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic';/);
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    expect(call('/login').headers.get('content-security-policy')).not.toBe(csp);
  });

  it('leads from another name of the app to its address, and nowhere else', async () => {
    await load({ APP_EXTRA_HOSTS: 'www.example.jp, app.example.jp' });
    const www = (path: string) => call(path, { host: 'www.example.jp' });
    const pricing = www('/ja/pricing?from=ad');
    expect(pricing.status).toBe(308);
    expect(pricing.headers.get('location')).toBe('https://app.example.jp/ja/pricing?from=ad');
    expect(new URL(www('//evil.example/login').headers.get('location')!).host).toBe(
      'app.example.jp',
    );
    // Monitors may use any name, and the address itself does not lead to itself
    expect(www('/api/health').headers.get('location')).toBeNull();
    expect(call('/ja/pricing').headers.get('location')).toBeNull();
    // The IP address, by which the machine is checked, is no other name
    expect(call('/login', { host: '172.19.0.10:3000' }).headers.get('location')).toBeNull();
  });

  it('drops a policy sent by the client (its nonce would be put on our scripts)', () => {
    const evil = "script-src 'nonce-attacker'";
    for (const name of ['content-security-policy', 'content-security-policy-report-only']) {
      const page = call('/login', { [name]: evil });
      expect(page.headers.get(`x-middleware-request-${name}`) ?? '').not.toContain('attacker');
      const api = call('/api/v1/auth/me', { [name]: evil });
      expect(api.headers.get(`x-middleware-request-${name}`)).toBeNull();
      expect(api.headers.get('x-middleware-override-headers')).not.toContain(name);
    }
  });

  it('closes the internal path of published sites and the unused image optimizer', () => {
    for (const p of ['/site-host', '/site-host/shop.example-sites.jp', '/_next/image?url=%2Fa']) {
      const res = call(p);
      expect(res.status, p).toBe(404);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect(call('/_next/static/a.js').status).toBe(200);
  });

  it('sends other hosts to the published site, without the headers of the app', () => {
    const res = mod.proxy(
      new NextRequest('https://r1.example-sites.jp/about?x=1', {
        headers: { host: 'r1.example-sites.jp' },
      }),
    );
    expect(res.headers.get('x-middleware-rewrite')).toBe(
      'https://r1.example-sites.jp/site-host/r1.example-sites.jp/about?x=1',
    );
    expect(res.headers.get('content-security-policy')).toBeNull();
  });

  it('answers a public page in the language of its address', () => {
    const res = call('/en/pricing?plan=team');
    expect(res.headers.get('x-middleware-rewrite')).toBe(
      'https://app.example.jp/pricing?plan=team',
    );
    expect(res.headers.get('x-middleware-request-x-vx-locale')).toBe('en');
    expect(call('/ko').headers.get('x-middleware-rewrite')).toBe('https://app.example.jp/');
    // The start page draws 3D in every language
    expect(call('/ko').headers.get('content-security-policy')).toContain("'wasm-unsafe-eval'");
    expect(call('/en/pricing').headers.get('content-security-policy')).not.toContain('wasm');
    // Nobody else decides the language of a page
    const forged = call('/pricing', { 'x-vx-locale': 'ko' });
    expect(forged.headers.get('x-middleware-request-x-vx-locale')).toBeNull();
    expect(forged.headers.get('x-middleware-rewrite')).toBeNull();
    // A request to the API tells the language of its page
    const sent = call('/api/v1/sales/inquiries', { 'x-vx-locale': 'ko' });
    expect(sent.headers.get('x-middleware-request-x-vx-locale')).toBe('ko');
    // Only the pages of voxigon itself have such addresses
    for (const path of ['/en/app/acme', '/en/api/health', '/fr/pricing', '/en/ja/pricing'])
      expect(call(path).headers.get('x-middleware-rewrite'), path).toBeNull();
    const site = mod.proxy(
      new NextRequest('https://shop.example.com/en/pricing', {
        headers: { host: 'shop.example.com' },
      }),
    );
    expect(site.headers.get('x-middleware-rewrite')).toContain('/site-host/shop.example.com/en/');
  });

  it('takes the language along into the app, and never leads to another host', () => {
    const res = call('/en/signup?plan=team');
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://app.example.jp/signup?plan=team');
    expect(res.headers.get('set-cookie')).toMatch(/^vx_ui_locale=en; Path=\/;.*Secure/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    for (const path of ['/en//evil.example', '/en/\\evil.example', '/en/login/x', '/en/logins']) {
      const other = call(path);
      expect(other.headers.get('location'), path).toBeNull();
      expect(other.headers.get('x-middleware-rewrite'), path).toBeNull();
    }
  });

  it('refuses a path with a broken escape on both kinds of hosts', async () => {
    await load({ HSTS_PRELOAD: 'true' });
    const onApp = call('/%zz');
    expect(onApp.status).toBe(400);
    expect(onApp.headers.get('strict-transport-security')).toContain('includeSubDomains; preload');
    for (const path of ['/%zz', '/a%', '/%E3%81']) {
      const onSite = mod.proxy(
        new NextRequest(`https://shop.example.com${path}`, {
          headers: { host: 'shop.example.com' },
        }),
      );
      expect(onSite.status, path).toBe(400);
      expect(onSite.headers.get('x-middleware-rewrite')).toBeNull();
      // The subdomains of a customer's domain are not ours to switch to https
      expect(onSite.headers.get('strict-transport-security')).toBeNull();
      expect(onSite.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect(call('/%E3%81%82').status).toBe(200);
  });

  const runs = (path: string) =>
    doesProxyMatch({ config: mod.config, url: `https://app.example.jp${path}` });

  it('runs for everything except the three upload routes, whose body Next would cut at 10 MB', () => {
    for (const p of [
      '/',
      '/login',
      '/app/acme/sites/s1',
      '/api/health',
      '/api/v1/auth/login',
      '/api/v1/orgs/o1/sites',
      '/api/v1/orgs/o1/assets/a1',
      '/api/v1/orgs/o1/assets/a1/file',
      '/api/v1/orgs/o1/assets/a1/versions/2',
      '/api/v1/orgs/o1/sites/s1/assets',
      '/api/v1/orgs/o1/sites/s1/stills/p1',
      '/api/v1/orgs/o1/sites/stills',
      '/api/v1/orgs/o1/stills',
      '/api/v1/share/t1/stills/p1',
      '/x/api/v1/orgs/o1/assets',
      '/x/api/v1/orgs/o1/sites/s1/stills',
      '/site-host/shop.example-sites.jp',
      '/site-host/shop.example-sites.jp/api/v1/orgs/o1/assets',
      '/site-host/shop.example-sites.jp/api/v1/orgs/o1/sites/s1/stills',
      '/_next/image',
      '/_next/static/chunks/a.js',
    ])
      expect(runs(p), p).toBe(true);
    for (const p of [
      '/api/v1/orgs/o1/assets',
      '/api/v1/orgs/o1/assets/a1/versions',
      '/api/v1/orgs/o1/sites/s1/stills',
    ])
      expect(runs(p), p).toBe(false);
  });

  it('is left out where a handler takes more than Next passes on, and there api() does its work', () => {
    /** The most that a handler reads of a body */
    const most = ({ part, source }: { part: string; source: string }) => {
      const limited = /\bread(?:Text|Bytes)Limited\(\s*\w+,\s*(\w+)/.exec(part)?.[1];
      if (limited) return numberNamed(limited, source);
      // readUpload() takes what UPLOAD_MAX_BYTES says, 50 MB by default; readJson() 6 MB
      return /\breadUpload\(/.test(part) ? Infinity : 0;
    };
    const handlers = apiHandlers();
    const large = handlers.filter((h) => most(h) > 10 * 1024 * 1024);
    expect(large.map((h) => h.name).sort()).toEqual([
      'POST /api/v1/orgs/[orgId]/assets',
      'POST /api/v1/orgs/[orgId]/assets/[assetId]/versions',
      'PUT /api/v1/orgs/[orgId]/sites/[siteId]/stills',
    ]);
    expect(large.filter((h) => runs(h.address)).map((h) => h.name)).toEqual([]);
    // Read in another way, a body would not be seen here
    const raw = /\breq(?:uest)?\.(?:json|text|formData|arrayBuffer|blob|bytes|body)\b/;
    expect(handlers.filter((h) => raw.test(h.part)).map((h) => h.name)).toEqual([]);
    // api() checks the host and the origin and sets the headers (server/http.ts)
    const unseen = handlers.filter((h) => !runs(h.address));
    expect(unseen.length).toBeGreaterThanOrEqual(large.length);
    expect(unseen.filter((h) => !/^export const [A-Z]+ = api[<(]/.test(h.part))).toEqual([]);
  });
});
