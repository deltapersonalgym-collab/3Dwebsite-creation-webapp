import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner } from '../../../test/factories';
import { actor, enableTwoFactor } from '../../../test/two-factor';
import { runAdminCommand } from '../admin';
import { totpCode, totpStep } from '../auth/totp';
import { resetConfigForTests } from '../config';
import { userTwoFactor } from '../db/schema';
import { checkSecondFactor } from '../services/two-factor';
import { SEALED_COLUMNS } from './reseal';
import { openOwned, openSecret, sealSecret, signToken, verifyToken } from './secrets';

const { db, close } = testDb();
afterAll(close);

const env = { ...process.env };
const keys = (current: string, previous?: string) => {
  process.env.DATA_ENCRYPTION_KEY = current;
  if (previous) process.env.DATA_ENCRYPTION_KEY_PREVIOUS = previous;
  else delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
  resetConfigForTests();
};
afterEach(() => {
  process.env = { ...env };
  resetConfigForTests();
});
const OLD = 'old-key-old-key-old-key-old-key-old-key';
const NEW = 'new-key-new-key-new-key-new-key-new-key';

describe('changing DATA_ENCRYPTION_KEY', () => {
  it('knows every column that holds something encrypted', async () => {
    const r = await db.execute<{ t: string; c: string }>(
      sql`select table_name as t, column_name as c from information_schema.columns where table_schema = 'public' and column_name like '%\\_enc'`,
    );
    const listed = SEALED_COLUMNS.filter((c) => c.table !== 'platform_state');
    expect(r.rows.map((x) => `${x.t}.${x.c}`).sort()).toEqual(
      listed.map((c) => `${c.table}.${c.column}`).sort(),
    );
  });

  it('opens values and tokens of both keys meanwhile, and writes with the new one', () => {
    keys(OLD);
    const [secret, token] = [sealSecret('hello'), signToken('t', { a: 1 })];
    keys(NEW);
    expect(() => openSecret(secret)).toThrow();
    expect(verifyToken('t', token)).toBeNull();
    keys(NEW, OLD);
    expect(openSecret(secret)).toBe('hello');
    expect(verifyToken('t', token)).toEqual({ a: 1 });
    expect(verifyToken('other', token)).toBeNull();
    const fresh = sealSecret('hello');
    keys(NEW);
    expect(openSecret(fresh)).toBe('hello');
  });

  it('keeps two-factor login working at every step', async () => {
    const { user } = await createOwner(db);
    keys(OLD);
    await enableTwoFactor(db, user);
    const read = async () =>
      (await db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, user.id)))[0]!;
    const old = await read();
    const { plain } = openOwned('two-factor', user.id, old.secretEnc);

    keys(NEW, OLD);
    expect(openOwned('two-factor', user.id, old.secretEnc)).toEqual({ plain, outdated: true });
    await checkSecondFactor(db, actor(user), totpCode(plain, totpStep()));
    // Using it was enough to store it with the new key
    keys(NEW);
    expect(openOwned('two-factor', user.id, (await read()).secretEnc)).toEqual({
      plain,
      outdated: false,
    });
  });

  it('is finished by a command, after which the previous key can be dropped', async () => {
    const { user } = await createOwner(db);
    keys(OLD);
    await enableTwoFactor(db, user);
    keys(NEW, OLD);
    // The database is shared with other test files, whose values neither of these keys opens: the command says so
    const r = await runAdminCommand(db, ['ops', 'reencrypt']);
    expect(r.message).toMatch(/暗号化し直した値：[1-9]\d*件/);
    expect(r.message).toMatch(
      r.code === 0
        ? /切れてから、DATA_ENCRYPTION_KEY_PREVIOUS を外してください$/
        : /外さないでください$/,
    );
    keys(NEW);
    const [row] = await db.select().from(userTwoFactor).where(eq(userTwoFactor.userId, user.id));
    expect(openOwned('two-factor', user.id, row!.secretEnc).outdated).toBe(false);
  });
});
