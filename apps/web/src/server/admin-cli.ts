/**
 * 運用の管理コマンド（本番イメージでは `node apps/web/dist/admin.mjs ...`）。
 *
 *   operator grant <メールアドレス>   運営者（拡張の審査・停止・掲載の管理）にする
 *   operator revoke <メールアドレス>  運営者から外す
 *   operator list                     運営者の一覧
 *   two-factor status <メールアドレス>  2段階認証の状態
 *   two-factor reset <メールアドレス> <理由>  2段階認証を解除する（電話もリカバリーコードもなくした人のため）
 *   site stop <アドレス> <理由>        サイトの公開を止める（規約の「利用の停止」。理由は所有者に伝わる）
 *   site resume <アドレス>             サイトの停止を解除する
 *   account disable <メールアドレス> <理由>  アカウントを止める（サイトは公開されたまま）
 *   account enable <メールアドレス>    アカウントの停止を解除する
 *   mail list                         送信を待っているメールと、送れなかったメールの一覧
 *   mail retry <ID|all>               送れなかったメールを送り直す（リンクの期限が切れたものを除く）
 *   plan grant <組織> <プラン> [メモ]   個別の契約（請求書払いなど）を設定する
 *   plan limits <組織> [sites=150 …]  Enterprise の契約の上限を組織ごとに決める
 *   plan revoke <組織>                個別の契約を今日で終える
 *   billing setup [--apply]           決済サービスに商品・価格・ポータル・Webhook を用意する（T-105）
 *   billing reconcile [組織]          決済サービスの状態と照合し、差を直して報告する
 *   ops test-alert                    運営者への知らせ（ログとメール）を試験として出す
 *   ops reencrypt                     保存した秘密を今の DATA_ENCRYPTION_KEY で暗号化し直す
 *   ai reconcile <file> [--dry-run]   推論サービスの利用の記録と照合し、押さえたままの推論を精算する（P1-D13-5）
 *   doctor [--mail <アドレス>]         設定と外部のサービスをまとめて点検する（本番の公開の前に実行する。docs/LAUNCH.md）
 *   db doctor                         データベースの接続・権限・分離・マイグレーションを診断する（読むだけ）
 *
 * 変更は監査ログに残す（実行者は「運用のコマンド」として記録する）。
 */
import { loadEnv } from './env-loader';

loadEnv();

const argv = process.argv.slice(2);
// These three come before getConfig(): they have to work while other settings are still missing
if (argv[0] === 'billing' && argv[1] === 'setup') {
  // It prints values that getConfig() would ask for, and it needs no database
  const { runBillingSetup } = await import('./billing/setup');
  const out = await runBillingSetup(process.env, argv.slice(2)).catch((err: unknown) => ({
    code: 1,
    message: err instanceof Error ? err.message : String(err),
  }));
  console.log(out.message);
  process.exit(out.code);
}
if (argv[0] === 'db' && argv[1] === 'doctor') {
  const { runDoctor } = await import('./db/doctor');
  const { formatReport } = await import('./doctor/report');
  const { muteLog } = await import('./log');
  muteLog();
  const report = await runDoctor(process.env);
  console.log(formatReport(report, 'データベースの診断'));
  process.exit(report.ok ? 0 : 1);
}
if (argv[0] === 'doctor') {
  const { runDoctor, DOCTOR_USAGE } = await import('./doctor');
  const { formatReport } = await import('./doctor/report');
  const { muteLog } = await import('./log');
  const [flag, mailTo, ...more] = argv.slice(1);
  if ((flag && flag !== '--mail') || (flag && !mailTo?.includes('@')) || more.length) {
    console.log(['使い方:', DOCTOR_USAGE].join('\n'));
    process.exit(2);
  }
  muteLog();
  const report = await runDoctor(process.env, { mailTo });
  console.log(formatReport(report, '設定と外部のサービスの点検'));
  process.exit(report.ok ? 0 : 1);
}

const { getConfig } = await import('./config');
const { createDb, dbOptions } = await import('./db/client');
const { runAdminCommand } = await import('./admin');

const config = getConfig();
const state = createDb(config.DATABASE_URL, { ...dbOptions(config, 'admin'), max: 1 });
let code = 0;
try {
  const out = await runAdminCommand(state.db, argv);
  console.log(out.message);
  code = out.code;
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  code = 1;
} finally {
  await state.pool.end();
}
process.exit(code);
