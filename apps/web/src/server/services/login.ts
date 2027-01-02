/**
 * Logging in: one step with the password alone, two when the account has two-factor login. Between the two steps the
 * browser holds a challenge. That is not a login: it opens nothing but the second step.
 */
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { randomToken, sha256 } from '../auth/crypto';
import { accountKey, knownDevice } from '../auth/known-device';
import { consumeRateLimit, limitFailures } from '../auth/rate-limit';
import type { Database } from '../db/client';
import { loginChallenges, users, type User } from '../db/schema';
import { AppError, tooManyRequests } from '../errors';
import type { UiLocale } from '@/i18n/locales';
import { authenticate } from './accounts';
import { listMyOrgs } from './context';
import { createSession, type NewSession } from './sessions';
import { checkSecondFactor, twoFactorStatus } from './two-factor';

const CHALLENGE_MS = 10 * 60 * 1000;
const CHALLENGE_ATTEMPTS = 5;
const WINDOW = 900;

export interface LoginAttempt {
  email: string;
  password: string;
  /** Where the attempt comes from (clientIp()) */
  address: string;
  /** Value of the cookie that marks a browser which has logged in before */
  device: string | undefined;
  userAgent: string | null;
}

export type LoginStep =
  | { user: User; session: NewSession }
  | { user: User; challenge: { token: string; expiresAt: Date } };

/**
 * Wrong passwords are counted per browser for browsers that know the account, and for all others per address and per
 * account. The last limit is what stops guessing from many addresses; it does not touch the owner's own browsers.
 * `all` also counts the right ones, because checking a password is slow on purpose.
 */
function limitsFor(a: LoginAttempt) {
  const account = accountKey(a.email);
  const device = knownDevice(a.device, a.email);
  if (device)
    return {
      // Per account and not per browser: whoever has an account can make as many known browsers for it as they like
      all: `login-known:${account}`,
      wrong: [{ key: `login-device:${device}`, limit: 10, windowSeconds: WINDOW }],
    };
  return {
    all: `login-ip:${a.address}`,
    wrong: [
      { key: `login:${account}:${a.address}`, limit: 10, windowSeconds: WINDOW },
      { key: `login:${account}`, limit: 50, windowSeconds: WINDOW },
    ],
  };
}

const invalidCredentials = () =>
  new AppError(401, 'invalid_credentials', 'メールアドレスまたはパスワードが正しくありません');

export async function logIn(db: Database, a: LoginAttempt): Promise<LoginStep> {
  const limits = limitsFor(a);
  const all = await consumeRateLimit(db, limits.all, 50, WINDOW);
  if (!all.allowed) throw tooManyRequests(all.retryAfterSeconds);
  const user = await limitFailures(db, limits.wrong, () => authenticate(db, a.email, a.password), {
    refuse: (retryAfterSeconds) =>
      new AppError(
        429,
        'login_locked',
        `パスワードの間違いが続いたため、ログインを受け付けていません（あと${Math.ceil(retryAfterSeconds / 60)}分）。「パスワードを忘れた場合」から再設定すると、すぐにログインできます`,
        { retryAfterSeconds },
      ),
  });
  if (!user) throw invalidCredentials();
  const needsCode = !!(await twoFactorStatus(db, user.id)).enabledAt;
  return db.transaction(async (tx) => {
    // Checking a password takes a while. If it was changed in the meantime, or the account was stopped, the logins made
    // with it have been ended already, and this one must not be added after them. The lock makes a change that starts
    // now wait
    const [now] = await tx
      .select({ passwordHash: users.passwordHash, disabledAt: users.disabledAt })
      .from(users)
      .where(eq(users.id, user.id))
      .for('share');
    if (now?.passwordHash !== user.passwordHash || now.disabledAt) throw invalidCredentials();
    if (!needsCode) return { user, session: await createSession(tx, user.id, a.userAgent) };
    const token = randomToken();
    const expiresAt = new Date(Date.now() + CHALLENGE_MS);
    await tx
      .insert(loginChallenges)
      .values({ tokenHash: sha256(token), userId: user.id, expiresAt });
    return { user, challenge: { token, expiresAt } };
  });
}

const expired = () =>
  new AppError(
    401,
    'login_expired',
    'ログインの手続きの期限が切れました。メールアドレスとパスワードの入力からやり直してください',
  );

/** The second step: a code from the authenticator app, or a recovery code */
export async function finishLogin(
  db: Database,
  token: string | undefined,
  code: string,
  o: { userAgent: string | null; locale: UiLocale },
): Promise<{ user: User; session: NewSession }> {
  if (!token) throw expired();
  const open = and(
    eq(loginChallenges.tokenHash, sha256(token)),
    gt(loginChallenges.expiresAt, sql`now()`),
  );
  const [challenge] = await db
    .update(loginChallenges)
    .set({ attempts: sql`${loginChallenges.attempts} + 1` })
    .where(and(open, lt(loginChallenges.attempts, CHALLENGE_ATTEMPTS)))
    .returning();
  if (!challenge) throw expired();
  const [user] = await db.select().from(users).where(eq(users.id, challenge.userId));
  if (!user || user.disabledAt) throw expired();
  await checkSecondFactor(db, { user, locale: o.locale }, code);
  const session = await db.transaction(async (tx) => {
    const done = await tx.delete(loginChallenges).where(open).returning({
      userId: loginChallenges.userId,
    });
    if (done.length === 0) throw expired();
    return createSession(tx, user.id, o.userAgent, { secondFactor: true });
  });
  return { user, session };
}

/** What the API answers once somebody is logged in */
export async function loginView(db: Database, user: User) {
  const orgs = await listMyOrgs(db, user.id);
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    orgs: orgs.map((o) => ({ id: o.org.id, slug: o.org.slug, name: o.org.name, role: o.role })),
  };
}
