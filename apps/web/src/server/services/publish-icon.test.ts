import { randomUUID } from 'node:crypto';
import { sourceHash, translatableFields, type SiteDocument } from '@mirai/site-schema';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { sitePublications } from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { getAsset, uploadAsset } from './assets';
import { createPublishHandler, type PublishHandlerOptions } from './publish-build';
import { checkDraftForPublish, requestPublish } from './publications';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
let owner: Awaited<ReturnType<typeof createOwner>>;
beforeAll(async () => {
  owner = await createOwner(db, { orgName: 'アイコンの試験' });
});
afterAll(close);
beforeEach(() => resetServeCacheForTests());

const BASE = 'sites.localhost';

async function newSite(name: string) {
  const { site } = await createSite(owner.ctx, { name });
  const edit = async (ops: unknown[] | ((doc: SiteDocument) => unknown[])) => {
    const { revision, document } = await getDraft(owner.ctx, site.id);
    const list = typeof ops === 'function' ? ops(document) : ops;
    await applyEdit(owner.ctx, site.id, { baseRevisionId: revision.id, ops: list });
  };
  const publish = async (options: PublishHandlerOptions = {}) => {
    const { revision } = await getDraft(owner.ctx, site.id);
    const { publication } = await requestPublish(owner.ctx, site.id, {
      requestId: `req_${randomUUID()}`,
      revisionId: revision.id,
    });
    const handlers = [createPublishHandler(options)];
    await new JobWorker({ db, handlers, orgIds: [owner.ctx.orgId], leaseMs: 20_000 }).runOnce();
    const [row] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.id, publication.id)),
    );
    expect(row).toMatchObject({ status: 'succeeded', error: null });
    return row!;
  };
  const host = `${site.subdomain}.${BASE}`;
  return { id: site.id, host, edit, publish, visit: (path = '/', headers = {}) => visit(host, path, headers) }; // prettier-ignore
}
const visit = (host: string, path: string, headers: Record<string, string> = {}) =>
  serveSite(new Request(`http://${host}${path}`, { headers }), host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer());
const linked = (html: string) => ({
  tab: /<link rel="icon" type="image\/png" sizes="96x96" href="(\/_m\/a\/[0-9a-f]{64}\.png)">/.exec(html)?.[1], // prettier-ignore
  touch: /<link rel="apple-touch-icon" href="(\/_m\/a\/[0-9a-f]{64}\.png)">/.exec(html)?.[1],
});

describe('the icon of a published site', () => {
  it('comes with every page, at the address that browsers try, and changes with the site', async () => {
    const site = await newSite('灯台デザイン');
    const first = await site.publish();
    const home = linked(await (await site.visit()).text());
    expect(home.tab && home.touch).toBeTruthy();
    expect(linked(await (await site.visit('/no-such-page')).text())).toEqual(home);
    expect(first.manifest!.icon).toBe(home.tab!.slice('/_m/'.length));

    const file = await site.visit(home.tab);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('cache-control')).toContain('immutable');
    const png = await bytes(file);
    expect(await sharp(png).metadata()).toMatchObject({ width: 96, height: 96 });

    const old = await site.visit('/favicon.ico');
    expect(old.status).toBe(200);
    expect(old.headers.get('content-type')).toBe('image/png');
    expect(old.headers.get('cache-control')).toBe('public, max-age=3600');
    expect((await bytes(old)).equals(png)).toBe(true);
    const etag = old.headers.get('etag')!;
    expect((await site.visit('/favicon.ico', { 'if-none-match': etag })).status).toBe(304);

    // The same site has the same icon, another color another one
    await site.edit([{ op: 'update_theme', changes: { radius: 2 } }]);
    await site.publish();
    expect(linked(await (await site.visit()).text())).toEqual(home);
    await site.edit([{ op: 'update_theme', changes: { colors: { primary: '#b00020' } } }]);
    await site.publish();
    const red = linked(await (await site.visit()).text());
    expect(red.tab).not.toBe(home.tab);
    expect((await bytes(await site.visit('/favicon.ico'))).equals(png)).toBe(false);
  });

  it('is the picture that the owner chooses, in the two sizes only', async () => {
    const site = await newSite('灯台');
    const picture = await sharp({
      create: { width: 640, height: 640, channels: 3, background: '#d01020' },
    })
      .png()
      .toBuffer();
    const up = await uploadAsset(
      owner.ctx,
      { bytes: picture, filename: 'mark.png' },
      { rights: 'owned', siteId: site.id },
    );
    await site.edit([{ op: 'update_theme', changes: { icon: { assetId: up.asset.id } } }]);
    // It is in use now, and the library says where
    const detail = await getAsset(owner.ctx, up.asset.id);
    expect(JSON.stringify(detail)).toContain('サイトのアイコン');

    const { manifest } = await site.publish();
    const { tab } = linked(await (await site.visit()).text());
    const { data } = await sharp(await bytes(await site.visit(tab)))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([208, 16, 32]);
    // Nobody loads the original, so it is not among the files of the site
    const pictures = Object.values(manifest!.files).filter((f) => f.contentType === 'image/png');
    expect(pictures).toHaveLength(2);

    await site.edit([{ op: 'update_theme', changes: {}, unset: ['icon'] }]);
    await site.publish();
    expect(linked(await (await site.visit()).text()).tab).not.toBe(tab);
  });

  it('is a drawing only if that has all it needs, and the check before publishing says so', async () => {
    const site = await newSite('灯台');
    await site.publish();
    const letter = linked(await (await site.visit()).text()).tab;
    const choose = async (name: string, inner: string) => {
      const bytes = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">${inner}</svg>`,
      );
      const file = { bytes, filename: `${name}.svg` };
      const { asset } = await uploadAsset(owner.ctx, file, { rights: 'owned', name });
      await site.edit([{ op: 'update_theme', changes: { icon: { assetId: asset.id } } }]);
      const { checks, canPublish } = await checkDraftForPublish(owner.ctx, site.id);
      expect(canPublish).toBe(true);
      const about = checks.filter((c) => c.code.startsWith('icon_'));
      const row = await site.publish();
      // The record of the publication says the same as the screen before it
      expect(row.checks!.filter((c) => c.code.startsWith('icon_'))).toEqual(about);
      return { about, tab: linked(await (await site.visit()).text()).tab };
    };

    const mark = '<path fill="#d01020" d="M0 0h16v16H0z"/>';
    const words = await choose('社名入りのロゴ', `${mark}<text y="12">灯台</text>`);
    expect(words.about).toEqual([
      {
        level: 'warning',
        code: 'icon_svg_parts',
        data: { asset: '社名入りのロゴ' },
        message:
          'サイトのアイコンに選んだ「社名入りのロゴ」は、文字や画像、ほかのファイルを使っているSVGのため使えません。このまま公開すると、サイト名の頭文字がアイコンになります。PNGか、図形だけのSVGを選んでください',
      },
    ]);
    expect(words.tab).toBe(letter);
    const large = await choose('地図', `${mark}<desc>${'x'.repeat(1024 * 1024)}</desc>`);
    expect(large.about).toMatchObject([{ level: 'warning', code: 'icon_svg_large' }]);
    expect(large.about[0]!.message).toContain('「地図」は、1MBを超えるSVGのため使えません');
    expect(large.tab).toBe(letter);

    const plain = await choose('マーク', mark);
    expect(plain.about).toEqual([]);
    const { data } = await sharp(await bytes(await site.visit(plain.tab)))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([208, 16, 32]);

    // A file that is not to be had says nothing about the rest
    const get = vi.spyOn(getStorage(), 'get').mockRejectedValue(new Error('the storage is away'));
    expect((await checkDraftForPublish(owner.ctx, site.id)).canPublish).toBe(true);
    expect(get).toHaveBeenCalledOnce();
    get.mockRestore();
  });

  it('is left out if it cannot be drawn, and the site is published all the same', async () => {
    const site = await newSite('灯台');
    const { manifest } = await site.publish({
      fonts: () => Promise.reject(new Error('no typefaces')),
    });
    expect(manifest!.icon).toBeUndefined();
    const page = await site.visit();
    expect(page.status).toBe(200);
    expect(await page.text()).not.toContain('rel="icon"');
    const none = await site.visit('/favicon.ico');
    // A short answer and not a page, as for sites that were published before there were icons
    expect(none.status).toBe(404);
    expect(await none.text()).toBe('Not Found');
  });
});

describe('an address that leads nowhere', () => {
  it('answers in the language that the address begins with', async () => {
    const site = await newSite('灯台');
    await site.edit([
      {
        op: 'update_meta',
        changes: {
          languages: [
            { lang: 'en', publish: true },
            { lang: 'ko', publish: false },
          ],
        },
      },
    ]);
    await site.edit((doc) => [
      {
        op: 'set_translations',
        lang: 'en',
        entries: Object.fromEntries(
          translatableFields(doc).map(({ key, value }) => {
            const v = Array.isArray(value) ? value.map((x) => `EN ${x}`) : `EN ${value}`;
            return [key, { v, s: 'approved', h: sourceHash(value) }];
          }),
        ),
      },
    ]);
    const { manifest } = await site.publish();
    expect(Object.keys(manifest!.notFoundIn!)).toEqual(['en']);
    const lost = async (path: string) => {
      const res = await site.visit(path);
      expect(res.status, path).toBe(404);
      const html = await res.text();
      expect(html).toContain('<meta name="robots" content="noindex">');
      return {
        lang: /<html lang="(\w+)"/.exec(html)![1],
        title: /<title>([^<]+)<\/title>/.exec(html)![1],
        home: /<a class="site-btn[^>]*href="([^"]+)"/.exec(html)?.[1],
      };
    };
    const ja = { lang: 'ja', title: expect.stringContaining('ページが見つかりません'), home: '/' };
    expect(await lost('/nowhere')).toEqual(ja);
    expect(await lost('/en/nowhere')).toEqual({
      lang: 'en',
      title: expect.stringContaining('Page not found'),
      home: '/en',
    });
    // A language that is not published has no pages, this one included
    expect(await lost('/ko/nowhere')).toEqual(ja);
  });

  it('or that the visitor reads, where there is no site to ask', async () => {
    const site = await newSite('灯台');
    const heading = async (host: string, language?: string) => {
      const res = await visit(host, '/', language ? { 'accept-language': language } : {});
      const html = await res.text();
      const [, lang, title] = /<html lang="(\w+)".*<h1>([^<]+)<\/h1>/.exec(html)!;
      return [res.status, lang, title];
    };
    const unknown = `nobody-${randomUUID().slice(0, 8)}.${BASE}`;
    expect(await heading(unknown)).toEqual([404, 'ja', 'サイトが見つかりません']);
    expect(await heading(unknown, 'en-GB,en;q=0.8')).toEqual([404, 'en', 'Site not found']);
    expect(await heading(site.host, 'ko-KR')).toEqual([
      404,
      'ko',
      '이 사이트는 아직 공개되지 않았습니다',
    ]);
  });
});
