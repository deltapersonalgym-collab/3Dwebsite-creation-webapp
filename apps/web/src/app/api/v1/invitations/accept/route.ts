import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readJson, requireUser } from '@/server/http';
import { acceptInvitation } from '@/server/services/members';

export const POST = api(async (req) => {
  const user = await requireUser();
  const { token } = z.object({ token: z.string().max(200) }).parse(await readJson(req));
  const org = await acceptInvitation(getDb(), user.id, token);
  return { org: { id: org.id, slug: org.slug, name: org.name } };
});
