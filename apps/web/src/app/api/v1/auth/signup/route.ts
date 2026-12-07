import { getDb } from '@/server/db/client';
import { api, clientIp, rateLimit, readJson, setSessionCookie } from '@/server/http';
import { createSession, signUp } from '@/server/services/accounts';

export const POST = api(async (req) => {
  await rateLimit(`signup:${await clientIp()}`, 10, 3600);
  const { user, org } = await signUp(getDb(), await readJson(req));
  const { token, expiresAt } = await createSession(getDb(), user.id, req.headers.get('user-agent'));
  await setSessionCookie(token, expiresAt);
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    org: { id: org.id, slug: org.slug, name: org.name },
  };
});
