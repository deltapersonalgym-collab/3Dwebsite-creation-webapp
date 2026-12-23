import { getDb } from '@/server/db/client';
import {
  api,
  clientIp,
  rateLimit,
  readJson,
  requestUiLocale,
  setUiLocaleCookie,
  startLogin,
} from '@/server/http';
import { signUp } from '@/server/services/accounts';
import { createSession } from '@/server/services/sessions';

export const POST = api(async (req) => {
  await rateLimit(`signup:${await clientIp()}`, 10, 3600);
  const uiLocale = await requestUiLocale(req);
  const { user, org } = await signUp(getDb(), await readJson(req), { uiLocale });
  await setUiLocaleCookie(uiLocale);
  const session = await createSession(getDb(), user.id, req.headers.get('user-agent'));
  await startLogin(session, user.email);
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    org: { id: org.id, slug: org.slug, name: org.name },
  };
});
