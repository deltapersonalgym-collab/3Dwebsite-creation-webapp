/**
 * Two-factor login: a code from an authenticator app (TOTP) after the password, or one of ten recovery codes.
 *
 * Nobody can use the limits here to keep an owner out for good. Codes are only asked for after the right password, so
 * strangers never reach these counters. Somebody who has stolen the password can use them up, but recovery codes are
 * not counted (80 random bits cannot be guessed), and a new password takes the attacker back to the start.
 */
import { and, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { limitFailures, consumeRateLimit, resetRateLimit } from '../auth/rate-limit';
import { qrCode, type QrCode } from '../auth/qr';
import { hashRecoveryCode, newRecoveryCodes } from '../auth/recovery-codes';
import { base32, matchTotp, newTotpSecret, totpUri } from '../auth/totp';
import { getConfig } from '../config';
import { openOwned, sealOwned } from '../crypto/secrets';
import type { Database } from '../db/client';
import {
  loginChallenges,
  sessions,
  twoFactorRecoveryCodes,
  users,
  userTwoFactor,
  type User,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, conflict, unauthorized } from '../errors';
import { queueEmail } from '../mail';
import { securityMail, type SecurityEvent } from '../mail/templates';
import { isUiLocale, type UiLocale } from '@/i18n/locales';
import { PRODUCT_NAME } from '@/lib/brand';
import { recordAudit } from './audit';
import { endOtherSessions, rotateSession, type NewSession } from './sessions';

const PURPOSE = 'two-factor';
/** A key that was shown but never confirmed is dropped after this time */
const SETUP_VALID_MS = 3600 * 1000;
const DAY = 86_400;

/** Who is acting, from where. `locale` is that of the page, for users who have not chosen a language */
export interface Actor {
  user: { id: string; email: string; displayName: string; uiLocale: string | null };
  locale: UiLocale;
}

export async function notifySecurity(
  tx: Tx | Database,
  { user, locale }: Actor,
  event: SecurityEvent,
  params: { left?: number } = {},
): Promise<void> {
  await queueEmail(tx, {
    to: user.email,
    kind: `security.${event}`,
    ...securityMail(
      isUiLocale(user.uiLocale) ? user.uiLocale : locale,
      event,
      user.displayName,
      `${getConfig().APP_BASE_URL}/forgot-password`,
      params,
    ),
  });
}

const audit = (tx: Tx, userId: string, action: string, data?: Record<string, unknown>) =>
  recordAudit(tx, {
    orgId: null,
    actorUserId: userId,
    action: `user.two_factor.${action}`,
    targetType: 'user',
    targetId: userId,
    data,
  });

const wrongCode = () =>
  new AppError(
    400,
    'two_factor_code_wrong',
    'コードが正しくありません。認証アプリにいま表示されている6桁のコードを入力してください',
  );

/** What people type or paste: full-width digits, a space in the middle */
const normalize = (code: string) => code.normalize('NFKC').replace(/[\s-]/g, '');

export interface TwoFactorStatus {
  enabledAt: Date | null;
  recoveryCodesLeft: number;
}

export async function twoFactorStatus(db: Database, userId: string): Promise<TwoFactorStatus> {
  const [row] = await db
    .select({
      enabledAt: userTwoFactor.confirmedAt,
      left: sql<number>`(select count(*)::int from ${twoFactorRecoveryCodes} where ${twoFactorRecoveryCodes.userId} = ${userId})`,
    })
    .from(userTwoFactor)
    .where(eq(userTwoFactor.userId, userId));
  return { enabledAt: row?.enabledAt ?? null, recoveryCodesLeft: row?.left ?? 0 };
}

/**
 * Anybody can sign up with the address of somebody else. The owner of the address gets the account back with a reset
 * link, but would not get past a second factor set up by the stranger. So the address has to be confirmed first.
 * Operators are vouched for by whoever made them one on the server; they must not depend on working mail.
 */
export const addressConfirmed = (user: Pick<User, 'emailVerifiedAt' | 'platformRole'>) =>
  user.emailVerifiedAt !== null || user.platformRole === 'operator';

export interface TwoFactorSetup {
  /** For typing into the app when the QR code cannot be scanned */
  secret: string;
  uri: string;
  qr: QrCode;
}

/** Creates a key for an authenticator app. It protects nothing until finishSetup() has seen a code made from it */
export async function beginSetup(
  db: Database,
  user: { id: string; email: string },
): Promise<TwoFactorSetup> {
  const [account] = await db.select().from(users).where(eq(users.id, user.id));
  if (!account || !addressConfirmed(account))
    throw new AppError(
      403,
      'two_factor_email_first',
      '2段階認証を設定する前に、メールアドレスの確認が必要です。登録時に届いた確認メールのリンクを開いてください',
    );
  const secret = newTotpSecret();
  const fresh = {
    secretEnc: sealOwned(PURPOSE, user.id, secret),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(userTwoFactor)
    .values({ userId: user.id, ...fresh })
    .onConflictDoUpdate({
      target: userTwoFactor.userId,
      set: fresh,
      setWhere: isNull(userTwoFactor.confirmedAt),
    })
    .returning({ userId: userTwoFactor.userId });
  if (!row)
    throw conflict(
      'two_factor_enabled',
      '2段階認証はすでに有効です。認証アプリを替えるには、いったん無効にしてから設定し直してください',
    );
  // Some apps replace an entry of the same name, so a test environment must not look like the real one
  const env = getConfig().APP_ENV;
  const uri = totpUri(
    secret,
    env === 'production' ? PRODUCT_NAME : `${PRODUCT_NAME} (${env})`,
    user.email,
  );
  return { secret: base32(secret), uri, qr: qrCode(uri) };
}

async function replaceRecoveryCodes(tx: Tx, userId: string): Promise<string[]> {
  const codes = newRecoveryCodes();
  await tx.delete(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, userId));
  await tx
    .insert(twoFactorRecoveryCodes)
    .values(codes.map((c) => ({ userId, codeHash: hashRecoveryCode(c) })));
  return codes;
}

/** Turns two-factor login on. The other logins end, because they have not passed it */
export async function finishSetup(
  db: Database,
  actor: Actor,
  sessionId: string,
  code: string,
): Promise<{ recoveryCodes: string[]; session: NewSession }> {
  const userId = actor.user.id;
  return withSystem(db, async (tx) => {
    const [row] = await tx
      .select()
      .from(userTwoFactor)
      .where(and(eq(userTwoFactor.userId, userId), isNull(userTwoFactor.confirmedAt)))
      .for('update');
    if (!row || Date.now() - row.createdAt.getTime() > SETUP_VALID_MS)
      throw conflict(
        'two_factor_setup_expired',
        '設定の途中で1時間が過ぎたか、別の画面で設定が進みました。パスワードの入力からやり直してください',
      );
    const step = matchTotp(openOwned(PURPOSE, userId, row.secretEnc).plain, normalize(code));
    if (step === null) throw wrongCode();
    await tx
      .update(userTwoFactor)
      .set({ confirmedAt: new Date(), lastUsedStep: step, updatedAt: new Date() })
      .where(eq(userTwoFactor.userId, userId));
    const recoveryCodes = await replaceRecoveryCodes(tx, userId);
    await endOtherSessions(tx, userId, sessionId);
    const session = await rotateSession(tx, sessionId, { secondFactor: true });
    if (!session) throw unauthorized();
    await audit(tx, userId, 'enable');
    await notifySecurity(tx, actor, 'two_factor_enabled');
    return { recoveryCodes, session };
  });
}

/** 'used': right, but it has already opened something. Every code works once, even within its 30 seconds */
async function tryTotp(db: Database, userId: string, code: string): Promise<'ok' | 'used' | null> {
  const mine = and(eq(userTwoFactor.userId, userId), isNotNull(userTwoFactor.confirmedAt));
  const [row] = await db.select().from(userTwoFactor).where(mine);
  if (!row) return null;
  const { plain, outdated } = openOwned(PURPOSE, userId, row.secretEnc);
  const step = matchTotp(plain, code);
  if (step === null) return null;
  const accepted = await db
    .update(userTwoFactor)
    .set({
      lastUsedStep: step,
      // The encryption key is being replaced: store the value with the new one
      ...(outdated ? { secretEnc: sealOwned(PURPOSE, userId, plain) } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        mine,
        eq(userTwoFactor.secretEnc, row.secretEnc),
        or(isNull(userTwoFactor.lastUsedStep), lt(userTwoFactor.lastUsedStep, step)),
      ),
    )
    .returning({ userId: userTwoFactor.userId });
  return accepted.length > 0 ? 'ok' : 'used';
}

async function useRecoveryCode(db: Database, actor: Actor, code: string): Promise<boolean> {
  const userId = actor.user.id;
  const own = eq(twoFactorRecoveryCodes.userId, userId);
  return withSystem(db, async (tx) => {
    const used = await tx
      .delete(twoFactorRecoveryCodes)
      .where(and(own, eq(twoFactorRecoveryCodes.codeHash, hashRecoveryCode(code))))
      .returning({ userId: twoFactorRecoveryCodes.userId });
    if (used.length === 0) return false;
    const left = await tx.$count(twoFactorRecoveryCodes, own);
    await audit(tx, userId, 'recovery_code_used', { left });
    await notifySecurity(tx, actor, 'recovery_code_used', { left });
    return true;
  });
}

const wrongCodeLimits = (userId: string) => [
  { key: `two-factor:${userId}`, limit: 10, windowSeconds: 900 },
  { key: `two-factor-day:${userId}`, limit: 50, windowSeconds: DAY },
];

/** Asks for the second factor. Returns if the code was right, and uses it up */
export async function checkSecondFactor(db: Database, actor: Actor, raw: string): Promise<void> {
  const userId = actor.user.id;
  const code = normalize(raw);
  if (!/^\d{6}$/.test(code)) {
    if (await useRecoveryCode(db, actor, code)) return;
    throw new AppError(
      400,
      'recovery_code_wrong',
      'リカバリーコードが正しくないか、使用済みです。認証アプリを使う場合は、6桁のコードを入力してください',
    );
  }
  const result = await limitFailures(db, wrongCodeLimits(userId), () => tryTotp(db, userId, code), {
    refuse: (retryAfterSeconds) =>
      new AppError(
        429,
        'two_factor_locked',
        `コードの間違いが続いたため、認証アプリのコードを受け付けていません（あと${Math.ceil(retryAfterSeconds / 60)}分）。リカバリーコードならすぐに使えます`,
        { retryAfterSeconds },
      ),
    onExhausted: async () => {
      const mail = await consumeRateLimit(db, `two-factor-mail:${userId}`, 1, DAY);
      if (mail.allowed) await notifySecurity(db, actor, 'two_factor_locked');
    },
  });
  if (result === null) throw wrongCode();
  if (result === 'used')
    throw new AppError(
      400,
      'two_factor_code_used',
      'このコードは使用済みです。認証アプリに次のコードが表示されてから入力してください',
    );
}

/**
 * After a password reset: whoever used up the attempts no longer knows the password, so the owner may try again at
 * once. Once a day only, or somebody with access to the mailbox could reset for ever more attempts.
 */
export async function clearWrongCodes(db: Database, userId: string): Promise<void> {
  const r = await consumeRateLimit(db, `two-factor-clear:${userId}`, 1, DAY);
  if (r.allowed) for (const l of wrongCodeLimits(userId)) await resetRateLimit(db, l.key);
}

async function removeTwoFactor(tx: Tx, userId: string): Promise<boolean> {
  await tx.delete(twoFactorRecoveryCodes).where(eq(twoFactorRecoveryCodes.userId, userId));
  await tx.delete(loginChallenges).where(eq(loginChallenges.userId, userId));
  const removed = await tx
    .delete(userTwoFactor)
    .where(eq(userTwoFactor.userId, userId))
    .returning({ confirmedAt: userTwoFactor.confirmedAt });
  return !!removed[0]?.confirmedAt;
}

const notEnabled = () => conflict('two_factor_not_enabled', '2段階認証は有効になっていません');

/** Turns two-factor login off. The caller has checked the password */
export async function disableTwoFactor(
  db: Database,
  actor: Actor,
  sessionId: string,
  code: string,
): Promise<NewSession> {
  const userId = actor.user.id;
  if (!(await twoFactorStatus(db, userId)).enabledAt) throw notEnabled();
  await checkSecondFactor(db, actor, code);
  return withSystem(db, async (tx) => {
    await removeTwoFactor(tx, userId);
    await endOtherSessions(tx, userId, sessionId);
    const session = await rotateSession(tx, sessionId, { secondFactor: false });
    if (!session) throw unauthorized();
    await audit(tx, userId, 'disable');
    await notifySecurity(tx, actor, 'two_factor_disabled');
    return session;
  });
}

/** New recovery codes; the old ones stop working. The caller has checked the password */
export async function regenerateRecoveryCodes(
  db: Database,
  actor: Actor,
  code: string,
): Promise<string[]> {
  const userId = actor.user.id;
  if (!(await twoFactorStatus(db, userId)).enabledAt) throw notEnabled();
  await checkSecondFactor(db, actor, code);
  return withSystem(db, async (tx) => {
    const codes = await replaceRecoveryCodes(tx, userId);
    await audit(tx, userId, 'recovery_codes_replaced');
    await notifySecurity(tx, actor, 'recovery_codes_replaced');
    return codes;
  });
}

/**
 * For the admin CLI: a user who lost both the phone and the recovery codes. Whoever runs it has made sure who is
 * asking (docs/OPERATIONS.md). Returns false if there was nothing to remove.
 */
export async function resetTwoFactor(
  db: Database,
  userId: string,
  reason: string,
): Promise<boolean> {
  return withSystem(db, async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user || !(await removeTwoFactor(tx, userId))) return false;
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: 'user.two_factor.reset',
      targetType: 'user',
      targetId: userId,
      data: { via: 'admin-cli', reason },
    });
    await notifySecurity(tx, { user, locale: 'ja' }, 'two_factor_reset');
    return true;
  });
}
