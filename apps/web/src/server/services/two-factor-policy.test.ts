import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { UI_LOCALES } from '@/i18n/locales';
import { messagesFor } from '@/i18n/messages';
import { testDb } from '../../../test/db';
import { createOwner, lastEmailTo, tokenFrom } from '../../../test/factories';
import { actor, appCode, enableTwoFactor } from '../../../test/two-factor';
import { runAdminCommand } from '../admin';
import { resetConfigForTests } from '../config';
import { auditEvents, organizations, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { AUDIT_ACTION_LABELS } from './audit-log';
import { openOrg, resolveOrgContext } from './context';
import { requireOperator } from './extension-review';
import { acceptInvitation, inviteMember } from './members';
import { createSession, getSessionUser } from './sessions';
import { disableTwoFactor } from './two-factor';
import { membersWithoutTwoFactor, setTwoFactorPolicy } from './two-factor-policy';

const { db, close } = testDb();
afterAll(close);

async function addMember(o: Awaited<ReturnType<typeof createOwner>>, role: string) {
  const member = await createOwner(db);
  await inviteMember(o.ctx, { email: member.user.email, role });
  const mail = await lastEmailTo(db, member.user.email);
  await acceptInvitation(db, member.user.id, tokenFrom(mail!.bodyText));
  return member.user;
}
const audits = (orgId: string) =>
  withSystem(db, (tx) =>
    tx
      .select({ action: auditEvents.action, data: auditEvents.data })
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, orgId), sql`${auditEvents.action} like 'org.two_factor%'`))
      .orderBy(asc(auditEvents.createdAt)),
  );

describe('two-factor login demanded by an organization', () => {
  it('is decided by owners who have it themselves', async () => {
    const o = await createOwner(db);
    const admin = await addMember(o, 'admin');
    const adminCtx = await openOrg(db, admin.id, o.org.id, 'org.view');
    const demand = { required: true, graceDays: 7 };
    await expect(setTwoFactorPolicy(adminCtx, demand)).rejects.toMatchObject({ status: 403 });
    await expect(membersWithoutTwoFactor(adminCtx)).rejects.toMatchObject({ status: 403 });
    await expect(openOrg(db, admin.id, o.org.id, 'org.security')).rejects.toMatchObject({
      status: 403,
    });
    await expect(setTwoFactorPolicy(o.ctx, demand)).rejects.toMatchObject({
      code: 'two_factor_owner_first',
    });
    await enableTwoFactor(db, o.user);
    for (const bad of [
      { required: true },
      { required: true, graceDays: 31 },
      { required: true, graceDays: -1 },
      { required: true, graceDays: 0.5 },
      {},
    ])
      await expect(setTwoFactorPolicy(o.ctx, bad)).rejects.toMatchObject({ name: 'ZodError' });
    const { requiredFrom } = await setTwoFactorPolicy(o.ctx, demand);
    expect(Math.round((requiredFrom!.getTime() - Date.now()) / 86_400_000)).toBe(7);
    expect(await audits(o.org.id)).toEqual([
      { action: 'org.two_factor.require', data: { from: requiredFrom!.toISOString() } },
    ]);
  });

  it('is named in the audit log in the language of the screen', () => {
    for (const locale of UI_LOCALES) {
      const names: Record<string, string> = messagesFor(locale).org.audit.actions;
      for (const [action, ja] of Object.entries(AUDIT_ACTION_LABELS)) {
        if (!action.startsWith('org.')) continue;
        const name = names[action.replace(/\./g, '_')];
        if (locale === 'ja') expect(name, action).toBe(ja);
        else expect(name ?? ja, `${locale} ${action}`).not.toBe(ja);
      }
    }
  });

  it('keeps members out after the grace period until they have set it up', async () => {
    const o = await createOwner(db);
    await enableTwoFactor(db, o.user);
    const member = await addMember(o, 'editor');
    const open = () => openOrg(db, member.id, o.org.id, 'site.edit');

    await setTwoFactorPolicy(o.ctx, { required: true, graceDays: 1 });
    expect((await membersWithoutTwoFactor(o.ctx)).map((m) => m.userId)).toEqual([member.id]);
    await open(); // still in the grace period
    await setTwoFactorPolicy(o.ctx, { required: true, graceDays: 0 });
    await expect(open()).rejects.toMatchObject({ status: 403, code: 'two_factor_required' });
    await openOrg(db, o.user.id, o.org.id, 'org.manage'); // the owner has it
    // What the member started before still finishes: background jobs do not ask
    expect(await resolveOrgContext(db, member.id, o.org.id, 'site.edit')).toMatchObject({
      twoFactorMissing: true,
    });
    // Other organizations of the member are not affected, and strangers learn nothing
    const stranger = await createOwner(db);
    await openOrg(db, stranger.user.id, stranger.org.id, 'org.view');
    await expect(openOrg(db, stranger.user.id, o.org.id, 'org.view')).rejects.toMatchObject({
      status: 404,
    });

    const { sessionId } = await enableTwoFactor(db, member);
    await open();
    expect(await membersWithoutTwoFactor(o.ctx)).toEqual([]);
    // Turning it off is allowed (how else to change the phone), but then the way in is closed again
    await disableTwoFactor(db, actor(member), sessionId, await appCode(db, member.id));
    await expect(open()).rejects.toMatchObject({ code: 'two_factor_required' });
  });

  it('can always be given up again', async () => {
    const o = await createOwner(db);
    const { sessionId } = await enableTwoFactor(db, o.user);
    await setTwoFactorPolicy(o.ctx, { required: false }); // nothing to do, nothing recorded
    await setTwoFactorPolicy(o.ctx, { required: true, graceDays: 30 });
    await disableTwoFactor(db, actor(o.user), sessionId, await appCode(db, o.user.id));
    expect(await setTwoFactorPolicy(o.ctx, { required: false })).toEqual({ requiredFrom: null });
    const [org] = await withSystem(db, (tx) =>
      tx.select().from(organizations).where(eq(organizations.id, o.org.id)),
    );
    expect(org!.requireTwoFactorFrom).toBeNull();
    expect((await audits(o.org.id)).map((a) => a.action)).toEqual([
      'org.two_factor.require',
      'org.two_factor.optional',
    ]);
  });
});

describe('two-factor login for operators', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    resetConfigForTests();
  });
  const demand = (v: string | undefined) => {
    if (v === undefined) delete process.env.OPS_REQUIRE_TWO_FACTOR;
    else process.env.OPS_REQUIRE_TWO_FACTOR = v;
    resetConfigForTests();
  };

  it('is needed for every operator action when the setting is on', async () => {
    const { user } = await createOwner(db);
    demand('true');
    const before = await createSession(db, user.id);
    const r = await runAdminCommand(db, ['operator', 'grant', user.email]);
    expect(r.message).toContain('2段階認証');
    // A login from before the user became an operator is not an operator's login
    expect(await getSessionUser(db, before.token)).toBeNull();

    const { token } = await createSession(db, user.id);
    const plain = (await getSessionUser(db, token))!.user;
    expect(() => requireOperator(db, plain)).toThrow(
      expect.objectContaining({ status: 403, code: 'two_factor_required' }),
    );
    // Read from the table, the user carries no proof of the second factor
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(() => requireOperator(db, row!)).toThrow(
      expect.objectContaining({ code: 'two_factor_required' }),
    );
    // The first operator can set it up with nothing but the own login
    const { session } = await enableTwoFactor(db, user);
    const now = (await getSessionUser(db, session.token))!.user;
    expect(requireOperator(db, now).user.id).toBe(user.id);
    expect((await runAdminCommand(db, ['operator', 'list'])).message).toMatch(
      new RegExp(`${user.email}\\t.*\\t2段階認証：有効`),
    );
  });

  it('never makes an operator of somebody who is none', async () => {
    const { user } = await createOwner(db);
    demand('true');
    const { session } = await enableTwoFactor(db, user);
    const now = (await getSessionUser(db, session.token))!.user;
    expect(() => requireOperator(db, now)).toThrow(expect.objectContaining({ code: 'forbidden' }));
    expect(() => requireOperator(db, null)).toThrow(expect.objectContaining({ code: 'forbidden' }));
  });

  it('is not needed when the setting is off', async () => {
    const { user } = await createOwner(db);
    demand('false');
    const before = await createSession(db, user.id);
    await runAdminCommand(db, ['operator', 'grant', user.email]);
    const now = (await getSessionUser(db, before.token))!.user;
    expect(requireOperator(db, now).user.id).toBe(user.id);
  });
});
