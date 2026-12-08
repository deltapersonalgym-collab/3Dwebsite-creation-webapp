/**
 * CRM などへの Webhook 送信。ステージング・本番では https だけを許し、内部ネットワークの宛先
 * （ループバック・プライベート・リンクローカル）へは接続しない（名前解決の結果も確かめる）。
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { getConfig } from '../config';

export function isPrivateAddress(ip: string): boolean {
  const v = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const l = v.toLowerCase();
  return (
    l === '::' ||
    l === '::1' ||
    l.startsWith('fc') ||
    l.startsWith('fd') ||
    l.startsWith('fe8') ||
    l.startsWith('fe9') ||
    l.startsWith('fea') ||
    l.startsWith('feb')
  );
}

/** 開発・試験だけ、http とローカルの宛先（模擬の CRM）を許す */
export const allowLocalTargets = () => {
  const env = getConfig().APP_ENV;
  return env === 'development' || env === 'test';
};

/** Webhook の URL として使えない理由（使えるなら null） */
export function webhookUrlProblem(raw: string, allowLocal = allowLocalTargets()): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'URL の形式が正しくありません';
  }
  if (url.protocol !== 'https:' && !(allowLocal && url.protocol === 'http:'))
    return 'https:// で始まる URL を指定してください';
  if (url.username || url.password) return 'URL に利用者名・パスワードは含められません';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!allowLocal) {
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal'))
      return '内部ネットワークの宛先は指定できません';
    if (net.isIP(host) && isPrivateAddress(host)) return '内部ネットワークの宛先は指定できません';
  }
  return null;
}

export class WebhookNetworkError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}

export interface WebhookResponse {
  status: number;
  body: string;
}

export type WebhookSender = (
  url: string,
  body: string,
  headers: Record<string, string>,
) => Promise<WebhookResponse>;

/** 本文を POST し、状態コードと応答の先頭を返す（10秒で打ち切る） */
export const postWebhook: WebhookSender = (rawUrl, body, headers) => {
  const allowLocal = allowLocalTargets();
  const problem = webhookUrlProblem(rawUrl, allowLocal);
  if (problem) return Promise.reject(new WebhookNetworkError(problem, 'webhook_url_invalid'));
  const url = new URL(rawUrl);
  const lookup: net.LookupFunction = (hostname, options, cb) => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return cb(err, address, family);
      const list = Array.isArray(address) ? address : [{ address, family }];
      if (!allowLocal && list.some((a) => isPrivateAddress(a.address))) {
        return cb(
          Object.assign(new Error('宛先が内部ネットワークのアドレスです'), { code: 'EPRIVATE' }),
          address,
          family,
        );
      }
      cb(null, address, family);
    });
  };
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise<WebhookResponse>((resolve, reject) => {
    const req = lib.request(
      url,
      {
        method: 'POST',
        lookup,
        timeout: 10_000,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-length': String(Buffer.byteLength(body)),
          'user-agent': 'mirai-cms-webhook/1',
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size <= 65_536) chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8').slice(0, 500),
          }),
        );
        res.on('error', (e) => reject(new WebhookNetworkError(e.message, 'webhook_network')));
      },
    );
    req.on('timeout', () =>
      req.destroy(new WebhookNetworkError('応答がありません（10秒）', 'webhook_timeout')),
    );
    req.on('error', (e) =>
      reject(
        e instanceof WebhookNetworkError
          ? e
          : new WebhookNetworkError(
              (e as NodeJS.ErrnoException).code === 'EPRIVATE'
                ? '宛先が内部ネットワークのアドレスです'
                : `接続できませんでした（${(e as NodeJS.ErrnoException).code ?? e.message}）`,
              (e as NodeJS.ErrnoException).code === 'EPRIVATE'
                ? 'webhook_private'
                : 'webhook_network',
            ),
      ),
    );
    req.end(body);
  });
};
