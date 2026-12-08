/**
 * 公開の承認（M09）。承認は下書きの特定の版に結び付ける。
 *
 * - 編集者（site.edit）が下書きの先頭の版の承認を依頼する。サイトごとに承認待ちは1件。
 * - 承認者（site.approve）が差分を確かめて承認・差し戻す。自分が依頼した版は承認できない（職務の分離）。
 * - 依頼・承認の後に下書きが変わったら、その承認は無効（superseded）。古い承認で新しい内容を公開できない。
 * - 組織が「公開に承認を必須」にしているときは、承認された版だけを公開できる（requestPublish が確かめる）。
 * - 過去の公開版へ戻す操作は、承認なしで行える（一度公開した内容に戻すため。監査履歴に残す。T-67）。
 */
import { collectAssetRefs, migrateDocument, type SiteDocument } from '@mirai/site-schema';
import { and, desc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { can, ROLE_PERMISSIONS } from '../authz';
import { getConfig } from '../config';
import {
  assetVersions,
  memberships,
  organizations,
  siteReviews,
  siteRevisions,
  sites,
  users,
  type MemberRole,
  type SiteReview,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError, conflict, forbidden, notFound } from '../errors';
import { queueEmail } from '../mail';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export interface ReviewView {
  id: string;
  revisionId: string;
  revisionNumber: number;
  status: SiteReview['status'];
  requestNote: string;
  requestedBy: string | null;
  requestedByName: string;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  publicationId: string | null;
  createdAt: Date;
}

const toView = (r: SiteReview): ReviewView => ({
  id: r.id,
  revisionId: r.revisionId,
  revisionNumber: r.revisionNumber,
  status: r.status,
  requestNote: r.requestNote,
  requestedBy: r.requestedBy,
  requestedByName: r.requestedByName,
  decidedBy: r.decidedBy,
  decidedByName: r.decidedByName,
  decidedAt: r.decidedAt,
  decisionNote: r.decisionNote,
  publicationId: r.publicationId,
  createdAt: r.createdAt,
});

export const REVIEW_STATUS_LABELS: Record<SiteReview['status'], string> = {
  pending: '承認待ち',
  approved: '承認済み',
  rejected: '差し戻し',
  withdrawn: '取り下げ',
  superseded: '無効（承認後に変更あり）',
};

const RequestInput = z.object({
  revisionId: z.string().uuid(),
  note: z.string().trim().max(1000).default(''),
});
const DecideInput = z
  .object({
    decision: z.enum(['approve', 'reject']),
    note: z.string().trim().max(1000).default(''),
  })
  .refine((v) => v.decision === 'approve' || v.note.length > 0, {
    message: '差し戻す理由を入力してください',
    path: ['note'],
  });

async function lockSite(tx: Tx, ctx: OrgContext, siteId: string) {
  if (!isUuid(siteId)) throw notFound('サイト');
  const [site] = await tx
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)))
    .for('update');
  if (!site || site.archivedAt) throw notFound('サイト');
  return site;
}

async function userName(tx: Tx, userId: string) {
  const [u] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, userId));
  return u?.name ?? '（不明な利用者）';
}

/** 組織が公開に承認を必須にしているか */
export async function approvalRequired(tx: Tx, orgId: string): Promise<boolean> {
  const [o] = await tx
    .select({ v: organizations.requirePublishApproval })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return !!o?.v;
}

/**
 * 下書きが新しい版に進んだとき、それより前の版への承認待ち・未公開の承認を無効にする
 * （版の保存と同じトランザクションで呼ぶ）。
 */
export async function supersedeReviews(tx: Tx, siteId: string, headRevisionId: string) {
  await tx
    .update(siteReviews)
    .set({ status: 'superseded', updatedAt: new Date() })
    .where(
      and(
        eq(siteReviews.siteId, siteId),
        ne(siteReviews.revisionId, headRevisionId),
        or(
          eq(siteReviews.status, 'pending'),
          // 公開に使った承認は、その公開の根拠として「承認」のまま残す（失敗・取り消しの公開は除く）
          and(
            eq(siteReviews.status, 'approved'),
            sql`not exists (select 1 from site_publications p where p.review_id = ${siteReviews.id} and p.status in ('queued', 'building', 'succeeded'))`,
          ),
        ),
      ),
    );
}

/**
 * 公開の前に呼ぶ。承認が必須の組織では、その版の承認がなければ断る。承認を返す（不要なら null）。
 */
export async function approvalForPublish(
  tx: Tx,
  orgId: string,
  siteId: string,
  revisionId: string,
  /** 公開する版の文書。渡すと、承認の後に差し替えられた素材がないことも確かめる */
  doc?: SiteDocument,
): Promise<SiteReview | null> {
  if (!(await approvalRequired(tx, orgId))) return null;
  const rows = await tx
    .select()
    .from(siteReviews)
    .where(and(eq(siteReviews.siteId, siteId), eq(siteReviews.revisionId, revisionId)))
    .orderBy(desc(siteReviews.createdAt));
  // 新しい順に、今も有効な承認（承認の後に素材が差し替えられていない）を探す
  let outdated: { review: SiteReview; assets: string[] } | null = null;
  for (const r of rows) {
    if (r.status !== 'approved') continue;
    const replaced = doc ? await assetsReplacedSinceApproval(tx, r, doc) : [];
    if (replaced.length === 0) return r;
    outdated ??= { review: r, assets: replaced };
  }
  const pending = rows.find((r) => r.status === 'pending');
  if (outdated && !pending)
    throw new AppError(
      409,
      'approval_outdated',
      '承認の後に、この版で使う素材（画像・3Dモデル）が差し替えられました。もう一度承認を依頼してください',
      { reviewId: outdated.review.id, assets: outdated.assets },
    );
  throw new AppError(
    409,
    'approval_required',
    pending
      ? 'この版は承認待ちです。承認者が承認してから公開できます'
      : 'この組織では、公開に承認が必要です。下書きの承認を依頼してください',
    { reviewId: pending?.id ?? null },
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 承認の後に差し替えられた素材（版を固定していない参照）。承認は版（revision）に結びつくが、版を固定していない素材は
 * 公開のときの最新版を使うため、承認の後に差し替えられていれば、承認者が見た内容と公開する内容がずれる。
 */
export async function assetsReplacedSinceApproval(
  tx: Tx,
  approved: SiteReview,
  doc: SiteDocument,
): Promise<string[]> {
  const since = approved.decidedAt ?? approved.updatedAt;
  const ids = [
    ...new Set(
      collectAssetRefs(doc)
        .filter((u) => u.version === undefined && UUID.test(u.assetId))
        .map((u) => u.assetId),
    ),
  ];
  if (ids.length === 0) return [];
  const rows = await tx
    .selectDistinct({ assetId: assetVersions.assetId })
    .from(assetVersions)
    .where(and(inArray(assetVersions.assetId, ids), gt(assetVersions.createdAt, since)));
  return rows.map((r) => r.assetId);
}

/** 承認の後に素材が差し替えられていれば 409（approval_outdated）。公開の受付とビルドで使う */
export async function assertAssetsUnchangedSinceApproval(
  tx: Tx,
  approved: SiteReview,
  doc: SiteDocument,
): Promise<void> {
  const replaced = await assetsReplacedSinceApproval(tx, approved, doc);
  if (replaced.length > 0)
    throw new AppError(
      409,
      'approval_outdated',
      '承認の後に、この版で使う素材（画像・3Dモデル）が差し替えられました。もう一度承認を依頼してください',
      { reviewId: approved.id, assets: replaced },
    );
}

/** 版の文書（承認の確認に使う） */
async function revisionDocument(tx: Tx, siteId: string, revisionId: string) {
  const [rev] = await tx
    .select({ document: siteRevisions.document })
    .from(siteRevisions)
    .where(and(eq(siteRevisions.id, revisionId), eq(siteRevisions.siteId, siteId)));
  return rev ? migrateDocument(rev.document).document : null;
}

/** 承認の依頼・承認・差し戻しに使う、宛先の利用者（役割で絞る。自分は除く） */
async function recipients(tx: Tx, orgId: string, roles: MemberRole[], except: string[]) {
  if (roles.length === 0) return [];
  return tx
    .select({ id: users.id, email: users.email, name: users.displayName })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), inArray(memberships.role, roles)))
    .then((rows) => rows.filter((r) => !except.includes(r.id)));
}

const rolesWith = (p: 'site.approve' | 'site.publish') =>
  (Object.keys(ROLE_PERMISSIONS) as MemberRole[]).filter((r) => can(r, p));

async function notify(
  tx: Tx,
  orgId: string,
  to: { email: string; name: string }[],
  kind: string,
  subject: string,
  body: string,
) {
  const [org] = await tx
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  for (const r of to) {
    await queueEmail(tx, {
      to: r.email,
      subject: `【${org?.name ?? ''}】${subject}`,
      text: `${r.name} 様\n\n${body}\n`,
      kind,
    });
  }
}

async function publishUrl(tx: Tx, orgId: string, siteId: string) {
  const [org] = await tx
    .select({ slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId));
  return `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/app/${org?.slug}/sites/${siteId}/publish`;
}

export interface ReviewSummary {
  required: boolean;
  draft: { revisionId: string; revisionNumber: number };
  /** 下書きの先頭の版への、いちばん新しい承認の依頼（なければ null） */
  current: ReviewView | null;
  /** current が承認済みで、承認の後に差し替えられた素材（あれば承認し直しが必要）。なければ空 */
  assetsReplacedAfterApproval: string[];
  history: ReviewView[];
}

/** 公開画面の承認の状態（下書きの版・承認の依頼・履歴） */
export async function getReviewSummary(ctx: OrgContext, siteId: string): Promise<ReviewSummary> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site?.draftRevisionId) throw notFound('サイト');
    const history = await tx
      .select()
      .from(siteReviews)
      .where(eq(siteReviews.siteId, siteId))
      .orderBy(desc(siteReviews.createdAt))
      .limit(30);
    const current = history.find((r) => r.revisionId === site.draftRevisionId) ?? null;
    let assetsReplacedAfterApproval: string[] = [];
    if (current?.status === 'approved') {
      const doc = await revisionDocument(tx, siteId, site.draftRevisionId);
      if (doc) assetsReplacedAfterApproval = await assetsReplacedSinceApproval(tx, current, doc);
    }
    return {
      required: await approvalRequired(tx, ctx.orgId),
      draft: { revisionId: site.draftRevisionId, revisionNumber: site.draftRevisionNumber },
      current: current ? toView(current) : null,
      assetsReplacedAfterApproval,
      history: history.map(toView),
    };
  });
}

/** 下書きの先頭の版の承認を依頼する。同じ版の承認待ち・承認済みがあればそれを返す */
export async function requestReview(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<{ review: ReviewView; created: boolean }> {
  requirePermission(ctx, 'site.edit');
  const input = RequestInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    if (input.revisionId !== site.draftRevisionId)
      throw conflict(
        'revision_conflict',
        '下書きが更新されています。最新の内容を確認してから承認を依頼してください',
        { headRevisionId: site.draftRevisionId, headRevisionNumber: site.draftRevisionNumber },
      );
    const same = await tx
      .select()
      .from(siteReviews)
      .where(
        and(
          eq(siteReviews.siteId, siteId),
          eq(siteReviews.revisionId, input.revisionId),
          or(eq(siteReviews.status, 'pending'), eq(siteReviews.status, 'approved')),
        ),
      )
      .orderBy(desc(siteReviews.createdAt));
    // 同じ版の承認待ちがあればそれを返す（重複の依頼・再送）
    const pending = same.find((r) => r.status === 'pending');
    if (pending) return { review: toView(pending), created: false };
    const approved = same.find((r) => r.status === 'approved');
    if (approved) {
      const doc = await revisionDocument(tx, siteId, input.revisionId);
      const replaced = doc ? await assetsReplacedSinceApproval(tx, approved, doc) : [];
      // 今も有効な承認があれば、それを返す
      if (replaced.length === 0) return { review: toView(approved), created: false };
      // 承認の後に素材が差し替えられた：その承認では公開できないため、新しい依頼を受け付ける。
      // 公開に使っていない承認は「置き換え済み」にする。公開に使った承認は、その公開の根拠として「承認」のまま残す
      await tx
        .update(siteReviews)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(
          and(
            eq(siteReviews.id, approved.id),
            sql`not exists (select 1 from site_publications p where p.review_id = ${siteReviews.id} and p.status in ('queued', 'building', 'succeeded'))`,
          ),
        );
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'site.review.outdated',
        targetType: 'site',
        targetId: siteId,
        data: {
          reviewId: approved.id,
          revisionNumber: approved.revisionNumber,
          reason: 'asset_replaced',
          assets: replaced,
        },
      });
    }
    // 前の版への承認待ちは、新しい依頼で置き換える
    await supersedeReviews(tx, siteId, input.revisionId);
    const name = await userName(tx, ctx.userId);
    const [review] = await tx
      .insert(siteReviews)
      .values({
        orgId: ctx.orgId,
        siteId,
        revisionId: input.revisionId,
        revisionNumber: site.draftRevisionNumber,
        requestNote: input.note,
        requestedBy: ctx.userId,
        requestedByName: name,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.review.request',
      targetType: 'site',
      targetId: siteId,
      data: { reviewId: review!.id, revisionNumber: review!.revisionNumber },
    });
    const to = await recipients(tx, ctx.orgId, rolesWith('site.approve'), [ctx.userId]);
    await notify(
      tx,
      ctx.orgId,
      to,
      'review.requested',
      `承認の依頼：${site.name}（版 ${review!.revisionNumber}）`,
      [
        `${name} さんから、「${site.name}」の下書き（版 ${review!.revisionNumber}）の公開の承認を依頼されました。`,
        input.note ? `\n依頼の内容：\n${input.note}` : '',
        `\n公開中の版との差分を確かめて、承認するか差し戻してください。`,
        await publishUrl(tx, ctx.orgId, siteId),
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return { review: toView(review!), created: true };
  });
}

/** 承認・差し戻し。依頼の後に下書きが変わっていたら断り、依頼を無効にする */
export async function decideReview(
  ctx: OrgContext,
  siteId: string,
  reviewId: string,
  raw: unknown,
): Promise<ReviewView> {
  requirePermission(ctx, 'site.approve');
  const input = DecideInput.parse(raw);
  if (!isUuid(reviewId)) throw notFound('承認の依頼');
  const outcome = await inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const [review] = await tx
      .select()
      .from(siteReviews)
      .where(and(eq(siteReviews.id, reviewId), eq(siteReviews.siteId, siteId)));
    if (!review) throw notFound('承認の依頼');
    if (review.status !== 'pending')
      throw conflict(
        'review_not_pending',
        `この依頼はすでに「${REVIEW_STATUS_LABELS[review.status]}」です`,
        { status: review.status },
      );
    if (review.revisionId !== site.draftRevisionId) {
      await tx
        .update(siteReviews)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(eq(siteReviews.id, review.id));
      return { outdated: true as const, review };
    }
    if (input.decision === 'approve' && review.requestedBy === ctx.userId)
      throw forbidden('自分が依頼した版は承認できません。ほかの承認者に確認してもらってください');
    const name = await userName(tx, ctx.userId);
    const [updated] = await tx
      .update(siteReviews)
      .set({
        status: input.decision === 'approve' ? 'approved' : 'rejected',
        decidedBy: ctx.userId,
        decidedByName: name,
        decidedAt: new Date(),
        decisionNote: input.note || null,
        updatedAt: new Date(),
      })
      .where(eq(siteReviews.id, review.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: input.decision === 'approve' ? 'site.review.approve' : 'site.review.reject',
      targetType: 'site',
      targetId: siteId,
      data: {
        reviewId: review.id,
        revisionNumber: review.revisionNumber,
        requestedBy: review.requestedByName,
        ...(input.note ? { note: input.note.slice(0, 200) } : {}),
      },
    });
    const url = await publishUrl(tx, ctx.orgId, siteId);
    const requester = review.requestedBy
      ? await recipients(tx, ctx.orgId, Object.keys(ROLE_PERMISSIONS) as MemberRole[], [
          ctx.userId,
        ]).then((rows) => rows.filter((r) => r.id === review.requestedBy))
      : [];
    if (input.decision === 'approve') {
      let publishers = await recipients(tx, ctx.orgId, ['publisher'], [ctx.userId]);
      if (publishers.length === 0)
        publishers = await recipients(tx, ctx.orgId, ['owner', 'admin'], [ctx.userId]);
      const seen = new Set<string>();
      const to = [...requester, ...publishers].filter((r) =>
        seen.has(r.id) ? false : (seen.add(r.id), true),
      );
      await notify(
        tx,
        ctx.orgId,
        to,
        'review.approved',
        `承認されました：${site.name}（版 ${review.revisionNumber}）`,
        [
          `「${site.name}」の下書き（版 ${review.revisionNumber}）を ${name} さんが承認しました。公開担当が公開できます。`,
          input.note ? `\nコメント：\n${input.note}` : '',
          '\n承認の後に下書きを変更すると、もう一度承認が必要です。',
          url,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    } else {
      await notify(
        tx,
        ctx.orgId,
        requester,
        'review.rejected',
        `差し戻されました：${site.name}（版 ${review.revisionNumber}）`,
        [
          `「${site.name}」の下書き（版 ${review.revisionNumber}）を ${name} さんが差し戻しました。`,
          `\n理由：\n${input.note}`,
          '\n修正してから、もう一度承認を依頼してください。',
          url,
        ].join('\n'),
      );
    }
    return { outdated: false as const, review: updated! };
  });
  if (outcome.outdated)
    throw conflict(
      'review_outdated',
      '依頼の後に下書きが変更されたため、この依頼は無効になりました。最新の下書きで承認を依頼し直してください',
      { revisionNumber: outcome.review.revisionNumber },
    );
  return toView(outcome.review);
}

/** 承認待ちの依頼を取り下げる（依頼した人か承認者） */
export async function withdrawReview(
  ctx: OrgContext,
  siteId: string,
  reviewId: string,
): Promise<ReviewView> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(reviewId)) throw notFound('承認の依頼');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [review] = await tx
      .select()
      .from(siteReviews)
      .where(and(eq(siteReviews.id, reviewId), eq(siteReviews.siteId, siteId)));
    if (!review) throw notFound('承認の依頼');
    if (review.requestedBy !== ctx.userId && !can(ctx.role, 'site.approve')) throw forbidden();
    if (review.status !== 'pending') return toView(review);
    const [updated] = await tx
      .update(siteReviews)
      .set({ status: 'withdrawn', updatedAt: new Date() })
      .where(eq(siteReviews.id, review.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.review.withdraw',
      targetType: 'site',
      targetId: siteId,
      data: { reviewId: review.id, revisionNumber: review.revisionNumber },
    });
    return toView(updated!);
  });
}

/** 組織の承認待ちの件数（管理メニューの表示） */
export async function countPendingReviews(tx: Tx, orgId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(siteReviews)
    .where(and(eq(siteReviews.orgId, orgId), eq(siteReviews.status, 'pending')));
  return row?.n ?? 0;
}

/** 組織の承認待ちの一覧（承認者の受け箱） */
export async function listPendingReviews(ctx: OrgContext) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({ review: siteReviews, siteName: sites.name })
      .from(siteReviews)
      .innerJoin(sites, eq(sites.id, siteReviews.siteId))
      .where(and(eq(siteReviews.orgId, ctx.orgId), eq(siteReviews.status, 'pending')))
      .orderBy(desc(siteReviews.createdAt))
      .limit(100);
    return {
      required: await approvalRequired(tx, ctx.orgId),
      reviews: rows.map((r) => ({
        ...toView(r.review),
        siteId: r.review.siteId,
        siteName: r.siteName,
      })),
    };
  });
}
