/**
 * 成果（M06）。期間ごとに、流入・閲覧（サイト内計測）、フォームの受信と送信の状況、検索データを
 * 取得元とともに示し、「実測」「データなし」「未接続」を区別する。改善案は根拠のデータと期間を持つ。
 */
import { and, eq, gte, lte, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import {
  emailOutbox,
  formDeliveries,
  formSubmissions,
  siteAnalyticsDaily,
  siteSearchDaily,
  sites,
  type AnalyticsMode,
  type AnalyticsSettings,
} from '../db/schema';
import { AppError, notFound } from '../errors';
import { SOURCE_LABELS, type SourceKind } from '../analytics/collect';
import {
  buildProposals,
  withEditedText,
  type PageMetrics,
  type Proposal,
  type SearchMetrics,
} from '../insights/proposals';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';
import { isUuid, liveManifest, loadDocument } from './publications';
import {
  ensureSearchFresh,
  jstDay,
  loadConnection,
  searchStatusOf,
  type SearchStatusView,
} from './search-console';
import { applyEdit, type EditResult } from './sites';

export const PERIODS = [7, 28, 90] as const;
export type PeriodDays = (typeof PERIODS)[number];
export type DataState = 'measured' | 'no_data' | 'not_connected';

export interface InsightsView {
  period: { start: string; end: string; days: number };
  analytics: {
    mode: AnalyticsMode;
    since: string | null;
    state: DataState;
    pageviews: number;
    entrances: number;
    bySource: { source: SourceKind; label: string; entrances: number }[];
    byReferrer: { host: string; source: SourceKind; entrances: number }[];
    byPage: { path: string; title: string | null; pageviews: number; entrances: number }[];
    byDevice: { device: string; pageviews: number }[];
  };
  forms: {
    state: DataState;
    submissions: number;
    duplicates: number;
    byForm: { sectionId: string; heading: string; submissions: number }[];
    deliveries: { total: number; sent: number; failed: number; waiting: number };
  };
  search: SearchStatusView & {
    dataState: DataState;
    clicks: number;
    impressions: number;
    ctr: number | null;
    position: number | null;
    topQueries: (SearchMetrics & { query: string })[];
    topPages: (SearchMetrics & { path: string })[];
  };
  proposals: Proposal[];
  draftRevisionId: string | null;
}

export function periodOf(days: number): { start: string; end: string; days: PeriodDays } {
  const d = (PERIODS as readonly number[]).includes(days) ? (days as PeriodDays) : 28;
  return { start: jstDay(-(d - 1)), end: jstDay(0), days: d };
}

const ctrOf = (m: { clicks: number; impressions: number }) =>
  m.impressions > 0 ? m.clicks / m.impressions : 0;

export async function getInsights(
  ctx: OrgContext,
  siteId: string,
  days: number,
): Promise<InsightsView> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  const period = periodOf(days);
  // The column is compared as it is, so that the index on (site_id, created_at) can be used
  const jstStart = (day: SQL) => sql`(${day})::timestamp at time zone 'Asia/Tokyo'`;
  const receivedInPeriod = sql`${formSubmissions.createdAt} >= ${jstStart(sql`${period.start}::date`)}
    and ${formSubmissions.createdAt} < ${jstStart(sql`${period.end}::date + 1`)}`;

  const data = await inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site) throw notFound('サイト');
    const analyticsRows = await tx
      .select({
        path: siteAnalyticsDaily.path,
        source: siteAnalyticsDaily.source,
        refHost: siteAnalyticsDaily.refHost,
        device: siteAnalyticsDaily.device,
        pageviews: sql<number>`sum(${siteAnalyticsDaily.pageviews})::int`,
        entrances: sql<number>`sum(${siteAnalyticsDaily.entrances})::int`,
      })
      .from(siteAnalyticsDaily)
      .where(
        and(
          eq(siteAnalyticsDaily.siteId, siteId),
          gte(siteAnalyticsDaily.day, period.start),
          lte(siteAnalyticsDaily.day, period.end),
        ),
      )
      .groupBy(
        siteAnalyticsDaily.path,
        siteAnalyticsDaily.source,
        siteAnalyticsDaily.refHost,
        siteAnalyticsDaily.device,
      );
    const submissions = await tx
      .select({
        sectionId: formSubmissions.sectionId,
        heading: formSubmissions.formHeading,
        n: sql<number>`count(*)::int`,
        dup: sql<number>`coalesce(sum(${formSubmissions.duplicateCount}), 0)::int`,
      })
      .from(formSubmissions)
      .where(and(eq(formSubmissions.siteId, siteId), receivedInPeriod))
      .groupBy(formSubmissions.sectionId, formSubmissions.formHeading);
    // メールは送信の依頼で配送が「送信済み」になるため、実際の送信の結果（email_outbox）と合わせて数える
    const deliveries = await tx
      .select({
        status: formDeliveries.status,
        mail: emailOutbox.status,
        n: sql<number>`count(*)::int`,
      })
      .from(formDeliveries)
      .innerJoin(formSubmissions, eq(formSubmissions.id, formDeliveries.submissionId))
      .leftJoin(emailOutbox, eq(emailOutbox.id, formDeliveries.outboxId))
      .where(
        and(
          eq(formSubmissions.siteId, siteId),
          eq(formDeliveries.siteId, siteId),
          receivedInPeriod,
        ),
      )
      .groupBy(formDeliveries.status, emailOutbox.status);
    const conn = await loadConnection(tx, siteId);
    await ensureSearchFresh(tx, ctx.orgId, conn);
    const searchRows =
      conn?.status === 'connected'
        ? await tx
            .select({
              kind: siteSearchDaily.kind,
              key: siteSearchDaily.key,
              clicks: sql<number>`sum(${siteSearchDaily.clicks})::int`,
              impressions: sql<number>`sum(${siteSearchDaily.impressions})::int`,
              positionSum: sql<number>`sum(${siteSearchDaily.positionSum})::float8`,
              simulated: sql<boolean>`bool_or(${siteSearchDaily.simulated})`,
            })
            .from(siteSearchDaily)
            .where(
              and(
                eq(siteSearchDaily.siteId, siteId),
                gte(siteSearchDaily.day, period.start),
                lte(siteSearchDaily.day, period.end),
              ),
            )
            .groupBy(siteSearchDaily.kind, siteSearchDaily.key)
        : [];
    const manifest = await liveManifest(tx, ctx.orgId, siteId);
    const draft = site.draftRevisionId
      ? await loadDocument(tx, ctx.orgId, siteId, site.draftRevisionId)
      : null;
    return { site, analyticsRows, submissions, deliveries, conn, searchRows, manifest, draft };
  });

  // サイト内計測
  const { site, analyticsRows, manifest } = data;
  const settings: AnalyticsSettings = site.analyticsSettings;
  const titles = new Map(
    Object.entries(manifest?.pages ?? {}).map(([slug, p]) => [slug ? `/${slug}` : '/', p.title]),
  );
  const byPage = new Map<string, PageMetrics>();
  const bySource = new Map<SourceKind, number>();
  const byReferrer = new Map<string, { source: SourceKind; entrances: number }>();
  const byDevice = new Map<string, number>();
  let pageviews = 0;
  let entrances = 0;
  for (const r of analyticsRows) {
    pageviews += r.pageviews;
    entrances += r.entrances;
    const p = byPage.get(r.path) ?? { pageviews: 0, entrances: 0 };
    p.pageviews += r.pageviews;
    p.entrances += r.entrances;
    byPage.set(r.path, p);
    const source = r.source as SourceKind;
    if (r.entrances > 0) bySource.set(source, (bySource.get(source) ?? 0) + r.entrances);
    if (r.refHost && r.entrances > 0) {
      const ref = byReferrer.get(r.refHost) ?? { source, entrances: 0 };
      ref.entrances += r.entrances;
      byReferrer.set(r.refHost, ref);
    }
    byDevice.set(r.device, (byDevice.get(r.device) ?? 0) + r.pageviews);
  }
  const analyticsState: DataState =
    pageviews > 0 ? 'measured' : settings.mode === 'off' ? 'not_connected' : 'no_data';

  // フォーム
  const subCount = data.submissions.reduce((a, s) => a + s.n, 0);
  const bySection = new Map<string, { heading: string; n: number }>();
  for (const s of data.submissions) {
    const prev = bySection.get(s.sectionId);
    bySection.set(s.sectionId, { heading: prev?.heading ?? s.heading, n: (prev?.n ?? 0) + s.n });
  }
  const del = { total: 0, sent: 0, failed: 0, waiting: 0 };
  for (const d of data.deliveries) {
    del.total += d.n;
    if (d.status === 'failed' || (d.status === 'sent' && d.mail === 'failed')) del.failed += d.n;
    else if (d.status === 'sent' && (d.mail === null || d.mail === 'sent')) del.sent += d.n;
    else if (d.status !== 'skipped') del.waiting += d.n;
  }
  const hasForms = Object.keys(manifest?.forms ?? {}).length > 0;
  const formsState: DataState = subCount > 0 ? 'measured' : hasForms ? 'no_data' : 'not_connected';

  // 検索データ
  const status = searchStatusOf(data.conn);
  const sPages = new Map<string, SearchMetrics>();
  const sQueries: (SearchMetrics & { query: string })[] = [];
  let clicks = 0;
  let impressions = 0;
  let posSum = 0;
  let simulated = status.simulated;
  for (const r of data.searchRows) {
    const m = {
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.impressions > 0 ? r.positionSum / r.impressions : 0,
    };
    simulated ||= r.simulated;
    if (r.kind === 'page') {
      sPages.set(r.key, m);
      clicks += r.clicks;
      impressions += r.impressions;
      posSum += r.positionSum;
    } else sQueries.push({ ...m, query: r.key });
  }
  const searchState: DataState =
    status.state !== 'connected' ? 'not_connected' : impressions > 0 ? 'measured' : 'no_data';

  const proposals = data.draft
    ? buildProposals({
        doc: data.draft.document,
        period: { start: period.start, end: period.end },
        analytics: analyticsState === 'measured' ? byPage : null,
        search: searchState === 'measured' ? { simulated, pages: sPages, queries: sQueries } : null,
        forms: {
          submissionsBySection: new Map([...bySection].map(([k, v]) => [k, v.n])),
          failedDeliveries: del.failed,
          totalDeliveries: del.total,
        },
      })
    : [];

  return {
    period,
    analytics: {
      mode: settings.mode,
      since: settings.since ?? null,
      state: analyticsState,
      pageviews,
      entrances,
      bySource: [...bySource]
        .map(([source, n]) => ({ source, label: SOURCE_LABELS[source] ?? source, entrances: n }))
        .sort((a, b) => b.entrances - a.entrances),
      byReferrer: [...byReferrer]
        .map(([host, v]) => ({ host, ...v }))
        .sort((a, b) => b.entrances - a.entrances)
        .slice(0, 10),
      byPage: [...byPage]
        .map(([path, v]) => ({ path, title: titles.get(path) ?? null, ...v }))
        .sort((a, b) => b.pageviews - a.pageviews)
        .slice(0, 20),
      byDevice: [...byDevice]
        .map(([device, n]) => ({ device, pageviews: n }))
        .sort((a, b) => b.pageviews - a.pageviews),
    },
    forms: {
      state: formsState,
      submissions: subCount,
      duplicates: data.submissions.reduce((a, s) => a + s.dup, 0),
      byForm: [...bySection]
        .map(([sectionId, v]) => ({ sectionId, heading: v.heading, submissions: v.n }))
        .sort((a, b) => b.submissions - a.submissions),
      deliveries: del,
    },
    search: {
      ...status,
      simulated,
      dataState: searchState,
      clicks,
      impressions,
      ctr: impressions > 0 ? ctrOf({ clicks, impressions }) : null,
      position: impressions > 0 ? posSum / impressions : null,
      topQueries: sQueries.sort((a, b) => b.impressions - a.impressions).slice(0, 10),
      topPages: [...sPages]
        .map(([path, m]) => ({ path, ...m }))
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, 10),
    },
    proposals,
    draftRevisionId: site.draftRevisionId,
  };
}

const SettingsInput = z.object({ mode: z.enum(['off', 'consent_required', 'anonymous']) });

/** 閲覧の集計の方式を変える（公開中のページにも数秒で反映。再公開は不要） */
export async function updateAnalyticsSettings(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<AnalyticsSettings> {
  requirePermission(ctx, 'analytics.manage');
  const { mode } = SettingsInput.parse(raw);
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)))
      .for('update');
    if (!site) throw notFound('サイト');
    const before = site.analyticsSettings;
    const now = new Date().toISOString();
    const settings: AnalyticsSettings = {
      mode,
      // 計測を始めた日時（off から切り替えたとき）
      ...(mode !== 'off'
        ? { since: before.mode === 'off' || !before.since ? now : before.since }
        : {}),
      updatedBy: ctx.userId,
      updatedAt: now,
    };
    await tx
      .update(sites)
      .set({ analyticsSettings: settings, updatedAt: new Date() })
      .where(eq(sites.id, siteId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'analytics.settings',
      targetType: 'site',
      targetId: siteId,
      data: { before: before.mode, after: mode },
    });
    return settings;
  });
}

const ApplyInput = z.object({
  proposalId: z.string().regex(/^[0-9a-f]{16}$/),
  days: z.number().int(),
  baseRevisionId: z.uuid(),
  title: z.string().max(120).optional(),
  description: z.string().max(300).optional(),
});

/**
 * 改善案を下書きに適用する（版として残り、取り消せる）。公開は公開画面から行う。
 * 適用の直前にデータから案を作り直し、同じ案がなければ断る（古い画面からの適用を防ぐ）。
 */
export async function applyProposal(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<EditResult & { proposal: Proposal }> {
  requirePermission(ctx, 'site.edit');
  const input = ApplyInput.parse(raw);
  const view = await getInsights(ctx, siteId, input.days);
  const proposal = view.proposals.find((p) => p.id === input.proposalId);
  if (!proposal)
    throw new AppError(
      409,
      'proposal_outdated',
      'この改善案は最新のデータ・下書きでは当てはまりません。画面を更新してください',
    );
  if (!proposal.ops)
    throw new AppError(
      400,
      'proposal_not_applicable',
      'この改善案は設定の確認です（下書きに適用する変更はありません）',
    );
  const ops = withEditedText(proposal, { title: input.title, description: input.description });
  if (!ops)
    throw new AppError(
      400,
      'proposal_unchanged',
      'タイトルか説明文を書き換えてから適用してください',
    );
  const result = await applyEdit(
    ctx,
    siteId,
    {
      baseRevisionId: input.baseRevisionId,
      ops,
      summary: `改善案：${proposal.title}`.slice(0, 200),
    },
    'insight',
    {
      within: (tx, r) =>
        recordAudit(tx, {
          orgId: ctx.orgId,
          actorUserId: ctx.userId,
          action: 'insight.applied',
          targetType: 'site',
          targetId: siteId,
          data: {
            proposalId: proposal.id,
            kind: proposal.kind,
            revisionId: r.revision.id,
            period: proposal.period,
            simulated: proposal.simulated,
          },
        }),
    },
  );
  return { ...result, proposal };
}
