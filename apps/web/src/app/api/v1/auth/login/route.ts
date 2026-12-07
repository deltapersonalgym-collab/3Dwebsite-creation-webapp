import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { unauthorized } from '@/server/errors';
import { api, clientIp, rateLimit, readJson, setSessionCookie } from '@/server/http';
import { authenticate, createSession } from '@/server/services/accounts';
import { listMyOrgs } from '@/server/services/context';

const Input = z.object({ email: z.string().max(254), password: z.string().max(200) });

export const POST = api(async (req) => {
  const { email, password } = Input.parse(await readJson(req));
  await rateLimit(`login-ip:${await clientIp()}`, 50, 900);
  await rateLimit(`login:${email.trim().toLowerCase()}`, 10, 900);
  const user = await authenticate(getDb(), email, password);
  if (!user) throw unauthorized('メールアドレスまたはパスワードが正しくありません');
  const { token, expiresAt } = await createSession(getDb(), user.id, req.headers.get('user-agent'));
  await setSessionCookie(token, expiresAt);
  const orgs = await listMyOrgs(getDb(), user.id);
  return {
    user: { id: user.id, email: user.email, displayName: user.displayName },
    orgs: orgs.map((o) => ({ id: o.org.id, slug: o.org.slug, name: o.org.name, role: o.role })),
  };
});
