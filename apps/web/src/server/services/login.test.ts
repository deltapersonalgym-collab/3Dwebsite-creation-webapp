import { randomInt } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, lastEmailTo, PASSWORD, tokenFrom } from '../../../test/factories';
import { actor, appCode, enableTwoFactor } from '../../../test/two-factor';
import { sha256 } from '../auth/crypto';
import { knownDevice, rememberDevice } from '../auth/known-device';
import { auditEvents, authTokens, loginChallenges, sessions, users, type User } from '../db/schema';
import { withSystem } from '../db/tenant';
import { changePassword, confirmPassword, requestPasswordReset, resetPassword } from './accounts';
import { finishLogin, logIn, type LoginAttempt } from './login';
import { cleanUp } from './maintenance';
import { createSession, getSessionUser } from './sessions';

const { db, close } = testDb();
afterAll(close);

/** Another address for every attempt: somebody with many machines */
const anyAddress = () => `198.51.${randomInt(256)}.${randomInt(256)}`;
const attempt = (user: User, over: Partial<LoginAttempt> = {}) =>
  logIn(db, {
    email: user.email,
    password: PASSWORD,
    address: anyAddress(),
    device: undefined,
    userAgent: 'vitest',
    ...over,
  });
const wrong = { password: 'not-the-password' };
const web = { userAgent: 'vitest', locale: 'ja' as const };
const code = async (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string }) => e.code,
  );
const challengeOf = async (user: User) => {
  const step = await attempt(user);
  if (!('challenge' in step)) throw new Error('no second step');
  return step.challenge.token;
};

describe('login with the password alone', () => {
  it('gives a session', async () => {
    const { user } = await createOwner(db);
    const step = await attempt(user, { email: user.email.toUpperCase() });
    if (!('session' in step)) throw new Error('second step asked');
    expect((await getSessionUser(db, step.session.token))?.user.id).toBe(user.id);
  });

  it('answers the same for a wrong password and an unknown address', async () => {
    const { user } = await createOwner(db);
    const answer = (p: Promise<unknown>) =>
      p.catch((e: { status: number; code: string; message: string }) => [
        e.status,
        e.code,
        e.message,
      ]);
    const known = await answer(attempt(user, wrong));
    expect(known).toEqual([401, 'invalid_credentials', expect.any(String)]);
    expect(await answer(attempt(user, { email: 'nobody@example.test' }))).toEqual(known);
    expect(await answer(attempt(user, { email: 'not an address' }))).toEqual(known);
  });
});

describe('a password that is changed while it is being checked', () => {
  it('gives no login that would outlive the change', async () => {
    const { user } = await createOwner(db);
    const result = await withSystem(db, async (tx) => {
      // What a change of the password does, not yet committed: the login still finds the old one and accepts it
      await tx.update(users).set({ passwordHash: 'another' }).where(eq(users.id, user.id));
      await tx.delete(sessions).where(eq(sessions.userId, user.id));
      const login = code(attempt(user));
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
    expect(await result.login).toBe('invalid_credentials');
    expect(await db.$count(sessions, eq(sessions.userId, user.id))).toBe(0);
  }, 20_000);
});

describe('wrong passwords', () => {
  it('from one address are stopped after ten, without affecting other addresses', async () => {
    const { user } = await createOwner(db);
    const address = anyAddress();
    for (let i = 0; i < 10; i++)
      expect(await code(attempt(user, { ...wrong, address }))).toBe('invalid_credentials');
    expect(await code(attempt(user, { address }))).toBe('login_locked');
    expect(await code(attempt(user))).toBe('ok');
  });

  it('from many addresses are stopped too, but the owner still gets in from a known browser', async () => {
    const { user } = await createOwner(db);
    const device = rememberDevice(undefined, user.email);
    for (let i = 0; i < 50; i++) await attempt(user, wrong).catch(() => {});
    expect(await code(attempt(user))).toBe('login_locked');
    // The strangers cannot get in even with the right password; the owner can
    expect(await code(attempt(user, { device }))).toBe('ok');
    // That browser has its own limit, so a stolen cookie is no way to guess on
    for (let i = 0; i < 10; i++) await attempt(user, { ...wrong, device }).catch(() => {});
    expect(await code(attempt(user, { device }))).toBe('login_locked');
  }, 60_000);

  it('do not add up with right ones', async () => {
    const { user } = await createOwner(db);
    const address = anyAddress();
    for (let i = 0; i < 12; i++) expect(await code(attempt(user, { address }))).toBe('ok');
  }, 20_000);

  it('and right ones together are limited for all known browsers of an account', async () => {
    const { user } = await createOwner(db);
    const newBrowser = () => ({ device: rememberDevice(undefined, user.email) });
    const results = await Promise.all(
      Array.from({ length: 52 }, () => code(attempt(user, newBrowser()))),
    );
    expect(results.filter((r) => r === 'ok')).toHaveLength(50);
    expect(results.filter((r) => r === 'rate_limited')).toHaveLength(2);
    // The owner still gets in from a browser that is not known yet, for example after deleting the cookies
    expect(await code(attempt(user))).toBe('ok');
  }, 60_000);

  it('at once do not get past the limit', async () => {
    const { user } = await createOwner(db);
    const address = anyAddress();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => code(attempt(user, { ...wrong, address }))),
    );
    expect(results.filter((r) => r === 'invalid_credentials')).toHaveLength(10);
    expect(results.filter((r) => r === 'login_locked')).toHaveLength(10);
  }, 20_000);
});

describe('known browsers', () => {
  it('are known only for accounts that logged in there, up to five', () => {
    const emails = [1, 2, 3, 4, 5, 6].map((n) => `user${n}@example.test`);
    let cookie: string | undefined;
    for (const e of emails) cookie = rememberDevice(cookie, e);
    expect(knownDevice(cookie, emails[0]!)).toBeNull();
    const id = knownDevice(cookie, emails[5]!);
    expect(id).toBeTruthy();
    for (const e of emails.slice(1)) expect(knownDevice(cookie, e.toUpperCase())).toBe(id);
    expect(cookie).not.toContain('example');
    expect(Buffer.from(cookie!, 'base64url').toString()).not.toContain('example');
  });

  it('cannot be made up', () => {
    const cookie = rememberDevice(undefined, 'a@example.test');
    const [body, mac] = cookie.split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body!, 'base64url').toString()), id: 'x' }),
    ).toString('base64url');
    for (const bad of [`${forged}.${mac}`, body!, `${body}.`, '', undefined, 'a.b.c'])
      expect(knownDevice(bad, 'a@example.test')).toBeNull();
  });
});

describe('login with two factors', () => {
  it('gives no session before the code', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    const before = await db.$count(sessions, eq(sessions.userId, user.id));
    const token = await challengeOf(user);
    expect(await db.$count(sessions, eq(sessions.userId, user.id))).toBe(before);
    // The challenge is no login, whatever cookie it is put into
    expect(await getSessionUser(db, token)).toBeNull();
    const { session } = await finishLogin(db, token, await appCode(db, user.id), web);
    expect((await getSessionUser(db, session.token))?.user.twoFactorEnabled).toBe(true);
  });

  it('uses a challenge once', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const token = await challengeOf(user);
    const both = await Promise.all(
      [recoveryCodes[0]!, recoveryCodes[1]!].map((c) => code(finishLogin(db, token, c, web))),
    );
    expect(both.sort()).toEqual(['login_expired', 'ok']);
    expect(await code(finishLogin(db, token, recoveryCodes[2]!, web))).toBe('login_expired');
  });

  it('takes five codes per password and then asks for the password again', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const token = await challengeOf(user);
    for (let i = 0; i < 5; i++)
      expect(await code(finishLogin(db, token, 'xxxx-xxxx-xxxx-xxxx', web))).toBe(
        'recovery_code_wrong',
      );
    expect(await code(finishLogin(db, token, recoveryCodes[0]!, web))).toBe('login_expired');
    expect(await code(finishLogin(db, await challengeOf(user), recoveryCodes[0]!, web))).toBe('ok');
  });

  it('ends after ten minutes', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const step = await attempt(user);
    if (!('challenge' in step)) throw new Error('no second step');
    const minutes = (step.challenge.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(9.9);
    expect(minutes).toBeLessThanOrEqual(10);
    await db
      .update(loginChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(loginChallenges.tokenHash, sha256(step.challenge.token)));
    for (const token of [step.challenge.token, 'made-up', '', undefined])
      expect(await code(finishLogin(db, token, recoveryCodes[0]!, web))).toBe('login_expired');
  });

  it('is not possible with a code alone, or with the challenge of somebody else', async () => {
    const [{ user: a }, { user: b }] = [await createOwner(db), await createOwner(db)];
    const { recoveryCodes } = await enableTwoFactor(db, a);
    await enableTwoFactor(db, b);
    expect(await code(finishLogin(db, await challengeOf(b), recoveryCodes[0]!, web))).toBe(
      'recovery_code_wrong',
    );
  });
});

describe('a new password', () => {
  const resetToken = async (user: User) => {
    await requestPasswordReset(db, user.email);
    return tokenFrom((await lastEmailTo(db, user.email))!.bodyText);
  };
  const next = 'another-good-password-42';

  it('by mail ends every login and every other link, but not two-factor login', async () => {
    const { user } = await createOwner(db);
    const { session } = await enableTwoFactor(db, user);
    const open = await challengeOf(user);
    const [older, newer] = [await resetToken(user), await resetToken(user)];
    expect((await resetPassword(db, newer, next)).id).toBe(user.id);
    expect(await getSessionUser(db, session.token)).toBeNull();
    expect(await code(resetPassword(db, older, 'attacker-password-1'))).toBe('bad_request');
    expect(await code(finishLogin(db, open, await appCode(db, user.id), web))).toBe(
      'login_expired',
    );
    expect(await attempt(user, { password: next })).toHaveProperty('challenge');
    expect((await lastEmailTo(db, user.email))?.kind).toBe('security.password_changed');
  });

  it('with a made-up link does not make the server hash anything', async () => {
    const started = performance.now();
    for (let i = 0; i < 20; i++)
      expect(await code(resetPassword(db, `made-up-${i}`, next))).toBe('bad_request');
    // One hash takes tens of milliseconds
    expect(performance.now() - started).toBeLessThan(400);
  });

  it('on the account page needs the current one and ends the other logins', async () => {
    const { user } = await createOwner(db);
    const [here, there] = [await createSession(db, user.id), await createSession(db, user.id)];
    const link = await resetToken(user);
    const { sessionId } = (await getSessionUser(db, here.token))!;
    expect(await code(confirmPassword(db, user, 'wrong'))).toBe('wrong_password');
    await confirmPassword(db, user, PASSWORD);
    const session = await changePassword(db, actor(user), sessionId, next);
    expect(await getSessionUser(db, here.token)).toBeNull();
    expect(await getSessionUser(db, there.token)).toBeNull();
    expect((await getSessionUser(db, session.token))?.sessionId).toBe(sessionId);
    expect(await code(attempt(user))).toBe('invalid_credentials');
    expect(await code(attempt(user, { password: next }))).toBe('ok');
    // A link that was asked for before (perhaps by somebody else) is dead as well
    expect(await code(resetPassword(db, link, 'attacker-password-1'))).toBe('bad_request');
    const [audit] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, user.id), eq(auditEvents.action, 'user.password_change')),
        ),
    );
    expect(audit?.actorUserId).toBe(user.id);
  });

  it('cannot be tried without limit by somebody with a borrowed login', async () => {
    const { user } = await createOwner(db);
    for (let i = 0; i < 10; i++)
      expect(await code(confirmPassword(db, user, `guess ${i}`))).toBe('wrong_password');
    expect(await code(confirmPassword(db, user, PASSWORD))).toBe('rate_limited');
  }, 20_000);
});

describe('daily cleanup', () => {
  it('removes what has no effect any more and keeps the rest', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    const [open, over] = [await challengeOf(user), await challengeOf(user)];
    await db
      .update(loginChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(loginChallenges.tokenHash, sha256(over)));
    await requestPasswordReset(db, user.email);
    const key = `cleanup-test:${user.id}`;
    await db.execute(
      sql`insert into rate_limits (key, window_start, count) values (${`${key}:old`}, now() - interval '3 days', 1), (${`${key}:new`}, now(), 1)`,
    );
    await cleanUp(db, { jobDays: 0, emailDays: 0 });
    const left = await db
      .select({ hash: loginChallenges.tokenHash })
      .from(loginChallenges)
      .where(eq(loginChallenges.userId, user.id));
    expect(left).toEqual([{ hash: sha256(open) }]);
    // The confirmation link of the sign-up has been used; the reset link has not
    const links = await db.select().from(authTokens).where(eq(authTokens.userId, user.id));
    expect(links.map((l) => l.kind)).toEqual(['password_reset']);
    const counters = await db.execute<{ key: string }>(
      sql`select key from rate_limits where key like ${`${key}%`}`,
    );
    expect(counters.rows.map((r) => r.key)).toEqual([`${key}:new`]);
  });
});
