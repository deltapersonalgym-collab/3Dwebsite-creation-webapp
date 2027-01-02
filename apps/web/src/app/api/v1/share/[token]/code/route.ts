import { api, clientIp, rateLimit, readJson, requestUiLocale } from '@/server/http';
import { getDb } from '@/server/db/client';
import { requestShareCode } from '@/server/services/shares';

/** 限定共有の確認コードを送る。本文: { email }。許可の有無にかかわらず同じ応答 */
export const POST = api<{ token: string }>(async (req, { token }) => {
  await rateLimit(`share-code-ip:${await clientIp()}`, 10, 600);
  await rateLimit(`share-code:${token.slice(0, 32)}`, 30, 3600);
  return requestShareCode(getDb(), token, await readJson(req), await requestUiLocale(req));
});
