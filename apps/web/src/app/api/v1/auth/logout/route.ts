import { getDb } from '@/server/db/client';
import { api, clearSessionCookie, sessionToken } from '@/server/http';
import { revokeSession } from '@/server/services/accounts';

export const POST = api(async () => {
  const token = await sessionToken();
  if (token) await revokeSession(getDb(), token);
  await clearSessionCookie();
  return { ok: true };
});
