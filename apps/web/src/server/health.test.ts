import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { sealSecret } from './crypto/secrets';
import { closeDb, getDb } from './db/client';
import { listMigrations, type Migration } from './db/migrations';
import { platformState } from './db/schema';
import { checkHealth, healthReport, keyOpensAny } from './health';
import { getStorage } from './storage';

afterAll(closeDb);

describe('checkHealth', () => {
  it('DB・マイグレーション・ストレージ・RLS・暗号化の鍵がすべて正常なら ok', async () => {
    const r = await checkHealth();
    expect(r.checks).toEqual({
      database: 'ok',
      migrations: 'ok',
      storage: 'ok',
      tenantIsolation: 'ok',
      encryptionKey: 'ok',
    });
    expect(r.status).toBe('ok');
    expect(r.env).toBe('test');
  });

  it('is degraded while the database lacks a migration of this version', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mirai-migrations-'));
    const known = listMigrations();
    const version = async (entries: Migration[]) => {
      await mkdir(path.join(dir, 'meta'), { recursive: true });
      await writeFile(path.join(dir, 'meta/_journal.json'), JSON.stringify({ entries }));
      return (await checkHealth()).checks.migrations;
    };
    vi.stubEnv('MIGRATIONS_DIR', dir);
    try {
      expect(await version([...known, { tag: '9999_later', when: 9_999_999_999_999 }])).toBe(
        'error',
      );
      // The version before: a newer one has already changed the database
      expect(await version(known.slice(0, -1))).toBe('ok');
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true });
    }
  });

  it('保存済みの確認用の値を今の鍵で復号できなければ（別の鍵で復元・起動した）degraded', async () => {
    const db = getDb();
    await checkHealth(); // 初回に確認用の値を保存する
    const [row] = await db
      .select()
      .from(platformState)
      .where(eq(platformState.key, 'encryption_key_check'));
    expect(row?.value).toMatch(/^v1\./);
    try {
      // 別の鍵で暗号化された値の代わりに、別の文字列・壊れた値を置く
      for (const value of [sealSecret('another-environment'), 'v1.AAAA.BBBB.CCCC']) {
        await db
          .update(platformState)
          .set({ value })
          .where(eq(platformState.key, 'encryption_key_check'));
        const r = await checkHealth();
        expect(r.checks.encryptionKey).toBe('error');
        expect(r.status).toBe('degraded');
      }
    } finally {
      await db
        .update(platformState)
        .set({ value: row!.value })
        .where(eq(platformState.key, 'encryption_key_check'));
    }
    expect((await checkHealth()).checks.encryptionKey).toBe('ok');
  });

  it('確認用の値を初めて作るときは、保存済みの秘密を今の鍵で1件でも復号できることを確かめる', () => {
    const good = sealSecret('crm-webhook-secret');
    // 別の鍵で暗号化された値（認証タグが合わない）
    const [v, iv, ct] = good.split('.');
    const foreign = `${v}.${iv}.${ct}.${Buffer.alloc(16).toString('base64url')}`;
    expect(keyOpensAny([])).toBe(true);
    expect(keyOpensAny([good])).toBe(true);
    expect(keyOpensAny([foreign, good])).toBe(true); // 1件だけ壊れていても止めない
    expect(keyOpensAny([foreign, foreign])).toBe(false); // どれも開けない＝鍵が違う
    expect(keyOpensAny(['not-sealed'])).toBe(false);
  });
});

describe('healthReport', () => {
  it('checks once for everybody who asks at the same time or soon after', async () => {
    const put = vi.spyOn(getStorage(), 'check');
    try {
      vi.useFakeTimers({ toFake: ['Date'] });
      const [first, second] = await Promise.all([healthReport(), healthReport()]);
      expect(second).toBe(first);
      vi.advanceTimersByTime(4_000);
      expect(await healthReport()).toBe(first);
      expect(put).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(2_000);
      expect((await healthReport()).time).not.toBe(first.time);
      expect(put).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      put.mockRestore();
    }
  });
});
