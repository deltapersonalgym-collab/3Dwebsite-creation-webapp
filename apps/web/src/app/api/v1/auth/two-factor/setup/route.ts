import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readJson, requireUser } from '@/server/http';
import { confirmPassword } from '@/server/services/accounts';
import { beginSetup } from '@/server/services/two-factor';

const Input = z.object({ password: z.string().max(200) });

/** Shows the key for an authenticator app. Nothing changes until confirm/route.ts gets a code made from it */
export const POST = api(async (req) => {
  const user = await requireUser();
  const { password } = Input.parse(await readJson(req));
  await confirmPassword(getDb(), user, password);
  return beginSetup(getDb(), user);
});
