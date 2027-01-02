import { z } from 'zod';
import { accountKey } from '@/server/auth/known-device';
import { getDb } from '@/server/db/client';
import { api, clientIp, rateLimit, readJson, requestUiLocale } from '@/server/http';
import { requestPasswordReset } from '@/server/services/accounts';

export const POST = api(async (req) => {
  const { email } = z.object({ email: z.string().max(254) }).parse(await readJson(req));
  await rateLimit(`reset-ip:${await clientIp()}`, 20, 3600);
  await rateLimit(`reset:${accountKey(email)}`, 3, 3600);
  await requestPasswordReset(getDb(), email, await requestUiLocale(req));
  return { ok: true, message: '登録があれば、再設定用のメールを送信しました' };
});
