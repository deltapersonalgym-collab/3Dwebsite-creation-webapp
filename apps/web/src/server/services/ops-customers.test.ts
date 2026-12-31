/** What the operator needs when a page has been reported: the organization behind it, its sites and its people */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, uniqueEmail } from '../../../test/factories';
import { runAdminCommand } from '../admin';
import { resetConfigForTests } from '../config';
import { billingAccounts, memberships, siteDomains, sites, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { signUp } from './accounts';
import type { OrgContext } from './context';
import { requireOperator } from './extension-review';
import { opsCustomerDetail, opsListCustomers } from './ops-customers';
import { createShare } from './shares';
import { createSite } from './sites';
import { disableAccount, stopSite } from './suspension';

const { db, close } = testDb();
afterAll(close);
afterEach(() => {
  vi.unstubAllEnvs();
  resetConfigForTests();
});

const REASON = '他社になりすましたログイン画面があるため';
const code = () => randomUUID().slice(0, 8);

let op: ReturnType<typeof requireOperator>;
beforeAll(async () => {
  const { user } = await createOwner(db, { orgName: 'Operator' });
  await runAdminCommand(db, ['operator', 'grant', user.email]);
  const [row] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, user.id)));
  op = requireOperator(db, row!);
});

const setSite = (siteId: string, values: Partial<typeof sites.$inferInsert>) =>
  withSystem(db, (tx) => tx.update(sites).set(values).where(eq(sites.id, siteId)));
const addDomainTo = (
  ctx: OrgContext,
  siteId: string,
  hostname: string,
  values: Partial<typeof siteDomains.$inferInsert> = {},
) =>
  withSystem(db, (tx) =>
    tx.insert(siteDomains).values({
      orgId: ctx.orgId,
      siteId,
      hostname,
      status: 'active',
      verificationToken: 'token',
      ...values,
    }),
  );

describe('the search for a customer', () => {
  const found = async (q: string) =>
    (await opsListCustomers(op, q)).customers.map((c) => c.id).sort();

  it('finds the organization by the address of a page, as somebody reported it', async () => {
    const { ctx, org } = await createOwner(db, { orgName: `Kiln ${code()}` });
    const { site } = await createSite(ctx, { name: 'Kiln' });
    const host = `${site.subdomain}.sites.localhost`;
    for (const q of [
      host,
      `https://${host}/`,
      `HTTP://${host.toUpperCase()}:3000/Shop/`,
      `  ${host}/products/cup?ref=mail#order `,
      `hxxps://${host.replace('.', '[.]')}/login`,
      // Addresses from an advertisement are longer than any name
      `https://${host}/?utm_source=${'x'.repeat(3000)}`,
    ])
      expect(await found(q), q.slice(0, 80)).toEqual([org.id]);
  });

  it('finds it by a domain of its own, once that is verified', async () => {
    const domain = `www.${code()}.example.com`;
    const { ctx, org } = await createOwner(db, { orgName: `Kiln ${code()}` });
    const { site } = await createSite(ctx, { name: 'Kiln' });
    // Somebody else has only typed it in
    const other = await createOwner(db, { orgName: `Copy ${code()}` });
    const { site: copy } = await createSite(other.ctx, { name: 'Copy' });
    await addDomainTo(other.ctx, copy.id, domain, { status: 'pending' });
    expect(await found(`https://${domain}/`)).toEqual([]);
    await addDomainTo(ctx, site.id, domain, { status: 'verified' });
    expect(await found(`https://${domain}/menu`)).toEqual([org.id]);
  });

  it('finds it by the address of a shared draft, and says which site an address belongs to', async () => {
    const { ctx, org } = await createOwner(db, { orgName: `Kiln ${code()}` });
    const { site } = await createSite(ctx, { name: 'Teahouse' });
    await createSite(ctx, { name: 'Other' });
    const { url } = await createShare(ctx, site.id, { label: 'Press', emails: [uniqueEmail()] });
    for (const q of [url, `${url}/menu`, `https://${site.subdomain}.sites.localhost/`]) {
      const { customers } = await opsListCustomers(op, q);
      expect(customers).toMatchObject([{ id: org.id, siteFound: 'Teahouse' }]);
    }
    const { customers } = await opsListCustomers(op, org.name);
    expect(customers).toMatchObject([{ id: org.id, siteFound: null }]);
  });

  it('finds every organization of a person by their mail address', async () => {
    const one = await createOwner(db, { orgName: `One ${code()}` });
    const two = await createOwner(db, { orgName: `Two ${code()}` });
    await withSystem(db, (tx) =>
      tx
        .insert(memberships)
        .values({ orgId: two.org.id, userId: one.user.id, role: 'editor' as const }),
    );
    expect(await found(` ${one.user.email.toUpperCase()} `)).toEqual(
      [one.org.id, two.org.id].sort(),
    );
    // Not by a part of it: that would list half of the customers for "@gmail.com"
    expect(await found(one.user.email.split('@')[1]!)).toEqual([]);
  });

  it('answers with nobody when nothing fits, and goes on finding names', async () => {
    const name = `Kiln ${code()}`;
    const { org } = await createOwner(db, { orgName: name });
    expect(await found(name)).toEqual([org.id]);
    expect(await found(org.slug)).toEqual([org.id]);
    for (const q of ['https://nobody.sites.localhost/', 'https://nobody.example/', 'nobody@x.jp'])
      expect(await found(q), q).toEqual([]);
  });
});

describe('the page of a customer', () => {
  it('lists the sites with every address, and says what visitors see of them', async () => {
    const { ctx, org } = await createOwner(db, { orgName: 'Kiln' });
    const make = async (name: string) => (await createSite(ctx, { name })).site;
    const online = await make('Online');
    const draft = await make('Draft');
    const archived = await make('Archived');
    const stopped = await make('Stopped');
    const publication = randomUUID();
    for (const s of [online, archived, stopped])
      await setSite(s.id, { publishedPublicationId: publication });
    await setSite(archived.id, { archivedAt: new Date() });
    await stopSite(op, stopped.id, REASON);
    const main = `www.${code()}.example.com`;
    const verified = `shop.${code()}.example.com`;
    await addDomainTo(ctx, online.id, verified, { status: 'verified' });
    await addDomainTo(ctx, online.id, main, { isPrimary: true });
    await addDomainTo(ctx, online.id, `old.${code()}.example.com`, { status: 'released' });
    await addDomainTo(ctx, online.id, `new.${code()}.example.com`, { status: 'pending' });

    const at = (s: { subdomain: string }) => `http://${s.subdomain}.sites.localhost:3000/`;
    const list = async () => (await opsCustomerDetail(op, org.id)).sites;
    expect(await list()).toEqual([
      {
        id: online.id,
        name: 'Online',
        // The one that visitors are sent to comes first
        addresses: [`http://${main}:3000/`, at(online), `http://${verified}:3000/`],
        online: true,
        archivedAt: null,
        stopped: null,
      },
      expect.objectContaining({ id: draft.id, addresses: [at(draft)], online: false }),
      expect.objectContaining({ id: archived.id, online: false, archivedAt: expect.any(Date) }),
      expect.objectContaining({
        id: stopped.id,
        online: false,
        stopped: { at: expect.any(Date), reason: REASON },
      }),
    ]);

    // No site is online any more once the contract has ended
    vi.stubEnv('BILLING_DRIVER', 'stripe');
    resetConfigForTests();
    await withSystem(db, (tx) =>
      tx.insert(billingAccounts).values({
        orgId: org.id,
        plan: 'team',
        subscriptionStatus: 'canceled',
        endedAt: new Date('2026-01-01T00:00:00Z'),
        purgeAfter: new Date('2036-01-01T00:00:00Z'),
      }),
    );
    expect((await list()).map((s) => s.online)).toEqual([false, false, false, false]);
  });

  it('lists the people with their role, and who has been stopped', async () => {
    const { org, user } = await createOwner(db, { orgName: 'Kiln' });
    const { user: editor } = await signUp(db, {
      email: uniqueEmail('editor'),
      password: 'correct-horse-battery-staple',
      displayName: 'Editor',
      orgName: 'Own',
    });
    await withSystem(db, (tx) =>
      tx.insert(memberships).values([
        { orgId: org.id, userId: editor.id, role: 'editor' as const },
        { orgId: org.id, userId: op.user.id, role: 'admin' as const },
      ]),
    );
    await disableAccount(op, editor.id, REASON);
    const { members } = await opsCustomerDetail(op, org.id);
    expect(members).toEqual([
      expect.objectContaining({
        id: user.id,
        email: user.email,
        role: '所有者',
        operator: false,
        stopped: null,
      }),
      expect.objectContaining({
        id: editor.id,
        role: '編集者',
        stopped: { at: expect.any(Date), reason: REASON },
      }),
      expect.objectContaining({ id: op.user.id, role: '管理者', operator: true }),
    ]);
    // Nothing of an account that this page has no use for
    expect(Object.keys(members[0]!).sort()).toEqual([
      'email',
      'id',
      'name',
      'operator',
      'role',
      'stopped',
    ]);
  });
});
