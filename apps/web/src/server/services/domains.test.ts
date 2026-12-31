import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwner } from '../../../test/factories';
import { FakeDns } from '../../../test/fake-dns';
import { testDb } from '../../../test/db';
import { inAnotherTransaction } from '../../../test/parallel';
import type { Database } from '../db/client';
import { jobs, siteDomains, sites } from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { CERT_REMOVE_JOB, createCertRemoveHandler } from '../domains/cert-removal';
import { CertError, flyCerts, simulatedCerts, type CertProvider } from '../domains/certs';
import { createDnsLookup, type DnsLookup } from '../domains/dns';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import type { OrgContext } from './context';
import {
  addDomain,
  connectedDomains,
  createCertHandler,
  getPublishSettings,
  moveDomain,
  normalizeDomainInput,
  removeDomain,
  setPrimaryDomain,
  tlsAllowed,
  updateSubdomain,
  verifyDomain,
  type CertHandlerOptions,
} from './domains';
import { deleteOrg, lockForDeletion } from './lifecycle';
import { createPublishHandler } from './publish-build';
import { requestPublish } from './publications';
import { applyEdit, createSite, getDraft, updateSite } from './sites';

const { db, close } = testDb();
/** A database that is away */
const unreachable = {
  transaction: () => Promise.reject(new Error('connect ECONNREFUSED')),
} as unknown as Database;
const fakeDns = new FakeDns();
let dns: DnsLookup;

const BASE = 'sites.localhost';

async function runAll(certOpts: CertHandlerOptions = { provider: () => simulatedCerts }) {
  // この試験の組織のジョブだけに触れる。並行して動く他の試験の行を更新でロックすると、
  // 相手のワーカーが skip locked で読み飛ばし、積んだジョブを実行せずに終わるため
  await db.execute(
    sql`update jobs set run_at = now() where type in ('site.publish', 'domain.certificate') and status = 'queued' and org_id in (${a.ctx.orgId}::uuid, ${b.ctx.orgId}::uuid)`,
  );
  const w = new JobWorker({
    db,
    handlers: [createPublishHandler(), createCertHandler(certOpts)],
    leaseMs: 2000,
    orgIds: [a.ctx.orgId, b.ctx.orgId],
  });
  while (await w.runOnce()) {
    // 積まれたジョブを順に実行する
  }
}

async function get(host: string, path = '/') {
  resetServeCacheForTests();
  const res = await serveSite(new Request(`http://${host}${path}`), host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
  return { res, text: await res.text() };
}

async function publishedSite(ctx: OrgContext, name: string) {
  const s = await createSite(ctx, { name });
  const draft = await getDraft(ctx, s.site.id);
  await applyEdit(ctx, s.site.id, {
    baseRevisionId: draft.revision.id,
    ops: [{ op: 'update_meta', changes: { name } }],
  });
  const d2 = await getDraft(ctx, s.site.id);
  await requestPublish(ctx, s.site.id, {
    requestId: `req_${randomUUID()}`,
    revisionId: d2.revision.id,
  });
  await runAll();
  return s.site;
}

const host = () => `shop-${randomUUID().slice(0, 8)}.example.com`;

let a: Awaited<ReturnType<typeof createOwner>>;
let b: Awaited<ReturnType<typeof createOwner>>;

beforeAll(async () => {
  dns = createDnsLookup(await fakeDns.start());
  a = await createOwner(db, { orgName: 'ドメインA社' });
  b = await createOwner(db, { orgName: 'ドメインB社' });
});
afterAll(async () => {
  await fakeDns.stop();
  await close();
});
beforeEach(async () => {
  await db.execute(
    // この試験の組織のジョブだけを止める（並行して動く他の試験のジョブに触れない）
    sql`update jobs set status = 'cancelled' where type in ('site.publish', 'domain.certificate') and status = 'queued' and org_id in (${a.ctx.orgId}::uuid, ${b.ctx.orgId}::uuid)`,
  );
});

describe('ドメイン名の入力', () => {
  it('正規化し、IP・運営のドメイン・予約済み・不正な形式を拒否する', () => {
    expect(normalizeDomainInput(' HTTPS://Shop.Example.com:443/path?q ')).toBe('shop.example.com');
    expect(normalizeDomainInput('www.example.co.jp.')).toBe('www.example.co.jp');
    expect(normalizeDomainInput('テスト.jp')).toBe('xn--zckzah.jp');
    expect(normalizeDomainInput('shop.localhost')).toBe('shop.localhost'); // 試験環境のみ
    for (const bad of [
      '203.0.113.1',
      'example',
      'a..b.com',
      '-x.example.com',
      'x.test',
      `x.${BASE}`,
      'localhost',
    ]) {
      expect(() => normalizeDomainInput(bad), bad).toThrow();
    }
  });
});

describe('所有確認・証明書・配信', () => {
  it('TXT がなければ確認できず、設定すると確認済み→証明書→配信中になり、正規のホスト名になる', async () => {
    const site = await publishedSite(a.ctx, 'A社の公式サイト');
    const h = host();
    const { domain } = await addDomain(a.ctx, site.id, { hostname: h });
    expect(domain).toMatchObject({ hostname: h, status: 'pending' });
    expect(domain.dns.txt.name).toBe(`_voxigon-verify.${h}`);
    expect(domain.dns.cname.value).toBe(`${site.subdomain}.${BASE}`);
    // 未確認のホスト名では配信しない
    expect((await get(h)).res.status).toBe(404);

    const miss = await verifyDomain(a.ctx, site.id, domain.id, dns);
    expect(miss).toMatchObject({
      verified: false,
      domain: { lastError: { code: 'txt_not_found' } },
    });
    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', ['other-value']);
    expect(
      (await verifyDomain(a.ctx, site.id, domain.id, dns)).domain.lastError?.message,
    ).toContain('一致しません');

    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', [domain.dns.txt.value]);
    fakeDns.set(h, 'CNAME', [domain.dns.cname.value]);
    const ok = await verifyDomain(a.ctx, site.id, domain.id, dns);
    expect(ok).toMatchObject({ verified: true, routing: 'ok', domain: { status: 'verified' } });
    // 確認済み（証明書待ち）は配信するが、正規のホスト名はまだサブドメイン
    expect((await get(h)).res.status).toBe(308);

    await runAll();
    const settings = await getPublishSettings(a.ctx, site.id);
    expect(settings.domains[0]).toMatchObject({
      status: 'active',
      certStatus: 'issued',
      certSimulated: true,
      isPrimary: true,
    });
    const page = await get(h);
    expect(page.res.status).toBe(200);
    expect(page.text).toContain('A社の公式サイト');
    const sub = await get(`${site.subdomain}.${BASE}`, '/about');
    expect(sub.res.status).toBe(308);
    expect(sub.res.headers.get('location')).toBe(`http://${h}/about`);

    // 主ドメインを解除するとサブドメインが正規に戻る
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: false });
    expect((await get(`${site.subdomain}.${BASE}`)).res.status).toBe(200);
    expect((await get(h)).res.status).toBe(308);
    expect(await tlsAllowed(db, h)).toBe(true);
    expect(await tlsAllowed(db, `${site.subdomain}.${BASE}`)).toBe(true);
    expect(await tlsAllowed(db, 'unrelated.example.org')).toBe(false);

    await removeDomain(a.ctx, site.id, domain.id);
    expect((await get(h)).res.status).toBe(404);
    expect(await tlsAllowed(db, h)).toBe(false);
  });

  it('never sends a visitor back and forth while the main domain changes', async () => {
    const site = await publishedSite(a.ctx, '窯元の公式サイト');
    const own = host();
    const given = `${site.subdomain}.${BASE}`;
    const { domain } = await addDomain(a.ctx, site.id, { hostname: own });
    fakeDns.set(`_voxigon-verify.${own}`, 'TXT', [domain.dns.txt.value]);
    fakeDns.set(own, 'CNAME', [domain.dns.cname.value]);
    await verifyDomain(a.ctx, site.id, domain.id, dns);

    // The server remembers a host for a while, and time stands still here
    resetServeCacheForTests();
    let offline = false;
    const ask = (h: string, path: string) =>
      serveSite(new Request(`http://${h}${path}`), h, path, {
        db: offline ? unreachable : db,
        storage: getStorage(),
        cacheMs: 60_000,
        sitesBaseDomain: BASE,
        httpsOnly: false,
        now: () => 0,
      });
    /** Like a browser: it keeps the redirects that it may keep, and gives up after 20 */
    const kept = new Map<string, string>();
    const visit = async (h: string) => {
      let at = h;
      for (let steps = 0; steps <= 20; steps++) {
        const next = kept.get(at);
        if (next) {
          at = next;
          continue;
        }
        const res = await ask(at, '/');
        if (res.status !== 308) return { at, status: res.status, steps };
        const to = new URL(res.headers.get('location')!).host;
        if (!/no-store/.test(res.headers.get('cache-control') ?? '')) kept.set(at, to);
        at = to;
      }
      return { at, status: 'too many redirects' };
    };

    // The visit before the certificate, and the check over https right before the domain becomes the main one
    expect(await visit(own)).toEqual({ at: given, status: 200, steps: 1 });
    expect((await ask(own, '/_m/health')).status).toBe(200);
    await runAll();
    resetServeCacheForTests();
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: false });
    expect((await ask(own, '/_m/health')).status).toBe(200);
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: true });
    expect(await visit(own)).toMatchObject({ at: own, status: 200 });
    expect(await visit(given)).toMatchObject({ at: own, status: 200 });

    // The other way round: the server remembers the main domain, which is one no longer
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: false });
    resetServeCacheForTests();
    expect((await ask(given, '/_m/health')).status).toBe(200);
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: true });
    expect(await visit(own)).toMatchObject({ at: own, status: 200 });
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: false });
    expect((await visit(given)).status).toBe(200);
    expect((await visit(own)).status).toBe(200);

    // The two hosts disagree while the database is away: the page is served where it was asked for
    resetServeCacheForTests();
    await ask(own, '/_m/health');
    await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: true });
    await ask(given, '/_m/health');
    offline = true;
    expect(await visit(own)).toMatchObject({ at: own, status: 200, steps: 0 });
    expect(await visit(given)).toMatchObject({ at: given, status: 200, steps: 0 });
  });

  it('同じ組織の別サイトへ付け替えると、すぐに付け替え先を配信する', async () => {
    const from = await publishedSite(a.ctx, '付け替え元');
    const to = await publishedSite(a.ctx, '付け替え先');
    const h = host();
    const { domain } = await addDomain(a.ctx, from.id, { hostname: h });
    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', [domain.dns.txt.value]);
    await verifyDomain(a.ctx, from.id, domain.id, dns);
    await runAll();
    expect((await get(h)).text).toContain('付け替え元');

    const moved = await moveDomain(a.ctx, from.id, domain.id, { siteId: to.id });
    expect(moved).toMatchObject({ siteId: to.id, status: 'active', isPrimary: true });
    expect((await get(h)).text).toContain('付け替え先');
    expect((await getPublishSettings(a.ctx, from.id)).domains).toHaveLength(0);
    // 外して付け直しても、同じ組織なら同じ確認の値（DNS の変更は不要）
    await removeDomain(a.ctx, to.id, domain.id);
    const again = await addDomain(a.ctx, from.id, { hostname: h });
    expect(again.domain.dns.txt.value).toBe(domain.dns.txt.value);
    expect((await verifyDomain(a.ctx, from.id, again.domain.id, dns)).verified).toBe(true);
  });

  it('別の組織が DNS で所有を確認したら、以前の登録は手放され配信先が移る', async () => {
    const siteA = await publishedSite(a.ctx, 'A社の旧サイト');
    const siteB = await publishedSite(b.ctx, 'B社の新サイト');
    const h = host();
    const da = (await addDomain(a.ctx, siteA.id, { hostname: h })).domain;
    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', [da.dns.txt.value]);
    await verifyDomain(a.ctx, siteA.id, da.id, dns);
    await runAll();
    expect((await get(h)).text).toContain('A社の旧サイト');

    // B社が登録しても、DNS を変えるまでは A社のまま
    const db_ = (await addDomain(b.ctx, siteB.id, { hostname: h })).domain;
    expect(db_.dns.txt.value).not.toBe(da.dns.txt.value);
    expect((await verifyDomain(b.ctx, siteB.id, db_.id, dns)).verified).toBe(false);
    expect((await get(h)).text).toContain('A社の旧サイト');

    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', [db_.dns.txt.value]);
    expect((await verifyDomain(b.ctx, siteB.id, db_.id, dns)).verified).toBe(true);
    await runAll();
    expect((await get(h)).text).toContain('B社の新サイト');
    expect((await getPublishSettings(a.ctx, siteA.id)).domains).toHaveLength(0);
    const audit = await withSystem(db, (tx) =>
      tx.execute(
        sql`select org_id from audit_events where action = 'domain.released' and data->>'hostname' = ${h}`,
      ),
    );
    expect(audit.rows.map((r) => r.org_id)).toEqual([a.ctx.orgId]);
    // A社からは B社の登録が見えない
    const err = await setPrimaryDomain(a.ctx, siteA.id, db_.id, { primary: true }).catch((e) => e);
    expect(err).toMatchObject({ status: 404 });
  });

  it('主ドメインにできるのは HTTPS 確認済みのドメインだけ', async () => {
    const site = await publishedSite(a.ctx, '主ドメイン');
    const { domain } = await addDomain(a.ctx, site.id, { hostname: host() });
    const err = await setPrimaryDomain(a.ctx, site.id, domain.id, { primary: true }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ status: 409, code: 'domain_not_active' });
  });
});

describe('when the main domain goes', () => {
  /** A site with three domains in service. The main one is not the oldest, and two older ones are not in service yet */
  async function withDomains(ctx: OrgContext) {
    const site = await publishedSite(ctx, '主ドメインの交代');
    const add = async (age: number, values: Partial<typeof siteDomains.$inferInsert>) => {
      const hostname = host();
      const [row] = await withSystem(db, (tx) =>
        tx
          .insert(siteDomains)
          .values({
            orgId: ctx.orgId,
            siteId: site.id,
            hostname,
            verificationToken: `voxigon-verify-${hostname}`,
            createdAt: new Date(Date.now() - age * 60_000),
            ...values,
          })
          .returning(),
      );
      return row!;
    };
    const active = { status: 'active', certStatus: 'issued' } as const;
    await add(5, { status: 'pending' });
    await add(4, { status: 'verified', certStatus: 'pending' });
    const old = await add(3, active);
    const main = await add(2, { ...active, isPrimary: true });
    const young = await add(1, active);
    return { site, old, main, young };
  }
  const mainOf = async (siteId: string) =>
    (
      await withSystem(db, (tx) =>
        tx.select().from(siteDomains).where(eq(siteDomains.siteId, siteId)),
      )
    )
      .filter((d) => d.isPrimary)
      .map((d) => `${d.status} ${d.hostname}`);
  const release = (id: string) => ({
    values: { status: 'released', isPrimary: false, releasedAt: new Date() } as const,
    where: eq(siteDomains.id, id),
  });
  /** Somebody at another company proves that the name is theirs */
  async function proveElsewhere(hostname: string) {
    const site = await createSite(b.ctx, { name: 'The new owner' });
    const { domain } = await addDomain(b.ctx, site.site.id, { hostname });
    fakeDns.set(`_voxigon-verify.${hostname}`, 'TXT', [domain.dns.txt.value]);
    return () => verifyDomain(b.ctx, site.site.id, domain.id, dns);
  }

  it('by being removed, the oldest other one in service takes its place, and visitors reach it', async () => {
    const { site, old, main, young } = await withDomains(a.ctx);
    // The screen can say so before it happens
    const { domains } = await getPublishSettings(a.ctx, site.id);
    expect(domains.flatMap((d) => (d.successor ? [[d.hostname, d.successor]] : []))).toEqual([
      [main.hostname, old.hostname],
    ]);
    expect(await removeDomain(a.ctx, site.id, main.id)).toEqual({
      removed: true,
      newPrimary: old.hostname,
    });
    expect(await mainOf(site.id)).toEqual([`active ${old.hostname}`]);
    expect((await get(old.hostname)).res.status).toBe(200);
    for (const other of [young.hostname, `${site.subdomain}.${BASE}`]) {
      const { res } = await get(other, '/about');
      expect(res.status).toBe(308);
      expect(res.headers.get('location')).toBe(`http://${old.hostname}/about`);
    }

    // The next one, and at last there is none
    expect((await removeDomain(a.ctx, site.id, old.id)).newPrimary).toBe(young.hostname);
    expect((await removeDomain(a.ctx, site.id, young.id)).newPrimary).toBeNull();
    expect(await mainOf(site.id)).toEqual([]);
  });

  it('to another site, the site that it leaves gets the next one', async () => {
    const { site, old, main } = await withDomains(a.ctx);
    const { site: to } = await createSite(a.ctx, { name: 'Target' });
    const moved = await moveDomain(a.ctx, site.id, main.id, { siteId: to.id });
    expect(moved).toMatchObject({ siteId: to.id, isPrimary: true, newPrimary: old.hostname });
    expect(await mainOf(site.id)).toEqual([`active ${old.hostname}`]);
    expect(await mainOf(to.id)).toEqual([`active ${main.hostname}`]);
  });

  it('because somebody else has proved that it is theirs, the next one takes over there too', async () => {
    const { site, old, main } = await withDomains(a.ctx);
    const prove = await proveElsewhere(main.hostname);
    expect(await prove()).toMatchObject({ verified: true });
    expect(await mainOf(site.id)).toEqual([`active ${old.hostname}`]);
    const { rows } = await withSystem(db, (tx) =>
      tx.execute(
        sql`select org_id, data from audit_events where action = 'domain.released' and target_id = ${site.id}`,
      ),
    );
    expect(rows).toMatchObject([{ org_id: a.ctx.orgId, data: { newPrimary: old.hostname } }]);
  });

  it('from an archived site, the next one is there when the site comes back', async () => {
    const { site, old, main } = await withDomains(a.ctx);
    await updateSite(a.ctx, site.id, { archived: true });
    const connected = await connectedDomains(a.ctx, site.id);
    expect(connected).toHaveLength(5);
    expect(connected.find((d) => d.id === main.id)).toEqual({
      id: main.id,
      hostname: main.hostname,
      isPrimary: true,
      successor: old.hostname,
    });
    expect(await connectedDomains(b.ctx, site.id)).toEqual([]);
    expect((await removeDomain(a.ctx, site.id, main.id)).newPrimary).toBe(old.hostname);
    await updateSite(a.ctx, site.id, { archived: false });
    expect((await get(main.hostname)).res.status).toBe(404);
    expect((await get(old.hostname)).res.status).toBe(200);
  });

  it('nothing changes for a site that has no main domain on purpose, or loses another one', async () => {
    const { site, old, main, young } = await withDomains(a.ctx);
    expect((await removeDomain(a.ctx, site.id, old.id)).newPrimary).toBeNull();
    expect(await mainOf(site.id)).toEqual([`active ${main.hostname}`]);
    await setPrimaryDomain(a.ctx, site.id, main.id, { primary: false });
    expect((await removeDomain(a.ctx, site.id, main.id)).newPrimary).toBeNull();
    expect(await mainOf(site.id)).toEqual([]);
    expect((await get(young.hostname)).res.status).toBe(308);
  });

  it.each(['removed', 'proved elsewhere'] as const)(
    'and the next one goes at the same moment, the one after that takes its place (%s)',
    async (how) => {
      const { site, old, main, young } = await withDomains(a.ctx);
      const go =
        how === 'removed'
          ? () => removeDomain(a.ctx, site.id, main.id)
          : await proveElsewhere(main.hostname);
      const removing = await inAnotherTransaction(db, async (tx) => {
        await tx.select().from(sites).where(eq(sites.id, site.id)).for('update');
        const { values, where } = release(old.id);
        await tx.update(siteDomains).set(values).where(where);
      });
      const going = go();
      await removing.blocksSomebody();
      await removing.commit();
      await going;
      expect(await mainOf(site.id)).toEqual([`active ${young.hostname}`]);
    },
  );

  it('and the organization that had it is being deleted, both go through', async () => {
    const { ctx } = await createOwner(db, { orgName: 'Leaving' });
    const { main } = await withDomains(ctx);
    const prove = await proveElsewhere(main.hostname);
    let inDeletion!: Tx;
    const deleting = await inAnotherTransaction(db, (tx) => {
      inDeletion = tx;
      return lockForDeletion(tx, [ctx.orgId]);
    });
    const proving = prove();
    await deleting.blocksSomebody();
    await deleteOrg(inDeletion, ctx.orgId);
    await deleting.commit();
    expect(await proving).toMatchObject({ verified: true });
  });

  it('never leaves two main domains when two certificates arrive at the same moment', async () => {
    const { site, old, main, young } = await withDomains(a.ctx);
    for (const d of [old, main, young]) {
      const { values, where } = release(d.id);
      await withSystem(db, (tx) => tx.update(siteDomains).set(values).where(where));
    }
    const [waiting] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(siteDomains)
        .where(sql`${siteDomains.siteId} = ${site.id} and ${siteDomains.status} = 'verified'`),
    );
    // The certificate of another one has just arrived, and is not written down yet
    const arriving = await inAnotherTransaction(db, async (tx) => {
      await tx.select().from(sites).where(eq(sites.id, site.id)).for('update');
      await tx
        .update(siteDomains)
        .set({ status: 'active', isPrimary: true })
        .where(eq(siteDomains.id, young.id));
    });
    await withSystem(db, (tx) =>
      tx.insert(jobs).values({
        type: 'domain.certificate',
        orgId: a.ctx.orgId,
        payload: { domainId: waiting!.id, n: 0, round: 1 },
      }),
    );
    const looking = runAll();
    await arriving.blocksSomebody();
    await arriving.commit();
    await looking;
    expect(await mainOf(site.id)).toEqual([`active ${young.hostname}`]);
  });

  it('two sites are locked in one order, so that nobody waits for each other', async () => {
    const [one, two] = [
      await createSite(a.ctx, { name: 'One' }),
      await createSite(a.ctx, { name: 'Two' }),
    ].map((s) => s.site.id);
    const [low, high] = [one!, two!].sort();
    const { domain } = await addDomain(a.ctx, high!, { hostname: host() });
    // Like the deletion of an asset, which holds every site of the organization
    const deleting = await inAnotherTransaction(db, (tx) =>
      tx.select().from(sites).where(eq(sites.id, low!)).for('share'),
    );
    const moving = moveDomain(a.ctx, high!, domain.id, { siteId: low!.toUpperCase() });
    await deleting.blocksSomebody();
    await withSystem(db, (tx) =>
      tx.select().from(sites).where(eq(sites.id, high!)).for('share', { noWait: true }),
    );
    await deleting.commit();
    expect(await moving).toMatchObject({ siteId: low });
  });
});

describe('証明書の確認（実際の発行先）', () => {
  async function verified(ctx: OrgContext) {
    const site = await publishedSite(ctx, '証明書');
    const h = host();
    const { domain } = await addDomain(ctx, site.id, { hostname: h });
    fakeDns.set(`_voxigon-verify.${h}`, 'TXT', [domain.dns.txt.value]);
    await verifyDomain(ctx, site.id, domain.id, dns);
    return { site, domain };
  }
  const row = async (id: string) =>
    (await withSystem(db, (tx) => tx.select().from(siteDomains).where(eq(siteDomains.id, id))))[0]!;

  it('発行待ちは時間をおいて再確認し、発行後も HTTPS で届くまでは配信中にしない', async () => {
    const { site, domain } = await verified(a.ctx);
    let state: 'pending' | 'issued' = 'pending';
    let reachable = false;
    const provider: CertProvider = {
      driver: 'fly',
      simulated: false,
      probe: true,
      request: async () => ({ state }),
      check: async () => ({ state }),
      remove: async () => {},
    };
    const opts: CertHandlerOptions = {
      provider: () => provider,
      probe: async (_h, siteId) =>
        reachable && siteId === site.id ? null : { code: 'https_unreachable', message: '未到達' },
    };
    await runAll(opts);
    expect(await row(domain.id)).toMatchObject({
      status: 'verified',
      certStatus: 'pending',
      lastError: { code: 'cert_pending' },
    });
    const [next] = await withSystem(db, (tx) =>
      tx.execute(
        sql`select run_at > now() as later from jobs where type = 'domain.certificate' and payload->>'domainId' = ${domain.id} and status = 'queued'`,
      ),
    ).then((r) => r.rows);
    expect(next).toMatchObject({ later: true });

    state = 'issued';
    await runAll(opts);
    expect(await row(domain.id)).toMatchObject({
      status: 'verified',
      lastError: { code: 'https_unreachable' },
    });
    reachable = true;
    await runAll(opts);
    expect(await row(domain.id)).toMatchObject({
      status: 'active',
      certStatus: 'issued',
      certSimulated: false,
      isPrimary: true,
    });
  });

  it('再試行しても直らない発行エラーは失敗として記録する', async () => {
    const { domain } = await verified(b.ctx);
    const provider: CertProvider = {
      ...simulatedCerts,
      driver: 'fly',
      simulated: false,
      probe: true,
      request: async () => {
        throw new CertError('hostname is not allowed', 'cert_api_error', false);
      },
    };
    await runAll({ provider: () => provider });
    expect(await row(domain.id)).toMatchObject({
      status: 'verified',
      certStatus: 'failed',
      lastError: { code: 'cert_api_error' },
    });
    const queued = await db
      .select()
      .from(jobs)
      .where(eq(jobs.type, 'domain.certificate'))
      .then((rs) => rs.filter((j) => j.status === 'queued' && j.payload.domainId === domain.id));
    expect(queued).toHaveLength(0);
  });

  /** The looks that wait for their time */
  const waiting = async (id: string) =>
    (
      await db.execute<{ n: number; due: boolean }>(
        sql`select (payload->>'n')::int as n, run_at <= now() as due from jobs
            where type = 'domain.certificate' and status = 'queued' and payload->>'domainId' = ${id}`,
      )
    ).rows;

  it('can be asked for again after a failure, and tells the operators if the service refuses', async () => {
    const { site, domain } = await verified(b.ctx);
    let state: 'pending' | 'issued' = 'pending';
    let refused = false;
    const answer = async () => {
      if (refused) throw new CertError('403: token is not valid', 'cert_api_denied', false);
      return { state };
    };
    const provider: CertProvider = {
      driver: 'fly',
      simulated: false,
      probe: true,
      request: vi.fn(answer),
      check: vi.fn(answer),
      remove: async () => {},
    };
    const opts: CertHandlerOptions = { provider: () => provider, probe: async () => null };

    // There is one such mail an hour, and another test of this file may have caused it
    await db.execute(
      sql`delete from jobs where type = 'ops.alert' and payload->>'kind' = 'cert.api'`,
    );
    await runAll(opts);
    refused = true;
    await runAll(opts);
    expect(await row(domain.id)).toMatchObject({
      status: 'verified',
      certStatus: 'failed',
      // The owner of the domain reads what it means, and the answer of the service is kept apart from it
      lastError: {
        code: 'cert_api_denied',
        message: '証明書を発行するサービスに断られました。運営者に知らせました',
      },
      certDetail: { error: '403: token is not valid' },
    });
    expect(await waiting(domain.id)).toEqual([]);
    const { rows: alerts } = await db.execute<{ text: string }>(
      sql`select payload->>'text' as text from jobs
          where type = 'ops.alert' and payload->>'kind' = 'cert.api'
            and payload->>'text' like ${`%${b.ctx.orgId}%`}`,
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toContain('403: token is not valid');

    refused = false;
    const again = await verifyDomain(b.ctx, site.id, domain.id, dns);
    expect(again).toMatchObject({
      verified: true,
      domain: { status: 'verified', certStatus: 'pending', lastError: null },
    });
    // The new round goes through all its looks, also those that the first round had already done
    await runAll(opts);
    expect(provider.request).toHaveBeenCalledTimes(2);
    expect(await waiting(domain.id)).toEqual([{ n: 1, due: false }]);
    state = 'issued';
    await runAll(opts);
    expect(await row(domain.id)).toMatchObject({ status: 'active', certStatus: 'issued' });
  });

  it('is looked at right away on request, by the one look that is waiting', async () => {
    const { site, domain } = await verified(b.ctx);
    const provider: CertProvider = {
      ...simulatedCerts,
      driver: 'fly',
      simulated: false,
      request: async () => ({ state: 'pending' }),
      check: async () => ({ state: 'pending' }),
    };
    await runAll({ provider: () => provider });
    expect(await waiting(domain.id)).toEqual([{ n: 1, due: false }]);
    await verifyDomain(b.ctx, site.id, domain.id, dns);
    await verifyDomain(b.ctx, site.id, domain.id, dns);
    expect(await waiting(domain.id)).toEqual([{ n: 1, due: true }]);
  });

  it('Fly の証明書 API：追加・追加済み・確認・取り消し・権限不足・一時障害', async () => {
    const calls: { request: string; body: unknown; auth?: string }[] = [];
    let mode: 'ok' | 'exists' | 'unknown' | 'denied' | 'down' = 'ok';
    // https://fly.io/docs/machines/api/certificates-resource/
    const waiting = {
      hostname: 'shop.example.com',
      configured: false,
      status: 'pending_validation',
      certificates: [],
      validation: { dns_configured: false },
      validation_errors: [],
    };
    const active = {
      ...waiting,
      configured: true,
      status: 'active',
      certificates: [{ source: 'fly', status: 'active', expires_at: '2027-03-01T00:00:00Z' }],
    };
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        calls.push({
          request: `${req.method} ${req.url}`,
          body: body ? JSON.parse(body) : null,
          auth: req.headers.authorization,
        });
        const answer = (status: number, value: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(value));
        };
        if (mode === 'down') return answer(503, {});
        if (mode === 'denied') return answer(401, { error: 'unauthorized' });
        if (mode === 'unknown') return answer(404, { error: 'not found' });
        if (req.method === 'DELETE') return res.writeHead(204).end();
        if (!req.url!.endsWith('/acme')) return answer(200, active);
        if (mode === 'exists') return answer(422, { error: 'Hostname already exists on app' });
        answer(201, waiting);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const fly = flyCerts({ url, token: 'test-token', app: 'voxigon-test' });
    const base = '/v1/apps/voxigon-test/certificates';
    try {
      expect(await fly.request('shop.example.com')).toMatchObject({
        state: 'pending',
        detail: { status: 'pending_validation' },
      });
      expect(await fly.check('shop.example.com')).toMatchObject({ state: 'issued' });
      await fly.remove('*.example.com');
      expect(calls).toEqual([
        {
          request: `POST ${base}/acme`,
          body: { hostname: 'shop.example.com' },
          auth: 'Bearer test-token',
        },
        { request: `POST ${base}/shop.example.com/check`, body: null, auth: 'Bearer test-token' },
        { request: `DELETE ${base}/%2A.example.com`, body: null, auth: 'Bearer test-token' },
      ]);

      mode = 'exists';
      expect(await fly.request('shop.example.com')).toMatchObject({ state: 'issued' });
      mode = 'unknown';
      expect(await fly.check('shop.example.com')).toEqual({
        state: 'pending',
        detail: { found: false },
      });
      await fly.remove('shop.example.com');
      await expect(fly.request('shop.example.com')).rejects.toMatchObject({
        code: 'cert_api_error',
        retryable: false,
      });
      mode = 'denied';
      await expect(fly.check('shop.example.com')).rejects.toMatchObject({
        code: 'cert_api_denied',
        retryable: false,
      });
      mode = 'down';
      await expect(fly.check('shop.example.com')).rejects.toMatchObject({
        code: 'cert_api_error',
        retryable: true,
      });
    } finally {
      server.close();
    }
  });
});

describe('the certificate of a name that a site gives up', () => {
  /** Like the service of the hosting company: it knows every name that it was asked for, until it is told to forget it */
  function service(state: 'issued' | 'pending' = 'issued') {
    const names = new Set<string>();
    /** What happens while it is working */
    const meanwhile: Partial<Record<'request' | 'remove', () => Promise<unknown>>> = {};
    const provider: CertProvider = {
      ...simulatedCerts,
      request: async (name) => {
        await meanwhile.request?.();
        names.add(name);
        return { state };
      },
      check: async (name) => ({ state: names.has(name) ? state : 'pending' }),
      remove: async (name) => {
        await meanwhile.remove?.();
        names.delete(name);
      },
    };
    return { names, meanwhile, provider };
  }
  /** What the worker does with the removals that wait. @returns how many there were */
  async function removals(hostname: string, provider: CertProvider) {
    const waiting = await db
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.type, CERT_REMOVE_JOB),
          eq(jobs.status, 'queued'),
          sql`${jobs.payload}->>'hostname' = ${hostname}`,
        ),
      );
    for (const job of waiting) {
      // The deletion of the organization would take it away
      expect(job.orgId).toBeNull();
      const signal = new AbortController().signal;
      await createCertRemoveHandler({ provider: () => provider }).run({ db, job, signal });
      await db.update(jobs).set({ status: 'succeeded' }).where(eq(jobs.id, job.id));
    }
    return waiting.length;
  }
  /** A site that has proved its name. @returns also a way to do the same at another company */
  async function proved(ctx: OrgContext, hostname = host()) {
    const { site } = await createSite(ctx, { name: hostname });
    const { domain } = await addDomain(ctx, site.id, { hostname });
    fakeDns.set(`_voxigon-verify.${hostname}`, 'TXT', [domain.dns.txt.value]);
    await verifyDomain(ctx, site.id, domain.id, dns);
    return { hostname, remove: () => removeDomain(ctx, site.id, domain.id) };
  }

  it('is given back, however long the service is away', async () => {
    const s = service();
    const { hostname, remove } = await proved(a.ctx);
    await runAll({ provider: () => s.provider });
    expect([...s.names]).toEqual([hostname]);

    s.meanwhile.remove = () => Promise.reject(new Error('503'));
    await remove();
    await expect(removals(hostname, s.provider)).rejects.toThrow('503');
    delete s.meanwhile.remove;
    expect(await removals(hostname, s.provider)).toBe(1);
    expect([...s.names]).toEqual([]);
    // Nothing is left to do, and the record of the job does not name it any more
    expect(await removals(hostname, s.provider)).toBe(0);
    const { rows } = await db.execute(
      sql`select 1 from jobs where type = ${CERT_REMOVE_JOB} and payload::text like ${`%${hostname}%`}`,
    );
    expect(rows).toEqual([]);
  });

  it('does not exist as long as nobody has proved the name', async () => {
    const { site } = await createSite(a.ctx, { name: 'Unproved' });
    const { domain } = await addDomain(a.ctx, site.id, { hostname: host() });
    await removeDomain(a.ctx, site.id, domain.id);
    expect(await removals(domain.hostname, service().provider)).toBe(0);
  });

  it.each(['before the removal', 'during the removal', 'after a removal whose answer was lost'])(
    'stays with somebody else who proves the name %s',
    async (when) => {
      const s = service();
      const { hostname, remove } = await proved(a.ctx);
      const theirs = async () => {
        await proved(b.ctx, hostname);
        await runAll({ provider: () => s.provider });
        expect([...s.names]).toEqual([hostname]);
      };
      await runAll({ provider: () => s.provider });
      await remove();
      if (when === 'before the removal') await theirs();
      if (when === 'during the removal') s.meanwhile.remove = theirs;
      if (when === 'after a removal whose answer was lost') {
        s.meanwhile.remove = () => Promise.reject(new Error('timeout'));
        await expect(removals(hostname, s.provider)).rejects.toThrow('timeout');
        await theirs();
        s.names.clear();
      }
      expect(await removals(hostname, s.provider)).toBe(1);
      expect([...s.names]).toEqual([hostname]);
    },
  );

  it.each(['issued', 'pending'] as const)(
    'is given back too when the domain goes while it is asked for (%s)',
    async (state) => {
      const s = service(state);
      const { hostname, remove } = await proved(a.ctx);
      s.meanwhile.request = async () => {
        await remove();
        expect(await removals(hostname, s.provider)).toBe(1);
      };
      await runAll({ provider: () => s.provider });
      expect([...s.names]).toEqual([hostname]);
      expect(await removals(hostname, s.provider)).toBe(1);
      expect([...s.names]).toEqual([]);
    },
  );
});

describe('サブドメイン', () => {
  it('変更すると新しいホスト名で配信し、予約名・使用中は拒否する', async () => {
    const site = await publishedSite(a.ctx, 'サブドメイン変更');
    const other = await publishedSite(b.ctx, '他社');
    const name = `r1-${randomUUID().slice(0, 6)}`;
    expect(await updateSubdomain(a.ctx, site.id, { subdomain: name })).toEqual({ subdomain: name });
    expect((await get(`${name}.${BASE}`)).text).toContain('サブドメイン変更');
    expect((await get(`${site.subdomain}.${BASE}`)).res.status).toBe(404);
    expect(await updateSubdomain(a.ctx, site.id, { subdomain: 'www' }).catch((e) => e.status)).toBe(
      400,
    );
    expect(
      await updateSubdomain(a.ctx, site.id, { subdomain: other.subdomain }).catch((e) => e.code),
    ).toBe('subdomain_taken');
    expect(await updateSubdomain(a.ctx, site.id, { subdomain: 'A_b' }).catch((e) => e.name)).toBe(
      'ZodError',
    );
  });
});
