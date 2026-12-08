import { api, requireOrg } from '@/server/http';
import { getAiUsage } from '@/server/services/ai';

/** 今月のAI利用量（円）と上限 */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return { usage: await getAiUsage(ctx) };
});
