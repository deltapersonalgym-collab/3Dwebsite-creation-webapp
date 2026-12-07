import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readJson } from '@/server/http';
import { resetPassword } from '@/server/services/accounts';

export const POST = api(async (req) => {
  const { token, password } = z
    .object({ token: z.string().max(200), password: z.string() })
    .parse(await readJson(req));
  await resetPassword(getDb(), token, password);
  return { ok: true };
});
