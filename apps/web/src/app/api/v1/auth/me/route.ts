import { z } from 'zod';
import { getDb } from '@/server/db/client';
import { api, readJson, requireUser } from '@/server/http';
import { DisplayName, renameUser } from '@/server/services/accounts';
import { listMyOrgs } from '@/server/services/context';

export const GET = api(async () => {
  const user = await requireUser();
  const orgs = await listMyOrgs(getDb(), user.id);
  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      emailVerified: !!user.emailVerifiedAt,
    },
    orgs: orgs.map((o) => ({ id: o.org.id, slug: o.org.slug, name: o.org.name, role: o.role })),
  };
});

/** Changes the own name */
export const PATCH = api(async (req) => {
  const user = await requireUser();
  const { displayName } = z.object({ displayName: DisplayName }).parse(await readJson(req));
  return { displayName: await renameUser(getDb(), user.id, displayName) };
});
