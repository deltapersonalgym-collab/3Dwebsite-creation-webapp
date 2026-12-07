import { getDb } from '@/server/db/client';
import { api, readJson, requireUser } from '@/server/http';
import { listMyOrgs } from '@/server/services/context';
import { createOrgForUser } from '@/server/services/members';

export const GET = api(async () => {
  const user = await requireUser();
  const orgs = await listMyOrgs(getDb(), user.id);
  return {
    orgs: orgs.map((o) => ({ id: o.org.id, slug: o.org.slug, name: o.org.name, role: o.role })),
  };
});

export const POST = api(async (req) => {
  const user = await requireUser();
  const { name } = (await readJson(req)) as { name?: unknown };
  const org = await createOrgForUser(getDb(), user.id, name);
  return { org: { id: org.id, slug: org.slug, name: org.name } };
});
