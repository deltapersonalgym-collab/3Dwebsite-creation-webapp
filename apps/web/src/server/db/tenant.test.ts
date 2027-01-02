import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { AppError, notFound } from '../errors';
import { databaseErrorCode } from './errors';
import { organizations } from './schema';
import { asSystemWithin, withOrg, withSystem, type Tx } from './tenant';

const { db, close } = testDb();
afterAll(close);

/** Whether a statement sees the rows of every organization from here on */
async function seesEverything(tx: Tx): Promise<boolean> {
  const { rows } = await tx.execute<{ v: string | null }>(
    sql`select current_setting('app.bypass_rls', true) as v`,
  );
  return rows[0]?.v === 'on';
}

const inOrgOf = <T>(fn: (tx: Tx) => Promise<T>) => withOrg(db, randomUUID(), fn);
/** The database refuses the value, which aborts the transaction */
const badStatement = (tx: Tx) =>
  tx.select().from(organizations).where(eq(organizations.id, 'not a uuid'));
const codeOf = (work: Promise<unknown>) => work.then(() => 'no error', databaseErrorCode);

describe('a part of a transaction that sees every organization', () => {
  it('hands on the error of the database that ended it, not the one of the statement after it', async () => {
    expect(await codeOf(inOrgOf((tx) => asSystemWithin(tx, () => badStatement(tx))))).toBe('22P02');
    expect(await codeOf(withSystem(db, (tx) => asSystemWithin(tx, () => badStatement(tx))))).toBe(
      '22P02',
    );
  });

  it('ends with an error of the application as well, before whoever catches it goes on', async () => {
    await inOrgOf(async (tx) => {
      const gone = notFound('拡張');
      const caught = await asSystemWithin(tx, () => Promise.reject(gone)).catch((e: unknown) => e);
      expect(caught).toBe(gone);
      expect(await seesEverything(tx)).toBe(false);
    });
    // In a transaction that sees everything anyway it stays that way
    await withSystem(db, async (tx) => {
      const failed = asSystemWithin(tx, () => Promise.reject(notFound('拡張')));
      await expect(failed).rejects.toBeInstanceOf(AppError);
      expect(await seesEverything(tx)).toBe(true);
    });
  });

  it('leaves the rest of the transaction usable and narrow when a savepoint takes the error', async () => {
    await inOrgOf(async (tx) => {
      // The savepoint is around it …
      expect(
        await codeOf(tx.transaction((inner) => asSystemWithin(inner, () => badStatement(inner)))),
      ).toBe('22P02');
      expect(await seesEverything(tx)).toBe(false);
      // … or in it
      expect(await codeOf(asSystemWithin(tx, () => tx.transaction(badStatement)))).toBe('22P02');
      expect(await seesEverything(tx)).toBe(false);
      await asSystemWithin(tx, async () => {
        expect(await codeOf(tx.transaction(badStatement))).toBe('22P02');
        expect(await seesEverything(tx)).toBe(true);
      });
      expect(await seesEverything(tx)).toBe(false);
    });
  });

  it('says that the transaction is over when its own code has swallowed the error', async () => {
    const work = inOrgOf((tx) => asSystemWithin(tx, () => badStatement(tx).catch(() => [])));
    expect(await codeOf(work)).toBe('25P02');
  });
});
