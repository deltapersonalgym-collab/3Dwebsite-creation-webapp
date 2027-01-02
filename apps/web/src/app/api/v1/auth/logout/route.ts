import { getDb } from '@/server/db/client';
import { api, clearSessionCookie, readAuthCookie } from '@/server/http';
import { revokeSession } from '@/server/services/sessions';

export const POST = api(async () => {
  const token = await readAuthCookie('session');
  if (token) await revokeSession(getDb(), token);
  await clearSessionCookie();
  return { ok: true };
});
