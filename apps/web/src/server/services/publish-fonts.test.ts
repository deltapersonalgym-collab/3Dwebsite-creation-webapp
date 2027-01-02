import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { fontRules } from '../../../test/font-reader';
import { sitePublications } from '../db/schema';
import { withSystem } from '../db/tenant';
import { fontLibrary, type FontLibrary } from '../fonts/library';
import { packageFonts } from '../fonts/packages';
import { glyphsOf } from '../fonts/sfnt';
import { unpackWoff2 } from '../fonts/woff2';
import { JobWorker } from '../jobs/worker';
import { RENDERER_VERSION } from '../publish/render';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { createPublishHandler, type PublishHandlerOptions } from './publish-build';
import { requestPublish } from './publications';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
let owner: Awaited<ReturnType<typeof createOwner>>;
beforeAll(async () => {
  owner = await createOwner(db, { orgName: '書体の試験' });
});
afterAll(close);
beforeEach(() => resetServeCacheForTests());

const BASE = 'sites.localhost';
/** Counts how often a file has to be made. The one letter of the site icon is drawn, and is no file. */
let made = 0;
const library: FontLibrary = fontLibrary(packageFonts());
const fonts = async (): Promise<FontLibrary> => ({
  ...library,
  cut: (face, letters) => {
    if ([...letters].length > 1) made += 1;
    return library.cut(face, letters);
  },
});

async function newSite(typography: Record<string, unknown>) {
  const { site } = await createSite(owner.ctx, { name: '灯台デザイン' });
  const edit = async (ops: unknown[]) => {
    const { revision } = await getDraft(owner.ctx, site.id);
    await applyEdit(owner.ctx, site.id, { baseRevisionId: revision.id, ops });
  };
  await edit([{ op: 'update_theme', changes: { typography } }]);
  const publish = async (options: PublishHandlerOptions) => {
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
    return row!;
  };
  const host = `${site.subdomain}.${BASE}`;
  const visit = (path = '/') =>
    serveSite(new Request(`http://${host}${path}`), host, path, {
      db,
      storage: getStorage(),
      cacheMs: 0,
      sitesBaseDomain: BASE,
      httpsOnly: false,
      now: Date.now,
    });
  return { edit, publish, visit };
}
const filesIn = (html: string) => [...new Set(fontRules(html).map((rule) => rule.file))].sort();

describe('publishing a site with typefaces of its own', () => {
  it('puts them next to its other files, and makes only new ones the next time', async () => {
    const site = await newSite({ headingFont: 'zen-kaku', bodyFont: 'zen-kaku' });
    const first = await site.publish({ fonts });
    expect(first).toMatchObject({ status: 'succeeded', error: null });
    expect(first.manifest!.rendererVersion).toBe(RENDERER_VERSION);

    const page = await site.visit();
    const html = await page.text();
    const policy = page.headers.get('content-security-policy')!;
    expect(policy).toContain("font-src 'self'");
    expect(policy).toMatch(/style-src-elem 'self' 'sha256-/);
    const files = filesIn(html);
    expect(files.length).toBeGreaterThan(1);
    const letters = new Set<number>();
    for (const file of files) {
      const res = await site.visit(file);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('font/woff2');
      expect(res.headers.get('cache-control')).toContain('immutable');
      const font = await unpackWoff2(new Uint8Array(await res.arrayBuffer()));
      for (const c of glyphsOf(font).keys()) letters.add(c);
    }
    for (const letter of '灯台デザイン') expect(letters).toContain(letter.codePointAt(0));

    // The page of an address that does not exist has its own few letters
    const missing = await (await site.visit('/no-such-page')).text();
    expect(filesIn(missing).length).toBeGreaterThan(0);
    for (const file of filesIn(missing)) expect((await site.visit(file)).status).toBe(200);

    made = 0;
    await site.edit([{ op: 'update_theme', changes: { radius: 0 } }]);
    expect((await site.publish({ fonts })).status).toBe('succeeded');
    const after = await (await site.visit()).text();
    expect(after).toContain('--site-radius:0px');
    expect(filesIn(after)).toEqual(files);
    expect(made).toBe(0);
    for (const file of files) expect((await site.visit(file)).status).toBe(200);
  });

  it('fails clearly if the typefaces were not deployed, and does not need them otherwise', async () => {
    const lost = { fonts: () => Promise.reject(new Error('ENOENT: dist/fonts/manifest.json')) };
    const site = await newSite({ headingFont: 'gothic', bodyFont: 'biz' });
    const failed = await site.publish(lost);
    expect(failed.status).toBe('failed');
    expect(failed.error).toMatchObject({ code: 'runtime_missing', retryable: false });
    expect(failed.error!.message).not.toContain('ENOENT');

    await site.edit([{ op: 'update_theme', changes: { typography: { bodyFont: 'mincho' } } }]);
    expect((await site.publish(lost)).status).toBe('succeeded');
    expect(await (await site.visit()).text()).not.toMatch(/@font-face|rel="preload"[^>]*font/);
  });
});
