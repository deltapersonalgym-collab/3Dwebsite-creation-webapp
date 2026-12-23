import pg from 'pg';

/**
 * 試験用DBを削除する。2つの方法を交互に試す。WITH (FORCE) はほかの接続（PgBouncer に残った接続など）を
 * 切るが、非特権ロールでは、自動VACUUMのワーカーがいると何も切らずに 42501 で終わる。通常の DROP は、
 * 自動VACUUMには終了を求めるが、ほかの接続は切らない（55006）。
 */
export async function dropDatabase(adminUrl: string, dbName: string): Promise<void> {
  if (!/^mirai_(test|e2e)[a-z0-9_]*$/.test(dbName)) throw new Error(`試験用以外のDB名: ${dbName}`);
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await c.query(
          attempt % 2 === 0
            ? `drop database if exists "${dbName}" with (force)`
            : `drop database if exists "${dbName}"`,
        );
        return;
      } catch (err) {
        const code = (err as { code?: string }).code;
        // 42501: 他ロールのプロセスを終了できない / 55006: 他のセッションが使用中
        if (attempt >= 10 || (code !== '42501' && code !== '55006')) throw err;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
  } finally {
    await c.end();
  }
}
