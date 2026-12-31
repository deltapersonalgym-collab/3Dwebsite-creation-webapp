import { enforceCanGrow } from '../billing/usage';
import { queueSiteEvent } from '../extensions/events';
import { collectAssetRefs, migrateDocument, type SiteDocument } from '@mirai/site-schema';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getConfig } from '../config';
import {
  assets,
  assetVersions,
  businessFacts,
  siteRevisions,
  sitePublications,
  siteReviews,
  sites,
  users,
  type PublicationError,
  type PublicationManifest,
  type PublicationStatus,
  type PublishCheck,
  type SitePublication,
  type SiteReview,
} from '../db/schema';
import { type Tx } from '../db/tenant';
import { conflict, notFound } from '../errors';
import { refusal } from '../i18n-errors';
import { loadFormCheckSettings } from '../forms/settings';
import { loadExtensionCheckState } from '../extensions/blocks';
import { enqueueJob, requestJobCancel } from '../jobs/queue';
import {
  checksOnReturn,
  hasErrors,
  iconChecks,
  runPublishChecks,
  type AssetLookupEntry,
  type CheckFact,
} from '../publish/checks';
import { loadRedirectEvidence } from '../publish/redirect-evidence';
import {
  computeRedirects,
  manifestPages,
  REDIRECTS_VERSION,
  seoSummary,
  type PageSeoSummary,
} from '../publish/seo';
import { getStorage, type ObjectStorage } from '../storage';
import { recordAudit } from './audit';
import { approvalForPublish, approvalForRestore } from './reviews';
import { assertNotStopped, inOrg, lockSite, requirePermission, type OrgContext } from './context';

export const PUBLISH_JOB = 'site.publish';

export const ACTIVE: PublicationStatus[] = ['queued', 'building'];
export const TERMINAL = new Set<PublicationStatus>(['succeeded', 'failed', 'cancelled']);

/** What the history says about a publication that a stop of the site has ended (services/suspension.ts) */
export const SITE_STOPPED: PublicationError = {
  code: 'site_suspended',
  message: '運営者がこのサイトの公開を停止したため、公開しませんでした',
  retryable: false,
};

export const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export const RequestId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,100}$/, '操作の識別子が不正です（8〜100文字の英数字）');

export const PublishInput = z.object({
  requestId: RequestId,
  /** 利用者が確認した下書きの版。下書きが更新されていれば公開しない */
  revisionId: z.uuid(),
});

export const RestoreInput = z.object({
  requestId: RequestId,
  /** 戻したい公開版 */
  publicationId: z.uuid(),
});

export interface PublicationView {
  id: string;
  number: number;
  kind: 'publish' | 'restore';
  status: PublicationStatus;
  revisionId: string;
  revisionNumber: number;
  sourcePublicationId: string | null;
  sourceNumber: number | null;
  checks: PublishCheck[];
  error: PublicationError | null;
  pageCount: number | null;
  byteSize: number | null;
  attempts: number;
  /** Visitors see it. Nothing is live while the operator has stopped the site */
  live: boolean;
  createdBy: string | null;
  /** 公開した人の名前（M09。公開の履歴で、誰がどの版を承認・公開したかを照合する） */
  createdByName: string | null;
  /** 公開の根拠にした承認（承認が必須の組織の公開） */
  approval: {
    reviewId: string;
    requestedByName: string;
    approvedByName: string | null;
    approvedAt: Date | null;
  } | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const LIVE_ID = sql<
  string | null
>`case when ${sites.suspendedAt} is null then ${sites.publishedPublicationId} end`;

interface ViewExtras {
  names?: Map<string, string>;
  reviews?: Map<string, SiteReview>;
}

function toView(
  p: SitePublication,
  liveId: string | null,
  numbers: Map<string, number> = new Map(),
  extras: ViewExtras = {},
): PublicationView {
  const review = p.reviewId ? extras.reviews?.get(p.reviewId) : undefined;
  return {
    id: p.id,
    number: p.number,
    kind: p.kind,
    status: p.status,
    revisionId: p.revisionId,
    revisionNumber: p.revisionNumber,
    sourcePublicationId: p.sourcePublicationId,
    sourceNumber: p.sourcePublicationId ? (numbers.get(p.sourcePublicationId) ?? null) : null,
    checks: p.checks ?? [],
    error: p.error ?? null,
    pageCount: p.pageCount,
    byteSize: p.byteSize,
    attempts: p.attempts,
    live: p.id === liveId,
    createdBy: p.createdBy,
    createdByName: p.createdBy ? (extras.names?.get(p.createdBy) ?? null) : null,
    approval: review
      ? {
          reviewId: review.id,
          requestedByName: review.requestedByName,
          approvedByName: review.decidedByName,
          approvedAt: review.decidedAt,
        }
      : null,
    createdAt: p.createdAt,
    startedAt: p.startedAt,
    finishedAt: p.finishedAt,
  };
}

/** ジョブが終わったのに公開版が進行中のまま（ワーカー停止で再試行が尽きた等）なら失敗として閉じる */
async function reconcileStale(tx: Tx, orgId: string, siteId: string) {
  await tx.execute(sql`
    update site_publications p set
      status = 'failed',
      error = coalesce(p.error, '{}'::jsonb) || jsonb_build_object(
        'code', 'publish_job_lost',
        'message', '公開処理が中断されたまま終了しました。配信中の公開版は変わっていません。もう一度公開してください',
        'retryable', true
      ),
      finished_at = now(),
      updated_at = now()
    from jobs j
    where p.org_id = ${orgId} and p.site_id = ${siteId}
      and p.status in ('queued', 'building')
      and j.id = p.job_id
      and j.status in ('succeeded', 'failed', 'cancelled')
  `);
}

async function activePublication(tx: Tx, siteId: string) {
  const [active] = await tx
    .select()
    .from(sitePublications)
    .where(and(eq(sitePublications.siteId, siteId), inArray(sitePublications.status, ACTIVE)))
    .limit(1);
  return active ?? null;
}

function busy(p: SitePublication) {
  return refusal(409, 'publish_busy', { number: p.number }, { publicationId: p.id });
}

/**
 * 素材の一覧（公開前検査とビルドで使う）。別組織の素材は含まない。
 * A deleted asset is there without versions, and a deleted version is not there: either is a file that is missing.
 */
export async function assetLookup(
  tx: Tx,
  orgId: string,
  docs: SiteDocument | SiteDocument[],
): Promise<Map<string, AssetLookupEntry>> {
  const refs = [docs].flat().flatMap(collectAssetRefs);
  const ids = [...new Set(refs.map((u) => u.assetId))].filter(isUuid);
  const map = new Map<string, AssetLookupEntry>();
  if (ids.length === 0) return map;
  const rows = await tx
    .select()
    .from(assets)
    .where(and(eq(assets.orgId, orgId), inArray(assets.id, ids)));
  const versions = await tx
    .select()
    .from(assetVersions)
    .where(
      and(
        eq(assetVersions.orgId, orgId),
        inArray(assetVersions.assetId, ids),
        isNull(assetVersions.deletedAt),
      ),
    );
  for (const a of rows) map.set(a.id, { asset: a, versions: new Map() });
  for (const v of versions) map.get(v.assetId)?.versions.set(v.version, v);
  return map;
}

/** 公開前検査で本文と照合する事業情報 */
export async function loadCheckFacts(tx: Tx, orgId: string, siteId: string): Promise<CheckFact[]> {
  return tx
    .select({
      key: businessFacts.key,
      label: businessFacts.label,
      value: businessFacts.value,
      status: businessFacts.status,
      category: businessFacts.category,
    })
    .from(businessFacts)
    .where(and(eq(businessFacts.orgId, orgId), eq(businessFacts.siteId, siteId)));
}

/** 配信中の公開版の一覧（なければ null） */
export async function liveManifest(
  tx: Tx,
  orgId: string,
  siteId: string,
): Promise<PublicationManifest | null> {
  const [row] = await tx
    .select({ manifest: sitePublications.manifest })
    .from(sites)
    .innerJoin(sitePublications, eq(sitePublications.id, sites.publishedPublicationId))
    .where(and(eq(sites.id, siteId), eq(sites.orgId, orgId)));
  return row?.manifest ?? null;
}

export async function loadDocument(tx: Tx, orgId: string, siteId: string, revisionId: string) {
  const [rev] = await tx
    .select()
    .from(siteRevisions)
    .where(
      and(
        eq(siteRevisions.id, revisionId),
        eq(siteRevisions.siteId, siteId),
        eq(siteRevisions.orgId, orgId),
      ),
    );
  if (!rev) return null;
  return { rev, document: migrateDocument(rev.document).document };
}

export interface DraftCheckResult {
  revision: { id: string; number: number };
  checks: PublishCheck[];
  canPublish: boolean;
  /** ページごとの検索向けの情報（title・説明文・構造化データの種類） */
  seo: PageSeoSummary[];
}

/** 現在の下書きを公開前検査する（公開画面の事前確認） */
export async function checkDraftForPublish(
  ctx: OrgContext,
  siteId: string,
): Promise<DraftCheckResult> {
  requirePermission(ctx, 'site.view');
  const { rev, document, find, checks } = await inOrg(ctx, async (tx) => {
    if (!isUuid(siteId)) throw notFound('サイト');
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site?.draftRevisionId) throw notFound('サイト');
    const loaded = await loadDocument(tx, ctx.orgId, siteId, site.draftRevisionId);
    if (!loaded) throw notFound('版');
    const lookup = await assetLookup(tx, ctx.orgId, loaded.document);
    const find = (id: string) => lookup.get(id);
    const facts = await loadCheckFacts(tx, ctx.orgId, siteId);
    const forms = await loadFormCheckSettings(tx, ctx.orgId, siteId);
    const exts = await loadExtensionCheckState(tx, ctx.orgId, siteId);
    return { ...loaded, find, checks: runPublishChecks(loaded.document, find, facts, forms, exts) };
  });
  checks.push(...(await iconChecks(document, find, async (key) => getStorage().get(key))));
  return {
    revision: { id: rev.id, number: rev.number },
    checks,
    canPublish: !hasErrors(checks),
    seo: seoSummary(document),
  };
}

/**
 * 下書きの公開を受け付け、公開ビルドのジョブに積む。配信中の公開版はビルド完了まで変わらない。
 * 同じ requestId の再送（連打・通信の再試行）は既存の公開版を返す。処理中の公開があれば 409。
 */
export async function requestPublish(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<{ publication: PublicationView; created: boolean }> {
  requirePermission(ctx, 'site.publish');
  const input = PublishInput.parse(raw);
  const config = getConfig();
  return inOrg(ctx, async (tx) => {
    // サイト行をロックし、同じサイトの公開・復元を直列にする
    const site = await lockSite(tx, ctx, siteId);
    const [existing] = await tx
      .select()
      .from(sitePublications)
      .where(
        and(eq(sitePublications.siteId, siteId), eq(sitePublications.requestId, input.requestId)),
      );
    if (existing)
      return { publication: toView(existing, site.publishedPublicationId), created: false };
    assertNotStopped(site);
    // 未払いで制限中・契約の終了後は新しく公開しない（前の版へ戻す操作は止めない）
    await enforceCanGrow(tx, ctx.orgId);

    await reconcileStale(tx, ctx.orgId, siteId);
    const active = await activePublication(tx, siteId);
    if (active) throw busy(active);

    if (input.revisionId !== site.draftRevisionId) {
      throw conflict(
        'revision_conflict',
        '下書きが更新されています。最新の内容を確認してから公開してください',
        { headRevisionId: site.draftRevisionId, headRevisionNumber: site.draftRevisionNumber },
      );
    }
    // 承認が必須の組織では、この版の承認が必要（承認の後に下書きが変われば先頭の版が変わり、ここで断る）
    const loaded = await loadDocument(tx, ctx.orgId, siteId, input.revisionId);
    if (!loaded) throw notFound('版');
    const review = await approvalForPublish(
      tx,
      ctx.orgId,
      siteId,
      input.revisionId,
      loaded.document,
    );
    const lookup = await assetLookup(tx, ctx.orgId, loaded.document);
    const facts = await loadCheckFacts(tx, ctx.orgId, siteId);
    const forms = await loadFormCheckSettings(tx, ctx.orgId, siteId);
    const exts = await loadExtensionCheckState(tx, ctx.orgId, siteId);
    const checks = runPublishChecks(loaded.document, (id) => lookup.get(id), facts, forms, exts);
    if (hasErrors(checks)) {
      throw refusal(422, 'publish_check_failed', undefined, { checks });
    }

    const number = site.publicationCount + 1;
    await tx
      .update(sites)
      .set({ publicationCount: number, updatedAt: new Date() })
      .where(eq(sites.id, siteId));
    const [pub] = await tx
      .insert(sitePublications)
      .values({
        orgId: ctx.orgId,
        siteId,
        number,
        kind: 'publish',
        status: 'queued',
        revisionId: loaded.rev.id,
        revisionNumber: loaded.rev.number,
        requestId: input.requestId,
        checks,
        createdBy: ctx.userId,
        reviewId: review?.id ?? null,
      })
      .returning();
    if (review)
      await tx
        .update(siteReviews)
        .set({ publicationId: pub!.id, updatedAt: new Date() })
        .where(eq(siteReviews.id, review.id));
    const { job } = await enqueueJob(tx, {
      type: PUBLISH_JOB,
      orgId: ctx.orgId,
      payload: { publicationId: pub!.id },
      idempotencyKey: `publish:${pub!.id}`,
      priority: 20,
      maxAttempts: 3,
      timeoutMs: config.PUBLISH_TIMEOUT_MS,
    });
    const [withJob] = await tx
      .update(sitePublications)
      .set({ jobId: job.id })
      .where(eq(sitePublications.id, pub!.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.publish.request',
      targetType: 'site',
      targetId: siteId,
      data: {
        publicationId: pub!.id,
        number,
        revisionNumber: loaded.rev.number,
        ...(review
          ? { reviewId: review.id, approvedBy: review.decidedByName, approvedAt: review.decidedAt }
          : {}),
      },
    });
    return { publication: toView(withJob!, site.publishedPublicationId), created: true };
  });
}

/** 処理中の公開を中止する。配信中の公開版は変わらない */
export async function cancelPublication(
  ctx: OrgContext,
  siteId: string,
  publicationId: string,
): Promise<PublicationView> {
  requirePermission(ctx, 'site.publish');
  if (!isUuid(publicationId)) throw notFound('公開版');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId, { evenArchived: true });
    const [pub] = await tx
      .select()
      .from(sitePublications)
      .where(and(eq(sitePublications.id, publicationId), eq(sitePublications.siteId, siteId)));
    if (!pub) throw notFound('公開版');
    if (!ACTIVE.includes(pub.status)) return toView(pub, site.publishedPublicationId);
    const [updated] = await tx
      .update(sitePublications)
      .set({ status: 'cancelled', finishedAt: new Date(), updatedAt: new Date() })
      .where(eq(sitePublications.id, pub.id))
      .returning();
    if (pub.jobId) await requestJobCancel(tx, pub.jobId);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.publish.cancel',
      targetType: 'site',
      targetId: siteId,
      data: { publicationId: pub.id, number: pub.number },
    });
    return toView(updated!, site.publishedPublicationId);
  });
}

/**
 * 過去の公開版へ戻す。中身（不変のスナップショット）をそのまま使う新しい公開版を作り、
 * 配信先の参照を切り替える。再ビルドしないため、すぐに反映される。
 * 承認が必須の組織では、戻す先と今の配信中の公開版に結び付いた承認（別の承認者の、まだ使っていないもの）が要る（D-14）。
 * 以前の公開版の記録は書き換えない（新しい公開版を足す）。
 */
export async function restorePublication(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
  storage: ObjectStorage = getStorage(),
): Promise<{ publication: PublicationView; created: boolean }> {
  requirePermission(ctx, 'site.publish');
  const input = RestoreInput.parse(raw);

  // 戻す前に、公開版のファイルがストレージに残っていることを確かめる（ロックの外で行う）
  const source = await inOrg(ctx, async (tx) => {
    const [p] = await tx
      .select()
      .from(sitePublications)
      .where(
        and(eq(sitePublications.id, input.publicationId), eq(sitePublications.siteId, siteId)),
      );
    return p ?? null;
  });
  if (!source || source.status !== 'succeeded' || !source.manifest) throw notFound('公開版');
  const missing = await missingFiles(storage, source.manifest);
  if (missing.length > 0) {
    throw refusal(
      409,
      'publication_files_missing',
      { number: source.number, count: missing.length },
      { missing: missing.slice(0, 5) },
    );
  }

  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const [existing] = await tx
      .select()
      .from(sitePublications)
      .where(
        and(eq(sitePublications.siteId, siteId), eq(sitePublications.requestId, input.requestId)),
      );
    if (existing)
      return { publication: toView(existing, site.publishedPublicationId), created: false };
    assertNotStopped(site);
    await reconcileStale(tx, ctx.orgId, siteId);
    const active = await activePublication(tx, siteId);
    if (active) throw busy(active);
    if (site.publishedPublicationId === source.id) {
      throw refusal(409, 'already_live', { number: source.number });
    }
    const review = await approvalForRestore(tx, ctx.orgId, site, source.id, source.number);
    const number = site.publicationCount + 1;
    const now = new Date();
    // 戻した後も、配信中の公開版で使っていたURLから転送できるようにする
    const live = await liveManifest(tx, ctx.orgId, siteId);
    const manifest: PublicationManifest = {
      ...source.manifest!,
      redirects: computeRedirects(
        [source.manifest, live],
        manifestPages(source.manifest!),
        await loadRedirectEvidence(tx, siteId, [source.manifest, live]),
      ),
      redirectsVersion: REDIRECTS_VERSION,
    };
    const [pub] = await tx
      .insert(sitePublications)
      .values({
        orgId: ctx.orgId,
        siteId,
        number,
        kind: 'restore',
        status: 'succeeded',
        revisionId: source.revisionId,
        revisionNumber: source.revisionNumber,
        sourcePublicationId: source.id,
        requestId: input.requestId,
        reviewId: review?.id ?? null,
        checks: await checksNow(tx, source, manifest),
        manifest,
        pageCount: source.pageCount,
        byteSize: source.byteSize,
        createdBy: ctx.userId,
        startedAt: now,
        finishedAt: now,
      })
      .returning();
    await tx
      .update(sites)
      .set({
        publicationCount: number,
        publishedPublicationId: pub!.id,
        publishedAt: now,
        updatedAt: now,
      })
      .where(eq(sites.id, siteId));
    // 承認は1回だけ使う（同じ承認で再び戻せない）
    if (review)
      await tx
        .update(siteReviews)
        .set({ publicationId: pub!.id, updatedAt: now })
        .where(eq(siteReviews.id, review.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.publish.restore',
      targetType: 'site',
      targetId: siteId,
      data: {
        publicationId: pub!.id,
        number,
        sourcePublicationId: source.id,
        sourceNumber: source.number,
        previousPublicationId: site.publishedPublicationId,
        reviewId: review?.id ?? null,
        approvedBy: review?.decidedByName ?? null,
      },
    });
    await queueSiteEvent(tx, {
      orgId: ctx.orgId,
      siteId,
      type: 'site.published',
      subjectId: pub!.id,
    });
    return {
      publication: toView(pub!, pub!.id, new Map([[source.id, source.number]])),
      created: true,
    };
  });
}

/** What the checks say about a publication that somebody has gone back to, with the documents that its forms send now */
async function checksNow(
  tx: Tx,
  { orgId, siteId, checks }: SitePublication,
  manifest: PublicationManifest,
) {
  const { documentSections } = await loadFormCheckSettings(tx, orgId, siteId);
  return checksOnReturn(checks ?? [], manifest, documentSections);
}

async function missingFiles(storage: ObjectStorage, manifest: PublicationManifest) {
  const keys = [
    ...Object.values(manifest.pages).map((f) => f.key),
    manifest.notFound.key,
    ...Object.values(manifest.notFoundIn ?? {}).map((f) => f.key),
    ...Object.values(manifest.files).map((f) => f.key),
  ];
  const missing: string[] = [];
  for (let i = 0; i < keys.length; i += 16) {
    const batch = keys.slice(i, i + 16);
    const heads = await Promise.all(batch.map((k) => storage.head(k)));
    heads.forEach((h, j) => {
      if (!h) missing.push(batch[j]!);
    });
  }
  return missing;
}

export async function listPublications(
  ctx: OrgContext,
  siteId: string,
  limit = 30,
): Promise<{ publications: PublicationView[]; liveId: string | null }> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    if (!isUuid(siteId)) throw notFound('サイト');
    const [site] = await tx
      .select({ live: LIVE_ID })
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site) throw notFound('サイト');
    await reconcileStale(tx, ctx.orgId, siteId);
    const rows = await tx
      .select()
      .from(sitePublications)
      .where(eq(sitePublications.siteId, siteId))
      .orderBy(desc(sitePublications.number))
      .limit(Math.min(Math.max(limit, 1), 100));
    // Nobody looked at the checks when it went online, and a document may have been chosen since
    const restored = rows.find((r) => r.id === site.live && r.kind === 'restore');
    if (restored?.manifest) restored.checks = await checksNow(tx, restored, restored.manifest);
    const numbers = new Map(rows.map((r) => [r.id, r.number]));
    const missing = rows
      .map((r) => r.sourcePublicationId)
      .filter((id): id is string => !!id && !numbers.has(id));
    if (missing.length > 0) {
      const more = await tx
        .select({ id: sitePublications.id, number: sitePublications.number })
        .from(sitePublications)
        .where(inArray(sitePublications.id, missing));
      for (const m of more) numbers.set(m.id, m.number);
    }
    const userIds = [...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x))];
    const names = new Map(
      userIds.length
        ? (
            await tx
              .select({ id: users.id, name: users.displayName })
              .from(users)
              .where(inArray(users.id, userIds))
          ).map((u) => [u.id, u.name])
        : [],
    );
    const reviewIds = rows.map((r) => r.reviewId).filter((x): x is string => !!x);
    const reviews = new Map(
      reviewIds.length
        ? (await tx.select().from(siteReviews).where(inArray(siteReviews.id, reviewIds))).map(
            (r) => [r.id, r],
          )
        : [],
    );
    return {
      publications: rows.map((r) => toView(r, site.live, numbers, { names, reviews })),
      liveId: site.live,
    };
  });
}

export async function getPublication(
  ctx: OrgContext,
  siteId: string,
  publicationId: string,
): Promise<PublicationView> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(publicationId)) throw notFound('公開版');
  return inOrg(ctx, async (tx) => {
    const [row] = await tx
      .select({ pub: sitePublications, live: LIVE_ID })
      .from(sitePublications)
      .innerJoin(sites, eq(sites.id, sitePublications.siteId))
      .where(and(eq(sitePublications.id, publicationId), eq(sitePublications.siteId, siteId)));
    if (!row) throw notFound('公開版');
    return toView(row.pub, row.live);
  });
}
