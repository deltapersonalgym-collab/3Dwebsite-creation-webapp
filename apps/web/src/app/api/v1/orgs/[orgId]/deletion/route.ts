import { api, rateLimit, readJson, requireOrg } from '@/server/http';
import {
  cancelOrgDeletion,
  getDeletionStatus,
  requestOrgDeletion,
} from '@/server/services/org-data';

/** 組織の削除の予定と、申請できるか（できない理由） */
export const GET = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.view');
  return getDeletionStatus(ctx);
});

/**
 * 組織の削除を申請する（所有者だけ）。本文: { password, confirmName }。
 * 猶予の後に削除する。猶予の間は閲覧のみ・公開サイトは停止
 */
export const POST = api<{ orgId: string }>(async (req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.delete');
  await rateLimit(`org-delete:${ctx.userId}`, 10, 3600);
  return requestOrgDeletion(ctx, await readJson(req));
});

/** 組織の削除を取り消す（所有者だけ。猶予の間） */
export const DELETE = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'org.delete');
  return cancelOrgDeletion(ctx);
});
