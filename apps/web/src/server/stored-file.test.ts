/** The routes that show a file of the storage: what a browser may keep, and what it need not load again */
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as memberAsset } from '@/app/api/v1/orgs/[orgId]/assets/[assetId]/file/route';
import { PUT as sendStill } from '@/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/route';
import { GET as memberStill } from '@/app/api/v1/orgs/[orgId]/sites/[siteId]/stills/[stillId]/route';
import { GET as sharedAsset } from '@/app/api/v1/share/[token]/assets/[assetId]/route';
import { GET as sharedStill } from '@/app/api/v1/share/[token]/stills/[stillId]/route';
import { createOwner, PNG_1x1 } from '../../test/factories';
import { testDb } from '../../test/db';
import { closeDb } from './db/client';
import { authCookie } from './http';
import { UPLOADED_FILE_CSP } from './security-headers';
import { uploadAsset } from './services/assets';
import { createSession } from './services/sessions';
import {
  createShare,
  findShare,
  loadSharedDocument,
  revokeShare,
  sharedStills,
} from './services/shares';
import { applyEdit, createSite, getDraft } from './services/sites';
import { draftStills } from './services/stills';
import { getStorage } from './storage';

// The routes read the cookies of the current request from Next.js
const jar = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => jar,
}));

const { db, close } = testDb();
const HOST = 'localhost:3000';
type Route = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;
const ask = (
  route: unknown,
  params: object,
  init: ConstructorParameters<typeof NextRequest>[1] = {},
) =>
  (route as Route)(
    new NextRequest(`http://${HOST}/api/v1/file`, {
      ...init,
      headers: { host: HOST, ...(init.headers as Record<string, string>) },
    }),
    { params: Promise.resolve(params as never) },
  );

const last = (address: string) => address.split('/').at(-1)!;
/** Each route with the parameters that lead to a file */
let files: { name: string; route: unknown; params: object }[];
let login: [string, { value: string }];
let share: { siteId: string; id: string };
let owner: Awaited<ReturnType<typeof createOwner>>;

beforeAll(async () => {
  owner = await createOwner(db);
  const { ctx, user, org } = owner;
  const { asset } = await uploadAsset(
    ctx,
    { bytes: PNG_1x1, filename: 'a.png' },
    { rights: 'owned' },
  );
  const { site } = await createSite(ctx, { name: 'Acme', template: 'launch' });
  const { revision, document } = await getDraft(ctx, site.id);
  const home = document.pages[0]!;
  const { document: withAsset } = await applyEdit(ctx, site.id, {
    baseRevisionId: revision.id,
    ops: [
      {
        op: 'update_section',
        pageId: home.id,
        sectionId: home.sections[0]!.id,
        changes: { props: { media: { assetId: asset.id } } },
      },
    ],
  });
  const still = (await draftStills(ctx, site.id, withAsset)).get(home.scene!.id)!.wide!;
  const made = await createShare(ctx, site.id, { label: 'A', emails: ['a@example.com'] });
  share = { siteId: site.id, id: made.id };
  const token = last(made.url);
  const row = (await findShare(db, token))!;
  const shown = await sharedStills(db, row, (await loadSharedDocument(db, row)).document);
  const { token: value, expiresAt } = await createSession(db, user.id);
  login = [authCookie('session', value, expiresAt).name, { value }];
  files = [
    {
      name: 'a picture of the 3D, for members',
      route: memberStill,
      params: { orgId: org.id, siteId: site.id, stillId: last(still.url) },
    },
    {
      name: 'a picture of the 3D, for those who have the link',
      route: sharedStill,
      params: { token, stillId: last(shown.get(home.scene!.id)!.wide!.url) },
    },
    {
      name: 'an asset, for members',
      route: memberAsset,
      params: { orgId: org.id, assetId: asset.id },
    },
    {
      name: 'an asset, for those who have the link',
      route: sharedAsset,
      params: { token, assetId: asset.id },
    },
  ];
});
beforeEach(() => {
  jar.clear();
  jar.set(...login);
});
afterAll(async () => {
  await closeDb();
  await close();
});

describe('a file of the storage', () => {
  it('comes with its policy, and is read only when the browser does not have it', async () => {
    const read = vi.spyOn(getStorage(), 'get');
    for (const { name, route, params } of files) {
      const first = await ask(route, params);
      expect(first.status, name).toBe(200);
      const size = (await first.arrayBuffer()).byteLength;
      expect(size, name).toBeGreaterThan(0);
      expect(first.headers.get('content-length'), name).toBe(String(size));
      expect(first.headers.get('content-security-policy'), name).toBe(UPLOADED_FILE_CSP);
      expect(first.headers.get('cache-control'), name).toMatch(/^private, /);
      const etag = first.headers.get('etag')!;
      read.mockClear();
      const again = await ask(route, params, { headers: { 'if-none-match': etag } });
      expect(again.status, name).toBe(304);
      expect((await again.arrayBuffer()).byteLength, name).toBe(0);
      expect(again.headers.get('etag'), name).toBe(etag);
      for (const kept of ['cache-control', 'content-security-policy'])
        expect(again.headers.get(kept), name).toBe(first.headers.get(kept));
      if (!name.includes('asset, for members')) expect(read, name).not.toHaveBeenCalled();
      const other = await ask(route, params, { headers: { 'if-none-match': '"other"' } });
      expect(other.status, name).toBe(200);
    }
  });

  it('is confirmed only to those who may see it', async () => {
    const etags: string[] = [];
    for (const { route, params } of files)
      etags.push((await ask(route, params)).headers.get('etag')!);
    const statuses = () =>
      Promise.all(
        files.map(async ({ route, params }, i) => {
          const res = await ask(route, params, { headers: { 'if-none-match': etags[i]! } });
          if (res.status !== 304) expect(res.headers.get('cache-control')).toBe('no-store');
          return res.status;
        }),
      );
    jar.clear();
    expect(await statuses()).toEqual([401, 404, 401, 404]);
    jar.set(...login);
    await revokeShare(owner.ctx, share.siteId, share.id);
    expect(await statuses()).toEqual([304, 404, 304, 404]);
  });
});

describe('the upload of a picture, which does not pass proxy.ts', () => {
  const send = (headers: Record<string, string>) =>
    ask(
      sendStill,
      { orgId: owner.org.id, siteId: share.siteId },
      { method: 'PUT', headers, body: 'x' },
    );

  it('is refused on the host of a published site and from another origin', async () => {
    const origin = `http://${HOST}`;
    const elsewhere = await send({ host: 'shop.sites.localhost:3000', origin });
    expect(elsewhere.status).toBe(404);
    expect((await send({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await send({})).status).toBe(403);
    // Allowed so far, but it is not a picture anybody asked for
    const own = await send({ origin });
    expect(own.status).toBe(400);
    for (const res of [elsewhere, own]) {
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    }
  });
});
