import { getDb } from '@/server/db/client';
import { api, requireUser } from '@/server/http';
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
