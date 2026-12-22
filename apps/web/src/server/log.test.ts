import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { log } from './log';

describe('log', () => {
  afterEach(() => vi.restoreAllMocks());

  function logged(err: unknown): Record<string, unknown> {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    log.error('failed', { err });
    return JSON.parse(spy.mock.calls[0]![0] as string) as Record<string, unknown>;
  }

  it('names the database error but not the values of the query', () => {
    const cause = Object.assign(new Error('duplicate key value'), { code: '23505' });
    const err = new DrizzleQueryError(
      'insert into users (email) values ($1)',
      ['taro@example.co.jp', 'two\nlines'],
      cause,
    );
    for (const value of [err, String(err)]) {
      const line = logged(value);
      expect(JSON.stringify(line)).toContain('insert into users');
      expect(JSON.stringify(line)).not.toContain('taro@example.co.jp');
      expect(JSON.stringify(line)).not.toContain('lines');
      vi.restoreAllMocks();
    }
    // The database can quote a value in its message, so only the code of it is kept
    expect(logged(err).err).toMatchObject({ cause: { code: '23505' } });
    expect(JSON.stringify(logged(err).err)).not.toContain('duplicate key value');
  });

  it('keeps the message, the stack and the cause of other errors', () => {
    const line = logged(new Error('plain', { cause: new Error('connect ECONNREFUSED') }));
    expect(line.err).toMatchObject({
      name: 'Error',
      message: 'plain',
      cause: { message: 'connect ECONNREFUSED' },
    });
    expect((line.err as { stack: string }).stack).toContain('log.test.ts');
  });
});
