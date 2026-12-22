/**
 * Logins. A login is a row in `sessions`; the browser only has its token, in a cookie. The lifetimes are checked
 * against the row on every request, so a shorter setting applies at once to logins that already exist.
 */
import { and, desc, eq, gt, lt, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { randomToken, sha256 } from '../auth/crypto';
import { deviceName } from '../auth/device-name';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import { sessions, users, userTwoFactor, type User } from '../db/schema';
import type { Tx } from '../db/tenant';
import { notFound } from '../errors';

const HOUR = 3600 * 1000;
/** Last use is written at most this often, to keep reading a page from writing to the database every time */
const TOUCH_AFTER_MS = 5 * 60 * 1000;

/** A logged-in user. `twoFactorEnabled` also means that this login has passed the second factor */
export type LoggedInUser = User & { twoFactorEnabled: boolean };

export interface NewSession {
  token: string;
  /** No use extends a login beyond this */
  expiresAt: Date;
}

const maxAge = () => getConfig().SESSION_MAX_HOURS * HOUR;
const stillValid = () =>
  and(
    gt(sessions.expiresAt, sql`now()`),
    gt(sessions.createdAt, new Date(Date.now() - maxAge())),
    gt(sessions.lastSeenAt, new Date(Date.now() - getConfig().SESSION_IDLE_HOURS * HOUR)),
  );

export async function createSession(
  db: Database | Tx,
  userId: string,
  userAgent?: string | null,
  o: { secondFactor?: boolean } = {},
): Promise<NewSession> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + maxAge());
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt,
    userAgent: userAgent?.slice(0, 300) ?? null,
    secondFactorAt: o.secondFactor ? new Date() : null,
  });
  return { token, expiresAt };
}

export async function getSessionUser(
  db: Database,
  token: string | undefined | null,
): Promise<{ user: LoggedInUser; sessionId: string } | null> {
  if (!token || token.length > 200) return null;
  const [row] = await db
    .select({ session: sessions, user: users, twoFactorSince: userTwoFactor.confirmedAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(userTwoFactor, eq(userTwoFactor.userId, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), stillValid()));
  if (!row || row.user.disabledAt) return null;
  const twoFactorEnabled = !!row.twoFactorSince;
  if (twoFactorEnabled && !row.session.secondFactorAt) return null;
  if (Date.now() - row.session.lastSeenAt.getTime() > TOUCH_AFTER_MS)
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(sessions.id, row.session.id));
  return { user: { ...row.user, twoFactorEnabled }, sessionId: row.session.id };
}

export async function revokeSession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

/**
 * A new token for the same login, when what the login may do changes (two-factor login, password). Whoever had copied
 * the old token is out. The lifetime continues.
 */
export async function rotateSession(
  db: Database | Tx,
  sessionId: string,
  o: { secondFactor?: boolean } = {},
): Promise<NewSession | null> {
  const token = randomToken();
  const [row] = await db
    .update(sessions)
    .set({
      tokenHash: sha256(token),
      ...(o.secondFactor === undefined
        ? {}
        : { secondFactorAt: o.secondFactor ? new Date() : null }),
    })
    .where(eq(sessions.id, sessionId))
    .returning({ expiresAt: sessions.expiresAt });
  return row ? { token, expiresAt: row.expiresAt } : null;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  /** Names from a fixed list; null when not recognised */
  browser: string | null;
  system: string | null;
  createdAt: Date;
  lastSeenAt: Date;
}

export async function listSessions(
  db: Database,
  userId: string,
  currentId: string,
): Promise<SessionInfo[]> {
  const rows = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), stillValid()))
    .orderBy(desc(sessions.lastSeenAt));
  return rows
    .map((s) => ({
      id: s.id,
      current: s.id === currentId,
      ...deviceName(s.userAgent),
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current));
}

/** Ends one login of this user. The login of somebody else is "not found" */
export async function endSession(db: Database, userId: string, sessionId: string): Promise<void> {
  if (!z.uuid().safeParse(sessionId).success) throw notFound('ログイン');
  const ended = await db
    .delete(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .returning({ id: sessions.id });
  if (ended.length === 0) throw notFound('ログイン');
}

export async function endOtherSessions(
  db: Database | Tx,
  userId: string,
  keepId: string,
): Promise<number> {
  const ended = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepId)))
    .returning({ id: sessions.id });
  return ended.length;
}

/** Rows that no longer let anybody in (daily cleanup) */
export async function deleteExpiredSessions(db: Database | Tx): Promise<number> {
  const r = await db
    .delete(sessions)
    .where(
      or(
        lt(sessions.expiresAt, sql`now()`),
        lt(sessions.createdAt, new Date(Date.now() - maxAge())),
        lt(sessions.lastSeenAt, new Date(Date.now() - getConfig().SESSION_IDLE_HOURS * HOUR)),
      ),
    );
  return r.rowCount ?? 0;
}
