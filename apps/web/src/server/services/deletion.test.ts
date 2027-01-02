/**
 * Deleting an organization or its content while somebody changes something that speaks against it. Either the change
 * comes first and nothing is lost, or the deletion comes first and the change finds no organization.
 */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startBilling, type BillingFixture } from '../../../test/billing-fixture';
import { deleteFilesOf } from '../../../test/deleted-files';
import { createOwner, lastEmailTo, PASSWORD, PNG_1x1, uniqueEmail } from '../../../test/factories';
import { eventually, inAnotherTransaction } from '../../../test/parallel';
import {
  assets,
  billingAccounts,
  emailOutbox,
  extensionInstallations,
  extensions,
  extensionVersions,
  jobs,
  memberships,
  organizations,
  siteDomains,
  sites,
  users,
  type Job,
  type MemberRole,
} from '../db/schema';
import { allowAuditPurge, withSystem, type Tx } from '../db/tenant';
import { errorResponse } from '../http';
import type { JobHandler } from '../jobs/worker';
import { getStorage } from '../storage';
import { signUp } from './accounts';
import { replaceAsset, uploadAsset } from './assets';
import { startCheckout } from './billing';
import { installExtension } from './extensions';
import { createPurgeHandler, withdrawAccount } from './lifecycle';
import { acceptInvitation, inviteMember } from './members';
import { cancelOrgDeletion, createOrgDeleteHandler, requestOrgDeletion } from './org-data';
import { createSite } from './sites';
import { disableAccount } from './suspension';

let billing: BillingFixture;
beforeAll(async () => {
  billing = await startBilling();
});
afterAll(() => billing.stop());

const DAY = 86_400_000;

type Owner = Awaited<ReturnType<typeof ownerWithContent>>;

/** Somebody with an organization that has a site and a file */
async function ownerWithContent(orgName = 'Atelier') {
  const owner = await createOwner(billing.db, { orgName });
  const { site } = await createSite(owner.ctx, { name: 'Home' });
  const { version } = await uploadAsset(
    owner.ctx,
    { bytes: PNG_1x1, filename: 'a.png' },
    { rights: 'owned' },
  );
  await withSystem(billing.db, (tx) =>
    tx.insert(siteDomains).values(
      (['active', 'verified', 'pending'] as const).map((status) => ({
        orgId: owner.org.id,
        siteId: site.id,
        hostname: `${status}.${owner.org.id}.example.com`,
        verificationToken: 'token',
        status,
      })),
    ),
  );
  return { ...owner, siteId: site.id, assetId: version.assetId, file: version.storageKey };
}

const INTACT = { orgs: 1, sites: 1, assets: 1, file: true, certificatesGo: [] };
/** Nobody has asked for a certificate before the name was proved */
const GONE = {
  orgs: 0,
  sites: 0,
  assets: 0,
  file: false,
  certificatesGo: ['active', 'verified'],
};

/** What there is of an organization, after the files that may go are gone */
async function whatIsLeft(o: Owner) {
  await deleteFilesOf(billing.db, o.org.id);
  const rows = await withSystem(billing.db, async (tx) => ({
    orgs: await tx.$count(organizations, eq(organizations.id, o.org.id)),
    sites: await tx.$count(sites, eq(sites.orgId, o.org.id)),
    assets: await tx.$count(assets, eq(assets.orgId, o.org.id)),
  }));
  const removals = await billing.db
    .select({ orgId: jobs.orgId, hostname: sql<string>`${jobs.payload}->>'hostname'` })
    .from(jobs)
    .where(
      and(
        eq(jobs.type, 'domain.certificate_remove'),
        sql`${jobs.payload}->>'hostname' like ${`%.${o.org.id}.example.com`}`,
      ),
    );
  // They would go with the organization
  expect(removals.filter((r) => r.orgId)).toEqual([]);
  return {
    ...rows,
    file: (await getStorage().head(o.file)) !== null,
    certificatesGo: removals.map((r) => r.hostname.split('.')[0]).sort(),
  };
}

const isMember = (o: Owner) =>
  withSystem(billing.db, async (tx) => (await tx.$count(users, eq(users.id, o.user.id))) === 1);

function run(handler: JobHandler, payload: Record<string, unknown>) {
  const job = { id: '00000000-0000-4000-8000-000000000000', payload, attempts: 1, maxAttempts: 5 };
  return handler.run({
    db: billing.db,
    job: job as unknown as Job,
    signal: new AbortController().signal,
  });
}

/** The deletion was asked for a week ago. @returns the job, to be run */
async function deletionIsDue(o: Owner) {
  await requestOrgDeletion(o.ctx, { password: PASSWORD, confirmName: o.org.name });
  const past = new Date(Date.now() - 1000);
  await withSystem(billing.db, (tx) =>
    tx
      .update(organizations)
      .set({ deletionScheduledFor: past })
      .where(eq(organizations.id, o.org.id)),
  );
  return () => run(createOrgDeleteHandler(), { orgId: o.org.id, scheduledFor: past.toISOString() });
}

/** The contract ended a month ago. @returns the job that deletes the content */
async function purgeIsDue(o: Owner) {
  await setAccount(o, {
    plan: 'personal',
    subscriptionStatus: 'canceled',
    endedAt: new Date(Date.now() - 31 * DAY),
    purgeAfter: new Date(Date.now() - 1000),
  });
  return () => run(createPurgeHandler(), { orgId: o.org.id });
}

const setAccount = (o: Owner, values: Partial<typeof billingAccounts.$inferInsert>) =>
  withSystem(billing.db, (tx) =>
    tx
      .insert(billingAccounts)
      .values({ orgId: o.org.id, ...values })
      .onConflictDoUpdate({ target: billingAccounts.orgId, set: values }),
  );

const withdraw = (o: Owner) => withdrawAccount(billing.db, o.user, { password: PASSWORD });

async function somebodyElse(name = 'Kim') {
  const email = uniqueEmail('else');
  const { user } = await signUp(billing.db, {
    email,
    password: PASSWORD,
    displayName: name,
    orgName: name,
  });
  return user;
}

const join = (tx: Tx, o: Owner, userId: string, role: MemberRole) =>
  tx.insert(memberships).values({ orgId: o.org.id, userId, role });

/** An extension of an organization, in the catalogue */
async function listExtension(o: Owner) {
  const slug = `acme.x${o.org.id.slice(0, 8)}`;
  return withSystem(billing.db, async (tx) => {
    const [ext] = await tx
      .insert(extensions)
      .values({ slug, orgId: o.org.id, name: 'Calendar' })
      .returning();
    const [version] = await tx
      .insert(extensionVersions)
      .values({
        extensionId: ext!.id,
        orgId: o.org.id,
        version: '1.0.0',
        status: 'approved',
        manifest: {
          manifestVersion: 1,
          id: slug,
          name: 'Calendar',
          version: '1.0.0',
          description: 'Shows the days on which a shop is open',
          publisher: { name: 'Acme', url: 'https://acme.example' },
          engine: '^1.0.0',
          permissions: ['site.read'],
        },
      })
      .returning();
    return { extensionId: ext!.id, versionId: version!.id };
  });
}

const install = (tx: Tx, by: Owner, ext: { extensionId: string; versionId: string }) =>
  tx.insert(extensionInstallations).values({ orgId: by.org.id, siteId: by.siteId, ...ext });

const mailsOf = async (o: Owner) =>
  (
    await billing.db
      .select({ kind: emailOutbox.kind })
      .from(emailOutbox)
      .where(eq(emailOutbox.toAddress, o.user.email))
  ).map((m) => m.kind);

describe('the planned deletion of an organization', () => {
  it('does nothing when an owner cancels it in the moment it starts', async () => {
    const o = await ownerWithContent();
    const start = await deletionIsDue(o);
    const cancelling = await inAnotherTransaction(billing.db, (tx) =>
      tx
        .update(organizations)
        .set({ deletionScheduledFor: null })
        .where(eq(organizations.id, o.org.id)),
    );
    const job = start();
    await cancelling.blocksSomebody();
    await cancelling.commit();
    expect(await job).toEqual({ skipped: 'cancelled' });
    expect(await whatIsLeft(o)).toEqual(INTACT);
  });

  it('cannot be cancelled any more once it has begun', async () => {
    const o = await ownerWithContent();
    const start = await deletionIsDue(o);
    // Holds the job up in the middle
    const editing = await inAnotherTransaction(billing.db, (tx) =>
      tx.select().from(sites).where(eq(sites.id, o.siteId)).for('update'),
    );
    const job = start();
    await editing.blocksSomebody();
    const cancelled = cancelOrgDeletion(o.ctx).then(
      () => 'cancelled',
      (err: { status?: number }) => err.status,
    );
    await editing.commit();
    expect(await job).toMatchObject({ sites: 1, assets: 1 });
    expect(await cancelled).toBe(404);
    expect(await whatIsLeft(o)).toEqual(GONE);
  });

  it('stops when another organization installs an extension of it, and tells the owner', async () => {
    const [o, customer] = [await ownerWithContent(), await ownerWithContent('Customer')];
    const ext = await listExtension(o);
    const start = await deletionIsDue(o);
    const installing = await inAnotherTransaction(billing.db, (tx) => install(tx, customer, ext));
    const job = start();
    await installing.blocksSomebody();
    await installing.commit();
    expect(await job).toEqual({ blocked: 'extensions_in_use' });
    expect(await whatIsLeft(o)).toEqual(INTACT);
    expect(await mailsOf(o)).toContain('org.deletion.blocked');
  });
});

describe('the announcement of a deletion', () => {
  it('gives an owner whose account is stopped a way that is open to them', async () => {
    const o = await ownerWithContent();
    const other = await somebodyElse();
    await withSystem(billing.db, (tx) => join(tx, o, other.id, 'owner'));
    await disableAccount({ db: billing.db, user: null }, other.email, 'Phishing');
    await requestOrgDeletion(o.ctx, { password: PASSWORD, confirmName: o.org.name });
    const stopped = (await lastEmailTo(billing.db, other.email))!;
    expect(stopped.kind).toBe('org.deletion.requested');
    expect(stopped.bodyText).toMatch(/知らせてください。\nhttp:\/\/[^/\s]+\/ja\/legal\n/);
    expect(stopped.bodyText).not.toMatch(/\/app\/|設定の画面/);
    const usual = (await lastEmailTo(billing.db, o.user.email))!;
    expect(usual.bodyText).toContain(`/app/${o.org.slug}/settings\n`);
    expect(usual.bodyText).not.toContain('/legal');
  });
});

describe('closing an account', () => {
  it('loses nothing when somebody joins the organization in the meantime', async () => {
    for (const [role, code] of [
      ['editor', 'withdraw_blocked'],
      ['owner', 'withdraw_changed'],
    ] as const) {
      const o = await ownerWithContent();
      const other = await somebodyElse();
      const joining = await inAnotherTransaction(billing.db, (tx) => join(tx, o, other.id, role));
      const closing = withdraw(o).catch((err: unknown) => err);
      await joining.blocksSomebody();
      await joining.commit();
      expect(await closing).toMatchObject({ status: 409, code });
      expect(await whatIsLeft(o)).toEqual(INTACT);
      expect(await isMember(o)).toBe(true);
    }
  });

  it('loses nothing when a contract starts in the meantime', async () => {
    const o = await ownerWithContent();
    await setAccount(o, { plan: 'free' });
    const paying = await inAnotherTransaction(billing.db, (tx) =>
      tx
        .update(billingAccounts)
        .set({ plan: 'personal', subscriptionStatus: 'active' })
        .where(eq(billingAccounts.orgId, o.org.id)),
    );
    const closing = withdraw(o).catch((err: unknown) => err);
    await paying.blocksSomebody();
    await paying.commit();
    expect(await closing).toMatchObject({
      status: 409,
      code: 'withdraw_blocked',
      details: { blockers: [{ code: 'subscription_active' }] },
    });
    expect(await whatIsLeft(o)).toEqual(INTACT);
  });

  it('loses nothing when another organization installs one of its extensions', async () => {
    const [o, customer] = [await ownerWithContent(), await ownerWithContent('Customer')];
    const ext = await listExtension(o);
    const installing = await inAnotherTransaction(billing.db, (tx) => install(tx, customer, ext));
    const closing = withdraw(o).catch((err: unknown) => err);
    await installing.blocksSomebody();
    await installing.commit();
    expect(await closing).toMatchObject({
      code: 'withdraw_blocked',
      details: { blockers: [{ code: 'extensions_in_use' }] },
    });
    expect(await whatIsLeft(o)).toEqual(INTACT);
    expect(await whatIsLeft(customer)).toEqual(INTACT);
  });

  it('leaves an owner to an organization when both owners go at once', async () => {
    const o = await ownerWithContent('Shared');
    const second = await ownerWithContent('Second');
    const editor = await somebodyElse();
    await withSystem(billing.db, async (tx) => {
      await join(tx, o, second.user.id, 'owner');
      await join(tx, o, editor.id, 'editor');
    });
    const results = await Promise.allSettled([withdraw(o), withdraw(second)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const owners = await withSystem(billing.db, (tx) =>
      tx.$count(memberships, and(eq(memberships.orgId, o.org.id), eq(memberships.role, 'owner'))),
    );
    expect(owners).toBe(1);
  });

  it('waits for a file that is just being replaced, and takes the new one too', async () => {
    const o = await ownerWithContent();
    const storage = getStorage();
    const real = storage.put.bind(storage);
    let stored!: () => void;
    const uploading = new Promise<string>((started) => {
      vi.spyOn(storage, 'put').mockImplementation(async (key, ...file) => {
        started(key);
        await new Promise<void>((resolve) => (stored = resolve));
        return real(key, ...file);
      });
    });
    try {
      const replacing = replaceAsset(o.ctx, o.assetId, { bytes: PNG_1x1, filename: 'b.png' });
      const file = await uploading;
      const closing = withdraw(o);
      await eventually(async () => {
        const { rows } = await billing.db.execute(
          sql`select 1 from pg_stat_activity where wait_event_type = 'Lock'`,
        );
        return rows.length > 0;
      }, 'the deletion waits for the upload');
      stored();
      expect((await replacing).version.storageKey).toBe(file);
      await closing;
      expect(await whatIsLeft({ ...o, file })).toEqual(GONE);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('deletes everything otherwise', async () => {
    const o = await ownerWithContent();
    expect((await withdraw(o)).deletedOrgs).toMatchObject([{ id: o.org.id }]);
    expect(await whatIsLeft(o)).toEqual(GONE);
    expect(await isMember(o)).toBe(false);
  });
});

describe('the deletion after a contract', () => {
  it('does nothing when the owner comes back in the moment it starts', async () => {
    const o = await ownerWithContent();
    const start = await purgeIsDue(o);
    const paying = await inAnotherTransaction(billing.db, (tx) =>
      tx
        .update(billingAccounts)
        .set({ subscriptionStatus: 'active', endedAt: null, purgeAfter: null })
        .where(eq(billingAccounts.orgId, o.org.id)),
    );
    const job = start();
    await paying.blocksSomebody();
    await paying.commit();
    expect(await job).toEqual({ skipped: 'active' });
    expect(await whatIsLeft(o)).toEqual(INTACT);
  });

  it('takes the files, and leaves the organization', async () => {
    const o = await ownerWithContent();
    const start = await purgeIsDue(o);
    expect(await start()).toMatchObject({ sites: 1, assets: 1 });
    expect(await whatIsLeft(o)).toEqual({ ...GONE, orgs: 1 });
    expect(await start()).toEqual({ skipped: 'already_purged' });
  });

  it('is not followed by a new contract from the planned time on', async () => {
    const o = await ownerWithContent();
    await purgeIsDue(o);
    await expect(startCheckout(o.ctx, { plan: 'personal' })).rejects.toMatchObject({
      status: 409,
      code: 'contract_purged',
    });
  });
});

describe('a payment page that is still open', () => {
  const checkout = async (o: Owner) =>
    (await startCheckout(o.ctx, { plan: 'team' })).url.split('/').at(-1)!;

  it('is closed before the organization goes', async () => {
    const withdrawn = await ownerWithContent();
    const first = await checkout(withdrawn);
    await withdraw(withdrawn);

    const deleted = await ownerWithContent();
    const second = await checkout(deleted);
    await (
      await deletionIsDue(deleted)
    )();

    const purged = await ownerWithContent();
    const third = await checkout(purged);
    await (
      await purgeIsDue(purged)
    )();

    expect(await whatIsLeft(withdrawn)).toEqual(GONE);
    expect(await whatIsLeft(deleted)).toEqual(GONE);
    expect(await whatIsLeft(purged)).toEqual({ ...GONE, orgs: 1 });
    for (const id of [first, second, third])
      expect(await billing.fake.completeCheckout(id)).toMatchObject({ ok: false });
  });

  it('counts when somebody has paid there, even before the notification arrives', async () => {
    billing.fake.setHold(true);
    try {
      const withdrawn = await ownerWithContent();
      await billing.fake.completeCheckout(await checkout(withdrawn));
      await expect(withdraw(withdrawn)).rejects.toMatchObject({
        code: 'withdraw_blocked',
        details: { blockers: [{ code: 'subscription_active' }] },
      });

      const deleted = await ownerWithContent();
      await billing.fake.completeCheckout(await checkout(deleted));
      expect(await (await deletionIsDue(deleted))()).toEqual({ blocked: 'subscription_active' });

      const purged = await ownerWithContent();
      await billing.fake.completeCheckout(await checkout(purged));
      expect(await (await purgeIsDue(purged))()).toEqual({ skipped: 'active' });

      for (const o of [withdrawn, deleted, purged]) expect(await whatIsLeft(o)).toEqual(INTACT);
    } finally {
      billing.fake.setHold(false);
    }
  });

  it('is waited for while Stripe is still opening it', async () => {
    const o = await ownerWithContent();
    const page = billing.fake.pauseNextApiCall(/^POST \/v1\/checkout\/sessions$/);
    const paying = checkout(o);
    await page.asked;
    const closing = withdraw(o);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await whatIsLeft(o)).toEqual(INTACT);
    page.answer();
    const id = await paying;
    await closing;
    expect(await whatIsLeft(o)).toEqual(GONE);
    expect(await billing.fake.completeCheckout(id)).toMatchObject({ ok: false });
  });

  it('keeps everything while Stripe does not answer', async () => {
    const o = await ownerWithContent();
    await checkout(o);
    billing.fake.failNextApiCalls(10);
    try {
      await expect(withdraw(o)).rejects.toMatchObject({ code: 'billing_provider_error' });
    } finally {
      billing.fake.failNextApiCalls(0);
    }
    expect(await whatIsLeft(o)).toEqual(INTACT);
  });
});

describe('somebody who comes too late', () => {
  /** The organization is deleted in a transaction that is not committed yet */
  const deleting = (o: Owner) =>
    inAnotherTransaction(billing.db, async (tx) => {
      await allowAuditPurge(tx);
      await tx.delete(organizations).where(eq(organizations.id, o.org.id));
    });

  it('reads that the invitation cannot be used', async () => {
    const o = await ownerWithContent();
    const guest = await somebodyElse();
    // More members than Free allows
    await setAccount(o, { plan: 'team', subscriptionStatus: 'active' });
    const { token } = await inviteMember(o.ctx, { email: guest.email, role: 'editor' });
    const deletion = await deleting(o);
    const joining = acceptInvitation(billing.db, guest.id, token).catch((err: unknown) => err);
    await deletion.blocksSomebody();
    await deletion.commit();
    expect(await joining).toMatchObject({ status: 400, code: 'invitation_unusable' });
  });

  it('reads that there is no such extension', async () => {
    const [o, customer] = [await ownerWithContent(), await ownerWithContent('Customer')];
    await setAccount(customer, { plan: 'team', subscriptionStatus: 'active' });
    const { extensionId } = await listExtension(o);
    const deletion = await deleting(o);
    const installing = installExtension(customer.ctx, customer.siteId, {
      extensionId,
      acceptedPermissions: ['site.read'],
    }).catch((err: unknown) => err);
    await deletion.blocksSomebody();
    await deletion.commit();
    expect(await installing).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('starts no contract', async () => {
    const o = await ownerWithContent();
    const deletion = await deleting(o);
    const paying = startCheckout(o.ctx, { plan: 'personal' }).catch((err: unknown) => err);
    await deletion.blocksSomebody();
    await deletion.commit();
    expect(await paying).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('reads the same wherever something is added', async () => {
    const o = await ownerWithContent();
    const deletion = await deleting(o);
    const file = { bytes: PNG_1x1, filename: 'late.png' };
    const uploading = uploadAsset(o.ctx, file, {}).catch((err: unknown) => err);
    await deletion.blocksSomebody();
    await deletion.commit();
    const res = errorResponse(await uploading, 'en');
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: 'not_found', message: 'Not found.' } });
  });
});
