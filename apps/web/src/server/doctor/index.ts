/**
 * `doctor`: checks the settings and every service outside of voxigon with one command, before the launch and when
 * something looks wrong. Nothing in it costs money or reaches a customer: it writes and deletes one small file in the
 * storage, logs in to the mail server, and otherwise only reads.
 */
import { ConfigError, inspectConfig, type AppConfig } from '../config';
import { runDoctor as runDatabaseDoctor } from '../db/doctor';
import { createDnsLookup, type DnsLookup } from '../domains/dns';
import { checkAddresses, checkCertificates } from './addresses';
import { checkBilling } from './billing';
import { checkOperation } from './operation';
import { newReport, type DoctorReport } from './report';
import { checkInference, checkMail, checkRuntime, checkStorage } from './services';

export const DOCTOR_USAGE = '  doctor [--mail <メールアドレス>]';

export interface DoctorOptions {
  /** Sends one mail to this address */
  mailTo?: string;
  fetchImpl?: typeof fetch;
  dns?: DnsLookup;
}

export async function runDoctor(
  env: Record<string, string | undefined>,
  options: DoctorOptions = {},
): Promise<DoctorReport> {
  const report = newReport();
  const settings = report.section('設定（環境変数）');
  let config: AppConfig;
  try {
    const read = inspectConfig(env);
    config = read.config;
    for (const problem of read.problems) settings('error', '必要な値', problem);
    if (read.problems.length === 0)
      settings('ok', '必要な値', `${config.APP_ENV} に必要な値はそろっています`);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    for (const problem of err.problems) settings('error', '値の書き方', problem);
    return report.finish();
  }
  if (config.CSP_MODE === 'report-only')
    settings(
      'warn',
      'CSP_MODE',
      'report-only です。csp.violation のログが出なくなったら、enforce に変えてください',
    );
  if (config.DATA_ENCRYPTION_KEY_PREVIOUS)
    settings(
      'warn',
      'DATA_ENCRYPTION_KEY_PREVIOUS',
      '前の鍵が残っています。ops reencrypt が終わったら外してください',
    );
  if (config.LOG_LEVEL === 'debug' && config.APP_ENV === 'production')
    settings(
      'warn',
      'LOG_LEVEL',
      'debug です。メールの本文がログに残ることがあるため、info に変えてください',
    );

  report.include(await runDatabaseDoctor(env));

  const doFetch = options.fetchImpl ?? fetch;
  const dns = options.dns ?? createDnsLookup(config.DNS_SERVERS);
  // Each check has its own section, so they can run at the same time and still stand in this order
  await Promise.all([
    checkStorage(report.section('ファイルの保存先'), config, doFetch),
    checkMail(report.section('メール'), config, dns, options.mailTo),
    checkBilling(report.section('決済'), config, doFetch),
    checkInference(report.section('AI の推論'), config, doFetch),
    checkAddresses(report.section('アドレス（配備の後に確かめる）'), config, dns, doFetch),
    checkCertificates(report.section('証明書'), config, doFetch),
    checkRuntime(report.section('公開に使うファイル'), config),
    checkOperation(report.section('運用'), config),
  ]);
  return report.finish();
}
