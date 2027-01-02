import { describe, expect, it } from 'vitest';
import {
  signBlockContext,
  signWebhook,
  SignatureError,
  verifyBlockContext,
  verifyWebhook,
} from './signature';
import { ExtensionClient, ExtensionApiError } from './client';

const secret = 'vxs_test_secret';
const body = JSON.stringify({ id: 'ev1', type: 'site.published', data: {} });

describe('署名', () => {
  it('イベントの署名を確かめ、本文の改ざん・別の鍵・古い署名を断る', () => {
    const now = Date.UTC(2026, 11, 8);
    const t = Math.floor(now / 1000);
    const sig = signWebhook(secret, body, t);
    expect(verifyWebhook(secret, body, { 'X-Voxigon-Signature': sig }, { now }).id).toBe('ev1');
    expect(
      verifyWebhook(secret, body, new Headers({ 'x-voxigon-signature': sig }), { now }).type,
    ).toBe('site.published');
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as SignatureError).code;
      }
      return 'ok';
    };
    expect(
      code(() => verifyWebhook(secret, body + ' ', { 'x-voxigon-signature': sig }, { now })),
    ).toBe('mismatch');
    expect(code(() => verifyWebhook('other', body, { 'x-voxigon-signature': sig }, { now }))).toBe(
      'mismatch',
    );
    expect(
      code(() =>
        verifyWebhook(secret, body, { 'x-voxigon-signature': sig }, { now: now + 301_000 }),
      ),
    ).toBe('expired');
    expect(code(() => verifyWebhook(secret, body, {}, { now }))).toBe('missing');
    expect(
      code(() => verifyWebhook(secret, body, { 'x-voxigon-signature': 'v1=abc' }, { now })),
    ).toBe('malformed');
  });

  it('ブロックの文脈に署名し、改ざん・期限切れを断る', () => {
    const ctx = {
      installationId: 'ins1',
      siteId: 'site1',
      blockId: 'calendar',
      sectionId: 'sec_1',
      settings: { months: 2 },
      issuedAt: 1_800_000_000,
    };
    const token = signBlockContext(secret, ctx);
    expect(verifyBlockContext(secret, token, { now: 1_800_000_100_000 })).toEqual(ctx);
    const [b, mac] = token.split('.');
    const forged = `${Buffer.from(JSON.stringify({ v: 1, i: 'other', s: 'x', b: 'calendar', k: 's', st: {}, t: 1_800_000_000 })).toString('base64url')}.${mac}`;
    expect(() => verifyBlockContext(secret, forged, { now: 1_800_000_100_000 })).toThrow(
      SignatureError,
    );
    expect(b).toBeTruthy();
    expect(() =>
      verifyBlockContext(secret, token, { now: (1_800_000_000 + 3 * 86400) * 1000 }),
    ).toThrow('ブロックの文脈が古すぎます');
    expect(() => verifyBlockContext(secret, undefined)).toThrow('ありません');
  });
});

describe('API クライアント', () => {
  it('秘密鍵でアクセスの鍵を受け取って使い回し、失効したら取り直す。誤りは状態と理由で返す', async () => {
    const calls: { url: string; auth: string | null; body?: string }[] = [];
    let issued = 0;
    let rejectNext = false;
    const fake: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        auth: headers.get('authorization'),
        body: init?.body as string | undefined,
      });
      if (url.endsWith('/token')) {
        issued++;
        return Response.json({
          accessToken: `at${issued}`,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        });
      }
      if (rejectNext) {
        rejectNext = false;
        return Response.json(
          { error: { code: 'unauthorized', message: '鍵が失効しています' } },
          { status: 401 },
        );
      }
      if (url.endsWith('/form-submissions')) {
        return Response.json(
          { error: { code: 'forbidden', message: '権限がありません' } },
          { status: 403 },
        );
      }
      return Response.json({ id: 'site1', name: 'S', url: null, publishedAt: null, pages: [] });
    };
    const c = new ExtensionClient({
      baseUrl: 'https://app.example/',
      extensionId: 'acme.cal',
      secret,
      installationId: 'ins1',
      fetch: fake,
    });
    expect((await c.getSite()).id).toBe('site1');
    await c.getSite();
    expect(issued).toBe(1);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from(`acme.cal:${secret}`).toString('base64')}`);
    expect(JSON.parse(calls[0]!.body!)).toEqual({ installationId: 'ins1' });
    expect(calls[1]).toMatchObject({
      url: 'https://app.example/api/ext/v1/site',
      auth: 'Bearer at1',
    });
    rejectNext = true;
    await c.getSite();
    expect(issued).toBe(2);
    const err = await c.listFormSubmissions().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ExtensionApiError);
    expect(err).toMatchObject({ status: 403, code: 'forbidden', message: '権限がありません' });
  });
});

describe('ブロックの中で使う関数（ブラウザー）', () => {
  it('表示できたこと・高さを親のページに知らせ、?vx= を読む', async () => {
    const { notifyBlockReady, resizeBlock, blockContextToken } = await import('./browser');
    const sent: unknown[] = [];
    const parent = { postMessage: (m: unknown, origin: string) => sent.push([m, origin]) };
    const listeners: ((e: { source: unknown; data: unknown }) => void)[] = [];
    const g = globalThis as unknown as { window?: unknown };
    g.window = {
      parent,
      addEventListener: (_t: string, fn: (e: { source: unknown; data: unknown }) => void) =>
        listeners.push(fn),
    };
    try {
      notifyBlockReady({ height: 420 });
      resizeBlock(500);
      notifyBlockReady();
      // 公開ページからの問い合わせには、最後の高さで ready を送り直す（ほかの送り元・種類は無視）
      for (const fn of listeners) {
        fn({ source: parent, data: { type: 'voxigon:block-hello' } });
        fn({ source: {}, data: { type: 'voxigon:block-hello' } });
        fn({ source: parent, data: { type: 'other' } });
      }
    } finally {
      delete g.window;
    }
    expect(listeners).toHaveLength(1);
    expect(sent).toEqual([
      [{ type: 'voxigon:block-ready', height: 420 }, '*'],
      [{ type: 'voxigon:block-resize', height: 500 }, '*'],
      [{ type: 'voxigon:block-ready', height: 500 }, '*'],
      [{ type: 'voxigon:block-ready', height: 500 }, '*'],
    ]);
    expect(blockContextToken('?a=1&vx=abc.def')).toBe('abc.def');
    expect(blockContextToken('?a=1')).toBeNull();
  });
});
