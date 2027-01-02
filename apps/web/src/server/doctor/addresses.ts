import { randomBytes } from 'node:crypto';
import { commaList, type AppConfig } from '../config';
import { CertError, createCertProvider } from '../domains/certs';
import type { DnsLookup } from '../domains/dns';
import { hostRulesFromEnv } from '../publish/hosts';
import type { Add } from './report';
import { TIMEOUT_MS } from './services';

const extraHosts = (config: AppConfig) => [
  ...hostRulesFromEnv({
    APP_BASE_URL: config.APP_BASE_URL,
    APP_EXTRA_HOSTS: config.APP_EXTRA_HOSTS,
  }).extraHosts,
];

/** Whether visitors reach the admin and the published sites, from the DNS to our own answer */
export async function checkAddresses(
  add: Add,
  config: AppConfig,
  dns: DnsLookup,
  doFetch: typeof fetch,
) {
  const app = new URL(config.APP_BASE_URL);
  const health = await answer(doFetch, `${app.origin}/api/health`);
  if ('problem' in health)
    add(
      'error',
      '管理画面',
      `${app.origin} を開けません。DNS と証明書を確かめてください（${health.problem}）`,
    );
  else {
    const body = parse<{ status?: string; env?: string; checks?: Record<string, string> }>(
      health.text,
    );
    const broken = Object.entries(body?.checks ?? {}).filter(([, state]) => state !== 'ok');
    if (!body?.status) add('error', '管理画面', `${app.origin} ${stranger(health.status)}`);
    else if (body.env !== config.APP_ENV)
      add('error', '管理画面', `${app.origin} では、別の環境（${body.env}）が動いています`);
    else if (broken.length)
      add(
        'error',
        '管理画面',
        `動いていますが、異常があります（${broken.map(([name]) => name).join('・')}）`,
      );
    else add('ok', '管理画面', `${app.origin} で動いています`);
  }

  const base = config.SITES_BASE_DOMAIN;
  if (/(^|\.)localhost$/.test(base))
    return add('info', '公開サイト', `${base} は開発用のドメインなので、確かめていません`);
  // Names that people type and that chapter 5 of the launch guide registers. Without the setting, the app takes them
  // for the address of a site that does not exist
  for (const other of [`www.${app.hostname}`, base]) {
    if (other === app.hostname || extraHosts(config).includes(other)) continue;
    const found = await Promise.all([dns.a(other), dns.aaaa(other)]).catch(() => []);
    if (found.flat().length > 0)
      add(
        'warn',
        'APP_EXTRA_HOSTS',
        `${other} は DNS にありますが、APP_EXTRA_HOSTS にありません。開いた人に「サイトが見つかりません」と出ます。APP_EXTRA_HOSTS に足すと、${app.origin} へ移ります`,
      );
  }
  // A name that no site has: only a wildcard answers for it
  const wildcard = `*.${base}`;
  const host = `voxigon-doctor-${randomBytes(4).toString('hex')}.${base}`;
  try {
    const [v4, v6] = await Promise.all([dns.a(host), dns.aaaa(host)]);
    if (v4.length + v6.length === 0)
      return add(
        'error',
        '公開サイト',
        `${wildcard} の DNS の設定がありません。配備先を向く CNAME を追加してください`,
      );
    // Customers point their own domains to these. A wrong one would lead their visitors to the server of a stranger
    for (const [name, told, real] of [
      ['DOMAIN_A_RECORDS', commaList(config.DOMAIN_A_RECORDS), v4],
      ['DOMAIN_AAAA_RECORDS', commaList(config.DOMAIN_AAAA_RECORDS), v6],
    ] as const) {
      const elsewhere = told.filter((address) => !real.map(sameForm).includes(sameForm(address)));
      if (real.length > 0 && elsewhere.length > 0)
        add(
          'warn',
          name,
          `${elsewhere.join('・')} は、${wildcard} の向き先（${real.join('・')}）と違います。お客様に案内する独自ドメインの向き先なので、fly ips list の番号と比べてください`,
        );
    }
    if (v6.length === 0)
      add(
        'warn',
        '公開サイトの IPv6',
        `${wildcard} に IPv6 のアドレスがありません。Fly.io では、お客様の独自ドメインの証明書を発行できないことがあります`,
      );
  } catch (err) {
    return add('error', '公開サイト', `DNS を確かめられません（${(err as Error).message}）`);
  }
  const site = await answer(doFetch, `https://${host}/_m/health`);
  if ('problem' in site)
    add(
      'error',
      '公開サイト',
      `https://${wildcard} を開けません。ワイルドカードの証明書を確かめてください（${site.problem}）`,
    );
  else if (site.status === 404 && site.text.includes('サイトが見つかりません'))
    add('ok', '公開サイト', `${wildcard} に届きます`);
  else add('error', '公開サイト', `${wildcard} ${stranger(site.status)}`);
}

/** An IPv6 address can be written in several ways (2001:DB8:0::10, 2001:db8::10) */
const sameForm = (address: string) =>
  address.includes(':') ? new URL(`http://[${address}]`).hostname : address;

/** An answer that is not ours. In front of an app that does not run, the platform answers itself with a 5xx */
const stranger = (status: number) =>
  status >= 500
    ? `には届きますが、アプリが動いていません（${status}）。はじめての配備の前なら、このままで正常です`
    : `では、voxigon ではないものが応答しています（${status}）`;

async function answer(
  doFetch: typeof fetch,
  url: string,
): Promise<{ status: number; text: string } | { problem: string }> {
  try {
    const res = await doFetch(url, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    return { status: res.status, text: await res.text() };
  } catch (err) {
    // `fetch failed` says nothing; the reason is in the cause
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    return { problem: cause?.code ?? cause?.message ?? String(err) };
  }
}

function parse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Whether the app may order certificates, and whether those are there that the owner has ordered by hand */
export async function checkCertificates(add: Add, config: AppConfig, doFetch: typeof fetch) {
  if (config.CERT_DRIVER === 'simulated')
    return add('info', '発行', '発行しない模擬です（開発・試験用）');
  if (config.CERT_DRIVER === 'on_demand')
    return add('info', '発行', '前段のプロキシが、最初のアクセスのときに発行します');
  if (!config.FLY_API_TOKEN || !config.FLY_APP_NAME) return;
  const provider = createCertProvider(config, doFetch);
  for (const host of [
    new URL(config.APP_BASE_URL).hostname,
    `*.${config.SITES_BASE_DOMAIN}`,
    // Fly.io looks after its own name of the app
    ...extraHosts(config).filter((name) => !name.endsWith('.fly.dev')),
  ]) {
    try {
      const { state, detail } = await provider.check(host);
      if (state === 'issued') add('ok', host, '発行済みです');
      else if (detail?.found === false)
        add(
          'error',
          host,
          `${config.FLY_APP_NAME} に証明書がありません。fly certs add "${host}" -a ${config.FLY_APP_NAME} を実行してください`,
        );
      else
        add(
          'error',
          host,
          `まだ発行されていません（${detail?.status ?? '状態は不明'}）。fly certs setup "${host}" -a ${config.FLY_APP_NAME} が示す DNS の設定を確かめてください`,
        );
    } catch (err) {
      if (!(err instanceof CertError)) throw err;
      return add(
        'error',
        '発行',
        err.code === 'cert_api_denied'
          ? `FLY_API_TOKEN では証明書を扱えません。fly tokens create deploy -a ${config.FLY_APP_NAME} で作り直してください（${err.message}）`
          : err.message,
      );
    }
  }
}
