import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { hashPassword, randomToken, sha256, verifyPassword } from '../auth/crypto';
import { limitFailures } from '../auth/rate-limit';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  authTokens,
  loginChallenges,
  memberships,
  organizations,
  sessions,
  users,
  type User,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, badRequest, conflict, unauthorized } from '../errors';
import { rule } from '../i18n-errors';
import { releaseForMember } from '../forms/addresses';
import { queueEmail } from '../mail';
import { emailVerifyMail, passwordResetMail } from '../mail/templates';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { recordAudit } from './audit';
import { endOtherSessions, rotateSession, type NewSession } from './sessions';
import { clearWrongCodes, notifySecurity, type Actor } from './two-factor';

export const Email = z
  .email(rule('email_format'))
  .max(254)
  .transform((v) => v.trim().toLowerCase());
export const Password = z.string().min(10, rule('password_short')).max(200, rule('password_long'));
/**
 * Names of people, organizations and shared previews are written into mails, also to people who do not know the sender
 * (invitations, codes). Line breaks and links would let anybody write a message of their own there, in our name.
 */
export const nameText = (max: number, missing: string) =>
  z
    .string()
    .trim()
    .min(1, missing)
    .max(max)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, rule('name_control'))
    .refine((v) => !v.includes('://'), rule('name_url'));
export const DisplayName = nameText(80, rule('name_missing'));
export const OrgName = nameText(100, rule('org_name_missing'));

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
  const until = new Date(Date.now() + ttlMs);
  await tx.insert(authTokens).values({ userId, kind, tokenHash: sha256(token), expiresAt: until });
  return { token, until };
}

/** 新規登録：利用者・最初の組織（所有者）を作り、確認メールを送る。 */
export async function signUp(
  db: Database,
  raw: unknown,
  opts: {
    /** Language of the page on which they sign up. The screens and the mails of the account keep to it */
    uiLocale?: UiLocale;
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
        uiLocale: opts.uiLocale,
      })
      .onConflictDoNothing({ target: users.email })
      .returning();
    if (!user) throw conflict('email_taken', 'このメールアドレスは登録済みです');
    const org = await createOrganization(tx, { name: input.orgName, ownerUserId: user.id });
    const { token, until } = await issueAuthToken(
      tx,
      user.id,
      'email_verify',
      7 * 24 * 3600 * 1000,
    );
    await queueEmail(tx, {
      to: user.email,
      kind: 'email_verify',
      until,
      ...emailVerifyMail(
        opts.uiLocale ?? 'ja',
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

/** Asks a logged-in user for the password again, before something that a borrowed or stolen login must not do */
export async function confirmPassword(db: Database, user: User, password: string): Promise<void> {
  const right = await limitFailures(
    db,
    [{ key: `password-check:${user.id}`, limit: 10, windowSeconds: 900 }],
    async () => ((await verifyPassword(password, user.passwordHash)) ? true : null),
  );
  if (!right) throw new AppError(403, 'wrong_password', 'パスワードが違います');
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
    const { token, until } = await issueAuthToken(tx, user.id, 'password_reset', 60 * 60 * 1000);
    await queueEmail(tx, {
      to: user.email,
      kind: 'password_reset',
      until,
      ...passwordResetMail(
        isUiLocale(user.uiLocale) ? user.uiLocale : requestLocale,
        user.emailVerifiedAt ? user.displayName : null,
        `${getConfig().APP_BASE_URL}/reset-password?token=${token}`,
      ),
    });
  });
}

const openToken = (token: string, kind: 'password_reset' | 'email_verify') =>
  and(
    eq(authTokens.tokenHash, sha256(token)),
    eq(authTokens.kind, kind),
    isNull(authTokens.usedAt),
    gt(authTokens.expiresAt, sql`now()`),
  );

async function consumeAuthToken(tx: Tx, token: string, kind: 'password_reset' | 'email_verify') {
  const [row] = await tx
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(openToken(token, kind))
    .returning();
  return row ?? null;
}

/** Reset links that were sent before, and logins that are half done, stop working */
export async function closeWaysIn(tx: Tx, userId: string): Promise<void> {
  await tx
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authTokens.userId, userId),
        eq(authTokens.kind, 'password_reset'),
        isNull(authTokens.usedAt),
      ),
    );
  await tx.delete(loginChallenges).where(eq(loginChallenges.userId, userId));
}

async function storePassword(tx: Tx, userId: string, passwordHash: string): Promise<User> {
  const [user] = await tx
    .update(users)
    .set({ passwordHash, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();
  await closeWaysIn(tx, userId);
  return user!;
}

/** パスワードを再設定し、既存のセッションをすべて無効にする。 */
export async function resetPassword(
  db: Database,
  token: string,
  newPassword: string,
  locale: UiLocale = 'ja',
): Promise<User> {
  const password = Password.parse(newPassword);
  const invalid = () => badRequest('URLが無効か期限切れです。もう一度再設定を申請してください');
  // Hashing is slow on purpose. Without a valid link, nobody gets to make the server do it
  if ((await db.$count(authTokens, openToken(token, 'password_reset'))) === 0) throw invalid();
  const passwordHash = await hashPassword(password);
  const user = await withSystem(db, async (tx) => {
    const row = await consumeAuthToken(tx, token, 'password_reset');
    if (!row) throw invalid();
    const user = await storePassword(tx, row.userId, passwordHash);
    await tx.delete(sessions).where(eq(sessions.userId, row.userId));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: row.userId,
      action: 'user.password_reset',
      targetType: 'user',
      targetId: row.userId,
    });
    await notifySecurity(tx, { user, locale }, 'password_changed');
    return user;
  });
  await clearWrongCodes(db, user.id);
  return user;
}

/** Changes the password of a logged-in user, who has just entered the current one. The other logins end */
export async function changePassword(
  db: Database,
  actor: Actor,
  sessionId: string,
  newPassword: string,
): Promise<NewSession> {
  const passwordHash = await hashPassword(Password.parse(newPassword));
  const userId = actor.user.id;
  return withSystem(db, async (tx) => {
    await storePassword(tx, userId, passwordHash);
    await endOtherSessions(tx, userId, sessionId);
    const session = await rotateSession(tx, sessionId);
    if (!session) throw unauthorized();
    await recordAudit(tx, {
      orgId: null,
      actorUserId: userId,
      action: 'user.password_change',
      targetType: 'user',
      targetId: userId,
    });
    await notifySecurity(tx, actor, 'password_changed');
    return session;
  });
}

/** Changes the name of a person everywhere. Each of their organizations sees in its log who was called what before. */
export async function renameUser(db: Database, userId: string, name: string): Promise<string> {
  const to = DisplayName.parse(name);
  await withSystem(db, async (tx) => {
    const [user] = await tx
      .select({ from: users.displayName })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!user || user.from === to) return;
    await tx.update(users).set({ displayName: to }).where(eq(users.id, userId));
    const orgs = await tx
      .select({ id: memberships.orgId })
      .from(memberships)
      .where(eq(memberships.userId, userId));
    for (const org of orgs)
      await recordAudit(tx, {
        orgId: org.id,
        actorUserId: userId,
        action: 'member.rename',
        targetType: 'user',
        targetId: userId,
        data: { from: user.from, to },
      });
  });
  return to;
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
    const { token, until } = await issueAuthToken(
      tx,
      user.id,
      'email_verify',
      7 * 24 * 3600 * 1000,
    );
    await queueEmail(tx, {
      to: user.email,
      kind: 'email_verify',
      until,
      ...emailVerifyMail(
        isUiLocale(user.uiLocale) ? user.uiLocale : requestLocale,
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
    await releaseForMember(tx, row.userId);
  });
}
