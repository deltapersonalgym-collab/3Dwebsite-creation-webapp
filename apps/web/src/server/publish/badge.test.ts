import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { createOwner } from '../../../test/factories';
import type { Database } from '../db/client';
import { sitePublications } from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { getStorage } from '../storage';
import { grantManualPlan, setCancellation } from '../services/billing';
import { createPublishHandler } from '../services/publish-build';
import { requestPublish } from '../services/publications';
import { createSite, getDraft } from '../services/sites';
import { addBadge, madeWithBadge } from './badge';
import { resetServeCacheForTests, serveSite } from './serve';

let b: BillingFixture;
let db: Database;
beforeAll(async () => {
  b = await startBilling();
  ({ db } = b);
});
afterAll(() => b.stop());
beforeEach(() => resetServeCacheForTests());

const BASE = 'sites.localhost';
const TEXT = 'Made with voxigon';

type Owner = Awaited<ReturnType<typeof createOwner>>;

/** A published site of an organization, and a visitor of it */
async function published(o: Owner) {
  const { site } = await createSite(o.ctx, { name: '公開するサイト' });
  const { revision } = await getDraft(o.ctx, site.id);
  await requestPublish(o.ctx, site.id, {
    requestId: `req_${randomUUID()}`,
    revisionId: revision.id,
  });
  await new JobWorker({ db, handlers: [createPublishHandler()], leaseMs: 10_000 }).runOnce();
  const host = `${site.subdomain}.${BASE}`;
  const visit = async (
    path = '/',
    init: RequestInit = {},
    opts: { cacheMs?: number; now?: number } = {},
  ) => {
    const res = await serveSite(new Request(`http://${host}${path}`, init), host, path, {
      db,
      storage: getStorage(),
      cacheMs: opts.cacheMs ?? 0,
      sitesBaseDomain: BASE,
      httpsOnly: false,
      now: () => opts.now ?? Date.now(),
    });
    return { res, text: await res.text(), etag: res.headers.get('etag')! };
  };
  return { site, visit };
}
const count = (html: string) => html.split(TEXT).length - 1;

/**
 * What a browser decides about a `<style>` element: only the most specific directive counts, and a hash or a nonce in
 * it switches 'unsafe-inline' off
 */
function allowsStyle(policy: string, css: string): boolean {
  const directives = new Map(
    policy.split(';').map((d) => {
      const [name = '', ...sources] = d.trim().split(/\s+/);
      return [name, sources] as const;
    }),
  );
  const sources =
    directives.get('style-src-elem') ??
    directives.get('style-src') ??
    directives.get('default-src') ??
    [];
  const hash = `'sha256-${createHash('sha256').update(css).digest('base64')}'`;
  return (
    sources.includes(hash) ||
    (sources.includes("'unsafe-inline'") && !sources.some((s) => /^'(?:sha\d|nonce-)/.test(s)))
  );
}

describe('Made with voxigon', () => {
  it('is on every page of a Free site, as plain HTML that links to us', async () => {
    const o = await createOwner(db, { orgName: '無料のサイト' });
    const { site, visit } = await published(o);
    const page = await visit();
    expect(page.res.status).toBe(200);
    expect(count(page.text)).toBe(1);
    expect(page.text).toMatch(
      /<a class="vx-made" lang="en" href="http:\/\/127\.0\.0\.1:3999" target="_blank" rel="noopener nofollow">Made with voxigon<\/a><\/body>/,
    );
    // Styled without a script or another request, and the policy of the page lets the style apply
    const styleOf = (html: string) =>
      /<style>(a\.vx-made\.vx-made\{[^<]*)<\/style><\/head>/.exec(html)![1]!;
    const policyOf = (res: Response) => res.headers.get('content-security-policy')!;
    expect(allowsStyle(policyOf(page.res), styleOf(page.text))).toBe(true);
    expect(Number(page.res.headers.get('content-length'))).toBe(Buffer.byteLength(page.text));
    const head = await visit('/', { method: 'HEAD' });
    expect(head.res.headers.get('content-length')).toBe(page.res.headers.get('content-length'));

    const missing = await visit('/no-such-page');
    expect(missing.res.status).toBe(404);
    expect(count(missing.text)).toBe(1);
    expect(allowsStyle(policyOf(missing.res), styleOf(missing.text))).toBe(true);
    // Files for machines stay as they are
    for (const path of ['/robots.txt', '/sitemap.xml'])
      expect(count((await visit(path)).text)).toBe(0);

    // The published version itself does not know the badge
    const [pub] = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.siteId, site.id)),
    );
    const stored = await getStorage().get(pub!.manifest!.pages['']!.key);
    expect(count(stored!.body.toString('utf8'))).toBe(0);
  });

  it('goes with an upgrade and comes back on Free, without publishing again', async () => {
    const o = await createOwner(db, { orgName: '申込で消える' });
    const { visit } = await published(o);
    const free = await visit();
    expect(count(free.text)).toBe(1);

    const s = await b.subscribe(o, 'personal');
    const paid = await visit();
    expect(count(paid.text)).toBe(0);
    expect(paid.text).not.toContain('vx-made');
    expect(paid.res.headers.get('x-voxigon-publication')).toBe(
      free.res.headers.get('x-voxigon-publication'),
    );

    // Still the paid plan until the end of the period, then Free as the owner chose
    await setCancellation(o.ctx, true, { continueFree: true });
    expect(count((await visit()).text)).toBe(0);
    await b.fake.advance(s.subscriptionId);
    await b.runJobs();
    expect((await b.state(o.org.id)).state).toBe('free');
    const again = await visit();
    expect(again.res.status).toBe(200);
    expect(again.text).toBe(free.text);
    expect(again.etag).toBe(free.etag);
  });

  it('is not on the pages of any paid plan, also while a payment is late', async () => {
    const o = await createOwner(db, { orgName: '有料のサイト' });
    const { visit } = await published(o);
    for (const plan of ['personal', 'team', 'enterprise'] as const) {
      await grantManualPlan(db, o.org.id, plan, null);
      expect(count((await visit()).text), plan).toBe(0);
    }
    await grantManualPlan(db, o.org.id, 'free', null);
    expect(count((await visit()).text)).toBe(1);

    const late = await createOwner(db, { orgName: '支払いの遅れ' });
    const other = await published(late);
    const s = await b.subscribe(late, 'personal');
    b.fake.setCardFails(s.customer, true);
    for (const state of ['past_due', 'restricted']) {
      await b.fake.advance(s.subscriptionId);
      await b.runJobs();
      expect((await b.state(late.org.id)).state).toBe(state);
      const page = await other.visit();
      expect(page.res.status).toBe(200);
      expect(count(page.text), state).toBe(0);
    }
  });

  it('lets browsers and proxies keep a page only as long as the plan stays the same', async () => {
    const o = await createOwner(db, { orgName: 'キャッシュ' });
    const { visit } = await published(o);
    const free = await visit();
    expect(free.res.headers.get('cache-control')).toBe('public, max-age=0, must-revalidate');
    const check = (etag: string) => visit('/', { headers: { 'if-none-match': etag } });
    expect((await check(free.etag)).res.status).toBe(304);

    await b.subscribe(o, 'personal');
    const changed = await check(free.etag);
    expect(changed.res.status).toBe(200);
    expect(count(changed.text)).toBe(0);
    expect(changed.etag).not.toBe(free.etag);
    expect((await check(changed.etag)).res.status).toBe(304);

    // Another address of ours is another page
    const q = await published(await createOwner(db, { orgName: '別のアドレス' }));
    const before = await q.visit();
    b.configure({ APP_BASE_URL: 'https://voxigon.example' });
    try {
      const after = await q.visit();
      expect(after.text).toContain('href="https://voxigon.example"');
      expect(after.etag).not.toBe(before.etag);
    } finally {
      b.configure(b.settings);
    }
  });

  it('follows the plan within the time that a host name is remembered', async () => {
    const o = await createOwner(db, { orgName: '覚えている間' });
    const { visit } = await published(o);
    const now = Date.now();
    expect(count((await visit('/', {}, { cacheMs: 2_000, now })).text)).toBe(1);
    await grantManualPlan(db, o.org.id, 'personal', null);
    expect(count((await visit('/', {}, { cacheMs: 2_000, now: now + 1_000 })).text)).toBe(1);
    expect(count((await visit('/', {}, { cacheMs: 2_000, now: now + 2_001 })).text)).toBe(0);
  });

  it('is not shown where contracts are not managed', async () => {
    const o = await createOwner(db, { orgName: '自社の環境' });
    const { visit } = await published(o);
    b.configure({ BILLING_DRIVER: 'none' });
    try {
      expect(count((await visit()).text)).toBe(0);
    } finally {
      b.configure(b.settings);
    }
  });

  it('writes the address as text, whatever it contains', () => {
    const badge = madeWithBadge('https://voxigon.example/?a=1&b="><script>');
    expect(badge.link).toContain(
      'href="https://voxigon.example/?a=1&amp;b=&quot;&gt;&lt;script&gt;"',
    );
    const html = addBadge(
      '<html><head></head><body>x</body></html>',
      madeWithBadge("https://a.example/$&$'"),
    );
    expect(html).toContain('href="https://a.example/$&amp;$\'"');
    expect(html.endsWith('Made with voxigon</a></body></html>')).toBe(true);
  });
});
