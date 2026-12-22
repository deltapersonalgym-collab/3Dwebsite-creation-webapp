import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch as doesProxyMatch } from 'next/experimental/testing/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

  it('runs for everything except the two upload routes, whose body Next would cut at 10 MB', () => {
    const runs = (path: string) =>
      doesProxyMatch({ config: mod.config, url: `https://app.example.jp${path}` });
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
      '/x/api/v1/orgs/o1/assets',
      '/site-host/shop.example-sites.jp',
      '/site-host/shop.example-sites.jp/api/v1/orgs/o1/assets',
      '/_next/image',
      '/_next/static/chunks/a.js',
    ])
      expect(runs(p), p).toBe(true);
    for (const p of ['/api/v1/orgs/o1/assets', '/api/v1/orgs/o1/assets/a1/versions'])
      expect(runs(p), p).toBe(false);
  });
});
