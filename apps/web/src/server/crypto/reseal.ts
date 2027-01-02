/**
 * The second step of changing DATA_ENCRYPTION_KEY. While DATA_ENCRYPTION_KEY_PREVIOUS is set, both keys open stored
 * secrets; this seals all of them with the new key, so that the previous one can be dropped (docs/OPERATIONS.md).
 */
import { sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { withSystem } from '../db/tenant';
import { resealOwned, resealSecret } from './secrets';

/** Every column that holds something encrypted. reseal.test.ts compares this with the database */
export const SEALED_COLUMNS: { table: string; column: string; owner?: string; purpose?: string }[] =
  [
    { table: 'site_form_settings', column: 'webhook_secret_enc' },
    { table: 'site_search_connections', column: 'refresh_token_enc' },
    { table: 'extensions', column: 'secret_enc' },
    { table: 'extension_installations', column: 'secret_settings_enc' },
    { table: 'user_two_factor', column: 'secret_enc', owner: 'user_id', purpose: 'two-factor' },
    // The value that the health check opens to see whether the key is right
    { table: 'platform_state', column: 'value' },
  ];

export interface ResealResult {
  resealed: number;
  /** Already sealed with the new key */
  current: number;
  /** Neither key opens these. Keep the previous key until this is explained */
  unreadable: { table: string; rows: number }[];
}

export async function resealAll(db: Database): Promise<ResealResult> {
  const result: ResealResult = { resealed: 0, current: 0, unreadable: [] };
  for (const c of SEALED_COLUMNS) {
    const table = sql.identifier(c.table);
    const column = sql.identifier(c.column);
    await withSystem(db, async (tx) => {
      const rows = await tx.execute<{ at: string; value: string; owner: string | null }>(sql`
        select ctid::text as at, ${column} as value, ${c.owner ? sql`${sql.identifier(c.owner)}::text` : sql`null`} as owner
        from ${table} where ${column} like 'v_.%' for update`);
      let unreadable = 0;
      for (const r of rows.rows) {
        let sealed: string | null;
        try {
          sealed =
            r.owner && c.purpose ? resealOwned(c.purpose, r.owner, r.value) : resealSecret(r.value);
        } catch {
          unreadable++;
          continue;
        }
        if (sealed === null) {
          result.current++;
          continue;
        }
        await tx.execute(sql`update ${table} set ${column} = ${sealed} where ctid = ${r.at}::tid`);
        result.resealed++;
      }
      if (unreadable) result.unreadable.push({ table: c.table, rows: unreadable });
    });
  }
  return result;
}
