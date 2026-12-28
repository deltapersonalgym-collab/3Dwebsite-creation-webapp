/** The operator stops the account of a person (terms of use, 「利用の停止」) */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { appCode, enableTwoFactor } from '../../../test/two-factor';
import { runAdminCommand } from '../admin';
import { editFixtureDoc } from '../ai/fixtures';
import {
  auditEvents,
  emailOutbox,
  jobs,
  loginChallenges,
  memberships,
  sessions,
  users,
  type User,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { requestPasswordReset, resetPassword, signUp } from './accounts';
import { resolveOrgContext } from './context';
import { requireOperator } from './extension-review';
import { finishLogin, logIn } from './login';
import { listPublications, requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { getSessionUser } from './sessions';
import { createSite, getDraft } from './sites';
import { disableAccount, enableAccount, type StoppedBy } from './suspension';

const { db, close } = testDb();
afterAll(close);

const REASON = '他社になりすましたサイトを繰り返し公開したため';
const commandLine: StoppedBy = { db, user: null };
let operator: ReturnType<typeof requireOperator>;
beforeAll(async () => {
  const { user } = await createOwner(db, { orgName: 'Operator' });
  await runAdminCommand(db, ['operator', 'grant', user.email]);
  operator = requireOperator(db, await account(user.id));
});

const account = async (id: string): Promise<User> =>
  (await db.select().from(users).where(eq(users.id, id)))[0]!;
const attempt = (email: string, password = PASSWORD) =>
  logIn(db, { email, password, address: '198.51.100.7', device: undefined, userAgent: 'vitest' });
const sessionOf = async (email: string) => {
  const step = await attempt(email);
  if (!('session' in step)) throw new Error('second step asked');
  return step.session.token;
};
const answer = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { status: number; code: string; message: string }) => [e.status, e.code, e.message],
  );

describe('an account that the operator has stopped', () => {
  it('is logged out everywhere, and cannot log in until the stop is lifted', async () => {
    const { user } = await createOwner(db);
    const tokens = [await sessionOf(user.email), await sessionOf(user.email)];
    const wrong = await answer(attempt(user.email, 'not-the-password'));

    expect(await disableAccount(operator, user.email, REASON)).toEqual({
      user: { id: user.id, email: user.email, name: user.displayName },
      changed: true,
    });
    for (const token of tokens) expect(await getSessionUser(db, token)).toBeNull();
    expect(await db.$count(sessions, eq(sessions.userId, user.id))).toBe(0);
    // A stranger who tries learns nothing: the same answer as for a wrong password
    expect(await answer(attempt(user.email))).toEqual(wrong);

    expect(await enableAccount(operator, user.id)).toMatchObject({ changed: true });
    // The old logins stay closed: somebody else may have had one
    for (const token of tokens) expect(await getSessionUser(db, token)).toBeNull();
    expect((await getSessionUser(db, await sessionOf(user.email)))?.user.id).toBe(user.id);
    expect(await account(user.id)).toMatchObject({ disabledAt: null, disabledReason: null });
  });

  it('cannot finish a login that it had begun', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, await account(user.id));
    const step = await attempt(user.email);
    if (!('challenge' in step)) throw new Error('no second step');
    const web = { userAgent: 'vitest', locale: 'ja' as const };
    const finish = async () =>
      answer(finishLogin(db, step.challenge.token, await appCode(db, user.id), web));

    await disableAccount(operator, user.email, REASON);
    expect(await db.$count(loginChallenges, eq(loginChallenges.userId, user.id))).toBe(0);
    expect(await finish()).toEqual([401, 'login_expired', expect.any(String)]);
    await enableAccount(operator, user.email);
    expect(await finish()).toEqual([401, 'login_expired', expect.any(String)]);
  });

  it('gets no login that was being checked when the stop came', async () => {
    const { user } = await createOwner(db);
    const { login } = await withSystem(db, async (tx) => {
      // The stop, not yet committed: the login still finds an open account and accepts the password
      await tx.update(users).set({ disabledAt: new Date() }).where(eq(users.id, user.id));
      const login = answer(attempt(user.email));
      const waiting = async () =>
        Number(
          (
            await db.execute<{ n: string }>(
              sql`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
            )
          ).rows[0]!.n,
        );
      await expect.poll(waiting, { timeout: 10_000 }).toBeGreaterThan(0);
      return { login };
    });
    expect(await login).toEqual([401, 'invalid_credentials', expect.any(String)]);
    expect(await db.$count(sessions, eq(sessions.userId, user.id))).toBe(0);
  }, 20_000);

  it('gets no new password, neither with a link from before nor with a new one', async () => {
    const { user } = await createOwner(db);
    await requestPasswordReset(db, user.email);
    const link = await lastEmailTo(db, user.email);
    expect(link!.kind).toBe('password_reset');
    await disableAccount(operator, user.email, REASON);
    const reset = resetPassword(db, tokenFrom(link!.bodyText), 'another-long-password');
    await expect(reset).rejects.toMatchObject({ status: 400 });
    await requestPasswordReset(db, user.email);
    expect((await lastEmailTo(db, user.email))!.kind).toBe('account.disabled');
    await enableAccount(operator, user.email);
    expect(await sessionOf(user.email)).toBeTruthy();
  });

  it('starts nothing any more: what waits in its name does not go online', async () => {
    const { user, ctx, org } = await createOwner(db);
    const { site } = await createSite(ctx, { name: 'Kiln', document: editFixtureDoc() });
    const revisionId = (await getDraft(ctx, site.id)).revision.id;
    await requestPublish(ctx, site.id, { requestId: `req_${randomUUID()}`, revisionId });
    await disableAccount(operator, user.email, REASON);
    await expect(resolveOrgContext(db, user.id, org.id, 'org.view')).rejects.toMatchObject({
      status: 404,
    });
    await db.update(jobs).set({ runAt: new Date() }).where(eq(jobs.orgId, org.id));
    const worker = new JobWorker({
      db,
      handlers: [createPublishHandler()],
      leaseMs: 5000,
      orgIds: [org.id],
    });
    expect(await worker.runOnce()).toBe(true);
    expect((await listPublications(ctx, site.id)).publications).toMatchObject([
      { status: 'failed', live: false, error: { code: 'publish_forbidden' } },
    ]);
  });

  it('is told why and how to answer, in its language, without a page behind the login', async () => {
    const { user } = await createOwner(db);
    await db.update(users).set({ uiLocale: 'en' }).where(eq(users.id, user.id));
    await disableAccount(operator, user.email, `  ${REASON}\n`);
    const stop = (await lastEmailTo(db, user.email))!;
    expect(stop).toMatchObject({
      kind: 'account.disabled',
      subject: 'Your voxigon account was stopped',
    });
    expect(stop.bodyText).toContain(`Reason:\n${REASON}\n`);
    expect(stop.bodyText).toContain('http://localhost:3000/en/legal\n');
    expect(stop.bodyText).not.toContain('/app/');

    // The same again changes nothing, and another reason is told
    const { disabledAt } = await account(user.id);
    const mails = () =>
      db.$count(
        emailOutbox,
        and(eq(emailOutbox.toAddress, user.email), like(emailOutbox.kind, 'account.%')),
      );
    expect(await disableAccount(operator, user.email, REASON)).toMatchObject({ changed: false });
    expect(await mails()).toBe(1);
    expect(await disableAccount(operator, user.email, 'Another')).toMatchObject({ changed: true });
    expect(await account(user.id)).toMatchObject({ disabledAt, disabledReason: 'Another' });
    expect((await lastEmailTo(db, user.email))!.bodyText).toContain('Another');

    await enableAccount(operator, user.email);
    const back = (await lastEmailTo(db, user.email))!;
    expect(back).toMatchObject({
      kind: 'account.enabled',
      subject: 'You can use your voxigon account again',
    });
    expect(back.bodyText).toContain('http://localhost:3000/login\n');
    expect(await enableAccount(operator, user.email)).toMatchObject({ changed: false });
    expect(await mails()).toBe(3);
  });

  it('leaves the organization to the others, and its sites online', async () => {
    const { ctx, org } = await createOwner(db);
    const colleague = await createOwner(db);
    await withSystem(db, (tx) =>
      tx.insert(memberships).values({ orgId: org.id, userId: colleague.user.id, role: 'admin' }),
    );
    await disableAccount(operator, ctx.userId, REASON);
    const theirs = await resolveOrgContext(db, colleague.user.id, org.id, 'site.create');
    expect((await createSite(theirs, { name: 'Shop' })).site.suspendedAt).toBeNull();
  });
});

describe('stopping an account', () => {
  it('needs an account and a reason', async () => {
    const { user } = await createOwner(db);
    for (const reason of ['', ' ', undefined, 'x'.repeat(1001)])
      await expect(disableAccount(operator, user.email, reason)).rejects.toMatchObject({
        name: 'ZodError',
      });
    expect((await account(user.id)).disabledAt).toBeNull();
    for (const which of ['', uniqueEmail(), randomUUID(), 'kiln'])
      for (const act of [
        () => disableAccount(commandLine, which, REASON),
        () => enableAccount(commandLine, which),
      ])
        await expect(act(), which).rejects.toMatchObject({ status: 404 });
    expect(
      await disableAccount(commandLine, ` ${user.email.toUpperCase()} `, REASON),
    ).toMatchObject({ user: { id: user.id }, changed: true });
  });

  it('is refused for operators, also for oneself', async () => {
    const { user } = await createOwner(db);
    await runAdminCommand(db, ['operator', 'grant', user.email]);
    for (const id of [user.id, operator.user.id]) {
      const stop = disableAccount(operator, id, REASON);
      await expect(stop).rejects.toMatchObject({ status: 409, code: 'account_is_operator' });
      await expect(stop).rejects.toThrow('operator revoke');
      expect((await account(id)).disabledAt).toBeNull();
    }
  });

  it('keeps the address: nobody can sign up with it again', async () => {
    const { user } = await createOwner(db);
    await disableAccount(operator, user.email, REASON);
    const again = signUp(db, {
      email: user.email,
      password: PASSWORD,
      displayName: 'Again',
      orgName: 'Again',
    });
    await expect(again).rejects.toMatchObject({ status: 409 });
  });

  it('stands in the history of the platform, with the reason and who did it', async () => {
    const { user } = await createOwner(db);
    await disableAccount(operator, user.email, REASON);
    await enableAccount(commandLine, user.email);
    const events = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            isNull(auditEvents.orgId),
            eq(auditEvents.targetId, user.id),
            like(auditEvents.action, 'account.%'),
          ),
        )
        .orderBy(asc(auditEvents.createdAt)),
    );
    expect(events).toMatchObject([
      {
        action: 'account.disable',
        actorUserId: operator.user.id,
        data: { via: 'ops', reason: REASON },
      },
      {
        action: 'account.enable',
        actorUserId: null,
        data: { via: 'admin-cli', reason: REASON },
      },
    ]);
  });
});
