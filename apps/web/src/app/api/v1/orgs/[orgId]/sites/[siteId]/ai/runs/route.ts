import { NextResponse } from 'next/server';
import { api, rateLimit, readJson, requestUiLocale, requireOrg } from '@/server/http';
import { inLanguage } from '@/server/i18n-errors';
import { listAiRuns, requestAiRun } from '@/server/services/ai';

/** AIへの依頼の履歴（新しい順） */
export const GET = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.view');
  const limit = Number(req.nextUrl.searchParams.get('limit') ?? 20) || 20;
  const locale = await requestUiLocale(req);
  return { runs: (await listAiRuns(ctx, siteId, limit)).map((r) => inLanguage(locale, r)) };
});

/**
 * AIへの依頼。本文: { kind: 'draft'|'edit', instruction, scope?, requestId, baseRevisionId, parentRunId? }。
 * 受け付けたら 202（同じ requestId の再送は 200 で既存の実行を返す）。結果は GET で確認する。
 */
export const POST = api<{ orgId: string; siteId: string }>(async (req, { orgId, siteId }) => {
  const ctx = await requireOrg(orgId, 'site.edit');
  await rateLimit(`ai-run:${ctx.userId}`, 60, 3600);
  const { run, created } = await requestAiRun(ctx, siteId, await readJson(req));
  return NextResponse.json(
    { run, created },
    { status: created ? 202 : 200, headers: { 'cache-control': 'no-store' } },
  );
});
