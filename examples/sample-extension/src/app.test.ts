import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  signBlockContext,
  signWebhook,
  validateManifest,
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
} from '@voxigon/extension-sdk';
import { createApp } from './app';
import { isClosed, parseHolidays, renderCalendar } from './calendar';
import { buildManifest } from './manifest';

const SECRET = 'vxs_test_secret_value';
const INST = '11111111-1111-4111-8111-111111111111';
const SITE = '22222222-2222-4222-8222-222222222222';

/** プラットフォームの API の代わり（呼ばれた経路を記録する） */
function fakePlatform(opts: { permissions: string[]; failSite?: boolean }) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
    const ok = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/api/ext/v1/token')
      return ok({ accessToken: 'vxa_x', expiresAt: new Date(Date.now() + 3600_000).toISOString() });
    if (url.pathname === '/api/ext/v1/installation')
      return ok({
        installationId: INST,
        siteId: SITE,
        extensionId: 'example.business-calendar',
        version: '1.1.0',
        status: 'active',
        permissions: opts.permissions,
        settings: {},
      });
    if (url.pathname === '/api/ext/v1/site')
      return opts.failSite
        ? new Response('{"error":{"code":"unavailable","message":"x"}}', { status: 503 })
        : ok({
            id: SITE,
            name: '試験の店',
            url: 'https://shop.example',
            publishedAt: null,
            pages: [],
          });
    if (url.pathname === '/api/ext/v1/facts')
      return ok({
        facts: [
          {
            key: 'business_hours',
            label: '営業時間',
            value: '10:00〜18:00',
            status: 'verified',
            updatedAt: '',
          },
        ],
      });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

let close: (() => Promise<void>) | null = null;
afterEach(async () => {
  await close?.();
  close = null;
});

async function start(app: ReturnType<typeof createApp>) {
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  close = () => new Promise((r) => app.server.close(() => r()));
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

function event(type: string, data: unknown, id = `evt_${Math.random().toString(36).slice(2)}`) {
  return {
    id,
    type,
    createdAt: new Date().toISOString(),
    apiVersion: '1.0.0',
    extensionId: 'example.business-calendar',
    installationId: INST,
    siteId: SITE,
    data,
  };
}

async function post(base: string, body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  return fetch(`${base}/hooks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [SIGNATURE_HEADER]: signWebhook(secret, raw),
      [EVENT_HEADER]: (body as { type: string }).type,
      [DELIVERY_HEADER]: 'd1',
    },
    body: raw,
  });
}

const published = (id?: string) =>
  event(
    'site.published',
    {
      publicationId: 'p1',
      number: 1,
      url: 'https://shop.example/',
      publishedAt: '2026-12-08T00:00:00.000Z',
      pages: [{ path: '/', title: 'トップ', url: 'https://shop.example/' }],
    },
    id,
  );

describe('サンプル拡張：営業カレンダー', () => {
  it('manifest は 1.0.0・1.1.0 とも検証を通り、1.1.0 だけ facts.read を求める', () => {
    const v1 = validateManifest(
      buildManifest({ publicUrl: 'https://cal.example', version: '1.0.0' }),
    );
    const v11 = validateManifest(buildManifest({ publicUrl: 'https://cal.example' }));
    expect(v1.ok && v11.ok).toBe(true);
    if (!v1.ok || !v11.ok) return;
    expect(v1.manifest.permissions).not.toContain('facts.read');
    expect(v11.manifest.permissions).toContain('facts.read');
    expect(v11.manifest.blocks[0]!.url).toBe('https://cal.example/blocks/calendar');
  });

  it('カレンダー：定休日と追加の休業日に「休」を付け、日本時間の今日を示す', () => {
    const html = renderCalendar({
      today: new Date('2026-12-07T16:00:00Z'), // 日本時間 12/8（火）
      months: 2,
      closedWeekdays: 'sun',
      holidays: parseHolidays('2026-12-29\nいいかげんな行\n2027-01-02'),
      title: '<営業日>',
      note: '年末年始は休みます',
    });
    expect(html).toContain('2026年12月');
    expect(html).toContain('2027年1月');
    expect(html).toContain('&lt;営業日&gt;');
    expect(html).toMatch(/class="open today" aria-current="date"><span>8</);
    expect(isClosed(2026, 11, 29, { closedWeekdays: 'none', holidays: ['2026-12-29'] })).toBe(true);
    expect(isClosed(2026, 11, 13, { closedWeekdays: 'sun', holidays: [] })).toBe(true);
    expect(isClosed(2026, 11, 12, { closedWeekdays: 'sun', holidays: [] })).toBe(false);
  });

  it('署名の合わないイベントは 401 で断り、正しいイベントは1回だけ処理する（再送は重複として受ける）', async () => {
    const p = fakePlatform({ permissions: ['site.read', 'pages.embed', 'facts.read'] });
    const app = createApp({
      platformUrl: 'https://platform.test',
      extensionId: 'example.business-calendar',
      secret: SECRET,
      fetch: p.fetchImpl,
    });
    const base = await start(app);
    expect((await post(base, published(), 'vxs_wrong')).status).toBe(401);
    const created = event('installation.created', {
      version: '1.1.0',
      permissions: ['site.read', 'pages.embed', 'facts.read'],
      settings: {},
      status: 'active',
    });
    expect((await post(base, created)).status).toBe(200);
    const pub = published('evt_pub_1');
    expect((await post(base, pub)).status).toBe(200);
    expect(await (await post(base, pub)).json()).toEqual({ ok: true, duplicate: true });
    const st = app.store.get(INST)!;
    expect(st).toMatchObject({
      siteName: '試験の店',
      hours: '10:00〜18:00',
      publishedPages: 1,
      events: 2,
    });
    expect(p.calls.filter((c) => c === 'GET /api/ext/v1/site')).toHaveLength(1);
  });

  it('facts.read がない版では事業情報を読まない。API の失敗は 503 で送り直してもらう', async () => {
    const p = fakePlatform({ permissions: ['site.read', 'pages.embed'], failSite: true });
    const app = createApp({
      platformUrl: 'https://platform.test',
      extensionId: 'example.business-calendar',
      secret: SECRET,
      fetch: p.fetchImpl,
    });
    const base = await start(app);
    const pub = published('evt_pub_fail');
    expect((await post(base, pub)).status).toBe(503);
    expect(app.store.hasSeen('evt_pub_fail')).toBe(false);
    expect(p.calls).not.toContain('GET /api/ext/v1/facts');
  });

  it('枠：署名した文脈だけ表示し、表示できたら知らせるスクリプトを読み込む。削除の知らせでデータを消す', async () => {
    const app = createApp({
      platformUrl: 'https://platform.test',
      extensionId: 'example.business-calendar',
      secret: SECRET,
      statusToken: 'tok',
    });
    const base = await start(app);
    const token = signBlockContext(SECRET, {
      installationId: INST,
      siteId: SITE,
      blockId: 'calendar',
      sectionId: 'sec_1',
      settings: { title: '12月の営業日', months: 1, closedWeekdays: 'none' },
      issuedAt: Math.floor(Date.now() / 1000),
    });
    const ok = await fetch(`${base}/blocks/calendar?vx=${encodeURIComponent(token)}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-security-policy')).toContain('frame-ancestors *');
    const html = await ok.text();
    expect(html).toContain('12月の営業日');
    expect(html).toContain('/static/block.js');

    // 署名の最後の 1 文字を必ず別の文字にする（'00' で置き換えると、署名が偶然 00 で終わるとき（約 1/256）改ざんにならない）
    const tampered = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    expect(tampered).not.toBe(token);
    const bad = await fetch(`${base}/blocks/calendar?vx=${encodeURIComponent(tampered)}`);
    expect(bad.status).toBe(403);
    expect(await bad.text()).not.toContain('/static/block.js');

    const js = await fetch(`${base}/static/block.js`);
    expect(js.status).toBe(200);
    expect(await js.text()).toContain('voxigon:block-ready');

    await post(
      base,
      event('installation.disabled', {
        version: '1.0.0',
        permissions: [],
        settings: {},
        status: 'disabled',
      }),
    );
    expect((await fetch(`${base}/blocks/calendar?vx=${encodeURIComponent(token)}`)).status).toBe(
      403,
    );
    expect((await fetch(`${base}/status`)).status).toBe(401);
    await post(base, event('installation.deleted', {}));
    const status = await fetch(`${base}/status`, { headers: { authorization: 'Bearer tok' } });
    expect(await status.json()).toEqual({ installations: [] });
  }, 20_000);
});
