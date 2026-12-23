import { eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner } from '../../../test/factories';
import { errorResponse } from '../http';
import { enqueueJob, getJob } from '../jobs/queue';
import { JobWorker } from '../jobs/worker';
import { log } from '../log';
import { isWrongValue } from './query-error';
import { organizations, users } from './schema';
import { withOrg, withSystem } from './tenant';

const { db, close } = testDb();
afterAll(close);
afterEach(() => vi.restoreAllMocks());

const failure = (p: Promise<unknown>) =>
  p.then(
    () => expect.fail('must fail'),
    (err: Error) => err,
  );
const SECRET = 'scrypt$do-not-write-this-down';

describe('errors of the database', () => {
  it('leave a transaction without the values of the query, but say what was violated', async () => {
    const { user, ctx } = await createOwner(db);
    const taken = { email: user.email, displayName: 'x', passwordHash: SECRET };
    for (const run of [
      () => withSystem(db, (tx) => tx.insert(users).values(taken)),
      () => withOrg(db, ctx.orgId, (tx) => tx.insert(users).values(taken)),
    ]) {
      const err = await failure(run());
      expect(err.message).toMatch(/23505.*email/);
      const all = [err.message, err.stack, JSON.stringify(err)].join('\n');
      expect(all).not.toContain(SECRET);
      expect(all).not.toContain(user.email);
      expect(err.stack).toContain('query-error.test');
    }
  });

  it('do not take values into the log', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    const { user } = await createOwner(db);
    const err = await failure(
      db.insert(users).values({ email: user.email, displayName: 'x', passwordHash: SECRET }),
    );
    log.error('failed', { err });
    const [line] = lines;
    expect(line).not.toContain(SECRET);
    expect(line).not.toContain(user.email);
    expect(JSON.parse(line!).err).toMatchObject({
      message: expect.stringContaining('23505'),
      query: expect.stringContaining('insert into "users"'),
    });
  });

  it('do not take values into the record of a failed job, which operators get by mail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { user } = await createOwner(db);
    const type = `test.values.${user.id}`;
    const { job } = await enqueueJob(db, { type, maxAttempts: 1 });
    const reported: string[] = [];
    await new JobWorker({
      db,
      handlers: [
        {
          type,
          run: () =>
            db.insert(users).values({ email: user.email, displayName: 'x', passwordHash: SECRET }),
        },
      ],
      onJobFailed: async (_job, f) => reported.push(f.message),
    }).runOnce();
    const recorded = (await getJob(db, job.id))?.lastError?.message;
    expect(reported).toEqual([recorded]);
    expect(recorded).toContain('23505');
    expect(recorded).not.toContain(SECRET);
  });

  it('name other problems in the words of the database', async () => {
    const err = await failure(withSystem(db, (tx) => tx.execute('select * from no_such_table')));
    expect(err.message).toContain('no_such_table');
  });
});

describe('values the database cannot take', () => {
  it.each([
    ['a NUL character', () => db.select().from(users).where(eq(users.email, 'a\0b'))],
    [
      'an ID that is none',
      () =>
        db
          .select()
          .from(organizations)
          .where(eq(organizations.id, '-'.repeat(36))),
    ],
  ])('%s is a mistake of the request (400), not of the server', async (_name, query) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const err = await failure(query());
    expect(isWrongValue(err)).toBe(true);
    const res = errorResponse(err);
    expect([res.status, (await res.json()).error.code]).toEqual([400, 'bad_request']);
  });

  it('a broken rule stays an error of the server', async () => {
    const { user } = await createOwner(db);
    const err = await failure(
      db.insert(users).values({ email: user.email, displayName: 'x', passwordHash: 'x' }),
    );
    expect(isWrongValue(err)).toBe(false);
  });
});
