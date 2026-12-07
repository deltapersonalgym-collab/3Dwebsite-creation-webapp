import pg from 'pg';

/**
 * 試験用DBを削除する。非特権ロールでは WITH (FORCE) が自動VACUUMのワーカーを終了できず
 * 42501 になることがあるため、通常の DROP（自動VACUUMには終了を要求する）で再試行する。
 */
export async function dropDatabase(adminUrl: string, dbName: string): Promise<void> {
  if (!/^mirai_(test|e2e)[a-z0-9_]*$/.test(dbName)) throw new Error(`試験用以外のDB名: ${dbName}`);
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await c.query(
          attempt === 0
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
