import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner, lastEmailTo, verifyEmailOf } from '../../../test/factories';
import {
  actor,
  appCode,
  earlyInStep,
  enableTwoFactor,
  forgetUsedCode,
} from '../../../test/two-factor';
import { hashRecoveryCode } from '../auth/recovery-codes';
import { base32 } from '../auth/totp';
import { openOwned } from '../crypto/secrets';
import {
  auditEvents,
  emailOutbox,
  rateLimits,
  twoFactorRecoveryCodes,
  users,
  userTwoFactor,
  type User,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { runAdminCommand } from '../admin';
import { createSession, getSessionUser } from './sessions';
import {
  beginSetup,
  checkSecondFactor,
  clearWrongCodes,
  disableTwoFactor,
  finishSetup,
  regenerateRecoveryCodes,
  twoFactorStatus,
} from './two-factor';

const { db, close } = testDb();
afterAll(close);

const audits = (userId: string) =>
  withSystem(db, (tx) =>
    tx
      .select({
        action: auditEvents.action,
        actor: auditEvents.actorUserId,
        data: auditEvents.data,
      })
      .from(auditEvents)
      .where(
        and(eq(auditEvents.targetId, userId), sql`${auditEvents.action} like 'user.two_factor%'`),
      )
      .orderBy(asc(auditEvents.createdAt)),
  );
const mailsTo = async (email: string) =>
  (
    await db
      .select({ kind: emailOutbox.kind })
      .from(emailOutbox)
      .where(and(eq(emailOutbox.toAddress, email), sql`${emailOutbox.kind} like 'security.%'`))
      .orderBy(asc(emailOutbox.createdAt))
  ).map((m) => m.kind);
const login = async (user: User) => {
  const { token } = await createSession(db, user.id, 'vitest');
  return { token, sessionId: (await getSessionUser(db, token))!.sessionId };
};
/** A code that no accepted step has */
async function wrongCode(userId: string): Promise<string> {
  const right = await Promise.all([-1, 0, 1].map((o) => appCode(db, userId, o)));
  return ['000000', '111111', '222222', '333333'].find((c) => !right.includes(c))!;
}

describe('setting up two-factor login', () => {
  it('changes nothing until a code from the app has been entered', async () => {
    const { user } = await createOwner(db);
    const { token, sessionId } = await login(user);
    const setup = await beginSetup(db, user);
    expect(new URL(setup.uri).searchParams.get('secret')).toBe(setup.secret);
    // Not named like the entry of the real service: some apps replace entries of the same name
    expect(new URL(setup.uri).searchParams.get('issuer')).toBe('voxigon (test)');
    expect((await twoFactorStatus(db, user.id)).enabledAt).toBeNull();
    expect((await getSessionUser(db, token))?.user.twoFactorEnabled).toBe(false);
    const wrong = await wrongCode(user.id);
    await expect(finishSetup(db, actor(user), sessionId, wrong)).rejects.toMatchObject({
      status: 400,
      code: 'two_factor_code_wrong',
    });
    expect((await twoFactorStatus(db, user.id)).enabledAt).toBeNull();
    expect(await audits(user.id)).toEqual([]);
  });

  it('needs a confirmed address, so that a stranger cannot lock its owner out of the account', async () => {
    const { user } = await createOwner(db, { verified: false });
    await expect(beginSetup(db, user)).rejects.toMatchObject({
      status: 403,
      code: 'two_factor_email_first',
    });
    // Whoever makes somebody an operator on the server vouches for the address; mail may not work there yet
    await db.update(users).set({ platformRole: 'operator' }).where(eq(users.id, user.id));
    await beginSetup(db, user);

    const { user: owner } = await createOwner(db, { verified: false });
    await verifyEmailOf(db, owner.email);
    await beginSetup(db, owner);
  });

  it('stores the key encrypted for this user and only the hashes of the recovery codes', async () => {
    const { user } = await createOwner(db);
    const { user: other } = await createOwner(db);
    const { sessionId } = await login(user);
    const { secret } = await beginSetup(db, user);
    const r = await finishSetup(db, actor(user), sessionId, await appCode(db, user.id));
    const [row] = await db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, user.id));
    expect(row!.secretEnc).toMatch(/^v2\./);
    expect(row!.secretEnc).not.toContain(secret);
    expect(base32(openOwned('two-factor', user.id, row!.secretEnc).plain)).toBe(secret);
    // Copied into the row of somebody else, it cannot be opened
    expect(() => openOwned('two-factor', other.id, row!.secretEnc)).toThrow();
    const stored = await db
      .select()
      .from(twoFactorRecoveryCodes)
      .where(eq(twoFactorRecoveryCodes.userId, user.id));
    expect(stored.map((s) => s.codeHash).sort()).toEqual(
      r.recoveryCodes.map(hashRecoveryCode).sort(),
    );
    expect(r.recoveryCodes).toHaveLength(10);
  });

  it('ends the other logins, replaces the token of this one, and tells the user', async () => {
    const { user } = await createOwner(db);
    const [here, there] = [await login(user), await login(user)];
    await beginSetup(db, user);
    const code = await appCode(db, user.id);
    const { session } = await finishSetup(db, actor(user), here.sessionId, code);
    expect(await getSessionUser(db, here.token)).toBeNull();
    expect(await getSessionUser(db, there.token)).toBeNull();
    const now = await getSessionUser(db, session.token);
    expect(now).toMatchObject({ sessionId: here.sessionId, user: { twoFactorEnabled: true } });
    expect(await audits(user.id)).toEqual([
      { action: 'user.two_factor.enable', actor: user.id, data: {} },
    ]);
    expect(await mailsTo(user.email)).toEqual(['security.two_factor_enabled']);
    // The code that confirmed the setup is used up
    await expect(checkSecondFactor(db, actor(user), code)).rejects.toMatchObject({
      code: 'two_factor_code_used',
    });
  });

  it('can be started again until it is finished, and not after an hour or when it is on', async () => {
    const { user } = await createOwner(db);
    const { sessionId } = await login(user);
    const first = await beginSetup(db, user);
    const second = await beginSetup(db, user);
    expect(second.secret).not.toBe(first.secret);
    await db
      .update(userTwoFactor)
      .set({ createdAt: new Date(Date.now() - 3601_000) })
      .where(eq(userTwoFactor.userId, user.id));
    const code = await appCode(db, user.id);
    await expect(finishSetup(db, actor(user), sessionId, code)).rejects.toMatchObject({
      code: 'two_factor_setup_expired',
    });
    await beginSetup(db, user);
    await finishSetup(db, actor(user), sessionId, await appCode(db, user.id));
    // Somebody with a borrowed login must not be able to put in their own app
    await expect(beginSetup(db, user)).rejects.toMatchObject({ code: 'two_factor_enabled' });
    await expect(
      finishSetup(db, actor(user), sessionId, await appCode(db, user.id, 1)),
    ).rejects.toMatchObject({ code: 'two_factor_setup_expired' });
  });
});

describe('codes from the app', () => {
  it(
    'work one step early or late, in any notation, and each only once',
    { timeout: 15_000 },
    async () => {
      const { user } = await createOwner(db);
      await enableTwoFactor(db, user);
      const me = actor(user);
      await earlyInStep();
      const [late, now, early, tooEarly] = await Promise.all(
        [-1, 0, 1, 3].map((o) => appCode(db, user.id, o)),
      );
      await checkSecondFactor(db, me, late!);
      const fullWidth = now!.replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + 0xfee0));
      await checkSecondFactor(db, me, ` ${fullWidth.slice(0, 3)} ${fullWidth.slice(3)}`);
      await checkSecondFactor(db, me, early!);
      for (const used of [late!, now!, early!])
        await expect(checkSecondFactor(db, me, used)).rejects.toMatchObject({
          code: 'two_factor_code_used',
        });
      await expect(checkSecondFactor(db, me, tooEarly!)).rejects.toMatchObject({
        code: 'two_factor_code_wrong',
      });
    },
  );

  it('let only one of many simultaneous attempts through', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    const code = await appCode(db, user.id);
    const tries = await Promise.allSettled(
      Array.from({ length: 8 }, () => checkSecondFactor(db, actor(user), code)),
    );
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  });

  it('are refused after ten wrong ones, while a recovery code still works', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const me = actor(user);
    const wrong = await wrongCode(user.id);
    for (let i = 0; i < 10; i++)
      await expect(checkSecondFactor(db, me, wrong)).rejects.toMatchObject({
        code: 'two_factor_code_wrong',
      });
    // Even the right code is refused now, so guessing on is pointless
    const right = await appCode(db, user.id);
    await expect(checkSecondFactor(db, me, right)).rejects.toMatchObject({
      status: 429,
      code: 'two_factor_locked',
      details: { retryAfterSeconds: expect.any(Number) },
    });
    expect(await mailsTo(user.email)).toEqual([
      'security.two_factor_enabled',
      'security.two_factor_locked',
    ]);
    await checkSecondFactor(db, me, recoveryCodes[0]!);
    // It passes by itself
    await db
      .update(rateLimits)
      .set({ windowStart: new Date(Date.now() - 901_000) })
      .where(eq(rateLimits.key, `two-factor:${user.id}`));
    await checkSecondFactor(db, me, await appCode(db, user.id));
  });

  it('are limited to fifty wrong ones a day, with one mail about it', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    const wrong = await wrongCode(user.id);
    let refused = 0;
    for (let i = 0; i < 7; i++) {
      await db.delete(rateLimits).where(eq(rateLimits.key, `two-factor:${user.id}`));
      for (let j = 0; j < 10; j++)
        await checkSecondFactor(db, actor(user), wrong).catch((e: { code: string }) => {
          if (e.code === 'two_factor_locked') refused++;
        });
    }
    expect(refused).toBe(20);
    expect((await mailsTo(user.email)).filter((k) => k.endsWith('locked'))).toHaveLength(1);
  });

  it('that are right do not add up', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    for (let i = 0; i < 12; i++) {
      await checkSecondFactor(db, actor(user), await appCode(db, user.id));
      await forgetUsedCode(db, user.id);
    }
  });

  it('are accepted again after a password reset, but only once a day', async () => {
    const { user } = await createOwner(db);
    await enableTwoFactor(db, user);
    const wrong = await wrongCode(user.id);
    const lock = async () => {
      for (let i = 0; i < 10; i++) await checkSecondFactor(db, actor(user), wrong).catch(() => {});
    };
    await lock();
    await clearWrongCodes(db, user.id);
    await checkSecondFactor(db, actor(user), await appCode(db, user.id));
    await forgetUsedCode(db, user.id);
    await lock();
    await clearWrongCodes(db, user.id);
    await expect(
      checkSecondFactor(db, actor(user), await appCode(db, user.id)),
    ).rejects.toMatchObject({ code: 'two_factor_locked' });
  });
});

describe('recovery codes', () => {
  it('work once each, and the user is told', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const me = actor(user);
    await checkSecondFactor(db, me, recoveryCodes[3]!.toUpperCase().replaceAll('-', ' '));
    expect(await twoFactorStatus(db, user.id)).toMatchObject({ recoveryCodesLeft: 9 });
    await expect(checkSecondFactor(db, me, recoveryCodes[3]!)).rejects.toMatchObject({
      status: 400,
      code: 'recovery_code_wrong',
    });
    expect((await audits(user.id)).at(-1)).toEqual({
      action: 'user.two_factor.recovery_code_used',
      actor: user.id,
      data: { left: 9 },
    });
    expect((await lastEmailTo(db, user.email))!.bodyText).toContain('残りは9個');
  });

  it('of somebody else do not work', async () => {
    const [{ user: a }, { user: b }] = [await createOwner(db), await createOwner(db)];
    const codes = (await enableTwoFactor(db, a)).recoveryCodes;
    await enableTwoFactor(db, b);
    await expect(checkSecondFactor(db, actor(b), codes[0]!)).rejects.toMatchObject({
      code: 'recovery_code_wrong',
    });
    expect((await twoFactorStatus(db, a.id)).recoveryCodesLeft).toBe(10);
  });

  it('let only one of many simultaneous attempts through', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes } = await enableTwoFactor(db, user);
    const tries = await Promise.allSettled(
      Array.from({ length: 5 }, () => checkSecondFactor(db, actor(user), recoveryCodes[0]!)),
    );
    expect(tries.filter((t) => t.status === 'fulfilled')).toHaveLength(1);
  });

  it('can be replaced with a code; the old ones stop working', async () => {
    const { user } = await createOwner(db);
    const { recoveryCodes: old } = await enableTwoFactor(db, user);
    const me = actor(user);
    await expect(regenerateRecoveryCodes(db, me, await wrongCode(user.id))).rejects.toMatchObject({
      code: 'two_factor_code_wrong',
    });
    const fresh = await regenerateRecoveryCodes(db, me, await appCode(db, user.id));
    expect(fresh).toHaveLength(10);
    await expect(checkSecondFactor(db, me, old[0]!)).rejects.toMatchObject({
      code: 'recovery_code_wrong',
    });
    await checkSecondFactor(db, me, fresh[0]!);
    expect((await audits(user.id)).map((a) => a.action)).toContain(
      'user.two_factor.recovery_codes_replaced',
    );
  });
});

describe('turning two-factor login off', () => {
  it('needs a code, ends the other logins and leaves nothing behind', async () => {
    const { user } = await createOwner(db);
    const { session, sessionId } = await enableTwoFactor(db, user);
    const other = await createSession(db, user.id, null, { secondFactor: true });
    const me = actor(user);
    await expect(
      disableTwoFactor(db, me, sessionId, await wrongCode(user.id)),
    ).rejects.toMatchObject({ code: 'two_factor_code_wrong' });
    expect(await getSessionUser(db, other.token)).not.toBeNull();
    const after = await disableTwoFactor(db, me, sessionId, await appCode(db, user.id));
    expect(await getSessionUser(db, session.token)).toBeNull();
    expect(await getSessionUser(db, other.token)).toBeNull();
    expect((await getSessionUser(db, after.token))?.user.twoFactorEnabled).toBe(false);
    expect(await twoFactorStatus(db, user.id)).toEqual({ enabledAt: null, recoveryCodesLeft: 0 });
    expect(
      await db.$count(twoFactorRecoveryCodes, eq(twoFactorRecoveryCodes.userId, user.id)),
    ).toBe(0);
    expect((await audits(user.id)).at(-1)?.action).toBe('user.two_factor.disable');
    expect((await mailsTo(user.email)).at(-1)).toBe('security.two_factor_disabled');
    await expect(disableTwoFactor(db, me, sessionId, '000000')).rejects.toMatchObject({
      code: 'two_factor_not_enabled',
    });
  });
});

describe('admin CLI', () => {
  it('shows the state, and removes two-factor login with a reason for the audit history', async () => {
    const { user } = await createOwner(db);
    const run = (...args: string[]) => runAdminCommand(db, ['two-factor', ...args]);
    expect((await run('status', user.email)).message).toContain('有効ではありません');
    const { session } = await enableTwoFactor(db, user);
    expect((await run('status', user.email.toUpperCase())).message).toContain('残り 10個');
    // Without a reason or for somebody unknown nothing happens
    expect((await run('reset', user.email)).code).toBe(2);
    expect((await run('reset', 'nobody@example.test', 'x')).code).toBe(1);
    expect(await getSessionUser(db, session.token)).not.toBeNull();

    const r = await run('reset', user.email, '電話を紛失。', '登録の電話番号で本人を確認');
    expect(r.code).toBe(0);
    expect(await twoFactorStatus(db, user.id)).toEqual({ enabledAt: null, recoveryCodesLeft: 0 });
    expect(await getSessionUser(db, session.token)).toBeNull();
    expect((await audits(user.id)).at(-1)).toEqual({
      action: 'user.two_factor.reset',
      actor: null,
      data: { via: 'admin-cli', reason: '電話を紛失。 登録の電話番号で本人を確認' },
    });
    expect((await mailsTo(user.email)).at(-1)).toBe('security.two_factor_reset');
    expect((await run('reset', user.email, 'again')).code).toBe(1);
  });
});
