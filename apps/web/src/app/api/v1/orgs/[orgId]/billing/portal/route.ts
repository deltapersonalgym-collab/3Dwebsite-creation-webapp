import { getUiLocale } from '@/i18n/server';
import { api, requireOrg } from '@/server/http';
import { createPortalSession } from '@/server/services/billing';

/** 支払い方法の変更・請求書（決済サービスの管理画面の URL を返す） */
export const POST = api<{ orgId: string }>(async (_req, { orgId }) => {
  const ctx = await requireOrg(orgId, 'billing.manage');
  return createPortalSession({ ...ctx, locale: await getUiLocale(ctx.user) });
});
