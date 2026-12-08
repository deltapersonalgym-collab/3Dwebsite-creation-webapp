import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import type { MemberRole } from '../db/schema';
import { auditEvents, siteReviews, users } from '../db/schema';
import { allowAuditPurge, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { signUp } from './accounts';
import { recordAudit } from './audit';
import { resolveOrgContext, type OrgContext } from './context';
import { withoutBrandChanges } from './ai';
import { acceptInvitation, inviteMember, updateOrg } from './members';
import { listPublications, requestPublish, restorePublication } from './publications';
import { createPublishHandler } from './publish-build';
import {
  decideReview,
  getReviewSummary,
  listPendingReviews,
  requestReview,
  withdrawReview,
} from './reviews';
import {
  applyEdit,
  createSite,
  getDraft,
  restoreRevision,
  setBrandLock,
  undoRevision,
} from './sites';

const { db, close } = testDb();
const orgIds: string[] = [];

let owner: Awaited<ReturnType<typeof createOwner>>;
let editor: OrgContext;
let editor2: OrgContext;
let approver: OrgContext;
let publisher: OrgContext;
const emails: Record<string, string> = {};

/** 組織に役割付きのメンバーを招待して参加させ、その人の組織コンテキストを返す */
async function member(ctx: OrgContext, role: MemberRole, name: string): Promise<OrgContext> {
  const email = uniqueEmail(role);
  await inviteMember(ctx, { email, role });
  const token = tokenFrom((await lastEmailTo(db, email))!.bodyText);
  const { user } = await signUp(db, {
    email,
    password: PASSWORD,
    displayName: name,
    orgName: `${name}の組織`,
  });
  await acceptInvitation(db, user.id, token);
  emails[name] = email;
  return resolveOrgContext(db, user.id, ctx.orgId, 'org.view');
}

const rid = () => `req_${randomUUID()}`;

async function rename(ctx: OrgContext, siteId: string, name: string) {
  const draft = await getDraft(ctx, siteId);
  return applyEdit(ctx, siteId, {
    baseRevisionId: draft.revision.id,
    ops: [{ op: 'update_meta', changes: { name } }],
  });
}

async function head(siteId: string) {
  return (await getDraft(owner.ctx, siteId)).revision;
}

/** この組織の待機中の公開ジョブを、なくなるまで実行する */
async function runPublishJobs() {
  const worker = new JobWorker({ db, handlers: [createPublishHandler()], leaseMs: 5000, orgIds });
  for (let i = 0; i < 20; i++) {
    await db.execute(
      sql`update jobs set run_at = now() where type = 'site.publish' and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
    );
    if (!(await worker.runOnce())) return;
  }
}

async function auditActions(siteId: string) {
  const rows = await withSystem(db, (tx) =>
    tx
      .select({
        action: auditEvents.action,
        actorName: auditEvents.actorName,
        data: auditEvents.data,
      })
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, owner.ctx.orgId), eq(auditEvents.targetId, siteId)))
      .orderBy(auditEvents.createdAt),
  );
  return rows;
}

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '企業運用（試験）' });
  orgIds.push(owner.ctx.orgId);
  editor = await member(owner.ctx, 'editor', '編集 花子');
  editor2 = await member(owner.ctx, 'editor', '編集 次郎');
  approver = await member(owner.ctx, 'approver', '承認 一郎');
  publisher = await member(owner.ctx, 'publisher', '公開 三郎');
});
afterAll(close);

describe('公開の承認（M09）', () => {
  it('承認が不要な組織では、これまでどおり承認なしで公開できる', async () => {
    const { site } = await createSite(owner.ctx, { name: '承認なし' });
    const rev = await head(site.id);
    const { publication } = await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: rev.id,
    });
    expect(publication.status).toBe('queued');
    expect((await getReviewSummary(editor, site.id)).required).toBe(false);
  });

  it('承認が必要な組織では、承認された版だけを公開でき、承認者と公開者が記録される', async () => {
    // 管理者以外は設定を変えられない
    await expect(updateOrg(editor, { requirePublishApproval: true })).rejects.toMatchObject({
      status: 403,
    });
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    const { site } = await createSite(owner.ctx, { name: '承認あり' });
    await rename(editor, site.id, '承認を待つ版');
    const rev = await head(site.id);

    // 承認なしの公開は断る
    const denied = await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: rev.id,
    }).catch((e) => e);
    expect(denied).toMatchObject({ status: 409, code: 'approval_required' });

    // 公開担当・閲覧者は依頼できない（site.edit が必要）
    await expect(requestReview(publisher, site.id, { revisionId: rev.id })).rejects.toMatchObject({
      status: 403,
    });

    const { review, created } = await requestReview(editor, site.id, {
      revisionId: rev.id,
      note: '春の営業時間を反映しました',
    });
    expect(created).toBe(true);
    expect(review).toMatchObject({ status: 'pending', revisionNumber: rev.number });
    // 同じ版への再依頼は同じ依頼を返す
    const again = await requestReview(editor, site.id, { revisionId: rev.id });
    expect(again).toMatchObject({ created: false, review: { id: review.id } });
    // 承認者に通知が届く（依頼した本人には届かない）
    const mail = await lastEmailTo(db, emails['承認 一郎']!);
    expect(mail?.subject).toContain('承認');
    expect(mail?.bodyText).toContain('春の営業時間を反映しました');

    // 承認待ちでも公開は断る（承認待ちであることを伝える）
    const pending = await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: rev.id,
    }).catch((e) => e);
    expect(pending).toMatchObject({ status: 409, code: 'approval_required' });
    expect((await listPendingReviews(approver)).reviews.map((r) => r.id)).toContain(review.id);

    // 編集者は承認できない、差し戻しは理由が必須
    await expect(
      decideReview(editor2, site.id, review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      decideReview(approver, site.id, review.id, { decision: 'reject' }),
    ).rejects.toThrow('差し戻す理由を入力してください');

    const approved = await decideReview(approver, site.id, review.id, {
      decision: 'approve',
      note: '確認しました',
    });
    expect(approved).toMatchObject({ status: 'approved', decidedByName: '承認 一郎' });
    expect((await lastEmailTo(db, emails['公開 三郎']!))?.subject).toContain('承認');

    const { publication } = await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: rev.id,
    });
    const { publications } = await listPublications(owner.ctx, site.id);
    expect(publications.find((p) => p.id === publication.id)).toMatchObject({
      createdByName: '公開 三郎',
      approval: { reviewId: review.id, requestedByName: '編集 花子', approvedByName: '承認 一郎' },
    });
    const [row] = await withSystem(db, (tx) =>
      tx.select().from(siteReviews).where(eq(siteReviews.id, review.id)),
    );
    expect(row!.publicationId).toBe(publication.id);

    const actions = (await auditActions(site.id)).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'site.review.request',
        'site.review.approve',
        'site.publish.request',
      ]),
    );
    await updateOrg(owner.ctx, { requirePublishApproval: false });
  });

  it('承認の後に編集すると承認は無効になり、古い依頼への判断は断る', async () => {
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    const { site } = await createSite(owner.ctx, { name: '承認後の編集' });
    await rename(editor, site.id, '承認された版');
    const approvedRev = await head(site.id);
    const { review } = await requestReview(editor, site.id, { revisionId: approvedRev.id });
    await decideReview(approver, site.id, review.id, { decision: 'approve' });

    // 承認の後に編集すると、承認は「無効（版が更新）」になる
    await rename(editor2, site.id, '承認の後に直した版');
    const summary = await getReviewSummary(editor, site.id);
    expect(summary.current).toBeNull();
    expect(summary.history.find((r) => r.id === review.id)?.status).toBe('superseded');

    // 新しい版も、古い版も公開できない（古い版は下書きの先頭ではない）
    const newRev = await head(site.id);
    await expect(
      requestPublish(publisher, site.id, { requestId: rid(), revisionId: newRev.id }),
    ).rejects.toMatchObject({ status: 409, code: 'approval_required' });
    await expect(
      requestPublish(publisher, site.id, { requestId: rid(), revisionId: approvedRev.id }),
    ).rejects.toMatchObject({ status: 409, code: 'revision_conflict' });

    // 依頼の後に編集された依頼は、承認しようとしても断り、無効にする
    const { review: second } = await requestReview(editor, site.id, { revisionId: newRev.id });
    await rename(editor, site.id, 'さらに直した版');
    const outdated = await decideReview(approver, site.id, second.id, {
      decision: 'approve',
    }).catch((e) => e);
    expect(outdated).toMatchObject({ status: 409 });
    const after = await getReviewSummary(editor, site.id);
    expect(after.history.find((r) => r.id === second.id)?.status).toBe('superseded');
    await updateOrg(owner.ctx, { requirePublishApproval: false });
  });

  it('自分が依頼した版は承認できない（所有者でも）', async () => {
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    const { site } = await createSite(owner.ctx, { name: '自己承認' });
    await rename(owner.ctx, site.id, '所有者の版');
    const rev = await head(site.id);
    const { review } = await requestReview(owner.ctx, site.id, { revisionId: rev.id });
    const self = await decideReview(owner.ctx, site.id, review.id, { decision: 'approve' }).catch(
      (e) => e,
    );
    expect(self).toMatchObject({ status: 403 });
    expect(String(self.message)).toContain('自分が依頼した版');
    // 別の承認者なら承認できる
    await expect(
      decideReview(approver, site.id, review.id, { decision: 'approve' }),
    ).resolves.toMatchObject({ status: 'approved' });
    await updateOrg(owner.ctx, { requirePublishApproval: false });
  });

  it('差し戻し・取り下げ：差し戻しは理由と一緒に依頼者へ知らせ、取り下げは依頼者か承認者だけ', async () => {
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    const { site } = await createSite(owner.ctx, { name: '差し戻し' });
    await rename(editor, site.id, '差し戻される版');
    const rev = await head(site.id);
    const { review } = await requestReview(editor, site.id, { revisionId: rev.id });
    const rejected = await decideReview(approver, site.id, review.id, {
      decision: 'reject',
      note: '電話番号が古いままです',
    });
    expect(rejected).toMatchObject({ status: 'rejected', decisionNote: '電話番号が古いままです' });
    const mail = await lastEmailTo(db, emails['編集 花子']!);
    expect(mail?.bodyText).toContain('電話番号が古いままです');
    await expect(
      requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id }),
    ).rejects.toMatchObject({ status: 409, code: 'approval_required' });

    // 直して出し直す → 別の編集者は取り下げられない、依頼者は取り下げられる
    await rename(editor, site.id, '直した版');
    const rev2 = await head(site.id);
    const { review: again } = await requestReview(editor, site.id, { revisionId: rev2.id });
    await expect(withdrawReview(editor2, site.id, again.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(withdrawReview(editor, site.id, again.id)).resolves.toMatchObject({
      status: 'withdrawn',
    });
    // 取り下げた後は、もう一度依頼できる（承認待ちはサイトに1件だけ）
    const { review: third, created } = await requestReview(editor, site.id, {
      revisionId: rev2.id,
    });
    expect(created).toBe(true);
    expect(third.id).not.toBe(again.id);
    await updateOrg(owner.ctx, { requirePublishApproval: false });
  });

  it('前の公開版へ戻すのは承認なしでできる（緊急時の切り戻し）。記録は残る', async () => {
    const { site } = await createSite(owner.ctx, { name: '切り戻し' });
    await rename(owner.ctx, site.id, '第1版');
    await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: (await head(site.id)).id,
    });
    await runPublishJobs();
    await rename(owner.ctx, site.id, '第2版');
    await requestPublish(publisher, site.id, {
      requestId: rid(),
      revisionId: (await head(site.id)).id,
    });
    await runPublishJobs();

    await updateOrg(owner.ctx, { requirePublishApproval: true });
    const { publications } = await listPublications(owner.ctx, site.id);
    const first = publications.find((p) => p.number === 1)!;
    expect(first.status).toBe('succeeded');
    const restored = await restorePublication(publisher, site.id, {
      requestId: rid(),
      publicationId: first.id,
    });
    expect(restored.publication).toMatchObject({ kind: 'restore', status: 'succeeded' });
    await updateOrg(owner.ctx, { requirePublishApproval: false });
    const policy = await withSystem(db, (tx) =>
      tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.orgId, owner.ctx.orgId),
            sql`${auditEvents.action} like 'org.approval.%'`,
          ),
        ),
    );
    expect(policy.map((p) => p.action)).toEqual(
      expect.arrayContaining(['org.approval.require', 'org.approval.optional']),
    );
  });
});

describe('ブランドの固定（M09）', () => {
  it('固定中は色・書体・ロゴを、手動・復元・取り消しのどれでも変えられず、余白などは変えられる', async () => {
    const { site } = await createSite(owner.ctx, { name: 'ブランド固定' });
    const base = await head(site.id);
    await applyEdit(editor, site.id, {
      baseRevisionId: base.id,
      ops: [{ op: 'update_theme', changes: { colors: { primary: '#123456' } } }],
    });
    const beforeLock = await head(site.id);

    // 編集者は固定できない
    await expect(setBrandLock(editor, site.id, { locked: true })).rejects.toMatchObject({
      status: 403,
    });
    await setBrandLock(owner.ctx, site.id, { locked: true });

    const colors = await applyEdit(editor, site.id, {
      baseRevisionId: beforeLock.id,
      ops: [{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }],
    }).catch((e) => e);
    expect(colors).toMatchObject({ status: 409, code: 'brand_locked' });
    const fonts = await applyEdit(editor, site.id, {
      baseRevisionId: beforeLock.id,
      ops: [{ op: 'update_theme', changes: { typography: { baseSize: 18 } } }],
    }).catch((e) => e);
    expect(fonts).toMatchObject({ status: 409, code: 'brand_locked' });

    // 色・書体・ロゴ以外（角の丸み）は変えられる
    const radius = await applyEdit(editor, site.id, {
      baseRevisionId: beforeLock.id,
      ops: [{ op: 'update_theme', changes: { radius: 4 } }],
    });
    expect(radius.revision.number).toBe(beforeLock.number + 1);

    // 固定前の版（色が違う）への復元・色の変更の取り消しも断る
    await expect(
      restoreRevision(editor, site.id, base.id, { baseRevisionId: radius.revision.id }),
    ).rejects.toMatchObject({ status: 409, code: 'brand_locked' });

    // 解除すれば変えられる。固定・解除は監査履歴に残る
    await setBrandLock(owner.ctx, site.id, { locked: false });
    const changed = await applyEdit(editor, site.id, {
      baseRevisionId: radius.revision.id,
      ops: [{ op: 'update_theme', changes: { colors: { primary: '#ff0000' } } }],
    });
    expect(changed.document.theme.colors.primary).toBe('#ff0000');
    await setBrandLock(owner.ctx, site.id, { locked: true });
    await expect(
      undoRevision(editor, site.id, changed.revision.id, { baseRevisionId: changed.revision.id }),
    ).rejects.toMatchObject({ status: 409, code: 'brand_locked' });

    const actions = await auditActions(site.id);
    const lock = actions.find((a) => a.action === 'site.brand.lock')!;
    expect(lock.actorName).toBe('テスト 太郎');
    expect((lock.data as { brand: { colors: { primary: string } } }).brand.colors.primary).toBe(
      '#123456',
    );
    expect(actions.map((a) => a.action)).toContain('site.brand.unlock');
  });

  it('AI の編集結果から、色・書体・ロゴの変更だけを外す', () => {
    const kept = withoutBrandChanges([
      { op: 'update_meta', changes: { name: '新しい名前' } },
      {
        op: 'update_theme',
        changes: { colors: { primary: '#000000' }, radius: 8 },
        unset: ['logo', 'typography.headingFont'],
      },
      { op: 'update_theme', changes: { typography: { baseSize: 18 } } },
    ]);
    expect(kept.removed).toBe(true);
    expect(kept.ops).toEqual([
      { op: 'update_meta', changes: { name: '新しい名前' } },
      { op: 'update_theme', changes: { radius: 8 } },
    ]);
    expect(withoutBrandChanges([{ op: 'update_theme', changes: { spacing: 'airy' } }])).toEqual({
      ops: [{ op: 'update_theme', changes: { spacing: 'airy' } }],
      removed: false,
    });
  });
});

describe('監査履歴（M09）', () => {
  it('担当者の名前・メールを記録時点の値で残し、書き換え・削除は DB が拒否する', async () => {
    const { user, ctx } = await createOwner(db, { orgName: '監査（試験）' });
    await withSystem(db, (tx) =>
      recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: user.id,
        action: 'test.audit',
        targetType: 'organization',
        targetId: ctx.orgId,
      }),
    );
    await withSystem(db, (tx) =>
      tx.update(users).set({ displayName: '改名 後' }).where(eq(users.id, user.id)),
    );
    const [row] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.orgId, ctx.orgId), eq(auditEvents.action, 'test.audit'))),
    );
    expect(row).toMatchObject({ actorName: 'テスト 太郎', actorEmail: user.email });

    const update = await withSystem(db, (tx) =>
      tx.update(auditEvents).set({ action: 'tampered' }).where(eq(auditEvents.id, row!.id)),
    ).catch((e) => e);
    expect(String(update?.cause?.message ?? update?.message)).toContain('append-only');
    const del = await withSystem(db, (tx) =>
      tx.delete(auditEvents).where(eq(auditEvents.id, row!.id)),
    ).catch((e) => e);
    expect(String(del?.cause?.message ?? del?.message)).toContain('append-only');

    // 利用者の削除（外部キーの set null）は通り、写した名前は残る
    const other = await signUp(db, {
      email: uniqueEmail('gone'),
      password: PASSWORD,
      displayName: '退会 予定',
      orgName: '退会予定の組織',
    });
    await withSystem(db, (tx) =>
      recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: other.user.id,
        action: 'test.gone',
        targetType: 'organization',
      }),
    );
    await withSystem(db, (tx) => tx.delete(users).where(eq(users.id, other.user.id)));
    const [gone] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.orgId, ctx.orgId), eq(auditEvents.action, 'test.gone'))),
    );
    expect(gone).toMatchObject({ actorUserId: null, actorName: '退会 予定' });

    // 組織ごと消すとき（明示的に許可したトランザクション）だけ削除できる
    await withSystem(db, async (tx) => {
      await allowAuditPurge(tx);
      await tx.delete(auditEvents).where(eq(auditEvents.id, row!.id));
    });
    const left = await withSystem(db, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.id, row!.id)),
    );
    expect(left).toHaveLength(0);
  });
});
