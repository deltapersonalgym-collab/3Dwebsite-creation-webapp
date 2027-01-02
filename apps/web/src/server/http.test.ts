import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, authCookie, clientIpFrom, readJson } from './http';
import { readUpload } from './upload';

describe('clientIpFrom', () => {
  it('x-forwarded-for は直前のプロキシが付けた右端の値を使う（左端は利用者が偽装できる）', () => {
    const h = new Headers({ 'x-forwarded-for': '1.1.1.1, 203.0.113.9' });
    expect(clientIpFrom(h, 'x-forwarded-for')).toBe('203.0.113.9');
  });
  it('事業者の専用ヘッダーを指定できる', () => {
    const h = new Headers({ 'fly-client-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1' });
    expect(clientIpFrom(h, 'fly-client-ip')).toBe('198.51.100.7');
  });
  it('ヘッダーがなければ unknown', () => {
    expect(clientIpFrom(new Headers(), 'x-forwarded-for')).toBe('unknown');
  });
});

describe('readJson（P0-08）', () => {
  const req = (body: string) =>
    new Request('http://x/api', { method: 'POST', body }) as unknown as NextRequest;
  it.each([
    '{"__proto__":{"isAdmin":true}}',
    '{"ops":[{"op":"update_theme","changes":{"constructor":{"prototype":{"x":1}}}}]}',
    '{"a":{"b":{"prototype":1}}}',
    `${'{"a":'.repeat(70)}1${'}'.repeat(70)}`,
  ])('プロトタイプの名前・深すぎる入力は 400：%s', async (body) => {
    await expect(readJson(req(body))).rejects.toMatchObject({ status: 400 });
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });
  it('通常の JSON はそのまま返す', async () => {
    await expect(readJson(req('{"name":"constructor の説明","items":[1,2]}'))).resolves.toEqual({
      name: 'constructor の説明',
      items: [1, 2],
    });
  });
});

/** A body that never ends. `sent` tells how much of it was read */
function endless(chunk = 64 * 1024) {
  const state = { sent: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.sent += chunk;
      controller.enqueue(new Uint8Array(chunk).fill(32));
    },
  });
  return { state, stream };
}

const request = (
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: BodyInit } = {},
) =>
  new NextRequest(`http://localhost:3000${path}`, {
    ...init,
    headers: { host: 'localhost:3000', ...init.headers },
    // Node needs this for a stream as the body
    ...({ duplex: 'half' } as object),
  });
const ctx = { params: Promise.resolve({}) };

describe('api()', () => {
  const route = api(async () => ({ secret: 'value' }));

  it('answers with the headers of the API, also for errors, and errors are never stored', async () => {
    const ok = await route(request('/api/v1/things'), ctx);
    expect(ok.status).toBe(200);
    const failed = await api(() => {
      throw new Error('boom');
    })(request('/api/v1/things'), ctx);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('boom');
    for (const res of [ok, failed]) {
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toBe(
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      );
    }
  });

  it('answers in the language of the page that asks, else in the one chosen before', async () => {
    const fail = api(() => {
      throw new Error('boom');
    });
    const message = async (headers: Record<string, string>) =>
      (await (await fail(request('/api/v1/things', { headers }), ctx)).json()).error.message;
    const chosen = { cookie: 'vx_ui_locale=ja', 'accept-language': 'ko' };
    const japanese = await message(chosen);
    const english = await message({ ...chosen, 'x-vx-locale': 'en' });
    expect(japanese).toMatch(/[ぁ-ん]/);
    expect(english).toMatch(/^[\x20-\x7e]+$/);
    expect(await message({ ...chosen, 'x-vx-locale': 'xx' })).toBe(japanese);
  });

  it('keeps the headers a route sets itself', async () => {
    const res = await api(
      async () => new Response('x', { headers: { 'cache-control': 'private, max-age=60' } }),
    )(request('/api/v1/orgs/o/assets/a/file'), ctx);
    expect(res.headers.get('cache-control')).toBe('private, max-age=60');
    expect(res.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('does not answer on the host of a published site (upload routes do not pass the proxy)', async () => {
    for (const host of ['shop.sites.localhost:3000', 'www.customer.example']) {
      const res = await route(request('/api/v1/orgs/o/assets', { headers: { host } }), ctx);
      expect(res.status, host).toBe(404);
      expect(await res.text()).not.toContain('value');
    }
  });
});

describe('a request that is cut off on its way', () => {
  afterEach(() => vi.restoreAllMocks());
  const route = api(async (req) => readJson(req));
  /** The error is the one that Node gives to whoever reads the body */
  const broken = (error: Error) =>
    request('/api/v1/things', {
      method: 'POST',
      headers: { origin: 'http://localhost:3000' },
      body: new ReadableStream({ pull: (c) => c.error(error) }),
    });

  it('is no error of the server, and every other failure is', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const lines = vi.spyOn(console, 'log').mockImplementation(() => {});
    const written = () => JSON.stringify([...errors.mock.calls, ...lines.mock.calls]);
    const cut = await route(
      broken(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })),
      ctx,
    );
    expect(cut.status).toBe(499);
    expect(written()).not.toContain('unhandled');

    const failed = await route(
      broken(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })),
      ctx,
    );
    expect(failed.status).toBe(500);
    expect(written()).toContain('unhandled');
  });
});

describe('body limits', () => {
  it('readJson stops reading a body that is too large, with and without content-length', async () => {
    const { state, stream } = endless();
    await expect(
      readJson(request('/api/x', { method: 'POST', body: stream })),
    ).rejects.toMatchObject({ status: 413 });
    expect(state.sent).toBeLessThan(7_000_000);
    const declared = endless();
    await expect(
      readJson(
        request('/api/x', {
          method: 'POST',
          headers: { 'content-length': '900000000' },
          body: declared.stream,
        }),
      ),
    ).rejects.toMatchObject({ status: 413 });
    expect(declared.state.sent).toBeLessThan(200_000);
  });

  it('readJson accepts what it accepted before', async () => {
    const text = 'あ'.repeat(1_900_000);
    const req = request('/api/x', { method: 'POST', body: JSON.stringify({ text }) });
    await expect(readJson(req)).resolves.toEqual({ text });
    await expect(readJson(request('/api/x', { method: 'POST' }))).resolves.toEqual({});
  });

  it('readUpload stops at the configured size and still names the limit', async () => {
    const { state, stream } = endless(1024 * 1024);
    await expect(
      readUpload(
        request('/api/x', {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data; boundary=b' },
          body: stream,
        }),
      ),
    ).rejects.toMatchObject({ status: 413, message: expect.stringContaining('50 MB') });
    expect(state.sent).toBeLessThan(54 * 1024 * 1024);
  });

  it('readUpload reads a file with its fields and refuses other bodies', async () => {
    const form = new FormData();
    form.set('file', new File([new Uint8Array([1, 2, 3])], '写真.png'));
    form.set('rights', 'owned');
    const got = await readUpload(request('/api/x', { method: 'POST', body: form }));
    expect([...got.bytes]).toEqual([1, 2, 3]);
    expect(got).toMatchObject({ filename: '写真.png', fields: { rights: 'owned' } });
    for (const body of ['plain text', ''])
      await expect(readUpload(request('/api/x', { method: 'POST', body }))).rejects.toMatchObject({
        status: 400,
      });
  });
});

describe('authCookie', () => {
  const inAnHour = new Date(Date.now() + 3600_000);
  it('takes the __Host- prefix over https, with what the prefix demands', () => {
    for (const [which, name, sameSite] of [
      ['session', '__Host-vx_session', 'lax'],
      ['challenge', '__Host-vx_login', 'strict'],
      ['device', '__Host-vx_device', 'strict'],
    ] as const) {
      const c = authCookie(which, 'v', inAnHour, true);
      expect(c).toMatchObject({
        name,
        value: 'v',
        httpOnly: true,
        secure: true,
        path: '/',
        sameSite,
      });
      expect(c).not.toHaveProperty('domain');
      expect(c.maxAge).toBeGreaterThan(3590);
      expect(c.maxAge).toBeLessThanOrEqual(3600);
    }
  });

  it('works over http in development and tests', () => {
    expect(authCookie('session', 'v', inAnHour, false)).toMatchObject({
      name: 'vx_session',
      httpOnly: true,
      secure: false,
    });
  });

  it('is deleted with the same attributes', () => {
    const { value, maxAge, ...rest } = authCookie('session', '', new Date(0), true);
    expect([value, maxAge]).toEqual(['', 0]);
    expect(rest).toMatchObject({ name: '__Host-vx_session', secure: true, path: '/' });
  });
});
