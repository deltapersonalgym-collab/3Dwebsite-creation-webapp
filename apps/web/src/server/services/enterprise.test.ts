import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { EditOp } from '@mirai/site-schema';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  PNG_1x1,
  tokenFrom,
  uniqueEmail,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import { deleteFilesOf } from '../../../test/deleted-files';
import { loadEntitlements } from '../billing/entitlements';
import type { Job, MemberRole } from '../db/schema';
import { auditEvents, jobs, organizations, orgExports, siteReviews, users } from '../db/schema';
import { allowAuditPurge, withSystem } from '../db/tenant';
import { JobWorker, type JobHandler } from '../jobs/worker';
import { getStorage, type ObjectStorage } from '../storage';
import { replaceAsset, updateAssetMeta, uploadAsset } from './assets';
import { auditEventsCsv, listAuditEvents } from './audit-log';
import { signUp } from './accounts';
import { recordAudit } from './audit';
import { resolveOrgContext, type OrgContext } from './context';
import { withoutBrandChanges } from './ai';
import { acceptInvitation, inviteMember, removeMember, updateOrg } from './members';
import {
  cancelOrgDeletion,
  createExportExpireHandler,
  createExportHandler,
  createOrgDeleteHandler,
  downloadExportPart,
  getDeletionStatus,
  listExports,
  requestExport,
  requestOrgDeletion,
} from './org-data';
import { listPublications, requestPublish, restorePublication } from './publications';
import { createPublishHandler } from './publish-build';
import {
  decideReview,
  getReviewSummary,
  listPendingReviews,
  requestRestoreReview,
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
  updateSite,
} from './sites';
import { updateFormSettings } from './forms';
import { createTicket } from './support';
import { memberships } from '../db/schema';
import { resetConfigForTests } from '../config';

const { db, pool, close } = testDb();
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

    // 公開に使った承認は、次の編集の後も「承認」のまま残る（公開の根拠の履歴）。
    // 新しい版の承認には使えない（summary.current は新しい版の依頼だけ。次の試験で公開を確かめる）
    await rename(editor, site.id, '公開の後に直した版');
    const afterEdit = await getReviewSummary(editor, site.id);
    expect(afterEdit.current).toBeNull();
    expect(afterEdit.history.find((r) => r.id === review.id)?.status).toBe('approved');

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

  // D-14（製品責任者の承認済み）：以前の方針（T-67：承認が必須でも、前の公開版へ戻すのは承認なし）を改め、
  // 承認が必須の組織では、戻す前に別の承認者の承認を受ける。詳しい試験は reviews-d14.test.ts
  it('承認が必須の組織では、前の公開版へ戻すにも別の承認者の承認が要る（D-14）。記録は残る', async () => {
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
    await expect(
      restorePublication(publisher, site.id, { requestId: rid(), publicationId: first.id }),
    ).rejects.toMatchObject({ status: 409, code: 'approval_required' });
    const { review } = await requestRestoreReview(publisher, site.id, { publicationId: first.id });
    await decideReview(approver, site.id, review.id, { decision: 'approve' });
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
  it('固定中は色・書体・ロゴ・アイコンを、手動・復元・取り消しのどれでも変えられず、余白などは変えられる', async () => {
    const { site } = await createSite(owner.ctx, { name: 'ブランド固定' });
    const { asset } = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'mark.png' },
      { rights: 'owned' },
    );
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
    for (const part of ['logo', 'icon']) {
      const picture = await applyEdit(editor, site.id, {
        baseRevisionId: beforeLock.id,
        ops: [{ op: 'update_theme', changes: { [part]: { assetId: asset.id } } }],
      }).catch((e) => e);
      expect(picture, part).toMatchObject({ status: 409, code: 'brand_locked' });
    }

    // 色・書体・ロゴ・アイコン以外（角の丸み）は変えられる
    const radius = await applyEdit(editor, site.id, {
      baseRevisionId: beforeLock.id,
      ops: [{ op: 'update_theme', changes: { radius: 4 } }],
    });
    expect(radius.revision.number).toBe(beforeLock.number + 1);

    // 固定するのはサイト全体の決まり。セクションごとの背景と文字の色は変えられる
    const [home] = radius.document.pages;
    const section = await applyEdit(editor, site.id, {
      baseRevisionId: radius.revision.id,
      ops: [
        {
          op: 'update_section',
          pageId: home!.id,
          sectionId: home!.sections[0]!.id,
          changes: { style: { background: { kind: 'color', color: '#101418' }, color: '#ffffff' } },
        },
      ],
    });
    expect(section.document.theme).toEqual(radius.document.theme);

    // 固定前の版（色が違う）への復元・色の変更の取り消しも断る
    await expect(
      restoreRevision(editor, site.id, base.id, { baseRevisionId: section.revision.id }),
    ).rejects.toMatchObject({ status: 409, code: 'brand_locked' });

    // 解除すれば変えられる。固定・解除は監査履歴に残る
    await setBrandLock(owner.ctx, site.id, { locked: false });
    const changed = await applyEdit(editor, site.id, {
      baseRevisionId: section.revision.id,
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

  it('AI の編集結果から、色・書体・ロゴ・アイコンの変更だけを外す', () => {
    const kept = withoutBrandChanges([
      { op: 'update_meta', changes: { name: '新しい名前' } },
      {
        op: 'update_theme',
        changes: { colors: { primary: '#000000' }, radius: 8 },
        unset: ['logo', 'icon', 'typography.headingFont'],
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
    // セクションの色は、手での編集と同じく残す
    const own: EditOp = {
      op: 'update_section',
      pageId: 'pg_home000001',
      sectionId: 'sec_hero000001',
      changes: { style: { color: '#ffffff' } },
    };
    expect(withoutBrandChanges([own])).toEqual({ ops: [own], removed: false });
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

describe('監査履歴の画面と CSV（M09）', () => {
  it('所有者・管理者だけが、分類・サイト・担当者・期間で絞って読め、続きを読める', async () => {
    const { site } = await createSite(owner.ctx, { name: '監査の一覧' });
    await rename(editor, site.id, '一覧の版1');
    await rename(editor, site.id, '一覧の版2');
    await rename(editor2, site.id, '一覧の版3');

    await expect(listAuditEvents(editor, {})).rejects.toMatchObject({ status: 403 });
    await expect(listAuditEvents(approver, {})).rejects.toMatchObject({ status: 403 });

    const bySite = await listAuditEvents(owner.ctx, { siteId: site.id, category: 'edit' });
    expect(bySite.events.map((e) => e.label)).toEqual([
      '下書きを編集',
      '下書きを編集',
      '下書きを編集',
      'サイトを作成',
    ]);
    expect(bySite.events[0]).toMatchObject({
      actorName: '編集 次郎',
      // The site carries the name that its draft has now
      siteName: '一覧の版3',
      revisionNumber: 4,
    });

    const byActor = await listAuditEvents(owner.ctx, {
      siteId: site.id,
      actorUserId: editor.userId,
    });
    expect(byActor.events).toHaveLength(2);
    expect(byActor.actors.map((a) => a.name)).toEqual(
      expect.arrayContaining(['編集 花子', '編集 次郎', 'テスト 太郎']),
    );

    const page1 = await listAuditEvents(owner.ctx, { siteId: site.id, limit: 3 });
    expect(page1.events).toHaveLength(3);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await listAuditEvents(owner.ctx, {
      siteId: site.id,
      limit: 3,
      cursor: page1.nextCursor!,
    });
    expect(page2.events.map((e) => e.id)).not.toContain(page1.events[0]!.id);
    expect(page2.events.length).toBeGreaterThanOrEqual(1);

    const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
    const future = await listAuditEvents(owner.ctx, { siteId: site.id, from: '2999-01-01' });
    expect(future.events).toHaveLength(0);
    const todays = await listAuditEvents(owner.ctx, { siteId: site.id, from: today, to: today });
    expect(todays.events.length).toBe(4);
    await expect(
      listAuditEvents(owner.ctx, { from: '2026-02-01', to: '2026-01-01' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('CSV は BOM 付きで、式として実行される値を無効にする', async () => {
    const { site } = await createSite(owner.ctx, { name: '=HYPERLINK("http://x")' });
    const csv = await auditEventsCsv(owner.ctx, { siteId: site.id });
    expect(csv.startsWith('\uFEFF日時（日本時間）,担当者,メールアドレス,操作')).toBe(true);
    const line = csv.split('\r\n')[1]!;
    expect(line).toContain('サイトを作成');
    expect(line).toContain(`"'=HYPERLINK(""http://x"")"`);
    await expect(auditEventsCsv(editor, {})).rejects.toMatchObject({ status: 403 });
  });
});

/** ハンドラーをジョブ1件分として直接実行する */
async function runHandler(handler: JobHandler, payload: Record<string, unknown>, attempts = 1) {
  return handler.run({
    db,
    job: { id: randomUUID(), payload, attempts, maxAttempts: 3 } as unknown as Job,
    signal: new AbortController().signal,
  });
}

describe('データの書き出し（M09）', () => {
  it('所有者・管理者が依頼し、ZIP（分割・目録付き）をログインした経路でだけ取り出せ、期限で消える', async () => {
    const org = await createOwner(db, { orgName: '書き出し（試験）' });
    const { site } = await createSite(org.ctx, { name: '書き出すサイト' });
    await rename(org.ctx, site.id, '書き出す版');
    const up = await uploadAsset(
      org.ctx,
      { bytes: PNG_1x1, filename: '製品/写真.png' },
      { siteId: site.id, rights: 'owned', source: '自社撮影' },
    );
    await updateFormSettings(org.ctx, site.id, {
      notifyEmails: [org.user.email, 'desk@example.test'],
      webhookUrl: 'http://127.0.0.1:9/hook',
    });
    const ed = await member(org.ctx, 'editor', '書き出し 編集');
    await expect(requestExport(ed)).rejects.toMatchObject({ status: 403 });

    const { export: x, created } = await requestExport(org.ctx);
    expect(created).toBe(true);
    expect(x.status).toBe('queued');
    // 作成中は同じ依頼を返す
    expect((await requestExport(org.ctx)).export.id).toBe(x.id);
    await expect(downloadExportPart(org.ctx, x.id, '1')).rejects.toMatchObject({ status: 409 });

    // 1つの ZIP を小さくして分割を確かめる
    const r = (await runHandler(createExportHandler({ partBytes: 4096 }), {
      exportId: x.id,
    })) as { parts: number; sites: number; assets: number };
    expect(r.parts).toBeGreaterThan(1);
    expect(r).toMatchObject({ sites: 1, assets: 1 });
    const [done] = await listExports(org.ctx);
    expect(done).toMatchObject({ id: x.id, status: 'succeeded' });
    expect(done!.parts).toHaveLength(r.parts);
    const mail = await lastEmailTo(db, org.user.email);
    expect(mail?.subject).toContain('データの書き出しが完了しました');
    // Nobody is told of files that are gone by then
    const [mailJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.idempotencyKey, `email:${mail!.id}`));
    expect(mailJob!.payload.until).toBe(done!.expiresAt);

    const files: Record<string, Uint8Array> = {};
    for (const p of done!.parts) {
      const f = await downloadExportPart(org.ctx, x.id, String(p.index));
      expect(f.filename).toMatch(new RegExp(`-part-${p.index}\\.zip$`));
      Object.assign(files, unzipSync(new Uint8Array(f.body)));
    }
    const manifest = JSON.parse(strFromU8(files['manifest.json']!));
    expect(manifest).toMatchObject({
      format: 'voxigon-org-export',
      version: 1,
      parts: r.parts,
      counts: { sites: 1, assets: 1 },
    });
    for (const f of manifest.files) expect(files[f.path], f.path).toBeDefined();
    const assetFile = `assets/${up.asset.id}-製品_写真.png`;
    expect(Buffer.from(files[assetFile]!).equals(PNG_1x1)).toBe(true);
    const assetMeta = JSON.parse(strFromU8(files['assets/assets.json']!));
    expect(assetMeta[0]).toMatchObject({ rights: 'owned', source: '自社撮影', file: assetFile });
    const revisions = JSON.parse(strFromU8(files[`sites/${site.slug}/revisions.json`]!));
    expect(revisions.map((v: { number: number }) => v.number)).toEqual([1, 2]);
    const v2 = JSON.parse(strFromU8(files[`sites/${site.slug}/revisions/00002.json`]!));
    expect(v2.meta.name).toBe('書き出す版');
    // Who is told about form messages, without the key that signs what goes to the CRM
    expect(JSON.parse(strFromU8(files[`sites/${site.slug}/form-settings.json`]!))).toEqual({
      recipients: [
        { email: org.user.email, state: 'member' },
        { email: 'desk@example.test', state: 'waiting' },
      ].sort((a, b) => (a.email < b.email ? -1 : 1)),
      webhook: { url: 'http://127.0.0.1:9/hook', paused: false },
      documents: {},
    });
    const org1 = JSON.parse(strFromU8(files['organization.json']!));
    expect(org1.members.map((m: { name: string }) => m.name)).toEqual(
      expect.arrayContaining(['テスト 太郎', '書き出し 編集']),
    );
    expect(strFromU8(files['audit-events.jsonl']!)).toContain('"action":"org.export.request"');

    // ほかの組織からは見えない・取り出せない
    await expect(downloadExportPart(owner.ctx, x.id, '1')).rejects.toMatchObject({ status: 404 });
    await expect(downloadExportPart(ed, x.id, '1')).rejects.toMatchObject({ status: 403 });

    // 期限を過ぎるとファイルを消し、取り出せない
    await withSystem(db, (tx) =>
      tx
        .update(orgExports)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(orgExports.id, x.id)),
    );
    await expect(downloadExportPart(org.ctx, x.id, '1')).rejects.toMatchObject({ status: 410 });
    await runHandler(createExportExpireHandler(), { exportId: x.id });
    const [expired] = await withSystem(db, (tx) =>
      tx.select().from(orgExports).where(eq(orgExports.id, x.id)),
    );
    expect(expired!.status).toBe('expired');
    for (const p of expired!.parts) expect(await getStorage().head(p.key)).toBeNull();
    const actions = (await listAuditEvents(org.ctx, { category: 'org' })).events.map(
      (e) => e.action,
    );
    expect(actions).toEqual(expect.arrayContaining(['org.export.request', 'org.export.download']));
  });

  it('holds no database connection while files are read and stored (they can take minutes)', async () => {
    const org = await createOwner(db, { orgName: '書き出しと接続（試験）' });
    await createSite(org.ctx, { name: '書き出すサイト' });
    await uploadAsset(org.ctx, { bytes: PNG_1x1, filename: 'a.png' }, { rights: 'owned' });
    const { export: x } = await requestExport(org.ctx);
    const inUse: Record<string, number> = {};
    const real = getStorage();
    const storage: ObjectStorage = {
      driver: real.driver,
      get: (key) => {
        inUse.get = pool.totalCount - pool.idleCount;
        return real.get(key);
      },
      put: (key, body, type) => {
        inUse.put = pool.totalCount - pool.idleCount;
        return real.put(key, body, type);
      },
      head: (key) => real.head(key),
      delete: (key) => real.delete(key),
      list: (folder) => real.list(folder),
      check: () => real.check(),
    };
    await runHandler(createExportHandler({ storage: () => storage }), { exportId: x.id });
    expect(inUse).toEqual({ get: 0, put: 0 });
    expect((await listExports(org.ctx))[0]).toMatchObject({ id: x.id, status: 'succeeded' });
  });
});

describe('組織の削除（M09）', () => {
  it('所有者だけが、パスワードと組織名で申請し、猶予の間は閲覧のみ・公開停止、取り消しで戻る', async () => {
    const org = await createOwner(db, { orgName: '削除（試験）' });
    const { site } = await createSite(org.ctx, { name: '削除されるサイト' });
    const admin = await member(org.ctx, 'admin', '削除 管理者');
    await expect(
      requestOrgDeletion(admin, { password: PASSWORD, confirmName: '削除（試験）' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      requestOrgDeletion(org.ctx, { password: 'wrong-password', confirmName: '削除（試験）' }),
    ).rejects.toMatchObject({ status: 403, code: 'wrong_password' });
    await expect(
      requestOrgDeletion(org.ctx, { password: PASSWORD, confirmName: '削除' }),
    ).rejects.toMatchObject({ status: 422, code: 'confirm_name_mismatch' });

    const before = Date.now();
    const req = await requestOrgDeletion(org.ctx, {
      password: PASSWORD,
      confirmName: '削除（試験）',
    });
    expect(req.created).toBe(true);
    const at = Date.parse(req.scheduledFor);
    expect(at - before).toBeGreaterThanOrEqual(7 * 86_400_000 - 5000);
    expect((await lastEmailTo(db, emails['削除 管理者']!))?.subject).toContain(
      '削除が申請されました',
    );

    // 猶予の間：変更は断る（理由が分かるエラー）、閲覧はできる、公開サイトは止める
    const blocked = await resolveOrgContext(db, admin.userId, org.ctx.orgId, 'site.edit').catch(
      (e) => e,
    );
    expect(blocked).toMatchObject({ status: 409, code: 'org_deletion_scheduled' });
    const viewer = await resolveOrgContext(db, org.user.id, org.ctx.orgId, 'site.view');
    await expect(rename(viewer, site.id, '変えられない')).rejects.toMatchObject({
      code: 'org_deletion_scheduled',
    });
    const ent = await withSystem(db, (tx) => loadEntitlements(tx, org.ctx.orgId));
    expect(ent).toMatchObject({ readOnly: true, servesPublicSites: false });
    const status = await getDeletionStatus(viewer);
    expect(status).toMatchObject({
      scheduledFor: req.scheduledFor,
      requestedByName: 'テスト 太郎',
    });

    // 管理者は取り消せない、所有者は取り消せる
    await expect(cancelOrgDeletion(admin)).rejects.toMatchObject({ status: 403 });
    await expect(cancelOrgDeletion(viewer)).resolves.toEqual({ cancelled: true });
    const again = await resolveOrgContext(db, admin.userId, org.ctx.orgId, 'site.edit');
    await rename(again, site.id, '取り消し後に編集');
    // 取り消した予定のジョブは何もしない
    await expect(
      runHandler(createOrgDeleteHandler(), {
        orgId: org.ctx.orgId,
        scheduledFor: req.scheduledFor,
      }),
    ).resolves.toEqual({ skipped: 'cancelled' });
    const actions = (await listAuditEvents(org.ctx, { category: 'org' })).events.map(
      (e) => e.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(['org.deletion.request', 'org.deletion.cancel']),
    );
  });

  it('猶予の後に、ファイル・サイト・メンバー・監査履歴を含めて削除し、ほかの組織と利用者は残る', async () => {
    const org = await createOwner(db, { orgName: '削除の実行（試験）' });
    const { site } = await createSite(org.ctx, { name: '消えるサイト' });
    const up = await uploadAsset(
      org.ctx,
      { bytes: PNG_1x1, filename: 'logo.png' },
      {
        siteId: site.id,
      },
    );
    const ed = await member(org.ctx, 'editor', '削除 編集者');
    const { export: x } = await requestExport(org.ctx);
    await runHandler(createExportHandler(), { exportId: x.id });
    const [exp] = await listExports(org.ctx);
    const exportKey = (
      await withSystem(db, (tx) => tx.select().from(orgExports).where(eq(orgExports.id, exp!.id)))
    )[0]!.parts[0]!.key;
    expect(await getStorage().head(exportKey)).not.toBeNull();

    const req = await requestOrgDeletion(org.ctx, {
      password: PASSWORD,
      confirmName: '削除の実行（試験）',
    });
    // まだ予定の前なら何もしない
    await expect(
      runHandler(createOrgDeleteHandler(), {
        orgId: org.ctx.orgId,
        scheduledFor: req.scheduledFor,
      }),
    ).resolves.toEqual({ skipped: 'not_yet' });
    // 予定の時刻を過ぎたことにする
    const past = new Date(Date.now() - 1000);
    await withSystem(db, (tx) =>
      tx
        .update(organizations)
        .set({ deletionScheduledFor: past })
        .where(eq(organizations.id, org.ctx.orgId)),
    );
    const r = await runHandler(createOrgDeleteHandler(), {
      orgId: org.ctx.orgId,
      scheduledFor: past.toISOString(),
    });
    expect(r).toMatchObject({ sites: 1, assets: 1 });
    await deleteFilesOf(db, org.ctx.orgId);

    const left = await withSystem(db, async (tx) => ({
      org: await tx.select().from(organizations).where(eq(organizations.id, org.ctx.orgId)),
      audit: await tx.select().from(auditEvents).where(eq(auditEvents.orgId, org.ctx.orgId)),
      deleted: await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.action, 'org.deleted'), eq(auditEvents.targetId, org.ctx.orgId))),
      users: await tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, [org.user.id, ed.userId])),
    }));
    expect(left.org).toHaveLength(0);
    expect(left.audit).toHaveLength(0);
    expect(left.deleted).toHaveLength(1);
    expect(left.deleted[0]!.orgId).toBeNull();
    expect(left.users).toHaveLength(2);
    expect(await getStorage().head(up.version.storageKey)).toBeNull();
    expect(await getStorage().head(exportKey)).toBeNull();
    expect((await lastEmailTo(db, emails['削除 編集者']!))?.subject).not.toContain(
      '組織を削除しました',
    );
    expect((await lastEmailTo(db, org.user.email))?.subject).toContain('組織を削除しました');
    // 2回目は何もしない
    await expect(
      runHandler(createOrgDeleteHandler(), {
        orgId: org.ctx.orgId,
        scheduledFor: past.toISOString(),
      }),
    ).resolves.toEqual({ skipped: 'already_deleted' });
    // ほかの組織は残っている
    await expect(listPendingReviews(approver)).resolves.toBeDefined();
  });
});

describe('組織の中の権限・承認・上限（P0-06）', () => {
  it('アーカイブ（公開サイトの配信を止める・再開する）は公開の権限が必要。名前の変更は編集の権限', async () => {
    const { site } = await createSite(owner.ctx, { name: 'アーカイブの権限' });
    await expect(updateSite(editor, site.id, { archived: true })).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      updateSite(publisher, site.id, { name: '公開担当は名前を変えない' }),
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      updateSite(editor, site.id, { name: '編集者は名前を変えられる' }),
    ).resolves.toBeDefined();
    await expect(updateSite(owner.ctx, site.id, { archived: true })).resolves.toMatchObject({
      archivedAt: expect.any(Date),
    });
  });

  it('アーカイブから戻すときもサイトの数の上限を確かめる（無料プランで2つ目を公開状態にできない）', async () => {
    Object.assign(process.env, {
      BILLING_DRIVER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_p0_only',
      STRIPE_WEBHOOK_SECRET: 'whsec_p0_only_0123456789abcdef',
      STRIPE_PRICE_PERSONAL_MONTHLY: 'price_p0_personal',
      STRIPE_PRICE_TEAM_MONTHLY: 'price_p0_team',
    });
    resetConfigForTests();
    try {
      const org = await createOwner(db, { orgName: '無料プランの上限（試験）' });
      const a = await createSite(org.ctx, { name: 'A' });
      await expect(createSite(org.ctx, { name: 'B' })).rejects.toMatchObject({ status: 402 });
      await updateSite(org.ctx, a.site.id, { archived: true });
      await createSite(org.ctx, { name: 'B' });
      const err = await updateSite(org.ctx, a.site.id, { archived: false }).catch((e) => e);
      expect(err).toMatchObject({ status: 402 });
      const sitesNow = await withSystem(db, (tx) =>
        tx.execute(
          sql`select count(*)::int as n from sites where org_id = ${org.ctx.orgId}::uuid and archived_at is null`,
        ),
      );
      expect((sitesNow.rows[0] as { n: number }).n).toBe(1);
    } finally {
      for (const k of [
        'BILLING_DRIVER',
        'STRIPE_SECRET_KEY',
        'STRIPE_WEBHOOK_SECRET',
        'STRIPE_PRICE_PERSONAL_MONTHLY',
        'STRIPE_PRICE_TEAM_MONTHLY',
      ])
        delete process.env[k];
      resetConfigForTests();
    }
  });

  it('すでにメンバーの人は招待できず、招待の受諾で役割は書き換わらない（所有者が下がらない）', async () => {
    const org = await createOwner(db, { orgName: '招待の役割（試験）' });
    const admin = await member(org.ctx, 'admin', '管理 四郎');
    // 管理者が所有者を「閲覧のみ」で招待しようとしても断る
    await expect(
      inviteMember(admin, { email: org.user.email, role: 'viewer' }),
    ).rejects.toMatchObject({ status: 409, code: 'already_member' });
    // 招待の後にメンバーになっていた場合も、受諾で役割を変えない
    const email = uniqueEmail('later');
    await inviteMember(admin, { email, role: 'viewer' });
    const token = tokenFrom((await lastEmailTo(db, email))!.bodyText);
    const { user } = await signUp(db, {
      email,
      password: PASSWORD,
      displayName: '後から 所有者',
      orgName: '後からの組織',
    });
    await withSystem(db, (tx) =>
      tx.insert(memberships).values({ orgId: org.ctx.orgId, userId: user.id, role: 'owner' }),
    );
    await acceptInvitation(db, user.id, token);
    const [row] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.orgId, org.ctx.orgId), eq(memberships.userId, user.id))),
    );
    expect(row!.role).toBe('owner');
  });

  it('2人の所有者が同時にお互いを外しても、所有者は1人残る', async () => {
    const org = await createOwner(db, { orgName: '所有者の同時削除（試験）' });
    const second = await member(org.ctx, 'owner', '所有 五郎');
    const results = await Promise.allSettled([
      removeMember(org.ctx, second.userId),
      removeMember(second, org.ctx.userId),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const owners = await withSystem(db, (tx) =>
      tx
        .select()
        .from(memberships)
        .where(and(eq(memberships.orgId, org.ctx.orgId), eq(memberships.role, 'owner'))),
    );
    expect(owners).toHaveLength(1);
  });

  it('素材の情報の更新で、他の組織のサイトを指定できない', async () => {
    const other = await createOwner(db, { orgName: '別組織のサイト（試験）' });
    const foreign = await createSite(other.ctx, { name: '他組織' });
    const up = await uploadAsset(
      owner.ctx,
      { bytes: PNG_1x1, filename: 'p0.png' },
      { rights: 'owned', source: '自社撮影' },
    );
    await expect(
      updateAssetMeta(owner.ctx, up.asset.id, { siteId: foreign.site.id, rights: 'owned' }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('問い合わせの requestId を他のメンバーが再送しても、他人の問い合わせは返さない', async () => {
    const requestId = rid();
    const mine = await createTicket(editor, {
      category: 'other',
      subject: '編集者の問い合わせ',
      body: '本文です',
      requestId,
    });
    expect(mine.created).toBe(true);
    await expect(
      createTicket(editor2, { category: 'other', subject: 'x', body: 'y', requestId }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('承認の後に素材が差し替えられたら、その承認では公開しない（受付時・ビルド時）', async () => {
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    try {
      const { site } = await createSite(owner.ctx, { name: '承認後の素材の差し替え' });
      const up = await uploadAsset(
        owner.ctx,
        { bytes: PNG_1x1, filename: 'logo.png' },
        { siteId: site.id, rights: 'owned', source: '自社撮影' },
      );
      const d = await getDraft(editor, site.id);
      await applyEdit(editor, site.id, {
        baseRevisionId: d.revision.id,
        ops: [{ op: 'update_theme', changes: { logo: { assetId: up.asset.id } } }],
      });
      const rev = await head(site.id);
      const { review } = await requestReview(editor, site.id, { revisionId: rev.id });
      await decideReview(approver, site.id, review.id, { decision: 'approve' });
      // 承認の後に、版を固定していないロゴの画像を差し替える
      await new Promise((r) => setTimeout(r, 20));
      await replaceAsset(editor, up.asset.id, { bytes: PNG_1x1, filename: 'logo-v2.png' });
      const err = await requestPublish(publisher, site.id, {
        requestId: rid(),
        revisionId: rev.id,
      }).catch((e) => e);
      expect(err).toMatchObject({ status: 409, code: 'approval_outdated' });

      // 承認し直して公開を受け付けた後、ビルドの前に差し替えても、ビルドで止める（配信は変えない）
      await rename(editor, site.id, '承認し直す版');
      const rev2 = await head(site.id);
      const second = await requestReview(editor, site.id, { revisionId: rev2.id });
      await decideReview(approver, site.id, second.review.id, { decision: 'approve' });
      const { publication } = await requestPublish(publisher, site.id, {
        requestId: rid(),
        revisionId: rev2.id,
      });
      await new Promise((r) => setTimeout(r, 20));
      await replaceAsset(editor, up.asset.id, { bytes: PNG_1x1, filename: 'logo-v3.png' });
      await runPublishJobs();
      const { publications } = await listPublications(owner.ctx, site.id);
      expect(publications.find((p) => p.id === publication.id)).toMatchObject({
        status: 'failed',
        error: expect.objectContaining({ code: 'approval_outdated' }),
      });
    } finally {
      await updateOrg(owner.ctx, { requirePublishApproval: false });
    }
  });

  it('素材の差し替えで無効になった承認から、文書を変えずに同じ版で承認し直して公開できる（PR の指摘 4842001134）', async () => {
    await updateOrg(owner.ctx, { requirePublishApproval: true });
    try {
      const approver2 = await member(owner.ctx, 'approver', '承認 二郎');
      const { site } = await createSite(owner.ctx, { name: '素材の承認し直し' });
      const up = await uploadAsset(
        owner.ctx,
        { bytes: PNG_1x1, filename: 'logo.png' },
        { siteId: site.id, rights: 'owned', source: '自社撮影' },
      );
      const d = await getDraft(editor, site.id);
      await applyEdit(editor, site.id, {
        baseRevisionId: d.revision.id,
        ops: [{ op: 'update_theme', changes: { logo: { assetId: up.asset.id } } }],
      });
      const rev = await head(site.id);
      const tick = () => new Promise((r) => setTimeout(r, 20));

      // 1) 承認 → 公開（公開 #1 の根拠の承認 r1）
      const r1 = (await requestReview(editor, site.id, { revisionId: rev.id })).review;
      await decideReview(approver, site.id, r1.id, { decision: 'approve' });
      const p1 = (
        await requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id })
      ).publication;
      await runPublishJobs();

      // 2) 文書を変えずにロゴの画像だけ差し替える → 同じ版の公開は断る
      await tick();
      await replaceAsset(editor, up.asset.id, { bytes: PNG_1x1, filename: 'logo-v2.png' });
      expect((await head(site.id)).id).toBe(rev.id);
      await expect(
        requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id }),
      ).rejects.toMatchObject({ status: 409, code: 'approval_outdated' });
      const summary = await getReviewSummary(editor, site.id);
      expect(summary.current).toMatchObject({ id: r1.id, status: 'approved' });
      expect(summary.assetsReplacedAfterApproval).toEqual([up.asset.id]);

      // 3) 同じ版で承認し直しを依頼する（同時の重複の依頼は1件にまとめる）
      const [a, b] = await Promise.all([
        requestReview(editor, site.id, { revisionId: rev.id, note: '差し替えたロゴの確認' }),
        requestReview(editor, site.id, { revisionId: rev.id, note: '差し替えたロゴの確認' }),
      ]);
      expect(a.review.id).toBe(b.review.id);
      expect([a.created, b.created].sort()).toEqual([false, true]);
      const r2 = a.review;
      expect(r2).toMatchObject({ status: 'pending', revisionId: rev.id });
      expect((await requestReview(editor, site.id, { revisionId: rev.id })).created).toBe(false);
      // 承認待ちの間は公開できない（理由は承認待ち）
      await expect(
        requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id }),
      ).rejects.toMatchObject({ status: 409, code: 'approval_required' });
      // 公開 #1 の根拠の承認 r1 は「承認」のまま残る
      const rows = async () =>
        withSystem(db, (tx) =>
          tx.select().from(siteReviews).where(eq(siteReviews.siteId, site.id)),
        );
      expect((await rows()).find((r) => r.id === r1.id)!.status).toBe('approved');

      // 4) 別の承認者が差し替えを承認 → 公開できる
      await decideReview(approver2, site.id, r2.id, { decision: 'approve', note: 'ロゴを確認' });
      const p2 = (
        await requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id })
      ).publication;
      // 5) ビルドの前にもう一度差し替える → ビルドで止め、配信は公開 #1 のまま
      await tick();
      await replaceAsset(editor, up.asset.id, { bytes: PNG_1x1, filename: 'logo-v3.png' });
      await runPublishJobs();
      let pubs = (await listPublications(owner.ctx, site.id)).publications;
      expect(pubs.find((p) => p.id === p2.id)).toMatchObject({
        status: 'failed',
        error: expect.objectContaining({ code: 'approval_outdated' }),
      });
      expect(pubs.find((p) => p.live)!.id).toBe(p1.id);

      // 6) もう一度承認し直して公開（失敗した公開の承認 r2 は根拠にならないため置き換え済み）
      const r3 = (await requestReview(editor, site.id, { revisionId: rev.id })).review;
      expect(r3.id).not.toBe(r2.id);
      expect((await rows()).find((r) => r.id === r2.id)!.status).toBe('superseded');
      await decideReview(approver2, site.id, r3.id, { decision: 'approve' });
      const p3 = (
        await requestPublish(publisher, site.id, { requestId: rid(), revisionId: rev.id })
      ).publication;
      await runPublishJobs();
      pubs = (await listPublications(owner.ctx, site.id)).publications;
      expect(pubs.find((p) => p.id === p3.id)).toMatchObject({
        status: 'succeeded',
        live: true,
        approval: expect.objectContaining({ reviewId: r3.id, approvedByName: '承認 二郎' }),
      });
      // 以前の公開の承認の記録は変わらない
      expect(pubs.find((p) => p.id === p1.id)).toMatchObject({
        approval: expect.objectContaining({ reviewId: r1.id, approvedByName: '承認 一郎' }),
      });
      expect((await rows()).find((r) => r.id === r1.id)!.status).toBe('approved');
      const actions = (await auditActions(site.id)).map((x) => x.action);
      expect(actions.filter((x) => x === 'site.review.outdated')).toHaveLength(2);
    } finally {
      await updateOrg(owner.ctx, { requirePublishApproval: false });
    }
  });
});
