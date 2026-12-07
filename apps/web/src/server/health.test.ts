import { afterAll, describe, expect, it } from 'vitest';
import { closeDb } from './db/client';
import { healthReport } from './health';

afterAll(closeDb);

describe('healthReport', () => {
  it('DB・マイグレーション・ストレージがすべて正常なら ok', async () => {
    const r = await healthReport();
    expect(r.checks).toEqual({
      database: 'ok',
      migrations: 'ok',
      storage: 'ok',
      tenantIsolation: 'ok',
    });
    expect(r.status).toBe('ok');
    expect(r.env).toBe('test');
  });
});
