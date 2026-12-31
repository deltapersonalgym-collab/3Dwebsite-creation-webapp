import { api, readJson, requestUiLocale, requireOrg } from '@/server/http';
import { getFormSettings, updateFormSettings } from '@/server/services/forms';

type P = { orgId: string; siteId: string };

/** フォームの受信設定（通知先・CRM 連携・資料）と、下書き・公開中のページにあるフォーム */
export const GET = api<P>(async (_req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.view');
  return { settings: await getFormSettings(ctx, siteId) };
});

/**
 * 受信設定を保存する。本文: { notifyEmails?: string[], webhookUrl?: string | null,
 * documents?: { [セクションID]: 素材ID | null } }。送らなかった項目は変わらない。
 * CRM 連携を初めて設定すると署名用の鍵を一度だけ返す
 */
export const PUT = api<P>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'forms.manage');
  return updateFormSettings(ctx, siteId, await readJson(req), await requestUiLocale(req));
});
