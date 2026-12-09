/**
 * 公開の承認（M09）。承認は下書きの特定の版に結び付ける。
 *
 * - 編集者（site.edit）が下書きの先頭の版の承認を依頼する。サイトごとに承認待ちは1件。
 * - 承認者（site.approve）が差分を確かめて承認・差し戻す。自分が依頼した版は承認できない（職務の分離）。
 *   さらに、配信中の公開版との差分に関わった人（差分の項目を編集した・AI の提案を適用した・素材を差し替えた人。
 *   所有者も含む）は承認できない（D-14。review-eligibility.ts）。差分の外の過去の編集をした人は承認できる。
 * - 依頼・承認の後に下書きが変わったら、その承認は無効（superseded）。古い承認で新しい内容を公開できない。
 * - 組織が「公開に承認を必須」にしているときは、承認された版だけを公開できる（requestPublish が確かめる）。
 * - 過去の公開版へ戻す操作（復元）：承認が必須の組織では、戻す先の公開版と依頼の時に配信中の公開版に結び付けた
 *   承認（kind = restore）を、依頼した人とは別の承認者から受けてから行う（D-14）。承認の後に配信中の公開版が
 *   変わったら、その承認では戻せない。承認は1回だけ使える。承認が任意の組織では、公開の権限で直ちに戻せる。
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
  sitePublications,
  siteReviews,
  siteRevisions,
  sites,
  users,
  type MemberRole,
  type SiteReview,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors';
import { queueEmail } from '../mail';
import { recordAudit } from './audit';
import { inOrg, requirePermission, type OrgContext } from './context';
import {
  candidateContributors,
  contributorNames,
  isContributor,
  type UnknownChange,
} from './review-eligibility';

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export interface ReviewView {
  id: string;
  kind: 'publish' | 'restore';
  targetPublicationId: string | null;
  targetPublicationNumber: number | null;
  livePublicationId: string | null;
  livePublicationNumber: number | null;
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
  kind: r.kind,
  targetPublicationId: r.targetPublicationId,
  targetPublicationNumber: r.targetPublicationNumber,
  livePublicationId: r.livePublicationId,
  livePublicationNumber: r.livePublicationNumber,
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
const RestoreRequestInput = z.object({
  publicationId: z.string().uuid(),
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

async function userEmail(tx: Tx, userId: string) {
  const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return u?.email ?? null;
}

/**
 * 記録者が分からない変更が候補に残るときの 409（approval_provenance_unknown）。承認者の確認では解消しない。
 * 直し方：特定できる人が該当の項目を編集し直す・公開中の内容に戻す・素材を差し替え直してから、承認を依頼し直す
 */
export function provenanceUnknownError(unknown: UnknownChange[]) {
  const list = unknown
    .slice(0, 5)
    .map((u) => u.label)
    .join('、');
  return new AppError(
    409,
    'approval_provenance_unknown',
    `この版には、誰が変えたか記録から確かめられない変更が残っています（${list}${unknown.length > 5 ? ` ほか ${unknown.length - 5} 件` : ''}）。変更した人と承認する人が別であることを確かめられないため、承認できません。編集の権限を持つ人が、該当の項目を編集し直すか公開中の内容に戻す（素材は差し替え直す）と、記録が残り承認を依頼し直せます`,
    { unknown: unknown.slice(0, 20) },
  );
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
        eq(siteReviews.kind, 'publish'),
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

export type ApprovalOutdatedReason = 'assets' | 'live_changed' | 'no_baseline';

/** 公開の承認が今も使えない理由（D-14）。null なら使える */
export interface ApprovalProblem {
  reason: ApprovalOutdatedReason;
  /** reason が assets のとき、承認の後に差し替えられた素材 */
  assets: string[];
}

const OUTDATED_MESSAGES: Record<ApprovalOutdatedReason, string> = {
  assets:
    '承認の後に、この版で使う素材（画像・3Dモデル）が差し替えられました。もう一度承認を依頼してください',
  live_changed:
    '承認の後に公開中の版が変わったため（別の公開・過去の版への復元）、この承認では公開できません。今の公開中の版との差分で、もう一度承認を依頼してください',
  no_baseline:
    'この承認には、差分の基準にした公開中の版の記録がありません（以前の形式の承認）。もう一度承認を依頼してください',
};

/** 承認が使えないときの 409（approval_outdated） */
export function approvalOutdatedError(review: SiteReview, problem: ApprovalProblem) {
  return new AppError(409, 'approval_outdated', OUTDATED_MESSAGES[problem.reason], {
    reviewId: review.id,
    reason: problem.reason,
    assets: problem.assets,
  });
}

/**
 * 公開の承認が、今も公開に使えるか（D-14）。承認は候補の版と、承認の時に差分の基準にした配信中の公開版に結び付く。
 * - 基準の記録がない（移行 0018 の前の承認）→ no_baseline
 * - 承認の後に配信中の公開版が変わった（別の公開・復元）→ live_changed
 * - 承認の後に、版を固定していない素材が差し替えられた → assets（doc を渡したとき）
 * 公開の受付（requestPublish）、ビルドの開始、配信の切り替えの直前（publish-build）で同じ判定を使う。
 */
export async function approvalProblem(
  tx: Tx,
  review: SiteReview,
  site: { publishedPublicationId: string | null },
  doc?: SiteDocument,
): Promise<ApprovalProblem | null> {
  // 今の配信中の公開版を作った承認（その公開の根拠）：候補は配信中の中身そのものなので、基準は満たす（素材だけ確かめる）
  const consumedByLive =
    !!site.publishedPublicationId &&
    (
      await tx
        .select({ id: sitePublications.id })
        .from(sitePublications)
        .where(
          and(
            eq(sitePublications.id, site.publishedPublicationId),
            eq(sitePublications.reviewId, review.id),
          ),
        )
    ).length > 0;
  if (!consumedByLive) {
    if (!review.baselineRecorded) return { reason: 'no_baseline', assets: [] };
    if (review.livePublicationId !== site.publishedPublicationId)
      return { reason: 'live_changed', assets: [] };
  }
  if (doc) {
    const replaced = await assetsReplacedSinceApproval(tx, review, doc);
    if (replaced.length > 0) return { reason: 'assets', assets: replaced };
  }
  return null;
}

/**
 * 公開の前に呼ぶ。承認が必須の組織では、その版の、今も使える承認がなければ断る。承認を返す（不要なら null）。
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
  const [site] = await tx
    .select({ publishedPublicationId: sites.publishedPublicationId })
    .from(sites)
    .where(eq(sites.id, siteId));
  const rows = await tx
    .select()
    .from(siteReviews)
    .where(
      and(
        eq(siteReviews.siteId, siteId),
        eq(siteReviews.kind, 'publish'),
        eq(siteReviews.revisionId, revisionId),
      ),
    )
    .orderBy(desc(siteReviews.createdAt));
  // 新しい順に、今も使える承認（基準の配信中の公開版が同じ・素材の差し替えなし）を探す
  let outdated: { review: SiteReview; problem: ApprovalProblem } | null = null;
  for (const r of rows) {
    if (r.status !== 'approved') continue;
    const problem = await approvalProblem(tx, r, site ?? { publishedPublicationId: null }, doc);
    if (!problem) return r;
    outdated ??= { review: r, problem };
  }
  const pending = rows.find((r) => r.status === 'pending');
  if (outdated && !pending) throw approvalOutdatedError(outdated.review, outdated.problem);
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

/** 配信中の公開版の記録（承認の基準。D-14） */
async function liveRef(tx: Tx, liveId: string | null) {
  const [live] = liveId
    ? await tx
        .select({ id: sitePublications.id, number: sitePublications.number })
        .from(sitePublications)
        .where(eq(sitePublications.id, liveId))
    : [];
  return {
    livePublicationId: live?.id ?? null,
    livePublicationNumber: live?.number ?? null,
    baselineRecorded: true,
  };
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

export interface ReviewEligibility {
  /** 今の利用者がこの依頼を承認できるか */
  canApprove: boolean;
  /**
   * 承認できない理由（no_permission：承認の権限がない、requester：依頼した人、contributor：差分に関わった人、
   * unknown_provenance：記録者が分からない変更が候補に残る。誰も承認できない）
   */
  reason: 'no_permission' | 'requester' | 'contributor' | 'unknown_provenance' | null;
  /** 差分に関わった人（承認できない人）の表示名 */
  contributors: string[];
  /** 記録者が分からない、候補に残る変更の数 */
  unknownProvenance: number;
  /** 記録者が分からない変更（直し方の案内に使う） */
  unknownChanges: UnknownChange[];
  /** 比べた基準（配信中の公開版。未公開なら null） */
  baselinePublicationNumber: number | null;
}

export interface RestoreReviewState {
  /** 承認待ちの復元の依頼 */
  pending: ReviewView | null;
  /** 承認済みで、まだ使っていない復元の承認（いちばん新しいもの） */
  approved: ReviewView | null;
  /** approved の後に配信中の公開版が変わった（その承認では戻せない） */
  approvedOutdated: boolean;
  history: ReviewView[];
}

export interface ReviewSummary {
  required: boolean;
  draft: { revisionId: string; revisionNumber: number };
  /** 下書きの先頭の版への、いちばん新しい承認の依頼（なければ null） */
  current: ReviewView | null;
  /** current が承認済みで、承認の後に差し替えられた素材（あれば承認し直しが必要）。なければ空 */
  assetsReplacedAfterApproval: string[];
  /**
   * current が承認済みだが公開に使えない理由（D-14）：assets（素材の差し替え）・live_changed（配信中の公開版が
   * 変わった）・no_baseline（基準の記録がない以前の承認）。使えるなら null。今の配信中の公開版に使い終えた承認も null
   */
  approvalOutdatedReason: ApprovalOutdatedReason | null;
  /** current が承認待ちのとき、今の利用者が承認できるか（D-14） */
  eligibility: ReviewEligibility | null;
  /** 過去の公開版へ戻す承認（D-14） */
  restore: RestoreReviewState;
  history: ReviewView[];
}

/** 承認の資格（依頼した人・差分に関わった人は承認できない） */
async function eligibilityFor(
  tx: Tx,
  ctx: OrgContext,
  siteId: string,
  review: SiteReview,
): Promise<ReviewEligibility> {
  const c = await candidateContributors(tx, siteId, review.revisionId);
  const base = {
    contributors: await contributorNames(tx, c),
    unknownProvenance: c.unknown.length,
    unknownChanges: c.unknown.slice(0, 20),
    baselinePublicationNumber: c.baseline.publicationNumber,
  };
  if (!can(ctx.role, 'site.approve'))
    return { canApprove: false, reason: 'no_permission', ...base };
  if (review.requestedBy === ctx.userId) return { canApprove: false, reason: 'requester', ...base };
  if (isContributor(c, { id: ctx.userId, email: await userEmail(tx, ctx.userId) }))
    return { canApprove: false, reason: 'contributor', ...base };
  if (c.unknown.length > 0) return { canApprove: false, reason: 'unknown_provenance', ...base };
  return { canApprove: true, reason: null, ...base };
}

/** 公開画面の承認の状態（下書きの版・承認の依頼・履歴・復元の承認） */
export async function getReviewSummary(ctx: OrgContext, siteId: string): Promise<ReviewSummary> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select()
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site?.draftRevisionId) throw notFound('サイト');
    const all = await tx
      .select()
      .from(siteReviews)
      .where(eq(siteReviews.siteId, siteId))
      .orderBy(desc(siteReviews.createdAt))
      .limit(60);
    const history = all.filter((r) => r.kind === 'publish').slice(0, 30);
    const restores = all.filter((r) => r.kind === 'restore').slice(0, 30);
    const current = history.find((r) => r.revisionId === site.draftRevisionId) ?? null;
    let assetsReplacedAfterApproval: string[] = [];
    let approvalOutdatedReason: ApprovalOutdatedReason | null = null;
    if (current?.status === 'approved') {
      const doc = await revisionDocument(tx, siteId, site.draftRevisionId);
      const problem = await approvalProblem(tx, current, site, doc ?? undefined);
      approvalOutdatedReason = problem?.reason ?? null;
      assetsReplacedAfterApproval = problem?.assets ?? [];
    }
    const approvedRestore =
      restores.find((r) => r.status === 'approved' && !r.publicationId) ?? null;
    return {
      required: await approvalRequired(tx, ctx.orgId),
      draft: { revisionId: site.draftRevisionId, revisionNumber: site.draftRevisionNumber },
      current: current ? toView(current) : null,
      assetsReplacedAfterApproval,
      approvalOutdatedReason,
      eligibility:
        current?.status === 'pending' ? await eligibilityFor(tx, ctx, siteId, current) : null,
      restore: {
        pending: toViewOrNull(restores.find((r) => r.status === 'pending')),
        approved: toViewOrNull(approvedRestore),
        approvedOutdated:
          !!approvedRestore && approvedRestore.livePublicationId !== site.publishedPublicationId,
        history: restores.map(toView),
      },
      history: history.map(toView),
    };
  });
}

const toViewOrNull = (r: SiteReview | undefined | null) => (r ? toView(r) : null);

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
          eq(siteReviews.kind, 'publish'),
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
      const problem = await approvalProblem(tx, approved, site, doc ?? undefined);
      // 今も使える承認があれば、それを返す
      if (!problem) return { review: toView(approved), created: false };
      // 承認の後に素材が差し替えられた・配信中の公開版が変わった・基準の記録がない：その承認では公開できないため、
      // 同じ版の新しい依頼を受け付ける。公開に使っていない承認は「置き換え済み」にする。
      // 公開に使った承認は、その公開の根拠として「承認」のまま残す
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
          reason: problem.reason === 'assets' ? 'asset_replaced' : problem.reason,
          assets: problem.assets,
          livePublicationId: site.publishedPublicationId,
          approvedLivePublicationId: approved.livePublicationId,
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
        // 依頼の時の配信中の公開版（承認の時に、差分を評価した基準で記録し直す）
        ...(await liveRef(tx, site.publishedPublicationId)),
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
    // 公開：依頼の後に下書きが変わった。復元：依頼の後に配信中の公開版が変わった。どちらも依頼を無効にする
    const outdated =
      review.kind === 'restore'
        ? review.livePublicationId !== site.publishedPublicationId
        : review.revisionId !== site.draftRevisionId;
    if (outdated) {
      await tx
        .update(siteReviews)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(eq(siteReviews.id, review.id));
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'site.review.outdated',
        targetType: 'site',
        targetId: siteId,
        data: {
          reviewId: review.id,
          kind: review.kind,
          reason: review.kind === 'restore' ? 'live_changed' : 'draft_changed',
        },
      });
      return { outdated: true as const, review };
    }
    let contributors = 0;
    /** 公開の承認：差分を評価した基準（配信中の公開版）。承認はこれに結び付く */
    let baseline: Partial<
      Pick<SiteReview, 'livePublicationId' | 'livePublicationNumber' | 'baselineRecorded'>
    > = {};
    if (input.decision === 'approve') {
      if (review.requestedBy === ctx.userId)
        throw new AppError(
          403,
          'self_approval_forbidden',
          review.kind === 'restore'
            ? '自分が依頼した復元は承認できません。ほかの承認者に確認してもらってください'
            : '自分が依頼した版は承認できません。ほかの承認者に確認してもらってください',
          { reason: 'requester' },
        );
      if (review.kind === 'publish') {
        // 配信中の公開版との実際の差分に関わった人は承認できない（所有者も同じ。D-14）
        const c = await candidateContributors(tx, siteId, review.revisionId);
        if (isContributor(c, { id: ctx.userId, email: await userEmail(tx, ctx.userId) }))
          throw new AppError(
            403,
            'self_approval_forbidden',
            'この版の公開の差分（配信中の公開版との違い）に、あなたの変更（編集・AIの提案の適用・素材の差し替え）が含まれるため承認できません。差分に関わっていない承認者に依頼してください',
            { reason: 'contributor' },
          );
        // 記録者が分からない変更が候補に残るなら、誰の承認でも独立を確かめられない：承認者の確認では認めず、
        // 直すまで止める（再監査の指摘 2）
        if (c.unknown.length > 0) throw provenanceUnknownError(c.unknown);
        contributors = c.userIds.size;
        baseline = {
          livePublicationId: c.baseline.publicationId,
          livePublicationNumber: c.baseline.publicationNumber,
          baselineRecorded: true,
        };
      }
    }
    const name = await userName(tx, ctx.userId);
    const [updated] = await tx
      .update(siteReviews)
      .set({
        status: input.decision === 'approve' ? 'approved' : 'rejected',
        decidedBy: ctx.userId,
        decidedByName: name,
        decidedAt: new Date(),
        decisionNote: input.note || null,
        ...baseline,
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
        kind: review.kind,
        revisionNumber: review.revisionNumber,
        requestedBy: review.requestedByName,
        ...(review.kind === 'restore'
          ? {
              targetPublicationNumber: review.targetPublicationNumber,
              livePublicationNumber: review.livePublicationNumber,
            }
          : { contributors }),
        ...(input.note ? { note: input.note.slice(0, 200) } : {}),
      },
    });
    const url = await publishUrl(tx, ctx.orgId, siteId);
    const what =
      review.kind === 'restore'
        ? `公開 #${review.targetPublicationNumber} へ戻す復元`
        : `下書き（版 ${review.revisionNumber}）`;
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
        `承認されました：${site.name}（${what}）`,
        [
          review.kind === 'restore'
            ? `「${site.name}」の${what}を ${name} さんが承認しました。公開担当が戻せます（配信中の公開版が変わると、もう一度承認が必要です）。`
            : `「${site.name}」の下書き（版 ${review.revisionNumber}）を ${name} さんが承認しました。公開担当が公開できます。`,
          input.note ? `\nコメント：\n${input.note}` : '',
          review.kind === 'restore'
            ? ''
            : '\n承認の後に下書きを変更すると、もう一度承認が必要です。',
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
        `差し戻されました：${site.name}（${what}）`,
        [
          `「${site.name}」の${what}を ${name} さんが差し戻しました。`,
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
      outcome.review.kind === 'restore'
        ? '依頼の後に公開中の版が変わったため、この復元の依頼は無効になりました。今の公開中の版を確かめて、もう一度依頼してください'
        : '依頼の後に下書きが変更されたため、この依頼は無効になりました。最新の下書きで承認を依頼し直してください',
      { revisionNumber: outcome.review.revisionNumber, kind: outcome.review.kind },
    );
  return toView(outcome.review);
}

/**
 * 過去の公開版へ戻す承認を依頼する（D-14。承認が必須の組織）。戻す先の公開版と、依頼の時に配信中の公開版に結び付ける。
 * 同じ戻す先・同じ配信中の承認待ちがあればそれを返す（重複の依頼・再送）。別の戻す先の承認待ちは置き換える。
 * 依頼の間も今の公開版を配信し続ける。
 */
export async function requestRestoreReview(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<{ review: ReviewView; created: boolean }> {
  requirePermission(ctx, 'site.publish');
  const input = RestoreRequestInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    if (!(await approvalRequired(tx, ctx.orgId)))
      throw badRequest('この組織では、承認なしで過去の公開版に戻せます');
    const [target] = await tx
      .select()
      .from(sitePublications)
      .where(
        and(eq(sitePublications.id, input.publicationId), eq(sitePublications.siteId, siteId)),
      );
    if (!target || target.status !== 'succeeded') throw notFound('公開版');
    if (site.publishedPublicationId === target.id)
      throw conflict('already_live', `公開 #${target.number} はすでに配信中です`);
    const [live] = site.publishedPublicationId
      ? await tx
          .select({ id: sitePublications.id, number: sitePublications.number })
          .from(sitePublications)
          .where(eq(sitePublications.id, site.publishedPublicationId))
      : [];
    const [pending] = await tx
      .select()
      .from(siteReviews)
      .where(
        and(
          eq(siteReviews.siteId, siteId),
          eq(siteReviews.kind, 'restore'),
          eq(siteReviews.status, 'pending'),
        ),
      );
    if (
      pending &&
      pending.targetPublicationId === target.id &&
      pending.livePublicationId === (live?.id ?? null)
    )
      return { review: toView(pending), created: false };
    if (pending) {
      // 別の戻す先、または依頼の後に配信中の公開版が変わった承認待ち：新しい依頼で置き換える
      await tx
        .update(siteReviews)
        .set({ status: 'superseded', updatedAt: new Date() })
        .where(eq(siteReviews.id, pending.id));
    }
    const name = await userName(tx, ctx.userId);
    const [review] = await tx
      .insert(siteReviews)
      .values({
        orgId: ctx.orgId,
        siteId,
        kind: 'restore',
        revisionId: target.revisionId,
        revisionNumber: target.revisionNumber,
        targetPublicationId: target.id,
        targetPublicationNumber: target.number,
        livePublicationId: live?.id ?? null,
        livePublicationNumber: live?.number ?? null,
        baselineRecorded: true,
        requestNote: input.note,
        requestedBy: ctx.userId,
        requestedByName: name,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.restore.request',
      targetType: 'site',
      targetId: siteId,
      data: {
        reviewId: review!.id,
        targetPublicationId: target.id,
        targetPublicationNumber: target.number,
        livePublicationId: live?.id ?? null,
        livePublicationNumber: live?.number ?? null,
        replacedReviewId: pending?.id ?? null,
      },
    });
    const to = await recipients(tx, ctx.orgId, rolesWith('site.approve'), [ctx.userId]);
    const publishedAt = (target.finishedAt ?? target.createdAt).toISOString().slice(0, 16);
    await notify(
      tx,
      ctx.orgId,
      to,
      'review.requested',
      `復元の承認の依頼：${site.name}（公開 #${target.number} へ戻す）`,
      [
        `${name} さんから、「${site.name}」を過去の公開版へ戻す承認を依頼されました。`,
        `\n配信中：${live ? `公開 #${live.number}` : 'なし'}`,
        `戻す先：公開 #${target.number}（版 ${target.revisionNumber}、${publishedAt} UTC に公開）`,
        input.note ? `\n依頼の内容：\n${input.note}` : '',
        '\n承認するまで、今の公開版を配信し続けます。',
        await publishUrl(tx, ctx.orgId, siteId),
      ]
        .filter(Boolean)
        .join('\n'),
    );
    return { review: toView(review!), created: true };
  });
}

/**
 * 復元の実行の前に呼ぶ（restorePublication と同じトランザクション）。承認が必須の組織では、戻す先と今の配信中の
 * 公開版に結び付いた、まだ使っていない承認を返す。なければ 409。承認が任意なら null（直ちに戻せる）。
 */
export async function approvalForRestore(
  tx: Tx,
  orgId: string,
  site: { id: string; publishedPublicationId: string | null },
  targetPublicationId: string,
  targetNumber: number,
): Promise<SiteReview | null> {
  if (!(await approvalRequired(tx, orgId))) return null;
  const rows = await tx
    .select()
    .from(siteReviews)
    .where(
      and(
        eq(siteReviews.siteId, site.id),
        eq(siteReviews.kind, 'restore'),
        eq(siteReviews.targetPublicationId, targetPublicationId),
      ),
    )
    .orderBy(desc(siteReviews.createdAt));
  const unused = rows.filter((r) => r.status === 'approved' && !r.publicationId);
  const valid = unused.find((r) => r.livePublicationId === site.publishedPublicationId);
  if (valid) return valid;
  if (unused.length > 0)
    throw new AppError(
      409,
      'restore_approval_outdated',
      `復元の承認の後に公開中の版が変わったため、この承認では公開 #${targetNumber} に戻せません。今の公開中の版を確かめて、もう一度承認を依頼してください`,
      { reviewId: unused[0]!.id, kind: 'restore' },
    );
  const pending = rows.find((r) => r.status === 'pending');
  throw new AppError(
    409,
    'approval_required',
    pending
      ? `公開 #${targetNumber} へ戻す復元は承認待ちです。承認者が承認してから戻せます`
      : `この組織では、過去の公開版に戻すにも承認が必要です。公開 #${targetNumber} へ戻す承認を依頼してください`,
    { reviewId: pending?.id ?? null, kind: 'restore' },
  );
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
