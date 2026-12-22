import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { actorOf, api, readJson, requireUser } from '@/server/http';
import { confirmPassword } from '@/server/services/accounts';
import { regenerateRecoveryCodes } from '@/server/services/two-factor';

const Input = z.object({ password: z.string().max(200), code: z.string().max(100) });

/** New recovery codes. The old ones stop working */
export const POST = api(async (req) => {
  const user = await requireUser();
  const { password, code } = Input.parse(await readJson(req));
  await confirmPassword(getDb(), user, password);
  return {
    recoveryCodes: await regenerateRecoveryCodes(getDb(), await actorOf(req, user), code),
  };
});
