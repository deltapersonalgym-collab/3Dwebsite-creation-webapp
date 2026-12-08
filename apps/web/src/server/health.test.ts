import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { sealSecret } from './crypto/secrets';
import { closeDb, getDb } from './db/client';
import { platformState } from './db/schema';
import { healthReport, keyOpensAny } from './health';

afterAll(closeDb);

describe('healthReport', () => {
  it('DB・マイグレーション・ストレージ・RLS・暗号化の鍵がすべて正常なら ok', async () => {
    const r = await healthReport();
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

  it('保存済みの確認用の値を今の鍵で復号できなければ（別の鍵で復元・起動した）degraded', async () => {
    const db = getDb();
    await healthReport(); // 初回に確認用の値を保存する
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
        const r = await healthReport();
        expect(r.checks.encryptionKey).toBe('error');
        expect(r.status).toBe('degraded');
      }
    } finally {
      await db
        .update(platformState)
        .set({ value: row!.value })
        .where(eq(platformState.key, 'encryption_key_check'));
    }
    expect((await healthReport()).checks.encryptionKey).toBe('ok');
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
