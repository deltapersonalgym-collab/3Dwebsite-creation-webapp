import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner } from '../../../test/factories';
import { enableTwoFactor } from '../../../test/two-factor';
import { sha256 } from '../auth/crypto';
import { getConfig } from '../config';
import { sessions } from '../db/schema';
import { cleanUp } from './maintenance';
import {
  createSession,
  endOtherSessions,
  endSession,
  getSessionUser,
  listSessions,
  rotateSession,
} from './sessions';

const { db, close } = testDb();
afterAll(close);

const HOUR = 3600 * 1000;
const ago = (ms: number) => new Date(Date.now() - ms);
const rowOf = async (token: string) =>
  (
    await db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, sha256(token)))
  )[0]!;
const change = (token: string, set: Partial<typeof sessions.$inferInsert>) =>
  db
    .update(sessions)
    .set(set)
    .where(eq(sessions.tokenHash, sha256(token)));

describe('logins', () => {
  it('end after the idle time, and use keeps them alive', async () => {
    const { user } = await createOwner(db);
    const { token } = await createSession(db, user.id);
    const idle = getConfig().SESSION_IDLE_HOURS * HOUR;
    await change(token, { lastSeenAt: ago(idle - 60_000) });
    expect(await getSessionUser(db, token)).not.toBeNull();
    expect((await rowOf(token)).lastSeenAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    await change(token, { lastSeenAt: ago(idle + 1000) });
    expect(await getSessionUser(db, token)).toBeNull();
  });

  it('end after the maximum time however much they are used', async () => {
    const { user } = await createOwner(db);
    const { token, expiresAt } = await createSession(db, user.id);
    const max = getConfig().SESSION_MAX_HOURS * HOUR;
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(max - 60_000);
    await change(token, { lastSeenAt: ago(10 * 60_000) });
    await getSessionUser(db, token);
    // Use does not move the end
    expect((await rowOf(token)).expiresAt).toEqual(expiresAt);
    // A login from before a shorter limit was set still has the old end in its row
    await change(token, { createdAt: ago(max + 1000), expiresAt: new Date(Date.now() + HOUR) });
    expect(await getSessionUser(db, token)).toBeNull();
    await change(token, { createdAt: new Date(), expiresAt: ago(1000) });
    expect(await getSessionUser(db, token)).toBeNull();
  });

  it('does not write to the database on every request', async () => {
    const { user } = await createOwner(db);
    const { token } = await createSession(db, user.id);
    await change(token, { lastSeenAt: ago(4 * 60_000) });
    const before = await rowOf(token);
    await getSessionUser(db, token);
    expect(await rowOf(token)).toEqual(before);
  });

  it('get a new token without the old one staying valid', async () => {
    const { user } = await createOwner(db);
    const first = await createSession(db, user.id);
    const { sessionId } = (await getSessionUser(db, first.token))!;
    const second = (await rotateSession(db, sessionId))!;
    expect(second.token).not.toBe(first.token);
    expect(second.expiresAt).toEqual(first.expiresAt);
    expect(await getSessionUser(db, first.token)).toBeNull();
    expect((await getSessionUser(db, second.token))?.sessionId).toBe(sessionId);
  });

  it('of a user with two-factor login count only after the second factor', async () => {
    const { user } = await createOwner(db);
    const before = await createSession(db, user.id);
    expect((await getSessionUser(db, before.token))?.user.twoFactorEnabled).toBe(false);
    const { session } = await enableTwoFactor(db, user);
    expect((await getSessionUser(db, session.token))?.user.twoFactorEnabled).toBe(true);
    // For example a login that was being made while two-factor login was turned on
    const { token } = await createSession(db, user.id);
    expect(await getSessionUser(db, token)).toBeNull();
    const passed = await createSession(db, user.id, null, { secondFactor: true });
    expect(await getSessionUser(db, passed.token)).not.toBeNull();
  });

  it('are listed with the device, the current one first, without expired ones', async () => {
    const { user } = await createOwner(db);
    const phone = await createSession(
      db,
      user.id,
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    );
    const other = await createSession(db, user.id, '<b>unknown</b>');
    const old = await createSession(db, user.id, 'Firefox/146.0');
    await change(phone.token, { lastSeenAt: ago(HOUR) });
    await change(old.token, { expiresAt: ago(1000) });
    const { id } = await rowOf(phone.token);
    const list = await listSessions(db, user.id, id);
    expect(list.map(({ current, browser, system }) => ({ current, browser, system }))).toEqual([
      { current: true, browser: 'Safari', system: 'iPhone' },
      { current: false, browser: null, system: null },
    ]);
    // Neither the token nor the raw header leaves the server
    expect(JSON.stringify(list)).not.toMatch(/unknown|tokenHash|userAgent/);
    expect(list[1]!.id).toBe((await rowOf(other.token)).id);
  });

  it('can be ended one by one, but only the own ones', async () => {
    const [{ user: a }, { user: b }] = [await createOwner(db), await createOwner(db)];
    const [mine, theirs] = [await createSession(db, a.id), await createSession(db, b.id)];
    const theirId = (await rowOf(theirs.token)).id;
    for (const id of [theirId, 'not-an-id', "' or 1=1 --"])
      await expect(endSession(db, a.id, id)).rejects.toMatchObject({ status: 404 });
    expect(await getSessionUser(db, theirs.token)).not.toBeNull();
    await endSession(db, a.id, (await rowOf(mine.token)).id);
    expect(await getSessionUser(db, mine.token)).toBeNull();
  });

  it('can all be ended except the current one', async () => {
    const [{ user: a }, { user: b }] = [await createOwner(db), await createOwner(db)];
    const [keep, x, y] = [1, 2, 3].map(() => createSession(db, a.id));
    const theirs = await createSession(db, b.id);
    const keepId = (await rowOf((await keep!).token)).id;
    const [xt, yt] = [(await x!).token, (await y!).token];
    expect(await endOtherSessions(db, a.id, keepId)).toBe(2);
    expect(await getSessionUser(db, (await keep!).token)).not.toBeNull();
    expect(await getSessionUser(db, xt)).toBeNull();
    expect(await getSessionUser(db, yt)).toBeNull();
    expect(await getSessionUser(db, theirs.token)).not.toBeNull();
  });

  it('are deleted once they no longer count, and only then', async () => {
    const { user } = await createOwner(db);
    const [ok, idle, ended] = [
      await createSession(db, user.id),
      await createSession(db, user.id),
      await createSession(db, user.id),
    ];
    await change(idle.token, { lastSeenAt: ago(getConfig().SESSION_IDLE_HOURS * HOUR + 1000) });
    await change(ended.token, { expiresAt: ago(1000) });
    expect((await cleanUp(db, { jobDays: 0, emailDays: 0 })).sessions).toBeGreaterThanOrEqual(2);
    const left = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(left.map((s) => s.tokenHash)).toEqual([sha256(ok.token)]);
  });
});
