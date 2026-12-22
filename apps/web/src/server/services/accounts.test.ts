import { afterAll, describe, expect, it } from 'vitest';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import { consumeRateLimit } from '../auth/rate-limit';
import { AppError } from '../errors';
import { authenticate, requestPasswordReset, resetPassword, signUp, verifyEmail } from './accounts';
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
