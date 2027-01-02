import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { actorOf, api, rateLimit, readJson, requireLogin, setSessionCookie } from '@/server/http';
import { finishSetup } from '@/server/services/two-factor';

const Input = z.object({ code: z.string().max(100) });

/** Turns two-factor login on. The recovery codes are in this answer and nowhere else */
export const POST = api(async (req) => {
  const { user, sessionId } = await requireLogin();
  const { code } = Input.parse(await readJson(req));
  await rateLimit(`two-factor-setup:${user.id}`, 20, 900);
  const actor = await actorOf(req, user);
  const { recoveryCodes, session } = await finishSetup(getDb(), actor, sessionId, code);
  await setSessionCookie(session);
  return { recoveryCodes };
});
