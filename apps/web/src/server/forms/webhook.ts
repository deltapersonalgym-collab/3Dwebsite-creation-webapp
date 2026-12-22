/**
 * CRM などへの Webhook 送信。ステージング・本番では https だけを許し、内部ネットワークの宛先
 * （ループバック・プライベート・リンクローカル）へは接続しない（名前解決の結果も確かめる）。
 */
import { getConfig } from '../config';
import { isInternalHost, requestPublic } from '../net/public-request';

export { isPrivateAddress } from '../net/public-request';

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
  if (!allowLocal && isInternalHost(url.hostname)) return '内部ネットワークの宛先は指定できません';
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
export const postWebhook: WebhookSender = async (rawUrl, body, headers) => {
  const allowLocal = allowLocalTargets();
  const problem = webhookUrlProblem(rawUrl, allowLocal);
  if (problem) throw new WebhookNetworkError(problem, 'webhook_url_invalid');
  try {
    const res = await requestPublic(new URL(rawUrl), {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'user-agent': 'mirai-cms-webhook/1',
        ...headers,
      },
      allowLocal,
      timeoutMs: 10_000,
      maxBytes: 65_536,
    });
    return { status: res.status, body: res.body.toString('utf8').slice(0, 500) };
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    if (code === 'EDEADLINE')
      throw new WebhookNetworkError('応答がありません（10秒）', 'webhook_timeout');
    if (code === 'EPRIVATE')
      throw new WebhookNetworkError('宛先が内部ネットワークのアドレスです', 'webhook_private');
    throw new WebhookNetworkError(`接続できませんでした（${code ?? message}）`, 'webhook_network');
  }
};
