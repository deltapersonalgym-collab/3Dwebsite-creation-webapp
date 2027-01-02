import { z } from 'zod';
import { isUiLocale } from '@/i18n/locales';
import { getDb } from '@/server/db/client';
import {
  api,
  clientIp,
  readAuthCookie,
  readJson,
  setChallengeCookie,
  setUiLocaleCookie,
  startLogin,
} from '@/server/http';
import { logIn, loginView } from '@/server/services/login';

const Input = z.object({ email: z.string().max(254), password: z.string().max(200) });

/** `{ twoFactor: true }`: the password was right, now a code is needed (second-factor/route.ts) */
export const POST = api(async (req) => {
  const { email, password } = Input.parse(await readJson(req));
  const step = await logIn(getDb(), {
    email,
    password,
    address: await clientIp(),
    device: await readAuthCookie('device'),
    userAgent: req.headers.get('user-agent'),
  });
  // 利用者が選んだ表示言語をこの端末にも適用する
  if (isUiLocale(step.user.uiLocale)) await setUiLocaleCookie(step.user.uiLocale);
  if ('challenge' in step) {
    await setChallengeCookie(step.challenge);
    return { twoFactor: true };
  }
  await startLogin(step.session, step.user.email);
  return loginView(getDb(), step.user);
});
