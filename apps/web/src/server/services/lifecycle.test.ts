import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { deleteFilesOf } from '../../../test/deleted-files';
import { createOwner, lastEmailTo, PASSWORD, PNG_1x1, uniqueEmail } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { UI_LOCALES } from '@/i18n/locales';
import { resetConfigForTests } from '../config';
import {
  assets,
  assetVersions,
  auditEvents,
  billingAccounts,
  emailOutbox,
  memberships,
  organizations,
  sites,
  users,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import type { Job } from '../db/schema';
import type { BillingMailFacts, BillingMailKind } from '../mail/billing';
import { getStorage } from '../storage';
import { authenticate, signUp } from './accounts';
import { uploadAsset } from './assets';
import { billingNoticeHandler, notifyOwners } from './billing';
import { createPurgeHandler, planWithdrawal, withdrawAccount } from './lifecycle';
import { acceptInvitation, inviteMember } from './members';
import { createSite } from './sites';
import { disableAccount } from './suspension';

const { db, close } = testDb();

beforeAll(() => {
  // 契約の状態（契約の終了・有料の契約）を判定させるため、決済サービスを使う設定にする（API は呼ばない）
  Object.assign(process.env, {
    BILLING_DRIVER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_unused',
    STRIPE_WEBHOOK_SECRET: 'whsec_unused',
    STRIPE_PRICE_PERSONAL_MONTHLY: 'price_s',
    STRIPE_PRICE_TEAM_MONTHLY: 'price_b',
  });
  resetConfigForTests();
});
afterAll(async () => {
  for (const k of [
    'BILLING_DRIVER',
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'STRIPE_PRICE_PERSONAL_MONTHLY',
    'STRIPE_PRICE_TEAM_MONTHLY',
  ])
    delete process.env[k];
  resetConfigForTests();
  await close();
});

async function setAccount(orgId: string, values: Partial<typeof billingAccounts.$inferInsert>) {
  await withSystem(db, async (tx) => {
    await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
    await tx.update(billingAccounts).set(values).where(eq(billingAccounts.orgId, orgId));
  });
}

const purge = (orgId: string) =>
  createPurgeHandler().run({
    db,
    job: { payload: { orgId } } as unknown as Job,
    signal: new AbortController().signal,
  }) as Promise<Record<string, unknown>>;

describe('契約の終了後のデータの削除', () => {
  it('保持期間を過ぎたら、サイト・素材とファイルを消し、組織・契約・履歴は残す。2回目は何もしない', async () => {
    const owner = await createOwner(db, { orgName: '削除の試験' });
    await createSite(owner.ctx, { name: '消えるサイト' });
    const up = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'a.png' },
      { rights: 'owned' },
    );
    const [ver] = await withSystem(db, (tx) =>
      tx.select().from(assetVersions).where(eq(assetVersions.assetId, up.asset.id)),
    );
    expect(await getStorage().head(ver!.storageKey)).not.toBeNull();

    // 保持期間の途中：消さない
    await setAccount(owner.org.id, {
      plan: 'personal',
      subscriptionStatus: 'canceled',
      endedAt: new Date(Date.now() - 10 * 86_400_000),
      purgeAfter: new Date(Date.now() + 20 * 86_400_000),
    });
    expect(await purge(owner.org.id)).toEqual({ skipped: 'not_yet' });

    await setAccount(owner.org.id, { purgeAfter: new Date(Date.now() - 1000) });
    const r = await purge(owner.org.id);
    expect(r).toMatchObject({ sites: 1, assets: 1 });
    await deleteFilesOf(db, owner.org.id);
    expect(await getStorage().head(ver!.storageKey)).toBeNull();
    const left = await withSystem(db, async (tx) => ({
      sites: await tx.select().from(sites).where(eq(sites.orgId, owner.org.id)),
      assets: await tx.select().from(assets).where(eq(assets.orgId, owner.org.id)),
      org: await tx.select().from(organizations).where(eq(organizations.id, owner.org.id)),
      account: await tx
        .select()
        .from(billingAccounts)
        .where(eq(billingAccounts.orgId, owner.org.id)),
      audit: await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.orgId, owner.org.id), eq(auditEvents.action, 'billing.purged'))),
      mail: await tx
        .select()
        .from(emailOutbox)
        .where(
          and(eq(emailOutbox.toAddress, owner.user.email), eq(emailOutbox.kind, 'billing.purged')),
        ),
    }));
    expect(left.sites).toHaveLength(0);
    expect(left.assets).toHaveLength(0);
    expect(left.org).toHaveLength(1);
    expect(left.account[0]!.purgedAt).not.toBeNull();
    expect(left.audit).toHaveLength(1);
    expect(left.mail).toHaveLength(1);
    expect(await purge(owner.org.id)).toEqual({ skipped: 'already_purged' });
  });

  it('is announced to owners whose account is stopped, with a way that is open to them', async () => {
    const owner = await createOwner(db, { orgName: '止めた人の組織' });
    const colleague = await createOwner(db);
    await withSystem(db, (tx) =>
      tx
        .insert(memberships)
        .values({ orgId: owner.org.id, userId: colleague.user.id, role: 'owner' }),
    );
    await createSite(owner.ctx, { name: '消えるサイト' });
    await disableAccount({ db, user: null }, owner.user.email, 'Phishing');
    await setAccount(owner.org.id, {
      plan: 'personal',
      subscriptionStatus: 'canceled',
      endedAt: new Date(Date.now() - 25 * 86_400_000),
      purgeAfter: new Date(Date.now() + 5 * 86_400_000),
    });
    const remind = billingNoticeHandler.run({
      db,
      job: { payload: { orgId: owner.org.id, kind: 'purge_reminder' } } as unknown as Job,
      signal: new AbortController().signal,
    });
    expect(await remind).toEqual({ notified: 'purge_reminder' });
    expect(await lastEmailTo(db, owner.user.email)).toMatchObject({
      kind: 'billing.purge_reminder',
      subject: '【止めた人の組織】データの削除まであと7日です',
      bodyText: expect.stringMatching(
        /連絡先へ知らせてください：http:\/\/localhost:3000\/ja\/legal\n$/,
      ),
    });
    // The others can log in, and get what they always got
    const usual = (await lastEmailTo(db, colleague.user.email))!;
    expect(usual.bodyText).toContain(`/app/${owner.org.slug}/billing`);
    expect(usual.bodyText).not.toContain('/legal');

    await setAccount(owner.org.id, { purgeAfter: new Date(Date.now() - 1000) });
    await purge(owner.org.id);
    expect(await lastEmailTo(db, owner.user.email)).toMatchObject({ kind: 'billing.purged' });
  });

  it('and the payments before it, but nothing that a stopped owner cannot change', async () => {
    const owner = await createOwner(db);
    await disableAccount({ db, user: null }, owner.user.email, 'Phishing');
    const day = new Date('2027-01-31T03:00:00Z');
    const mailsTo = () =>
      db
        .select()
        .from(emailOutbox)
        .where(
          and(eq(emailOutbox.toAddress, owner.user.email), like(emailOutbox.kind, 'billing.%')),
        );
    for (const uiLocale of UI_LOCALES) {
      await db.update(users).set({ uiLocale }).where(eq(users.id, owner.user.id));
      await db.delete(emailOutbox).where(eq(emailOutbox.toAddress, owner.user.email));
      await withSystem(db, async (tx) => {
        const tell = <K extends BillingMailKind>(kind: K, facts: BillingMailFacts<K>) =>
          notifyOwners(tx, owner.org.id, kind, () => facts);
        await tell('billing.payment_failed', { until: day });
        await tell('billing.restricted', {});
        // No plan on sale would fit. Without an account that does not matter
        const inquiry = `http://localhost:3000/${uiLocale}/enterprise`;
        await tell('billing.contract_ended', { purgeAfter: day, over: null, inquiry });
        await tell('billing.purge_reminder', { purgeAfter: day, inquiry });
        await tell('billing.purged', { days: 30, sites: 1, assets: 2, at: day });
        await tell('billing.subscribed', { plan: 'Team', restarted: false, renewsAt: day });
        await tell('billing.payment_recovered', { restarted: true, endsAt: null });
      });
      const mails = await mailsTo();
      expect(mails.map((m) => m.kind).sort()).toEqual([
        'billing.contract_ended',
        'billing.payment_failed',
        'billing.purge_reminder',
        'billing.purged',
        'billing.restricted',
      ]);
      for (const m of mails) {
        expect(m.bodyText, m.kind).toContain(`http://localhost:3000/${uiLocale}/legal\n`);
        expect(m.bodyText, m.kind).not.toMatch(/\/app\/|\/enterprise/);
        // Screens behind the login
        expect(m.bodyText, m.kind).not.toMatch(/「契約・請求」|Plan & billing|“요금제·결제”/);
      }
    }
  });

  it('期間内に再契約していれば削除しない', async () => {
    const owner = await createOwner(db, { orgName: '再契約の試験' });
    await createSite(owner.ctx, { name: '残るサイト' });
    await setAccount(owner.org.id, {
      plan: 'personal',
      subscriptionStatus: 'active',
      endedAt: null,
      purgeAfter: null,
    });
    expect(await purge(owner.org.id)).toEqual({ skipped: 'active' });
    const rows = await withSystem(db, (tx) =>
      tx.select().from(sites).where(eq(sites.orgId, owner.org.id)),
    );
    expect(rows).toHaveLength(1);
  });
});

describe('退会', () => {
  it('1人で使っている組織は組織ごと削除し、アカウントを消す。以後はログインできない', async () => {
    const owner = await createOwner(db, { orgName: '1人の組織' });
    await createSite(owner.ctx, { name: 'サイト' });
    const plan = await planWithdrawal(db, owner.user.id);
    expect(plan).toMatchObject({ deleteOrgs: [{ id: owner.org.id }], leaveOrgs: [], blockers: [] });
    await expect(
      withdrawAccount(db, owner.user, { password: 'wrong-password' }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'wrong_password',
    });
    const r = await withdrawAccount(db, owner.user, { password: PASSWORD });
    expect(r.deletedOrgs).toHaveLength(1);
    const after = await withSystem(db, async (tx) => ({
      user: await tx.select().from(users).where(eq(users.id, owner.user.id)),
      org: await tx.select().from(organizations).where(eq(organizations.id, owner.org.id)),
      audit: await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, owner.user.id), eq(auditEvents.action, 'account.withdrawn')),
        ),
      mail: await tx
        .select()
        .from(emailOutbox)
        .where(
          and(
            eq(emailOutbox.toAddress, owner.user.email),
            eq(emailOutbox.kind, 'account.withdrawn'),
          ),
        ),
    }));
    expect(after.user).toHaveLength(0);
    expect(after.org).toHaveLength(0);
    expect(after.audit).toHaveLength(1);
    expect(after.mail).toHaveLength(1);
    expect(await authenticate(db, owner.user.email, PASSWORD)).toBeNull();
  });

  it('ほかのメンバーがいる組織の唯一の所有者・有料の契約中は、先に引き継ぎ・解約を求める', async () => {
    const owner = await createOwner(db, { orgName: '共有の組織' });
    const email = uniqueEmail('member');
    const { token } = await inviteMember(owner.ctx, { email, role: 'editor' });
    const { user: member } = await signUp(db, {
      email,
      password: PASSWORD,
      displayName: '参加 花子',
      orgName: '参加者の組織',
    });
    await acceptInvitation(db, member.id, token);

    const plan = await planWithdrawal(db, owner.user.id);
    expect(plan.blockers.map((b) => b.code)).toEqual(['sole_owner']);
    await expect(withdrawAccount(db, owner.user, { password: PASSWORD })).rejects.toMatchObject({
      status: 409,
      code: 'withdraw_blocked',
    });

    // 編集者の退会は所属を外れるだけ（組織は残る）。自分だけの組織が有料の契約中なら止める
    const memberOrg = (await planWithdrawal(db, member.id)).deleteOrgs[0]!;
    await setAccount(memberOrg.id, { plan: 'personal', subscriptionStatus: 'active' });
    const mp = await planWithdrawal(db, member.id);
    expect(mp.leaveOrgs.map((o) => o.id)).toEqual([owner.org.id]);
    expect(mp.blockers.map((b) => b.code)).toEqual(['subscription_active']);

    await setAccount(memberOrg.id, {
      subscriptionStatus: 'canceled',
      endedAt: new Date(),
      purgeAfter: new Date(Date.now() + 86_400_000),
    });
    const r = await withdrawAccount(
      db,
      { ...member, passwordHash: (await userRow(member.id)).passwordHash },
      {
        password: PASSWORD,
      },
    );
    expect(r.leftOrgs.map((o) => o.id)).toEqual([owner.org.id]);
    const stillThere = await withSystem(db, (tx) =>
      tx.select().from(organizations).where(eq(organizations.id, owner.org.id)),
    );
    expect(stillThere).toHaveLength(1);
  });
});

async function userRow(id: string) {
  const [u] = await withSystem(db, (tx) => tx.select().from(users).where(eq(users.id, id)));
  return u!;
}
