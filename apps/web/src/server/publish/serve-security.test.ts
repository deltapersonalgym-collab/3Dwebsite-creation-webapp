import { createHash, randomUUID } from 'node:crypto';
import type { SiteDocument } from '@mirai/site-schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner } from '../../../test/factories';
import { editFixtureDoc } from '../ai/fixtures';
import { MEASURE_SCRIPT_PATH } from '../analytics/collect';
import { siteAnalyticsDaily, sitePublications, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { updateAnalyticsSettings } from '../services/insights';
import { listPublications, requestPublish, restorePublication } from '../services/publications';
import { createPublishHandler } from '../services/publish-build';
import { loadRuntimeBundle } from './runtime';
import { createSite, getDraft } from '../services/sites';
import { getStorage, type ObjectStorage } from '../storage';
import { resetServeCacheForTests, serveSite, type ServeDeps } from './serve';

const { db, close } = testDb();
const BASE = 'sites.localhost';
let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;
let host: string;

/** The files a publication got before the KTX2 decoder worked without eval (only the name matters here) */
const olderRuntime = async () => {
  const bundle = await loadRuntimeBundle(process.env.SITE_RUNTIME_DIR!);
  const vendorBase = bundle.manifest.vendorBase.replace('-noeval-', '-');
  expect(vendorBase).not.toBe(bundle.manifest.vendorBase);
  return { ...bundle, manifest: { ...bundle.manifest, vendorBase } };
};

const runJobs = async (handler = createPublishHandler()) => {
  const w = new JobWorker({
    db,
    handlers: [handler],
    leaseMs: 5000,
    orgIds: [owner.ctx.orgId],
  });
  await db.execute(
    sql`update jobs set run_at = now() where status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  while (await w.runOnce()) {
    // until nothing is left
  }
};

async function publish(doc: SiteDocument, handler?: ReturnType<typeof createPublishHandler>) {
  await withOrg(db, owner.ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: owner.ctx.orgId,
        number,
        parentRevisionId: site!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: 'test site',
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, siteId));
  });
  const draft = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, {
    requestId: `req_${randomUUID()}`,
    revisionId: draft.revision.id,
  });
  await runJobs(handler);
}

const deps = (over: Partial<ServeDeps> = {}): ServeDeps => ({
  db,
  storage: getStorage(),
  cacheMs: 0,
  sitesBaseDomain: BASE,
  httpsOnly: false,
  now: Date.now,
  ...over,
});
const get = (
  path: string,
  o: { headers?: Record<string, string>; rawHost?: string; deps?: Partial<ServeDeps> } = {},
) =>
  serveSite(
    new Request(`http://${host}${path}`, { headers: o.headers }),
    o.rawHost ?? host,
    path,
    deps(o.deps),
  );
const directive = (res: Response, name: string) =>
  res.headers
    .get('content-security-policy')!
    .split('; ')
    .find((d) => d.startsWith(`${name} `));

beforeAll(async () => {
  owner = await createOwner(db);
});
beforeEach(async () => {
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: '配信の安全' });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
});
afterAll(close);

/** The fixture has a 3D scene on "/" and a form on "/contact"; the new page has neither */
function docWithPlainPage(): SiteDocument {
  const doc = editFixtureDoc();
  const contact = doc.pages.find((p) => p.slug === 'contact')!;
  const text = doc.pages.find((p) => p.slug === '')!.sections.find((s) => s.type === 'text')!;
  doc.pages.push({
    ...contact,
    id: 'pg_plain00001',
    slug: 'plain',
    title: '会社概要 <script type="module">',
    kind: 'custom',
    scene: undefined,
    sections: [{ ...text, id: 'sec_plain0001' }],
  });
  return doc;
}

describe('policy of the served pages', () => {
  it('each page gets what it contains, and a 304 answer repeats the policy', async () => {
    await publish(docWithPlainPage());
    const scene = await get('/');
    expect(directive(scene, 'script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(directive(scene, 'worker-src')).toBe("worker-src 'self' blob:");
    expect(directive(scene, 'form-action')).toBe("form-action 'none'");

    const contact = await get('/contact');
    expect(directive(contact, 'script-src')).toBe("script-src 'none'");
    expect(directive(contact, 'form-action')).toBe("form-action 'self'");

    const plain = await get('/plain');
    expect(plain.status).toBe(200);
    expect(directive(plain, 'script-src')).toBe("script-src 'none'");
    expect(directive(plain, 'connect-src')).toBe("connect-src 'none'");
    expect(directive(plain, 'worker-src')).toBe("worker-src 'none'");
    expect(directive(plain, 'form-action')).toBe("form-action 'none'");
    expect(plain.headers.get('permissions-policy')).toContain('camera=()');

    for (const [path, res] of [
      ['/', scene],
      ['/plain', plain],
    ] as const) {
      resetServeCacheForTests();
      const again = await get(path, { headers: { 'if-none-match': res.headers.get('etag')! } });
      expect(again.status).toBe(304);
      expect(again.headers.get('content-security-policy')).toBe(
        res.headers.get('content-security-policy'),
      );
    }
  });

  it('the policy covers the page as it is sent, also what is not in the publication', async () => {
    await publish(docWithPlainPage());
    const css = 'a.added{color:red}';
    const real = getStorage();
    const storage = {
      get: async (key: string) => {
        const file = await real.get(key);
        const html = file?.body.toString('utf8').replace('</head>', `<style>${css}</style></head>`);
        return file && { ...file, body: Buffer.from(html!) };
      },
    } as unknown as ObjectStorage;
    const res = await get('/plain', { deps: { storage } });
    const html = await res.text();
    expect(html).toContain(`<style>${css}</style></head>`);
    const allowed = directive(res, 'style-src-elem')!.split(' ').slice(2);
    expect(allowed).toEqual(
      [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map(
        (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
      ),
    );
  });

  it('measurement adds the script of this host to a page that had none', async () => {
    await publish(docWithPlainPage());
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    const res = await get('/plain');
    expect(await res.text()).toContain(MEASURE_SCRIPT_PATH);
    expect(directive(res, 'script-src')).toBe("script-src 'self'");
    expect(directive(res, 'connect-src')).toBe("connect-src 'self'");
    expect(directive(res, 'worker-src')).toBe("worker-src 'none'");
  });

  it('a restored older publication gets the policy of its own content and decoder', async () => {
    await publish(editFixtureDoc(), createPublishHandler({ runtime: olderRuntime }));
    const flat = editFixtureDoc();
    for (const p of flat.pages) p.scene = undefined;
    await publish(flat);
    expect(directive(await get('/'), 'script-src')).toBe("script-src 'none'");
    const { publications } = await listPublications(owner.ctx, siteId);
    const first = publications.find((p) => p.number === 1)!;
    // An old publication has no other record of its content than the HTML
    const [row] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.id, first.id)),
    );
    expect(JSON.stringify(row!.manifest)).not.toContain('script-src');
    await restorePublication(owner.ctx, siteId, {
      requestId: `req_${randomUUID()}`,
      publicationId: first.id,
    });
    await runJobs();
    resetServeCacheForTests();
    expect(directive(await get('/'), 'script-src')).toBe(
      "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'",
    );
    // Publishing the same content again brings the current decoder
    await publish(editFixtureDoc());
    resetServeCacheForTests();
    expect(directive(await get('/'), 'script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'");
  });

  it('while the storage is down, known visitors still get 304 and others a message', async () => {
    await publish(docWithPlainPage());
    const etag = (await get('/plain')).headers.get('etag')!;
    resetServeCacheForTests();
    const storage = {
      ...getStorage(),
      get: () => Promise.reject(new Error('storage is down')),
    } as unknown as ObjectStorage;
    const known = await get('/plain', { headers: { 'if-none-match': etag }, deps: { storage } });
    expect(known.status).toBe(304);
    // The browser keeps the policy it has stored with the page
    expect(known.headers.has('content-security-policy')).toBe(false);
    expect((await get('/plain', { deps: { storage } })).status).toBe(503);
  });
});

describe('paths and hosts written by a visitor', () => {
  it('names that every object has are missing pages, not server errors', async () => {
    await publish(editFixtureDoc());
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect((await get(`/${name}`)).status, `/${name}`).toBe(404);
      expect((await get(`/_m/${name}`)).status, `/_m/${name}`).toBe(404);
      expect((await get(`/_m/f/${name}`)).status, `/_m/f/${name}`).toBe(404);
    }
  });

  it('views are not counted for such names', async () => {
    await publish(editFixtureDoc());
    await updateAnalyticsSettings(owner.ctx, siteId, { mode: 'anonymous' });
    for (const p of ['/constructor', '/__proto__', '/contact']) {
      const req = new Request(`http://${host}/_m/e`, {
        method: 'POST',
        body: JSON.stringify({ p }),
      });
      expect((await serveSite(req, host, '/_m/e', deps())).status).toBe(204);
    }
    const rows = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(siteAnalyticsDaily).where(eq(siteAnalyticsDaily.siteId, siteId)),
    );
    expect(rows.map((r) => r.path)).toEqual(['/contact']);
  });

  it('only the public port appears in addresses that a cache could store', async () => {
    await publish(editFixtureDoc());
    const canonical = async (rawHost: string, publicPort: string, path = '/') =>
      (await get(path, { rawHost, deps: { publicPort } })).text();
    expect(await canonical(`${host}:1337`, '')).toContain(`href="http://${host}/"`);
    expect(await canonical(`${host}:1337`, '3000')).toContain(`href="http://${host}/"`);
    // Development and tests run on a port of their own
    expect(await canonical(`${host}:3000`, '3000')).toContain(`href="http://${host}:3000/"`);
    for (const path of ['/sitemap.xml', '/robots.txt'])
      expect(await canonical(`${host}:1337`, '', path)).not.toContain('1337');
  });
});
