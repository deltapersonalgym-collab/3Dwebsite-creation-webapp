import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { actorOf, api, readJson, requireLogin, setSessionCookie } from '@/server/http';
import { confirmPassword } from '@/server/services/accounts';
import { disableTwoFactor } from '@/server/services/two-factor';

const Input = z.object({ password: z.string().max(200), code: z.string().max(100) });

export const POST = api(async (req) => {
  const { user, sessionId } = await requireLogin();
  const { password, code } = Input.parse(await readJson(req));
  await confirmPassword(getDb(), user, password);
  const actor = await actorOf(req, user);
  await setSessionCookie(await disableTwoFactor(getDb(), actor, sessionId, code));
  return { ok: true };
});
