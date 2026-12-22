import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { actorOf, api, readJson, requireLogin, setSessionCookie } from '@/server/http';
import { changePassword, confirmPassword, Password } from '@/server/services/accounts';

const Input = z.object({ currentPassword: z.string().max(200), newPassword: Password });

/** Changes the password. All other logins of the user end */
export const POST = api(async (req) => {
  const { user, sessionId } = await requireLogin();
  const input = Input.parse(await readJson(req));
  await confirmPassword(getDb(), user, input.currentPassword);
  const actor = await actorOf(req, user);
  await setSessionCookie(await changePassword(getDb(), actor, sessionId, input.newPassword));
  return { ok: true };
});
