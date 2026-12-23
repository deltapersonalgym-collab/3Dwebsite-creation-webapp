import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import { consumeRateLimit } from '../auth/rate-limit';
import { memberships, users } from '../db/schema';
import { withSystem } from '../db/tenant';
import { AppError } from '../errors';
import {
  authenticate,
  renameUser,
  requestPasswordReset,
  resetPassword,
  signUp,
  verifyEmail,
} from './accounts';
import { listAuditEvents } from './audit-log';
import { createSession, getSessionUser, revokeSession } from './sessions';
import { listMyOrgs } from './context';

const { db, close } = testDb();
afterAll(close);

describe('アカウント', () => {
  it('登録すると利用者・組織・所有者権限・確認メールが作られる', async () => {
    const email = uniqueEmail();
    const { user, org } = await signUp(db, {
      email: email.toUpperCase(),
      password: PASSWORD,
      displayName: '山田',
      orgName: '山田工務店',
    });
    expect(user.email).toBe(email);
    expect(user.passwordHash).not.toContain(PASSWORD);
    const orgs = await listMyOrgs(db, user.id);
    expect(orgs).toHaveLength(1);
    expect(orgs[0]).toMatchObject({ role: 'owner', org: { id: org.id, name: '山田工務店' } });
    const mail = await lastEmailTo(db, email);
    expect(mail?.kind).toBe('email_verify');
    await verifyEmail(db, tokenFrom(mail!.bodyText));
    await expect(verifyEmail(db, tokenFrom(mail!.bodyText))).rejects.toThrow(/無効/);
  });

  it('同じメールアドレスでは登録できない', async () => {
    const email = uniqueEmail();
    await signUp(db, { email, password: PASSWORD, displayName: 'a', orgName: 'a' });
    await expect(
      signUp(db, { email, password: PASSWORD, displayName: 'b', orgName: 'b' }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('短いパスワード・不正なメールアドレスを拒否する', async () => {
    await expect(
      signUp(db, { email: 'not-an-email', password: PASSWORD, displayName: 'a', orgName: 'a' }),
    ).rejects.toThrow();
    await expect(
      signUp(db, { email: uniqueEmail(), password: 'short', displayName: 'a', orgName: 'a' }),
    ).rejects.toThrow(/10文字/);
  });

  it('names cannot carry a message of their own into the mails we send', async () => {
    const account = { password: PASSWORD, displayName: '山田', orgName: '山田工務店' };
    for (const wrong of [
      { displayName: '山田\n\nhttps://evil.example を開いてください' },
      { displayName: 'https://evil.example' },
      { displayName: 'a\u0000b' },
      { orgName: '1行目\u2028 2行目' },
      { orgName: 'http://evil.example' },
    ])
      await expect(
        signUp(db, { email: uniqueEmail(), ...account, ...wrong }),
      ).rejects.toBeInstanceOf(ZodError);

    // The address is typed by whoever signs up, so mail to it says nothing that person chose
    const email = uniqueEmail();
    await signUp(db, { email, ...account, displayName: '口座が停止されました' });
    const confirm = (await lastEmailTo(db, email))!;
    await requestPasswordReset(db, email);
    const reset = (await lastEmailTo(db, email))!;
    expect([confirm.kind, reset.kind]).toEqual(['email_verify', 'password_reset']);
    for (const mail of [confirm, reset]) expect(mail.bodyText).not.toContain('口座');

    await verifyEmail(db, tokenFrom(confirm.bodyText));
    await requestPasswordReset(db, email);
    expect((await lastEmailTo(db, email))!.bodyText).toContain('口座が停止されました様');
  });

  it('a person can change the own name, and the log of every own organization says so', async () => {
    const [a, b] = [await createOwner(db), await createOwner(db)];
    await withSystem(db, (tx) =>
      tx.insert(memberships).values({ orgId: b.org.id, userId: a.user.id, role: 'editor' }),
    );
    expect(await renameUser(db, a.user.id, '  佐藤 花子  ')).toBe('佐藤 花子');
    expect((await listMyOrgs(db, a.user.id)).map((o) => o.org.id).sort()).toEqual(
      [a.org.id, b.org.id].sort(),
    );
    // Once per organization, however often the same name is sent
    await renameUser(db, a.user.id, '佐藤 花子');
    for (const { ctx } of [a, b]) {
      const { events } = await listAuditEvents(ctx, {});
      expect(events.filter((e) => e.action === 'member.rename')).toMatchObject([
        { targetId: a.user.id, data: { from: 'テスト 太郎', to: '佐藤 花子' } },
      ]);
    }
    for (const wrong of ['', '   ', '山田\n\nhttps://evil.example', 'https://evil.example'])
      await expect(renameUser(db, a.user.id, wrong)).rejects.toBeInstanceOf(ZodError);
    const [user] = await db.select().from(users).where(eq(users.id, a.user.id));
    expect(user!.displayName).toBe('佐藤 花子');
  });

  it('ログインとセッションの発行・検証・破棄', async () => {
    const { user } = await createOwner(db);
    expect(await authenticate(db, user.email, 'wrong-password-123')).toBeNull();
    expect(await authenticate(db, 'nobody@example.test', PASSWORD)).toBeNull();
    const ok = await authenticate(db, user.email.toUpperCase(), PASSWORD);
    expect(ok?.id).toBe(user.id);
    const { token } = await createSession(db, user.id, 'vitest');
    expect((await getSessionUser(db, token))?.user.id).toBe(user.id);
    expect(await getSessionUser(db, `${token}x`)).toBeNull();
    await revokeSession(db, token);
    expect(await getSessionUser(db, token)).toBeNull();
  });

  it('パスワード再設定で既存のセッションが無効になる', async () => {
    const { user } = await createOwner(db);
    const { token: sessionToken } = await createSession(db, user.id);
    await requestPasswordReset(db, user.email);
    await requestPasswordReset(db, 'unknown@example.test'); // 未登録でもエラーにしない
    const mail = await lastEmailTo(db, user.email);
    expect(mail?.kind).toBe('password_reset');
    const resetToken = tokenFrom(mail!.bodyText);
    await resetPassword(db, resetToken, 'new-password-0987654321');
    expect(await getSessionUser(db, sessionToken)).toBeNull();
    expect(await authenticate(db, user.email, PASSWORD)).toBeNull();
    expect((await authenticate(db, user.email, 'new-password-0987654321'))?.id).toBe(user.id);
    const reuse = resetPassword(db, resetToken, 'another-password-1234');
    await expect(reuse).rejects.toBeInstanceOf(AppError);
  });

  it('回数制限は上限を超えると拒否し、窓が過ぎると戻る', async () => {
    const key = `test:${uniqueEmail()}`;
    for (let i = 0; i < 3; i++) expect((await consumeRateLimit(db, key, 3, 60)).allowed).toBe(true);
    const blocked = await consumeRateLimit(db, key, 3, 60);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect((await consumeRateLimit(db, key, 3, 0)).allowed).toBe(true);
  });
});
