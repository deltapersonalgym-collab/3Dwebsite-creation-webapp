import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword, randomToken, sha256, verifyPassword } from '../auth/crypto';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import { authTokens, memberships, organizations, sessions, users, type User } from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { badRequest, conflict } from '../errors';
import { queueEmail } from '../mail';
import { emailVerifyMail, passwordResetMail } from '../mail/templates';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { recordAudit } from './audit';

export const SESSION_TTL_DAYS = 30;
const SESSION_REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

export const Email = z
  .email('メールアドレスの形式が正しくありません')
  .max(254)
  .transform((v) => v.trim().toLowerCase());
export const Password = z
  .string()
  .min(10, 'パスワードは10文字以上にしてください')
  .max(200, 'パスワードが長すぎます');
export const DisplayName = z.string().trim().min(1, '名前を入力してください').max(80);
export const OrgName = z.string().trim().min(1, '組織名を入力してください').max(100);

export const SignUpInput = z.object({
  email: Email,
  password: Password,
  displayName: DisplayName,
  orgName: OrgName,
});

/** 組織URL用の識別子。日本語名から作れないため乱数とし、後から変更できる。 */
export function generateOrgSlug(): string {
  return `org-${randomToken(6)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 8)
    .padEnd(8, '0')}`;
}

export async function createOrganization(tx: Tx, input: { name: string; ownerUserId: string }) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = generateOrgSlug();
    const [org] = await tx
      .insert(organizations)
      .values({ name: input.name, slug })
      .onConflictDoNothing({ target: organizations.slug })
      .returning();
    if (!org) continue;
    await tx
      .insert(memberships)
      .values({ orgId: org.id, userId: input.ownerUserId, role: 'owner' });
    await recordAudit(tx, {
      orgId: org.id,
      actorUserId: input.ownerUserId,
      action: 'org.create',
      targetType: 'organization',
      targetId: org.id,
    });
    return org;
  }
  throw new Error('組織IDの生成に失敗しました');
}

async function issueAuthToken(
  tx: Tx,
  userId: string,
  kind: 'password_reset' | 'email_verify',
  ttlMs: number,
) {
  const token = randomToken();
  await tx.insert(authTokens).values({
    userId,
    kind,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + ttlMs),
  });
  return token;
}

/** 新規登録：利用者・最初の組織（所有者）を作り、確認メールを送る。 */
export async function signUp(
  db: Database,
  raw: unknown,
  opts: {
    /** 手動で選んだ表示言語（未選択なら null：ブラウザの言語に従う） */
    uiLocale?: UiLocale | null;
    /** 確認メールの言語（登録した画面の言語） */
    mailLocale?: UiLocale;
  } = {},
) {
  const input = SignUpInput.parse(raw);
  const passwordHash = await hashPassword(input.password);
  return withSystem(db, async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        email: input.email,
        displayName: input.displayName,
        passwordHash,
        uiLocale: opts.uiLocale ?? null,
      })
      .onConflictDoNothing({ target: users.email })
      .returning();
    if (!user) throw conflict('email_taken', 'このメールアドレスは登録済みです');
    const org = await createOrganization(tx, { name: input.orgName, ownerUserId: user.id });
    const token = await issueAuthToken(tx, user.id, 'email_verify', 7 * 24 * 3600 * 1000);
    await queueEmail(tx, {
      to: user.email,
      kind: 'email_verify',
      ...emailVerifyMail(
        opts.uiLocale ?? opts.mailLocale ?? 'ja',
        user.displayName,
        `${getConfig().APP_BASE_URL}/verify-email?token=${token}`,
      ),
    });
    return { user, org };
  });
}

// 存在しない利用者でも同程度の時間をかけ、登録の有無を応答時間から推測されにくくする。
let dummyHash: Promise<string> | undefined;

export async function authenticate(
  db: Database,
  emailRaw: string,
  password: string,
): Promise<User | null> {
  const parsed = Email.safeParse(emailRaw);
  const email = parsed.success ? parsed.data : '';
  const [user] = email ? await db.select().from(users).where(eq(users.email, email)) : [];
  if (!user || user.disabledAt) {
    dummyHash ??= hashPassword('dummy-password-for-timing');
    await verifyPassword(password, await dummyHash);
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

export async function createSession(db: Database, userId: string, userAgent?: string | null) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt,
    userAgent: userAgent?.slice(0, 300) ?? null,
  });
  return { token, expiresAt };
}

/** セッションを検証し、1日以上経っていれば有効期限を延長する。 */
export async function getSessionUser(db: Database, token: string | undefined | null) {
  if (!token || token.length > 200) return null;
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, sql`now()`)));
  const row = rows[0];
  if (!row || row.user.disabledAt) return null;
  if (Date.now() - row.session.lastSeenAt.getTime() > SESSION_REFRESH_AFTER_MS) {
    await db
      .update(sessions)
      .set({
        lastSeenAt: new Date(),
        expiresAt: new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000),
      })
      .where(eq(sessions.id, row.session.id));
  }
  return { user: row.user, sessionId: row.session.id };
}

export async function revokeSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

/** 登録の有無にかかわらず同じ応答を返す（登録済みメールアドレスの列挙を防ぐ）。 */
export async function requestPasswordReset(
  db: Database,
  emailRaw: string,
  /** 依頼した画面の言語（利用者が表示言語を選んでいればそちらを優先） */
  requestLocale: UiLocale = 'ja',
): Promise<void> {
  const parsed = Email.safeParse(emailRaw);
  if (!parsed.success) return;
  await withSystem(db, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.email, parsed.data));
    if (!user || user.disabledAt) return;
    const token = await issueAuthToken(tx, user.id, 'password_reset', 60 * 60 * 1000);
    await queueEmail(tx, {
      to: user.email,
      kind: 'password_reset',
      ...passwordResetMail(
        isUiLocale(user.uiLocale) ? user.uiLocale : requestLocale,
        user.displayName,
        `${getConfig().APP_BASE_URL}/reset-password?token=${token}`,
      ),
    });
  });
}

async function consumeAuthToken(tx: Tx, token: string, kind: 'password_reset' | 'email_verify') {
  const [row] = await tx
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authTokens.tokenHash, sha256(token)),
        eq(authTokens.kind, kind),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, sql`now()`),
      ),
    )
    .returning();
  return row ?? null;
}

/** パスワードを再設定し、既存のセッションをすべて無効にする。 */
export async function resetPassword(
  db: Database,
  token: string,
  newPassword: string,
): Promise<void> {
  const password = Password.parse(newPassword);
  const passwordHash = await hashPassword(password);
  await withSystem(db, async (tx) => {
    const row = await consumeAuthToken(tx, token, 'password_reset');
    if (!row) throw badRequest('URLが無効か期限切れです。もう一度再設定を申請してください');
    await tx
      .update(users)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(users.id, row.userId));
    await tx.delete(sessions).where(eq(sessions.userId, row.userId));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: row.userId,
      action: 'user.password_reset',
      targetType: 'user',
      targetId: row.userId,
    });
  });
}

/**
 * 確認メールを送り直す（D-13：AI を使うにはメールアドレスの確認が必要）。確認済みなら送らない。
 * 回数の制限は API の入口（rateLimit）で掛ける。
 */
export async function resendEmailVerification(
  db: Database,
  userId: string,
  requestLocale: UiLocale = 'ja',
): Promise<{ sent: boolean; alreadyVerified: boolean }> {
  return withSystem(db, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user || user.disabledAt) return { sent: false, alreadyVerified: false };
    if (user.emailVerifiedAt) return { sent: false, alreadyVerified: true };
    const token = await issueAuthToken(tx, user.id, 'email_verify', 7 * 24 * 3600 * 1000);
    await queueEmail(tx, {
      to: user.email,
      kind: 'email_verify',
      ...emailVerifyMail(
        isUiLocale(user.uiLocale) ? user.uiLocale : requestLocale,
        user.displayName,
        `${getConfig().APP_BASE_URL}/verify-email?token=${token}`,
      ),
    });
    return { sent: true, alreadyVerified: false };
  });
}

export async function verifyEmail(db: Database, token: string): Promise<void> {
  await withSystem(db, async (tx) => {
    const row = await consumeAuthToken(tx, token, 'email_verify');
    if (!row) throw badRequest('URLが無効か期限切れです');
    await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, row.userId));
  });
}
