import { sql } from 'drizzle-orm';
import { getConfig, type AppConfig } from '../config';
import { openSecret } from '../crypto/secrets';
import { createDb, dbOptions, type Database } from '../db/client';
import { databaseErrorCode } from '../db/errors';
import { withSystem } from '../db/tenant';
import { KEY_CHECK, KEY_CHECK_PLAIN } from '../health';
import { stuckMail } from '../mail/outbox';
import { MAINTENANCE_JOB } from '../services/maintenance';
import type { Add } from './report';

/** What only the data shows: whether the worker runs, whether mails arrive, and who is told about problems */
export async function checkOperation(add: Add, config: AppConfig) {
  const { db, pool } = createDb(config.DATABASE_URL, { ...dbOptions(config, 'admin'), max: 1 });
  try {
    await checkKey(add, db);
    await withSystem(db, async (tx) => {
      const { rows } = await tx.execute<{
        started: boolean;
        waiting: number;
        oldest: number | null;
        operators: number;
        unprotected: number;
        failed: number;
        sent: number;
      }>(sql`
        select
          exists(select 1 from jobs where type = ${MAINTENANCE_JOB}) as started,
          (select count(*)::int from jobs where status = 'queued' and run_at < now() - interval '2 minutes') as waiting,
          (select extract(epoch from now() - min(run_at))::int from jobs where status = 'queued' and run_at < now()) as oldest,
          (select count(*)::int from users where platform_role = 'operator') as operators,
          (select count(*)::int from users u where platform_role = 'operator' and not exists (
            select 1 from user_two_factor t where t.user_id = u.id and t.confirmed_at is not null)) as unprotected,
          -- A mail is given up a day after it was written
          (select count(*)::int from email_outbox where status = 'failed' and created_at > now() - interval '2 days') as failed,
          (select count(*)::int from email_outbox where status = 'sent' and created_at > now() - interval '2 days') as sent`);
      const r = rows[0]!;
      if (!r.started)
        add(
          'error',
          'ワーカー',
          '一度も動いていません。公開・メール・AI はワーカーが行うため、ワーカーのログを確かめてください',
        );
      else if (r.waiting > 0)
        add(
          'error',
          'ワーカー',
          `${r.waiting} 件のジョブが2分以上待っています（最も長いもので ${Math.round((r.oldest ?? 0) / 60)} 分）。ワーカーが動いているかを確かめてください`,
        );
      else add('ok', 'ワーカー', '待たされているジョブはありません');

      if (r.operators === 0)
        add(
          'warn',
          '運営者',
          'いません。障害の知らせと相談が届かないため、operator grant <メールアドレス> で付けてください',
        );
      else if (r.unprotected > 0)
        add(
          'warn',
          '運営者',
          `${r.operators} 人のうち ${r.unprotected} 人が、2段階認証を設定していません`,
        );
      else add('ok', '運営者', `${r.operators} 人（全員が2段階認証を設定済み）`);

      const stuck = await stuckMail(tx);
      const problems = [
        ...(stuck ? [`15分以上待っているものが ${stuck.waiting} 通`] : []),
        ...(r.failed > 0 ? [`送れなかったものが ${r.failed} 通`] : []),
      ];
      if (problems.length > 0)
        add(
          'warn',
          '送ったメール',
          `この2日に ${r.sent} 通を送りました。${problems.join('、')}あります。管理コマンドの mail list で確かめてください`,
        );
      else add('ok', '送ったメール', `この2日に ${r.sent} 通を送り、失敗はありません`);
    });
  } catch (err) {
    const code = databaseErrorCode(err);
    if (!code) throw err;
    // Before the first deployment there are no tables. The section of the database counts that as the problem
    if (code === '42P01')
      add('info', '運用の状態', '表ができてから確かめます（配備のときに作られます）');
    // The same section says why
    else add('error', '運用の状態', `データベースから読めませんでした（${code}）`);
  } finally {
    await pool.end();
  }
}

/** The key that is set must be the one that the stored secrets are sealed with */
async function checkKey(add: Add, db: Database) {
  try {
    getConfig();
  } catch {
    // Opening a secret needs complete settings
    return add('info', '暗号化の鍵', '設定がそろってから確かめます');
  }
  const { rows } = await db.execute<{ value: string }>(
    sql`select value from platform_state where key = ${KEY_CHECK}`,
  );
  if (!rows[0]) return add('info', '暗号化の鍵', '確認用の値は、最初に動いたときに作られます');
  try {
    if (openSecret(rows[0].value) === KEY_CHECK_PLAIN)
      return add('ok', '暗号化の鍵', '保存した秘密を読める鍵です');
  } catch {
    // Reported below
  }
  add(
    'error',
    '暗号化の鍵',
    'DATA_ENCRYPTION_KEY が、データベースに保存した秘密を暗号化した鍵と違います',
  );
}
