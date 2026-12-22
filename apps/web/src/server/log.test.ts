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
    expect(logged(err).err).toMatchObject({
      cause: { message: 'duplicate key value', code: '23505' },
    });
  });

  it('keeps the message and the stack of other errors', () => {
    const line = logged(new Error('plain'));
    expect(line.err).toMatchObject({ name: 'Error', message: 'plain' });
    expect((line.err as { stack: string }).stack).toContain('log.test.ts');
  });
});
