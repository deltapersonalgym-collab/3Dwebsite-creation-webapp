import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readAuthCookie, readJson, requestUiLocale, startLogin } from '@/server/http';
import { finishLogin, loginView } from '@/server/services/login';

const Input = z.object({ code: z.string().max(100) });

/** The second step of a login: a code from the authenticator app, or a recovery code */
export const POST = api(async (req) => {
  const { code } = Input.parse(await readJson(req));
  const { user, session } = await finishLogin(getDb(), await readAuthCookie('challenge'), code, {
    userAgent: req.headers.get('user-agent'),
    locale: await requestUiLocale(req),
  });
  await startLogin(session, user.email);
  return loginView(getDb(), user);
});
