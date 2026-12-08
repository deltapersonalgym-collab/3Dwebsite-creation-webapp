import { api, readJson, requireOrg } from '@/server/http';
import { updateOrg } from '@/server/services/members';

export const PATCH = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.manage');
  const org = await updateOrg(ctx, await readJson(req));
  return {
    org: {
      id: org.id,
      slug: org.slug,
      name: org.name,
      requirePublishApproval: org.requirePublishApproval,
    },
  };
});
