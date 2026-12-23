import { z } from 'zod';
import { getDb } from '@/server/db/client';
import {
  api,
  clientIp,
  rateLimit,
  readJson,
  rememberBrowser,
  requestUiLocale,
} from '@/server/http';
import { resetPassword } from '@/server/services/accounts';

export const POST = api(async (req) => {
  const { token, password } = z
    .object({ token: z.string().max(200), password: z.string() })
    .parse(await readJson(req));
  await rateLimit(`reset-confirm:${await clientIp()}`, 30, 900);
  const user = await resetPassword(getDb(), token, password, await requestUiLocale(req));
  // Whoever opened the mail may log in from here, even while strangers are using up the attempts for the account
  await rememberBrowser(user.email);
  return { ok: true };
});
