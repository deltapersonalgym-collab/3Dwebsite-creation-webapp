/**
 * 運用の管理コマンド（本番イメージでは `node apps/web/dist/admin.mjs ...`）。
 *
 *   operator grant <メールアドレス>   運営者（拡張の審査・停止・掲載の管理）にする
 *   operator revoke <メールアドレス>  運営者から外す
 *   operator list                     運営者の一覧
 *   plan grant <組織> <プラン> [メモ]   個別の契約（請求書払いなど）を設定する
 *   plan revoke <組織>                個別の契約をやめる
 *   billing reconcile [組織]          決済サービスの状態と照合し、差を直して報告する
 *   ops test-alert                    運営者への知らせ（ログとメール）を試験として出す
 *   ai reconcile <file> [--dry-run]   推論サービスの利用の記録と照合し、押さえたままの推論を精算する（P1-D13-5）
 *   db doctor                         データベースの接続・権限・分離・マイグレーションを診断する（読むだけ）
 *
 * 変更は監査ログに残す（実行者は「運用のコマンド」として記録する）。
 */
import { loadEnv } from './env-loader';

loadEnv();

// Before the rest: it has to work while the other settings are still missing
if (process.argv[2] === 'db' && process.argv[3] === 'doctor') {
  const { runDoctor, formatReport } = await import('./db/doctor');
  const { muteLog } = await import('./log');
  muteLog();
  const report = await runDoctor(process.env);
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
}

const { getConfig } = await import('./config');
const { createDb, dbOptions } = await import('./db/client');
const { runAdminCommand } = await import('./admin');

const config = getConfig();
const state = createDb(config.DATABASE_URL, { ...dbOptions(config, 'admin'), max: 1 });
let code = 0;
try {
  const out = await runAdminCommand(state.db, process.argv.slice(2));
  console.log(out.message);
  code = out.code;
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  code = 1;
} finally {
  await state.pool.end();
}
process.exit(code);
