import { getDb } from '@/server/db/client';
import { api, rateLimit, readJson, requireUser } from '@/server/http';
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
  // 組織ごとに無料の AI の枠があるため、1人が組織を大量に作って全体の AI の上限を使い切れないよう、作成の回数を制限する
  // （利用者ごとの AI の枠・メールの確認の要否は製品責任者の判断。docs/evidence/P0-engineering-integrity.md）
  await rateLimit(`org-create:${user.id}`, 5, 24 * 3600);
  const { name } = (await readJson(req)) as { name?: unknown };
  const org = await createOrgForUser(getDb(), user.id, name);
  return { org: { id: org.id, slug: org.slug, name: org.name } };
});
