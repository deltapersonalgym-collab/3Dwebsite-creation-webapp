import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { Database } from '../src/server/db/client';
import { emailOutbox } from '../src/server/db/schema';
import { signUp } from '../src/server/services/accounts';
import { resolveOrgContext } from '../src/server/services/context';

export const PASSWORD = 'correct-horse-battery-staple';

export function uniqueEmail(prefix = 'user') {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.test`;
}

/** 利用者と最初の組織（所有者）を作り、組織コンテキストを返す。 */
export async function createOwner(db: Database, opts: { orgName?: string; email?: string } = {}) {
  const email = opts.email ?? uniqueEmail('owner');
  const { user, org } = await signUp(db, {
    email,
    password: PASSWORD,
    displayName: 'テスト 太郎',
    orgName: opts.orgName ?? 'テスト組織',
  });
  const ctx = await resolveOrgContext(db, user.id, org.id, 'org.view');
  return { user, org, ctx };
}

export async function lastEmailTo(db: Database, to: string) {
  const [mail] = await db
    .select()
    .from(emailOutbox)
    .where(eq(emailOutbox.toAddress, to))
    .orderBy(desc(emailOutbox.createdAt))
    .limit(1);
  return mail;
}

export function tokenFrom(text: string): string {
  const m = text.match(/token=([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('メール本文にトークンがありません');
  return m[1]!;
}

/** 1x1 の PNG（試験用の素材） */
export const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** 最小の GLB ヘッダー（試験用。中身の妥当性は M03 で検証） */
export function minimalGlb(): Buffer {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }).padEnd(28, ' '));
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length, 8);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(json.length, 0);
  chunk.write('JSON', 4, 'latin1');
  return Buffer.concat([header, chunk, json]);
}
