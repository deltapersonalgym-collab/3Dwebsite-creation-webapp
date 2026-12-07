import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readJson } from '@/server/http';
import { verifyEmail } from '@/server/services/accounts';

export const POST = api(async (req) => {
  const { token } = z.object({ token: z.string().max(200) }).parse(await readJson(req));
  await verifyEmail(getDb(), token);
  return { ok: true };
});
