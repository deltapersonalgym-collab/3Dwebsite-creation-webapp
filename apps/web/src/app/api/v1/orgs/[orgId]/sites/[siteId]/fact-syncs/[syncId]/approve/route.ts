import { api, rateLimit, readJson, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { approveFactSync } from '@/server/services/fact-sync';

/** 変更案を承認して下書きへ反映する。本文: { publish?, includeDraftChanges?, requestId? } */
export const POST = api<{ orgId: string; siteId: string; syncId: string }>(
  async (req, { orgId, siteId, syncId }) => {
    const ctx = await requireOrg(orgId, 'site.approve');
    await rateLimit(`publish:${ctx.userId}`, 120, 3600);
    const sync = await approveFactSync(ctx, siteId, syncId, await readJson(req));
    return { sync: inLanguage(await requestUiLocale(req), sync) };
  },
);
