/**
 * The operator stops a site (terms of use, 「利用の停止」). From then on nothing of it reaches the public, whatever the
 * customer does: every way that puts something online is tried here, and all addresses are asked after each. The work of
 * the customer stays, and they learn the reason.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { editFixtureDoc } from '../ai/fixtures';
import { resetConfigForTests } from '../config';
import {
  auditEvents,
  billingAccounts,
  emailOutbox,
  jobs,
  memberships,
  organizations,
  siteDomains,
  sitePublications,
  sites,
  users,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import type { DnsLookup } from '../domains/dns';
import { AppError } from '../errors';
import { inLanguage, localizeError } from '../i18n-errors';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite, type ServeDeps } from '../publish/serve';
import { getStorage } from '../storage';
import type { OrgContext } from './context';
import {
  addDomain,
  moveDomain,
  removeDomain,
  setPrimaryDomain,
  tlsAllowed,
  updateSubdomain,
  verifyDomain,
  type DnsInstructions,
} from './domains';
import { requireOperator } from './extension-review';
import {
  approveFactSync,
  revertFactSync,
  reviewFactAndSync,
  updateFactSyncSettings,
} from './fact-sync';
import { createFact, updateFact } from './facts';
import {
  getPublication,
  listPublications,
  requestPublish,
  restorePublication,
} from './publications';
import { createPublishHandler, type PublishHandlerOptions } from './publish-build';
import {
  createShare,
  findShare,
  requestShareCode,
  revokeShare,
  shareViewer,
  verifyShareCode,
} from './shares';
import { applyEdit, createSite, getDraft, listSiteCards, updateSite } from './sites';
import { disableAccount, resumeSite, stopSite, type StoppedBy } from './suspension';

const { db, close } = testDb();
afterAll(close);

const BASE = 'sites.localhost';
const FORM = 'sec_form000001';
const REASON = '他社になりすましたログイン画面があるため';
const REFUSED = { status: 409, code: 'site_suspended' };
const rid = () => `req_${randomUUID()}`;
const code = () => randomUUID().slice(0, 8);

const deps = (over: Partial<ServeDeps> = {}): ServeDeps => ({
  db,
  storage: getStorage(),
  cacheMs: 0,
  sitesBaseDomain: BASE,
  httpsOnly: false,
  now: Date.now,
  ...over,
});
const ask = (host: string, path = '/', init: RequestInit = {}, d = deps()) =>
  serveSite(new Request(`http://${host}${path}`, init), host, path.split('?')[0]!, d);

let operator: ReturnType<typeof requireOperator>;
const commandLine: StoppedBy = { db, user: null };
beforeAll(async () => {
  const { user } = await createOwner(db, { orgName: 'Operator' });
  await runAdminCommand(db, ['operator', 'grant', user.email]);
  const [row] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, user.id)));
  operator = requireOperator(db, row!);
});
beforeEach(resetServeCacheForTests);

async function runPublish(ctx: OrgContext, opts: PublishHandlerOptions = {}) {
  await db
    .update(jobs)
    .set({ runAt: new Date() })
    .where(
      and(eq(jobs.orgId, ctx.orgId), eq(jobs.type, 'site.publish'), eq(jobs.status, 'queued')),
    );
  return new JobWorker({
    db,
    handlers: [createPublishHandler(opts)],
    leaseMs: 5000,
    orgIds: [ctx.orgId],
  }).runOnce();
}

const siteRow = async (siteId: string) =>
  (await withSystem(db, (tx) => tx.select().from(sites).where(eq(sites.id, siteId))))[0]!;

/** A published site with an earlier publication, a domain of its own, a shared draft and a fact that stands in its text */
async function arrange() {
  const { ctx, user, org } = await createOwner(db, { orgName: 'Kiln' });
  const { site } = await createSite(ctx, { name: 'Kiln', document: editFixtureDoc() });
  const siteId = site.id;
  const head = async () => (await getDraft(ctx, siteId)).revision.id;
  const publish = async () => {
    const { publication } = await requestPublish(ctx, siteId, {
      requestId: rid(),
      revisionId: await head(),
    });
    await runPublish(ctx);
    return publication.id;
  };
  const first = await publish();
  const edit = (name: string) => async () =>
    applyEdit(ctx, siteId, {
      baseRevisionId: await head(),
      ops: [{ op: 'update_meta', changes: { name } }],
    });
  await edit('Kiln Studio')();
  const live = await publish();
  const hostname = `www.${code()}.example.com`;
  const [domain] = await withSystem(db, (tx) =>
    tx
      .insert(siteDomains)
      .values({
        orgId: org.id,
        siteId,
        hostname,
        status: 'active',
        isPrimary: true,
        verificationToken: 'token',
        verifiedAt: new Date(),
        certStatus: 'issued',
      })
      .returning(),
  );
  const email = `client@${code()}.example.com`;
  const share = await createShare(ctx, siteId, { label: 'Client', emails: [email] });
  const { site: other } = await createSite(ctx, { name: 'Shop' });
  const [row] = await withSystem(db, (tx) =>
    tx.select().from(sitePublications).where(eq(sitePublications.id, live)),
  );
  return {
    ctx,
    user,
    org,
    siteId,
    otherId: other.id,
    head,
    edit,
    first,
    live,
    domainId: domain!.id,
    hosts: [`${site.subdomain}.${BASE}`, hostname],
    file: Object.keys(row!.manifest!.files)[0]!,
    share,
    token: new URL(share.url).pathname.split('/').pop()!,
    email,
  };
}
type Arranged = Awaited<ReturnType<typeof arrange>>;

/** Whatever a visitor can ask of a site, at each of its addresses */
async function visit({ hosts, file }: Pick<Arranged, 'hosts' | 'file'>, d = deps()) {
  const post = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } };
  const asked: [string, RequestInit?][] = [
    ['/'],
    ['/', { method: 'HEAD' }],
    ['/no-such-page'],
    ['/robots.txt'],
    ['/sitemap.xml'],
    ['/favicon.ico'],
    [`/_m/${file}`],
    [`/_m/f/${FORM}`, post],
    [`/_m/f/${FORM}/done`],
    ['/_m/d/some-token'],
    ['/_m/e', post],
    ['/_m/m.js'],
  ];
  const seen: [string, number, string | null][] = [];
  for (const host of hosts)
    for (const [path, init] of asked) {
      const res = await ask(host, path, init, d);
      seen.push([
        `${init?.method ?? 'GET'} ${host}${path}`,
        res.status,
        res.headers.get('cache-control'),
      ]);
    }
  return seen;
}

/** Nothing of the site is public: no answer other than "stopped", and no shared draft */
async function expectClosed(a: Arranged) {
  const seen = await visit({
    ...a,
    hosts: [...a.hosts, `${(await siteRow(a.siteId)).subdomain}.${BASE}`],
  });
  expect(seen.filter(([, status, kept]) => status !== 410 || kept !== 'no-store')).toEqual([]);
  expect(await findShare(db, a.token)).toBeNull();
}

const dns = (value: string): DnsLookup => ({
  txt: async () => [value],
  cname: async () => [],
  a: async () => [],
  aaaa: async () => [],
});

type Way = [what: string, how: (a: Arranged) => Promise<unknown>];

/** These would put something of the site before the public */
const REFUSALS: Way[] = [
  [
    'publish the draft',
    async (a) =>
      requestPublish(a.ctx, a.siteId, { requestId: rid(), revisionId: await a.head() }).then(() =>
        runPublish(a.ctx),
      ),
  ],
  [
    'go back to an earlier publication',
    (a) => restorePublication(a.ctx, a.siteId, { requestId: rid(), publicationId: a.first }),
  ],
  [
    'share the draft',
    (a) => createShare(a.ctx, a.siteId, { label: 'Press', emails: ['press@example.com'] }),
  ],
  ['give its address away', (a) => updateSubdomain(a.ctx, a.siteId, { subdomain: `k-${code()}` })],
];

/** Work that goes on, and opens nothing */
const GOES_ON: Way[] = [
  ['edit', (a) => a.edit('Kiln Garden')()],
  [
    'archive it and take it out of the archive',
    async (a) => {
      await updateSite(a.ctx, a.siteId, { archived: true });
      await updateSite(a.ctx, a.siteId, { archived: false });
    },
  ],
  [
    'add and verify another domain',
    async (a) => {
      const { domain } = await addDomain(a.ctx, a.siteId, {
        hostname: `shop.${code()}.example.com`,
      });
      await verifyDomain(a.ctx, a.siteId, domain.id, dns(domain.dns.txt.value));
      a.hosts.push(domain.hostname);
    },
  ],
  [
    'choose another main address',
    (a) => setPrimaryDomain(a.ctx, a.siteId, a.domainId, { primary: false }),
  ],
  [
    'change a fact that is published on its own, and take it back',
    async (a) => {
      const fact = await createFact(a.ctx, a.siteId, {
        key: 'product.r1.power',
        category: 'offering',
        label: 'Power',
        value: '18W',
      });
      await updateFactSyncSettings(a.ctx, a.siteId, { autoKeys: ['product.r1.power'] });
      const { sync } = await reviewFactAndSync(a.ctx, a.siteId, fact.id, { status: 'verified' });
      expect(sync).toMatchObject({ status: 'applied', error: { code: 'site_suspended' } });
      for (const locale of ['ja', 'en', 'ko'] as const)
        expect(inLanguage(locale, sync!).error!.message).toContain(REASON);
      await runPublish(a.ctx);
      await updateFactSyncSettings(a.ctx, a.siteId, { autoKeys: [] });
      await updateFact(a.ctx, a.siteId, fact.id, { value: '20W' });
      const next = await reviewFactAndSync(a.ctx, a.siteId, fact.id, { status: 'verified' });
      const approved = await approveFactSync(a.ctx, a.siteId, next.sync!.id, {
        publish: true,
        includeDraftChanges: true,
      });
      expect(approved.error?.code).toBe('site_suspended');
      await runPublish(a.ctx);
      await revertFactSync(a.ctx, a.siteId, next.sync!.id);
    },
  ],
  ['end the shared draft', (a) => revokeShare(a.ctx, a.siteId, a.share.id)],
];

describe('a site that the operator has stopped', () => {
  it('is closed at all its addresses, and opens again as it was', async () => {
    const a = await arrange();
    const before = await visit(a);
    expect(before.filter(([, status]) => status === 200).length).toBeGreaterThan(5);
    expect((await visit(a)).map(([, status]) => status)).not.toContain(410);

    const stopped = await stopSite(operator, a.siteId, REASON);
    expect(stopped).toMatchObject({ site: { id: a.siteId, name: 'Kiln Studio' }, changed: true });
    await expectClosed(a);
    // The page says so under HTTPS too, and the certificate of the domain is still renewed
    for (const host of a.hosts) {
      expect(await tlsAllowed(db, host)).toBe(true);
      expect((await ask(host, '/_m/health')).status).toBe(200);
    }

    await resumeSite(operator, a.siteId);
    expect(await visit(a)).toEqual(before);
    expect(await findShare(db, a.token)).toMatchObject({ siteId: a.siteId });
    expect((await siteRow(a.siteId)).publishedPublicationId).toBe(a.live);
  });

  it('tells visitors only that it is not available, in their language', async () => {
    const a = await arrange();
    await stopSite(operator, a.siteId, REASON);
    const read = async (lang: string) =>
      (await ask(a.hosts[1]!, '/', { headers: { 'accept-language': lang } })).text();
    expect(await read('ja')).toContain('このサイトは現在ご覧いただけません');
    expect(await read('en')).toContain('This site is not available');
    expect(await read('ko')).toContain('현재 이 사이트를 볼 수 없습니다');
    for (const lang of ['ja', 'en', 'ko']) {
      const page = await read(lang);
      expect(page).not.toContain(REASON);
      expect(page).not.toContain('ありがとう');
      expect(page).toContain('<meta name="robots" content="noindex">');
    }
  });

  it('is closed as soon as the web server asks again', async () => {
    const a = await arrange();
    let now = Date.now();
    const remembering = deps({ cacheMs: 3000, now: () => now });
    expect((await ask(a.hosts[1]!, '/', {}, remembering)).status).toBe(200);
    await stopSite(operator, a.siteId, REASON);
    now += 3000;
    expect((await ask(a.hosts[1]!, '/', {}, remembering)).status).toBe(410);
  });

  it('does not come back while the database is away, however long ago a web server saw it', async () => {
    const a = await arrange();
    const { hosts } = await arrange();
    const down = () => Promise.reject(new Error('db down'));
    const db = { execute: down, transaction: down } as unknown as ServeDeps['db'];
    let now = Date.now();
    const clock = () => now;
    const during = async (host: string) =>
      (await ask(host, '/', {}, deps({ db, now: clock }))).status;

    expect((await ask(a.hosts[1]!, '/', {}, deps({ now: clock }))).status).toBe(200);
    expect(await during(a.hosts[1]!)).toBe(200);
    await stopSite(operator, a.siteId, REASON);
    // Nobody visits it any more, only another site
    now += 60_000;
    expect((await ask(hosts[1]!, '/', {}, deps({ now: clock }))).status).toBe(200);
    expect(await during(a.hosts[1]!)).toBe(410);
    expect(await during(hosts[1]!)).toBe(200);

    await resumeSite(operator, a.siteId);
    now += 1000;
    expect((await ask(a.hosts[1]!, '/', {}, deps({ now: clock }))).status).toBe(200);
    expect(await during(a.hosts[1]!)).toBe(200);
  });

  describe('cannot be opened by the customer', () => {
    let a: Arranged;
    beforeEach(async () => {
      a = await arrange();
      await stopSite(operator, a.siteId, REASON);
    });

    it.each(REFUSALS)('who tries to %s', async (_what, how) => {
      const err = await how(a).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toMatchObject(REFUSED);
      const { code, message, details } = err as AppError;
      for (const said of [
        message,
        localizeError('en', code, message, details),
        localizeError('ko', code, message, details),
      ])
        expect(said).toContain(REASON);
      await expectClosed(a);
      expect((await siteRow(a.siteId)).publishedPublicationId).toBe(a.live);
    });

    it.each(GOES_ON)('who may %s', async (_what, how) => {
      await how(a);
      await expectClosed(a);
      // Not after the stop has been lifted either: visitors see what was online before
      await resumeSite(operator, a.siteId);
      expect((await siteRow(a.siteId)).publishedPublicationId).toBe(a.live);
    });

    it('who may take the domain away', async () => {
      await removeDomain(a.ctx, a.siteId, a.domainId);
      const [subdomain, hostname] = a.hosts as [string, string];
      expect((await ask(subdomain)).status).toBe(410);
      expect((await ask(hostname)).status).toBe(404);
    });
  });

  describe('keeps its domain', () => {
    const refused = { status: 409, code: 'domain_suspended' };
    const verify = (a: Arranged, siteId: string, d: { id: string; dns: DnsInstructions }) =>
      verifyDomain(a.ctx, siteId, d.id, dns(d.dns.txt.value));

    it('so that the reported address does not come back with the next site', async () => {
      const a = await arrange();
      const hostname = a.hosts[1]!;
      // Typed in for the other site before the stop. Verified, it would take the domain over
      const { domain: waiting } = await addDomain(a.ctx, a.otherId, { hostname });
      await stopSite(operator, a.siteId, REASON);

      const moved = moveDomain(a.ctx, a.siteId, a.domainId, { siteId: a.otherId });
      await expect(moved).rejects.toMatchObject(refused);
      await expect(verify(a, a.otherId, waiting)).rejects.toMatchObject(refused);
      await expectClosed(a);

      await removeDomain(a.ctx, a.siteId, a.domainId);
      await expect(verify(a, a.otherId, waiting)).rejects.toMatchObject(refused);
      await removeDomain(a.ctx, a.otherId, waiting.id);
      const again = addDomain(a.ctx, a.otherId, { hostname });
      await expect(again).rejects.toMatchObject(refused);
      await expect(again).rejects.toThrow(`「Kiln Studio」のものです（理由：${REASON}）`);
      expect((await ask(hostname)).status).toBe(404);

      // The stopped site itself may have it back
      const { domain } = await addDomain(a.ctx, a.siteId, { hostname });
      await verify(a, a.siteId, domain);
      await expectClosed(a);

      await resumeSite(operator, a.siteId);
      await moveDomain(a.ctx, a.siteId, domain.id, { siteId: a.otherId });
    });

    it('and gets none from another site, whose address would close with it', async () => {
      const a = await arrange();
      const hostname = a.hosts[1]!;
      await stopSite(operator, a.otherId, REASON);
      const move = () => moveDomain(a.ctx, a.siteId, a.domainId, { siteId: a.otherId });
      await expect(move()).rejects.toMatchObject({ status: 409, code: 'domain_target_suspended' });
      await expect(move()).rejects.toThrow('「Shop」');
      expect((await ask(hostname)).status).toBe(200);
      await resumeSite(operator, a.otherId);
      await move();
    });

    it('but not one that it had given away before, or that somebody else shows to be theirs', async () => {
      const a = await arrange();
      const hostname = a.hosts[1]!;
      await removeDomain(a.ctx, a.siteId, a.domainId);
      const { domain: typed } = await addDomain(a.ctx, a.siteId, { hostname: `x${hostname}` });
      await stopSite(operator, a.siteId, REASON);
      for (const free of [hostname, typed.hostname]) {
        const { domain } = await addDomain(a.ctx, a.otherId, { hostname: free });
        expect((await verify(a, a.otherId, domain)).verified).toBe(true);
      }
      const b = await arrange();
      await stopSite(operator, b.siteId, REASON);
      const { domain } = await addDomain(a.ctx, a.otherId, { hostname: b.hosts[1] });
      expect((await verify(a, a.otherId, domain)).verified).toBe(true);
    });
  });

  it('is not shown as public to its people', async () => {
    const a = await arrange();
    const seen = async () => ({
      card: (await listSiteCards(a.ctx)).find((c) => c.site.id === a.siteId)!.status,
      live: (await listPublications(a.ctx, a.siteId)).publications
        .filter((p) => p.live)
        .map((p) => p.id),
      last: (await getPublication(a.ctx, a.siteId, a.live)).live,
    });
    expect(await seen()).toEqual({ card: 'published', live: [a.live], last: true });
    await stopSite(operator, a.siteId, REASON);
    expect(await seen()).toEqual({ card: 'suspended', live: [], last: false });
    await resumeSite(operator, a.siteId);
    expect(await seen()).toEqual({ card: 'published', live: [a.live], last: true });
  });

  it('does not let anybody in who had opened the shared draft before', async () => {
    const a = await arrange();
    await requestShareCode(db, a.token, { email: a.email });
    const [mail] = await db
      .select()
      .from(emailOutbox)
      .where(and(eq(emailOutbox.toAddress, a.email), eq(emailOutbox.kind, 'share_code')));
    const { cookie } = await verifyShareCode(db, a.token, {
      email: a.email,
      code: /\b\d{6}\b/.exec(mail!.bodyText)![0],
    });
    await stopSite(operator, a.siteId, REASON);
    expect(await findShare(db, a.token)).toBeNull();
    await expect(requestShareCode(db, a.token, { email: a.email })).rejects.toMatchObject({
      status: 404,
    });
    await resumeSite(operator, a.siteId);
    const share = (await findShare(db, a.token))!;
    expect(await shareViewer(db, share, cookie.value, null)).toMatchObject({ email: a.email });
  });

  describe('while a publication is being made', () => {
    it('drops what waits, and says why in the history', async () => {
      const a = await arrange();
      await a.edit('Kiln Garden')();
      const { publication } = await requestPublish(a.ctx, a.siteId, {
        requestId: rid(),
        revisionId: await a.head(),
      });
      await stopSite(operator, a.siteId, REASON);
      expect(await runPublish(a.ctx)).toBe(false);
      const { publications } = await listPublications(a.ctx, a.siteId);
      expect(publications[0]).toMatchObject({
        id: publication.id,
        status: 'failed',
        live: false,
        error: { code: 'site_suspended', retryable: false },
      });
      await expectClosed(a);
    });

    it.each([
      ['the operator stops the site', (a: Arranged) => stopSite(operator, a.siteId, REASON)],
      [
        // The stop alone keeps it back, also if the publication itself was left as it is
        'the site is marked as stopped',
        (a: Arranged) =>
          withSystem(db, (tx) =>
            tx
              .update(sites)
              .set({ suspendedAt: new Date(), suspendedReason: REASON })
              .where(eq(sites.id, a.siteId)),
          ),
      ],
    ])('does not switch it on when %s in the middle', async (_what, stop) => {
      const a = await arrange();
      await a.edit('Kiln Garden')();
      await requestPublish(a.ctx, a.siteId, { requestId: rid(), revisionId: await a.head() });
      let stops = 0;
      await runPublish(a.ctx, {
        afterPage: async (i) => {
          if (i !== 1) return;
          stops++;
          await stop(a);
        },
      });
      expect(stops).toBe(1);
      expect((await siteRow(a.siteId)).publishedPublicationId).toBe(a.live);
      const { publications } = await listPublications(a.ctx, a.siteId);
      expect(publications[0]).toMatchObject({
        status: 'failed',
        error: { code: 'site_suspended' },
      });
      await expectClosed(a);
      await resumeSite(operator, a.siteId);
      expect(await runPublish(a.ctx)).toBe(false);
      expect((await siteRow(a.siteId)).publishedPublicationId).toBe(a.live);
    });
  });

  it('can be stopped in the archive, and stays stopped when it comes back', async () => {
    const a = await arrange();
    await updateSite(a.ctx, a.siteId, { archived: true });
    await stopSite(operator, `https://${a.hosts[0]}`, REASON);
    await updateSite(a.ctx, a.siteId, { archived: false });
    await expectClosed(a);
  });
});

describe('stopping a site', () => {
  const mailsTo = (email: string) =>
    db
      .select()
      .from(emailOutbox)
      .where(
        and(
          eq(emailOutbox.toAddress, email),
          inArray(emailOutbox.kind, ['site.stopped', 'site.resumed']),
        ),
      )
      .orderBy(asc(emailOutbox.createdAt));

  it('finds the site by any address that somebody may report', async () => {
    const a = await arrange();
    const [subdomain, hostname] = a.hosts as [string, string];
    const addresses = [
      subdomain,
      hostname,
      `https://${hostname}/products/lamp?ref=mail&x=1#top`,
      `HTTP://${subdomain.toUpperCase()}:3000/`,
      ` ${hostname}. `,
      `hxxps://${hostname.replaceAll('.', '[.]')}/login`,
      a.siteId,
    ];
    for (const address of addresses) {
      const { site, org } = await stopSite(commandLine, address, REASON);
      expect(site, address).toMatchObject({ id: a.siteId, address: `http://${hostname}:3000/` });
      expect(org.slug).toBe(a.org.slug);
    }
    const japanese = `店${code()}.example.com`;
    const { domain } = await addDomain(a.ctx, a.siteId, { hostname: japanese });
    // Typed in, but not shown to be theirs: it says nothing about whose site it is
    await expect(stopSite(commandLine, japanese, REASON)).rejects.toMatchObject({ status: 404 });
    await verifyDomain(a.ctx, a.siteId, domain.id, dns(domain.dns.txt.value));
    expect((await stopSite(commandLine, `https://${japanese}/`, REASON)).site.id).toBe(a.siteId);

    for (const unknown of ['', 'https://', 'kiln', 'nobody.example.com', BASE, `x.y.${BASE}`])
      await expect(stopSite(commandLine, unknown, REASON), unknown).rejects.toMatchObject({
        status: 404,
      });
  });

  it('finds the site by the address of a shared draft, and repeats that address nowhere', async () => {
    const a = await arrange();
    const link = a.share.url;
    const shared = [
      link,
      `  ${link}/products?x=1#top `,
      `<${link}>`,
      link.replace('http', 'hxxp').replace('localhost', 'app[.]example'),
      link.replace('/share/', '/en/share/'),
    ];
    for (const address of shared)
      expect((await stopSite(commandLine, address, REASON)).site.id, address).toBe(a.siteId);
    // It is no good any more to those who had it, but a report may come late
    await resumeSite(operator, link);
    await revokeShare(a.ctx, a.siteId, a.share.id);
    expect((await stopSite(commandLine, link, REASON)).site.id).toBe(a.siteId);

    const unknown = link.replace(a.token, a.token.split('').reverse().join(''));
    const { message } = await runAdminCommand(db, ['site', 'stop', unknown, REASON]);
    expect(message).toContain('/share/…」のサイトが見つかりません');
    expect(message).not.toContain(unknown.split('/').at(-1));
    const written = await db.execute(
      sql`select count(*)::int as n from audit_events where data::text like ${`%${a.token}%`}`,
    );
    expect(written.rows).toEqual([{ n: 0 }]);
  });

  it('needs a reason', async () => {
    const a = await arrange();
    for (const reason of ['', '  \n', undefined, 'x'.repeat(1001)])
      await expect(stopSite(operator, a.siteId, reason)).rejects.toMatchObject({
        name: 'ZodError',
      });
    expect((await siteRow(a.siteId)).suspendedAt).toBeNull();
  });

  it('tells the owners why and what they can do, each in their language', async () => {
    const a = await arrange();
    const [korean, editor] = await Promise.all([createOwner(db), createOwner(db)]);
    await withSystem(db, async (tx) => {
      await tx.insert(memberships).values([
        { orgId: a.org.id, userId: korean.user.id, role: 'owner' },
        { orgId: a.org.id, userId: editor.user.id, role: 'editor' },
      ]);
      await tx.update(users).set({ uiLocale: 'ko' }).where(eq(users.id, korean.user.id));
      await tx.update(users).set({ uiLocale: 'en' }).where(eq(users.id, a.user.id));
    });

    await stopSite(operator, a.siteId, REASON);
    const [english] = await mailsTo(a.user.email);
    expect(english!.subject).toBe('[Kiln] We have taken “Kiln Studio” offline');
    const support = `/app/${a.org.slug}/support`;
    for (const said of [REASON, `http://${a.hosts[1]}:3000/`, support])
      expect(english!.bodyText).toContain(said);
    expect((await mailsTo(korean.user.email))[0]!.subject).toContain('사이트 공개를 중지했습니다');
    expect(await mailsTo(editor.user.email)).toEqual([]);

    // The same again changes nothing. Another reason replaces the first one, without opening the site in between
    const { suspendedAt } = await siteRow(a.siteId);
    expect(await stopSite(operator, a.siteId, ` ${REASON} `)).toMatchObject({ changed: false });
    expect(await mailsTo(a.user.email)).toHaveLength(1);
    expect(await stopSite(operator, a.siteId, 'Another')).toMatchObject({ changed: true });
    expect(await siteRow(a.siteId)).toMatchObject({ suspendedAt, suspendedReason: 'Another' });
    expect((await mailsTo(a.user.email))[1]!.bodyText).toContain('Another');

    expect(await resumeSite(operator, a.siteId)).toMatchObject({ changed: true });
    const back = (await mailsTo(a.user.email))[2]!;
    expect(back.subject).toBe('[Kiln] “Kiln Studio” is back online');
    expect(back.bodyText).toContain(`the same content as before.\nhttp://${a.hosts[1]}:3000/`);
    expect(await resumeSite(operator, a.siteId)).toMatchObject({ changed: false });
    expect(await mailsTo(a.user.email)).toHaveLength(3);
  });

  it('does not say that a site is public again when it is not, but what to do next', async () => {
    const a = await arrange();
    const next = async (siteId: string) => {
      await stopSite(operator, siteId, REASON);
      await resumeSite(operator, siteId);
      const { kind, bodyText } = (await mailsTo(a.user.email)).at(-1)!;
      expect(kind).toBe('site.resumed');
      expect(bodyText).not.toContain('また表示されます');
      return bodyText;
    };
    const never = await next(a.otherId);
    expect(never).toContain('いま公開していません');
    expect(never).toContain(`/app/${a.org.slug}\n`);
    await updateSite(a.ctx, a.siteId, { archived: true });
    const archived = await next(a.siteId);
    expect(archived).toContain('アーカイブ中');
    expect(archived).toContain(`/app/${a.org.slug}/sites/${a.siteId}/publish\n`);

    // Comes before the archive: whoever restores the site then still sees nothing
    await withSystem(db, (tx) =>
      tx
        .update(organizations)
        .set({ deletionScheduledFor: new Date(Date.now() + 86_400_000) })
        .where(eq(organizations.id, a.org.id)),
    );
    const deletion = await next(a.siteId);
    expect(deletion).toContain('組織の削除');
    expect(deletion).toContain(`/app/${a.org.slug}/settings\n`);
  });

  it('names the contract when that keeps the site offline', async () => {
    const a = await arrange();
    Object.assign(process.env, {
      BILLING_DRIVER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_unused',
      STRIPE_WEBHOOK_SECRET: 'whsec_unused',
      STRIPE_PRICE_PERSONAL_MONTHLY: 'price_p',
      STRIPE_PRICE_TEAM_MONTHLY: 'price_t',
    });
    resetConfigForTests();
    try {
      await withSystem(db, (tx) =>
        tx.insert(billingAccounts).values({
          orgId: a.org.id,
          plan: 'personal',
          subscriptionStatus: 'canceled',
          endedAt: new Date(Date.now() - 86_400_000),
          purgeAfter: new Date(Date.now() + 86_400_000),
        }),
      );
      await stopSite(operator, a.siteId, REASON);
      await resumeSite(operator, a.siteId);
      const { bodyText } = (await mailsTo(a.user.email)).at(-1)!;
      expect(bodyText).toContain('契約が終了している');
      expect(bodyText).toContain(`/app/${a.org.slug}/billing\n`);
    } finally {
      for (const key of [
        'BILLING_DRIVER',
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_PRICE_PERSONAL_MONTHLY',
        'STRIPE_PRICE_TEAM_MONTHLY',
      ])
        delete process.env[key];
      resetConfigForTests();
    }
  });

  it('sends nobody whose account is stopped to a page behind the login', async () => {
    const a = await arrange();
    await disableAccount(operator, a.user.email, REASON);
    await stopSite(operator, a.siteId, REASON);
    await resumeSite(operator, a.siteId);
    await updateSite(a.ctx, a.siteId, { archived: true });
    await stopSite(operator, a.siteId, REASON);
    await resumeSite(operator, a.siteId);
    const [stop, online, , offline] = await mailsTo(a.user.email);
    expect(stop!.bodyText).toContain('http://localhost:3000/ja/legal\n');
    expect(stop!.bodyText).toContain(REASON);
    expect(online!.bodyText).toContain(`http://${a.hosts[1]}:3000/\n`);
    expect(offline!.bodyText).toContain('いま公開していません');
    for (const { bodyText } of [stop!, online!, offline!])
      expect(bodyText).not.toMatch(/\/app\/|編集|書き出し|次の画面/);
  });

  it('stands in the history of the organization, with the reason and who did it', async () => {
    const a = await arrange();
    await stopSite(operator, a.siteId, REASON);
    await resumeSite(commandLine, a.hosts[0]!);
    const events = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.orgId, a.org.id),
            inArray(auditEvents.action, ['site.suspend', 'site.resume']),
          ),
        )
        .orderBy(asc(auditEvents.createdAt)),
    );
    expect(events).toMatchObject([
      {
        action: 'site.suspend',
        actorUserId: operator.user.id,
        targetId: a.siteId,
        data: { via: 'ops', reason: REASON },
      },
      {
        action: 'site.resume',
        actorUserId: null,
        targetId: a.siteId,
        data: { via: 'admin-cli', reason: REASON },
      },
    ]);
  });
});
