import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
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
import { editFixtureDoc } from '../ai/fixtures';
import { SimulatedProvider } from '../ai/simulated';
import type { MemberRole } from '../db/schema';
import {
  aiRuns,
  assets,
  assetVersions,
  auditEvents,
  sitePublications,
  siteReviews,
  siteRevisions,
  sites,
} from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { signUp } from './accounts';
import { applyProposal, createAiRunHandler, getAiRun, getAiUsage, requestAiRun } from './ai';
import { replaceAsset, uploadAsset } from './assets';
import { getBillingOverview } from './billing';
import { resolveOrgContext, type OrgContext } from './context';
import { acceptInvitation, inviteMember, updateOrg } from './members';
import { listPublications, requestPublish, restorePublication } from './publications';
import { createPublishHandler, type PublishHandlerOptions } from './publish-build';
import { decideReview, getReviewSummary, requestRestoreReview, requestReview } from './reviews';
import { applyEdit, createSite, getDraft } from './sites';

// D-14（製品責任者の承認済みの方針）と R10 の拡張：
// (a) 承認が必須の組織の復元の承認（別の承認者・戻す先と配信中の版に結び付ける・1回だけ・配信中が変わったら無効）
// (b) 請求書は所有者・管理者だけ（AI の利用・上限の表示は編集する役割も見られる）
// (c) 自分の変更の承認の禁止（依頼した人・公開の差分に関わった人。所有者も含む。差分の外の過去の編集は対象外）

const { db, close } = testDb();
const orgIds: string[] = [];
const rid = () => `req_${randomUUID()}`;
/** 1x1 の別の PNG（素材の差し替え用） */
const PNG_2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

let owner: Awaited<ReturnType<typeof createOwner>>;
let adminA: OrgContext;
let editorB: OrgContext;
let approverC: OrgContext;
let publisherP: OrgContext;
let adminD: OrgContext;
let viewerV: OrgContext;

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
  return resolveOrgContext(db, user.id, ctx.orgId, 'org.view');
}

async function runJobs(type: 'ai.run' | 'site.publish', publish: PublishHandlerOptions = {}) {
  const handlers =
    type === 'ai.run'
      ? [
          createAiRunHandler({
            provider: () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 5000 }),
          }),
        ]
      : [createPublishHandler(publish)];
  const w = new JobWorker({ db, handlers, leaseMs: 5000, orgIds });
  for (let i = 0; i < 20; i++) {
    await db.execute(
      sql`update jobs set run_at = now() where type = ${type} and status = 'queued' and org_id in (${sql.join(
        orgIds.map((o) => sql`${o}::uuid`),
        sql`, `,
      )})`,
    );
    if (!(await w.runOnce())) return;
  }
}

const head = async (siteId: string) => (await getDraft(owner.ctx, siteId)).revision;

async function edit(ctx: OrgContext, siteId: string, ops: unknown[]) {
  return applyEdit(ctx, siteId, { baseRevisionId: (await head(siteId)).id, ops });
}
const rename = (ctx: OrgContext, siteId: string, name: string) =>
  edit(ctx, siteId, [{ op: 'update_meta', changes: { name } }]);
const heading = (ctx: OrgContext, siteId: string, text: string) =>
  edit(ctx, siteId, [
    {
      op: 'update_section',
      pageId: 'pg_home000001',
      sectionId: 'sec_hero000001',
      changes: { props: { heading: text } },
    },
  ]);

/** 試験用の固定サイト（トップの見出し・製品の3D）を下書きに入れる（所有者の取り込みの版） */
async function seededSite(name: string) {
  const { site } = await createSite(owner.ctx, { name });
  const doc = editFixtureDoc();
  await withOrg(db, owner.ctx.orgId, async (tx) => {
    const [s] = await tx.select().from(sites).where(eq(sites.id, site.id));
    const number = s!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId: site.id,
        orgId: owner.ctx.orgId,
        number,
        parentRevisionId: s!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
        authorUserId: owner.ctx.userId,
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, site.id));
  });
  return site;
}

/** 編集者 B が依頼し、承認者 C が承認し、公開担当 P が公開する。公開版の ID を返す */
async function publishApproved(siteId: string) {
  const revisionId = (await head(siteId)).id;
  const { review } = await requestReview(editorB, siteId, { revisionId });
  if (review.status === 'pending')
    await decideReview(approverC, siteId, review.id, { decision: 'approve' });
  const { publication } = await requestPublish(publisherP, siteId, {
    requestId: rid(),
    revisionId,
  });
  await runJobs('site.publish');
  const { publications } = await listPublications(owner.ctx, siteId);
  expect(publications.find((p) => p.id === publication.id)?.status).toBe('succeeded');
  return publication.id;
}

const liveId = async (siteId: string) => (await listPublications(owner.ctx, siteId)).liveId;

async function auditOf(siteId: string, action: string) {
  return withSystem(db, (tx) =>
    tx
      .select({ data: auditEvents.data, actorName: auditEvents.actorName })
      .from(auditEvents)
      .where(and(eq(auditEvents.targetId, siteId), eq(auditEvents.action, action)))
      .orderBy(auditEvents.createdAt),
  );
}

beforeAll(async () => {
  owner = await createOwner(db, { orgName: 'D-14 の試験（承認が必須）' });
  orgIds.push(owner.ctx.orgId);
  adminA = await member(owner.ctx, 'admin', '管理 A');
  editorB = await member(owner.ctx, 'editor', '編集 B');
  approverC = await member(owner.ctx, 'approver', '承認 C');
  publisherP = await member(owner.ctx, 'publisher', '公開 P');
  adminD = await member(owner.ctx, 'admin', '管理 D');
  viewerV = await member(owner.ctx, 'viewer', '閲覧 V');
  await updateOrg(owner.ctx, { requirePublishApproval: true });
});
afterAll(close);

describe('自分の変更の承認の禁止（D-14・R10）', () => {
  it('A が変えた版を B が依頼しても A は承認できない。差分に関わっていない承認者は承認できる', async () => {
    const site = await seededSite('自分の変更 1');
    await publishApproved(site.id);
    await heading(adminA, site.id, '管理 A が変えた見出し');
    await rename(editorB, site.id, '編集 B が変えた名前');
    const { review } = await requestReview(editorB, site.id, {
      revisionId: (await head(site.id)).id,
    });
    // A：承認の権限はあるが、差分に関わったので承認できない（画面の状態と API の両方）
    const forA = await getReviewSummary(adminA, site.id);
    expect(forA.eligibility).toMatchObject({ canApprove: false, reason: 'contributor' });
    expect(forA.eligibility!.contributors).toEqual(expect.arrayContaining(['管理 A', '編集 B']));
    await expect(
      decideReview(adminA, site.id, review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({
      status: 403,
      code: 'self_approval_forbidden',
      details: { reason: 'contributor' },
    });
    // 依頼した B は承認の権限がない（編集者）。C は差分に関わっていない：承認できる
    expect((await getReviewSummary(approverC, site.id)).eligibility).toMatchObject({
      canApprove: true,
      reason: null,
    });
    const approved = await decideReview(approverC, site.id, review.id, { decision: 'approve' });
    expect(approved.status).toBe('approved');
    const audit = await auditOf(site.id, 'site.review.approve');
    expect(audit.at(-1)!.data).toMatchObject({ kind: 'publish', contributors: 2 });
  });

  it('所有者も差分に関わったら承認できない。差分の外の過去の編集（公開済み・元に戻した変更）の人は承認できる', async () => {
    const site = await seededSite('自分の変更 2');
    await heading(adminA, site.id, '公開 #1 に入った A の見出し');
    await publishApproved(site.id);
    // 公開 #1 の後：D が名前を変えて元に戻す（差分に残らない）、所有者が見出しを変える、B が依頼する
    const original = (await getDraft(owner.ctx, site.id)).document.meta.name;
    await rename(adminD, site.id, '一時的な名前');
    await rename(adminD, site.id, original);
    await heading(owner.ctx, site.id, '所有者が変えた見出し');
    const { review } = await requestReview(editorB, site.id, {
      revisionId: (await head(site.id)).id,
    });
    await expect(
      decideReview(owner.ctx, site.id, review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    expect((await getReviewSummary(adminD, site.id)).eligibility).toMatchObject({
      canApprove: true,
    });
    const summary = await getReviewSummary(adminA, site.id);
    expect(summary.eligibility).toMatchObject({ canApprove: true, reason: null });
    expect(summary.eligibility!.contributors).toEqual(['テスト 太郎']);
    // 過去の編集の A（差分の外）が承認する
    expect((await decideReview(adminA, site.id, review.id, { decision: 'approve' })).status).toBe(
      'approved',
    );
  });

  it('AI の依頼者・AI の提案を適用した人・素材を差し替えた人は承認できない', async () => {
    const site = await seededSite('自分の変更 3（AI と素材）');
    const up = await uploadAsset(
      editorB,
      { bytes: PNG_1x1, filename: 'logo.png' },
      { rights: 'owned', source: '自社撮影' },
    );
    await edit(editorB, site.id, [
      { op: 'update_theme', changes: { logo: { assetId: up.asset.id } } },
    ]);
    await publishApproved(site.id);

    // A：AI に部分修正を依頼（結果は A の版として保存）
    const r1 = await requestAiRun(adminA, site.id, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
      requestId: rid(),
      baseRevisionId: (await head(site.id)).id,
    });
    await runJobs('ai.run');
    expect((await getAiRun(adminA, site.id, r1.run.id)).status).toBe('succeeded');
    // B が依頼した部品単位の提案を、D が適用する
    const r2 = await requestAiRun(editorB, site.id, {
      kind: 'edit',
      mode: 'propose',
      instruction: '見出しだけ短くして',
      scope: ['section:sec_hero000001'],
      allowedPaths: ['props.heading'],
      requestId: rid(),
      baseRevisionId: (await head(site.id)).id,
    });
    await runJobs('ai.run');
    expect((await getAiRun(editorB, site.id, r2.run.id)).status).toBe('succeeded');
    await applyProposal(adminD, site.id, r2.run.id);
    // 所有者：候補で使うロゴの画像（版を固定しない参照）を差し替える
    await replaceAsset(owner.ctx, up.asset.id, { bytes: PNG_2, filename: 'logo-v2.png' });

    const { review } = await requestReview(editorB, site.id, {
      revisionId: (await head(site.id)).id,
    });
    for (const ctx of [adminA, adminD, owner.ctx])
      await expect(
        decideReview(ctx, site.id, review.id, { decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    const forC = await getReviewSummary(approverC, site.id);
    expect(forC.eligibility!.contributors).toEqual(
      expect.arrayContaining(['管理 A', '管理 D', 'テスト 太郎', '編集 B']),
    );
    expect(forC.eligibility).toMatchObject({ canApprove: true, unknownProvenance: 0 });
    expect(
      (await decideReview(approverC, site.id, review.id, { decision: 'approve' })).status,
    ).toBe('approved');
  });

  /** 版の作成者の記録を消す（退会で消えた場合と同じ） */
  const dropAuthor = (revisionId: string) =>
    withSystem(db, (tx) =>
      tx.update(siteRevisions).set({ authorUserId: null }).where(eq(siteRevisions.id, revisionId)),
    );

  it('記録者が分からない変更が候補に残る間は、承認者の確認でも承認できず公開も止まる（再監査の指摘 2）', async () => {
    const site = await seededSite('記録者の分からない変更');
    await publishApproved(site.id);
    const changed = await heading(adminA, site.id, '退会した人が変えた見出し');
    await dropAuthor(changed.revision.id);
    await rename(editorB, site.id, '編集 B の名前');
    const candidate = (await head(site.id)).id;
    const { review } = await requestReview(editorB, site.id, { revisionId: candidate });
    // 画面の状態：誰も承認できない理由と、記録者が分からない変更（直し方の案内に使う）
    const forC = (await getReviewSummary(approverC, site.id)).eligibility!;
    expect(forC).toMatchObject({
      canApprove: false,
      reason: 'unknown_provenance',
      unknownProvenance: 1,
    });
    expect(forC.unknownChanges).toEqual([
      expect.objectContaining({ kind: 'revision', ref: String(changed.revision.number) }),
    ]);
    // 承認者の確認（以前の acknowledgeUnknownProvenance）を送っても認めない。理由と直し方を返す
    for (const body of [
      { decision: 'approve' },
      { decision: 'approve', acknowledgeUnknownProvenance: true },
    ]) {
      const err = await decideReview(approverC, site.id, review.id, body).catch((e: unknown) => e);
      expect(err).toMatchObject({ status: 409, code: 'approval_provenance_unknown' });
      expect((err as Error).message).toContain(`版 ${changed.revision.number}`);
      expect((err as Error).message).toContain('編集し直すか公開中の内容に戻す');
    }
    expect((await getReviewSummary(approverC, site.id)).current).toMatchObject({
      id: review.id,
      status: 'pending',
    });
    await expect(
      requestPublish(publisherP, site.id, { requestId: rid(), revisionId: candidate }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    // 差し戻しはできる
    const rejected = await decideReview(approverC, site.id, review.id, {
      decision: 'reject',
      note: '記録者の分からない変更を直してください',
    });
    expect(rejected.status).toBe('rejected');
  });

  it('特定できる人が該当の項目を編集し直すと解消し、別の承認者が承認して公開できる。元に戻しても解消する', async () => {
    const site = await seededSite('記録者の分からない変更の解消');
    await publishApproved(site.id);
    const changed = await heading(adminA, site.id, '退会した人が変えた見出し');
    await dropAuthor(changed.revision.id);
    // 1) 編集者 B が見出しを編集し直す（最後の書き手が B になる）
    await heading(editorB, site.id, '編集 B が確かめた見出し');
    const candidate = (await head(site.id)).id;
    const { review } = await requestReview(editorB, site.id, { revisionId: candidate });
    expect((await getReviewSummary(approverC, site.id)).eligibility).toMatchObject({
      canApprove: true,
      unknownProvenance: 0,
    });
    await decideReview(approverC, site.id, review.id, { decision: 'approve' });
    const { publication } = await requestPublish(publisherP, site.id, {
      requestId: rid(),
      revisionId: candidate,
    });
    await runJobs('site.publish');
    expect(await liveId(site.id)).toBe(publication.id);

    // 2) 記録者の分からない変更を、公開中の内容に戻しても解消する
    const live = (await getDraft(owner.ctx, site.id)).document.pages[0]!.sections[0]!.props as {
      heading: string;
    };
    const again = await heading(adminA, site.id, '退会した人がまた変えた見出し');
    await dropAuthor(again.revision.id);
    await rename(editorB, site.id, '名前だけ変える');
    await heading(editorB, site.id, live.heading);
    const r2 = await requestReview(editorB, site.id, { revisionId: (await head(site.id)).id });
    expect((await getReviewSummary(approverC, site.id)).eligibility).toMatchObject({
      canApprove: true,
      unknownProvenance: 0,
    });
    expect(
      (await decideReview(approverC, site.id, r2.review.id, { decision: 'approve' })).status,
    ).toBe('approved');
  });

  it('版の作成者の記録がなくても、AI の実行・素材の版・監査履歴の信頼できる記録で人を特定する', async () => {
    const site = await seededSite('信頼できる来歴');
    const up = await uploadAsset(
      editorB,
      { bytes: PNG_1x1, filename: 'logo.png' },
      { rights: 'owned', source: '自社撮影' },
    );
    await edit(editorB, site.id, [
      { op: 'update_theme', changes: { logo: { assetId: up.asset.id } } },
    ]);
    await publishApproved(site.id);
    // A が AI に部分修正を依頼（版の作成者の記録を消しても、AI の実行と監査履歴に A が残る）
    const r1 = await requestAiRun(adminA, site.id, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
      requestId: rid(),
      baseRevisionId: (await head(site.id)).id,
    });
    await runJobs('ai.run');
    const done = await getAiRun(adminA, site.id, r1.run.id);
    expect(done.status).toBe('succeeded');
    await dropAuthor(done.resultRevisionId!);
    await withSystem(db, (tx) =>
      tx.update(aiRuns).set({ createdBy: null }).where(eq(aiRuns.id, r1.run.id)),
    );
    // D がロゴの画像を差し替え（素材の版の作成者の記録を消しても、監査履歴 asset.replace に D が残る）
    await replaceAsset(adminD, up.asset.id, { bytes: PNG_2, filename: 'logo-v2.png' });
    await withSystem(db, (tx) =>
      tx
        .update(assetVersions)
        .set({ createdBy: null })
        .where(and(eq(assetVersions.assetId, up.asset.id), eq(assetVersions.version, 2))),
    );
    const { review } = await requestReview(editorB, site.id, {
      revisionId: (await head(site.id)).id,
    });
    const forC = (await getReviewSummary(approverC, site.id)).eligibility!;
    expect(forC).toMatchObject({ canApprove: true, unknownProvenance: 0 });
    expect(forC.contributors).toEqual(expect.arrayContaining(['管理 A', '管理 D']));
    for (const ctx of [adminA, adminD])
      await expect(
        decideReview(ctx, site.id, review.id, { decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    expect(
      (await decideReview(approverC, site.id, review.id, { decision: 'approve' })).status,
    ).toBe('approved');
  });

  it('素材の使う版の記録者がどこにも残っていなければ止め、特定できる人が差し替え直すと解消する', async () => {
    const site = await seededSite('素材の記録者');
    const up = await uploadAsset(
      editorB,
      { bytes: PNG_1x1, filename: 'logo.png' },
      { rights: 'owned', source: '自社撮影' },
    );
    await edit(editorB, site.id, [
      { op: 'update_theme', changes: { logo: { assetId: up.asset.id } } },
    ]);
    await publishApproved(site.id);
    // 記録者のない素材の版（作成者の記録も監査履歴もない以前のデータと同じ形）を足す
    await withSystem(db, async (tx) => {
      const [v1] = await tx
        .select()
        .from(assetVersions)
        .where(and(eq(assetVersions.assetId, up.asset.id), eq(assetVersions.version, 1)));
      await tx
        .insert(assetVersions)
        .values({ ...v1!, id: undefined, version: 2, createdBy: null, createdAt: new Date() });
      await tx.update(assets).set({ currentVersion: 2 }).where(eq(assets.id, up.asset.id));
    });
    const { review } = await requestReview(editorB, site.id, {
      revisionId: (await head(site.id)).id,
    });
    const forC = (await getReviewSummary(approverC, site.id)).eligibility!;
    expect(forC).toMatchObject({ canApprove: false, reason: 'unknown_provenance' });
    expect(forC.unknownChanges).toEqual([
      expect.objectContaining({ kind: 'asset', ref: up.asset.id, version: 2 }),
    ]);
    await expect(
      decideReview(approverC, site.id, review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'approval_provenance_unknown' });
    // D が差し替え直す（使う版が D の版 3 になる）→ 解消。D は承認できず、C が承認する
    await replaceAsset(adminD, up.asset.id, { bytes: PNG_2, filename: 'logo-v3.png' });
    const r2 = await requestReview(editorB, site.id, { revisionId: (await head(site.id)).id });
    expect((await getReviewSummary(approverC, site.id)).eligibility).toMatchObject({
      canApprove: true,
      unknownProvenance: 0,
    });
    await expect(
      decideReview(adminD, site.id, r2.review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'self_approval_forbidden' });
    expect(
      (await decideReview(approverC, site.id, r2.review.id, { decision: 'approve' })).status,
    ).toBe('approved');
  });
});

describe('公開の承認は候補と、差分の基準にした配信中の公開版に結び付く（D-14・R10。再監査の指摘 1）', () => {
  /** 承認だけ受ける（公開はしない）。承認を返す */
  async function approveHead(siteId: string) {
    const revisionId = (await head(siteId)).id;
    const { review } = await requestReview(editorB, siteId, { revisionId });
    return decideReview(approverC, siteId, review.id, { decision: 'approve' });
  }
  const reviewRow = async (id: string) =>
    (await withSystem(db, (tx) => tx.select().from(siteReviews).where(eq(siteReviews.id, id))))[0]!;

  it('承認の後に配信中の公開版が変わったら（復元）、その承認では公開できず、同じ版の承認を依頼し直して公開できる。以前の承認の記録は残る', async () => {
    const site = await seededSite('基準の変更（復元）');
    const p1 = await publishApproved(site.id);
    await rename(editorB, site.id, '公開 #2');
    const p2 = await publishApproved(site.id);
    await rename(editorB, site.id, '候補の名前');
    const candidate = (await head(site.id)).id;
    const approved = await approveHead(site.id);
    // 承認は差分を評価した基準（配信中の #2）に結び付く
    expect(approved).toMatchObject({ livePublicationId: p2, livePublicationNumber: 2 });

    // 復元で配信中が #3（#1 を復元）に変わる
    const rr = await requestRestoreReview(publisherP, site.id, { publicationId: p1 });
    await decideReview(approverC, site.id, rr.review.id, { decision: 'approve' });
    const restored = await restorePublication(publisherP, site.id, {
      requestId: rid(),
      publicationId: p1,
    });
    expect(await liveId(site.id)).toBe(restored.publication.id);

    // 受付で断る（理由：配信中の公開版が変わった）。画面の状態も同じ理由
    const err = await requestPublish(publisherP, site.id, {
      requestId: rid(),
      revisionId: candidate,
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({
      status: 409,
      code: 'approval_outdated',
      details: { reason: 'live_changed', reviewId: approved.id },
    });
    const summary = await getReviewSummary(editorB, site.id);
    expect(summary).toMatchObject({
      current: { id: approved.id, status: 'approved' },
      approvalOutdatedReason: 'live_changed',
    });

    // 同じ版の承認を依頼し直せる（古い承認は使っていないので置き換え済み）
    const again = await requestReview(editorB, site.id, { revisionId: candidate });
    expect(again).toMatchObject({ created: true, review: { status: 'pending' } });
    expect((await reviewRow(approved.id)).status).toBe('superseded');
    expect((await auditOf(site.id, 'site.review.outdated')).at(-1)!.data).toMatchObject({
      reviewId: approved.id,
      reason: 'live_changed',
    });
    const fresh = await decideReview(approverC, site.id, again.review.id, { decision: 'approve' });
    expect(fresh).toMatchObject({ livePublicationId: restored.publication.id });
    const { publication } = await requestPublish(publisherP, site.id, {
      requestId: rid(),
      revisionId: candidate,
    });
    await runJobs('site.publish');
    expect(await liveId(site.id)).toBe(publication.id);
    // 完了した公開 #1・#2 の根拠の承認は「承認」のまま
    const history = (await listPublications(owner.ctx, site.id)).publications;
    for (const n of [1, 2])
      expect(history.find((p) => p.number === n)!.approval).toMatchObject({
        approvedByName: '承認 C',
      });
  });

  it('受け付けた後、配信の切り替えの前に配信中の公開版が変わったら、切り替えない（ビルドの間の変更）', async () => {
    const site = await seededSite('基準の変更（ビルドの間）');
    const p1 = await publishApproved(site.id);
    await rename(editorB, site.id, '公開 #2');
    const p2 = await publishApproved(site.id);
    await rename(editorB, site.id, '候補の名前');
    const candidate = (await head(site.id)).id;
    await approveHead(site.id);
    const { publication } = await requestPublish(publisherP, site.id, {
      requestId: rid(),
      revisionId: candidate,
    });
    // ビルドの途中で、配信中の公開版が #1 に変わる（別の経路の切り替えの再現。開始の確認の後）
    let changed = false;
    await runJobs('site.publish', {
      afterPage: async () => {
        if (changed) return;
        changed = true;
        await withSystem(db, (tx) =>
          tx.update(sites).set({ publishedPublicationId: p1 }).where(eq(sites.id, site.id)),
        );
      },
    });
    expect(changed).toBe(true);
    const pub = (await listPublications(owner.ctx, site.id)).publications.find(
      (p) => p.id === publication.id,
    )!;
    expect(pub).toMatchObject({
      status: 'failed',
      error: expect.objectContaining({ code: 'approval_outdated' }),
    });
    expect(pub.error!.message).toContain('公開中の版が変わった');
    expect(await liveId(site.id)).toBe(p1);
    expect(p2).not.toBe(p1);
  });

  it('基準の記録がない以前の承認（移行の前）は公開に使えず、同じ版の承認を依頼し直せる。公開に使い終えた承認は残る', async () => {
    const site = await seededSite('基準の記録がない承認');
    const p1 = await publishApproved(site.id);
    await rename(editorB, site.id, '候補の名前');
    const candidate = (await head(site.id)).id;
    const approved = await approveHead(site.id);
    // 移行 0018 の前の承認と同じ形（基準の記録なし）。公開 #1 の根拠の承認も同じにする
    const p1Review = (await listPublications(owner.ctx, site.id)).publications.find(
      (p) => p.id === p1,
    )!.approval!.reviewId;
    await withSystem(db, (tx) =>
      tx
        .update(siteReviews)
        .set({ baselineRecorded: false, livePublicationId: null, livePublicationNumber: null })
        .where(inArray(siteReviews.id, [approved.id, p1Review])),
    );
    await expect(
      requestPublish(publisherP, site.id, { requestId: rid(), revisionId: candidate }),
    ).rejects.toMatchObject({ code: 'approval_outdated', details: { reason: 'no_baseline' } });
    expect((await getReviewSummary(editorB, site.id)).approvalOutdatedReason).toBe('no_baseline');
    const again = await requestReview(editorB, site.id, { revisionId: candidate });
    expect(again.created).toBe(true);
    await decideReview(approverC, site.id, again.review.id, { decision: 'approve' });
    await requestPublish(publisherP, site.id, { requestId: rid(), revisionId: candidate });
    await runJobs('site.publish');
    expect((await reviewRow(p1Review)).status).toBe('approved');
    expect((await reviewRow(approved.id)).status).toBe('superseded');
  });

  it('配信中の公開版を作った承認は、その版のまま（差分なし）なら使えない扱いにしない。素材の差し替えでは承認し直し（P0-R-002 の流れ）', async () => {
    const site = await seededSite('配信中を作った承認');
    const up = await uploadAsset(
      editorB,
      { bytes: PNG_1x1, filename: 'logo.png' },
      { rights: 'owned', source: '自社撮影' },
    );
    await edit(editorB, site.id, [
      { op: 'update_theme', changes: { logo: { assetId: up.asset.id } } },
    ]);
    await publishApproved(site.id);
    expect((await getReviewSummary(editorB, site.id)).approvalOutdatedReason).toBeNull();
    await new Promise((r) => setTimeout(r, 20));
    await replaceAsset(editorB, up.asset.id, { bytes: PNG_2, filename: 'logo-v2.png' });
    expect((await getReviewSummary(editorB, site.id)).approvalOutdatedReason).toBe('assets');
    await expect(
      requestPublish(publisherP, site.id, {
        requestId: rid(),
        revisionId: (await head(site.id)).id,
      }),
    ).rejects.toMatchObject({ code: 'approval_outdated', details: { reason: 'assets' } });
  });
});

describe('請求書は所有者・管理者だけ（D-14・R10）', () => {
  it('一覧・金額・リンクは所有者・管理者だけに返す。AI の利用と上限は編集する役割も見られる', async () => {
    for (const [ctx, can] of [
      [owner.ctx, true],
      [adminA, true],
      [editorB, false],
      [approverC, false],
      [publisherP, false],
      [viewerV, false],
    ] as const) {
      const o = await getBillingOverview(ctx);
      expect([ctx.role, o.canViewInvoices]).toEqual([ctx.role, can]);
      if (can) expect(Array.isArray(o.invoices)).toBe(true);
      else expect(o.invoices).toBeNull();
    }
    const ai = await getAiUsage(editorB);
    expect(ai).toMatchObject({ budgetYen: expect.any(Number), exceeded: false });
  });
});

describe('過去の公開版へ戻す承認（D-14・R10）', () => {
  it('承認が必須なら、依頼 → 別の承認者の承認 → 実行。差し戻し・重複の依頼・自分の依頼の承認・1回だけ使える', async () => {
    const site = await seededSite('復元の承認');
    const p1 = await publishApproved(site.id);
    await rename(editorB, site.id, '公開 #2 の名前');
    const p2 = await publishApproved(site.id);
    expect(await liveId(site.id)).toBe(p2);

    // 承認なしでは戻せない
    await expect(
      restorePublication(publisherP, site.id, { requestId: rid(), publicationId: p1 }),
    ).rejects.toMatchObject({ status: 409, code: 'approval_required' });
    // 依頼：戻す先 #1・配信中 #2 に結び付く。重複の依頼は同じ依頼
    const first = await requestRestoreReview(publisherP, site.id, {
      publicationId: p1,
      note: '#2 に誤りがあったため',
    });
    expect(first.created).toBe(true);
    expect(first.review).toMatchObject({
      kind: 'restore',
      status: 'pending',
      targetPublicationNumber: 1,
      livePublicationNumber: 2,
    });
    const dup = await requestRestoreReview(publisherP, site.id, { publicationId: p1 });
    expect(dup).toMatchObject({ created: false, review: { id: first.review.id } });
    // 承認待ちの間も今の公開版（#2）を配信する。下書きの公開の承認とは別に待てる
    expect(await liveId(site.id)).toBe(p2);
    const summary = await getReviewSummary(publisherP, site.id);
    expect(summary.restore.pending).toMatchObject({ id: first.review.id });
    // 下書きの公開の承認（#2 の承認）は、復元の依頼の影響を受けない
    expect(summary.current).toMatchObject({ kind: 'publish', status: 'approved' });
    await expect(
      restorePublication(publisherP, site.id, { requestId: rid(), publicationId: p1 }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    // 差し戻し
    await expect(
      decideReview(approverC, site.id, first.review.id, { decision: 'reject', note: '' }),
    ).rejects.toThrow();
    const rejected = await decideReview(approverC, site.id, first.review.id, {
      decision: 'reject',
      note: '#2 のままでよい',
    });
    expect(rejected.status).toBe('rejected');
    await expect(
      restorePublication(publisherP, site.id, { requestId: rid(), publicationId: p1 }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    // A（管理者：公開・承認の権限）が依頼し直す。自分の依頼は承認できない。C が承認する
    const again = await requestRestoreReview(adminA, site.id, { publicationId: p1 });
    expect(again.created).toBe(true);
    await expect(
      decideReview(adminA, site.id, again.review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'self_approval_forbidden', details: { reason: 'requester' } });
    await decideReview(approverC, site.id, again.review.id, { decision: 'approve' });

    // 公開担当が実行する：新しい公開版（復元）。以前の公開版の記録はそのまま
    const before = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.siteId, site.id)),
    );
    const restored = await restorePublication(publisherP, site.id, {
      requestId: rid(),
      publicationId: p1,
    });
    expect(restored.publication).toMatchObject({ kind: 'restore', status: 'succeeded', number: 3 });
    expect(await liveId(site.id)).toBe(restored.publication.id);
    const after = await withSystem(db, (tx) =>
      tx.select().from(sitePublications).where(eq(sitePublications.siteId, site.id)),
    );
    for (const b of before) {
      const a = after.find((x) => x.id === b.id)!;
      expect([a.number, a.status, a.manifest, a.reviewId]).toEqual([
        b.number,
        b.status,
        b.manifest,
        b.reviewId,
      ]);
    }
    const [used] = await withSystem(db, (tx) =>
      tx.select().from(siteReviews).where(eq(siteReviews.id, again.review.id)),
    );
    expect(used!.publicationId).toBe(restored.publication.id);
    expect(after.find((x) => x.id === restored.publication.id)!.reviewId).toBe(again.review.id);
    // 公開の履歴に承認者・依頼者が出る
    const listed = (await listPublications(owner.ctx, site.id)).publications.find(
      (p) => p.id === restored.publication.id,
    )!;
    expect(listed.approval).toMatchObject({ approvedByName: '承認 C', requestedByName: '管理 A' });
    // 承認は1回だけ：#2 に戻ってから再び #1 へ戻すには、新しい承認が要る
    await expect(
      restorePublication(publisherP, site.id, { requestId: rid(), publicationId: p2 }),
    ).rejects.toMatchObject({ code: 'approval_required' });

    // 監査履歴：依頼・判断・実行
    expect((await auditOf(site.id, 'site.restore.request')).map((a) => a.actorName)).toEqual([
      '公開 P',
      '管理 A',
    ]);
    expect((await auditOf(site.id, 'site.review.reject')).at(-1)!.data).toMatchObject({
      kind: 'restore',
      targetPublicationNumber: 1,
      livePublicationNumber: 2,
    });
    expect((await auditOf(site.id, 'site.publish.restore')).at(-1)!.data).toMatchObject({
      sourceNumber: 1,
      reviewId: again.review.id,
      approvedBy: '承認 C',
    });
  });

  it('依頼・承認の後に配信中の公開版が変わったら、その承認では戻せない（もう一度の承認が要る）', async () => {
    const site = await seededSite('復元と配信中の変更');
    const p1 = await publishApproved(site.id);
    await rename(editorB, site.id, '公開 #2');
    await publishApproved(site.id);

    // 承認待ちの間に新しい公開（#3）：承認しようとすると依頼は無効
    const pending = await requestRestoreReview(publisherP, site.id, { publicationId: p1 });
    await rename(editorB, site.id, '公開 #3');
    await publishApproved(site.id);
    await expect(
      decideReview(approverC, site.id, pending.review.id, { decision: 'approve' }),
    ).rejects.toMatchObject({ status: 409, code: 'review_outdated' });
    const [superseded] = await withSystem(db, (tx) =>
      tx.select().from(siteReviews).where(eq(siteReviews.id, pending.review.id)),
    );
    expect(superseded!.status).toBe('superseded');

    // 承認の後に新しい公開（#4）：実行は断り、画面に「承認の後に変わった」を示す
    const req = await requestRestoreReview(publisherP, site.id, { publicationId: p1 });
    expect(req.review.livePublicationNumber).toBe(3);
    await decideReview(approverC, site.id, req.review.id, { decision: 'approve' });
    await rename(editorB, site.id, '公開 #4');
    const p4 = await publishApproved(site.id);
    await expect(
      restorePublication(publisherP, site.id, { requestId: rid(), publicationId: p1 }),
    ).rejects.toMatchObject({ status: 409, code: 'restore_approval_outdated' });
    expect(await liveId(site.id)).toBe(p4);
    const s = await getReviewSummary(publisherP, site.id);
    expect(s.restore).toMatchObject({ approved: { id: req.review.id }, approvedOutdated: true });
    // もう一度依頼すると、今の配信中（#4）に結び付く
    const renewed = await requestRestoreReview(publisherP, site.id, { publicationId: p1 });
    expect(renewed.review).toMatchObject({ status: 'pending', livePublicationNumber: 4 });
  });

  it('承認が任意の組織では、公開の権限で直ちに戻せる（1人での運用）', async () => {
    const solo = await createOwner(db, { orgName: '1人で運用（承認は任意）' });
    orgIds.push(solo.ctx.orgId);
    const { site } = await createSite(solo.ctx, { name: '1人のサイト' });
    const pub = async () => {
      const { publication } = await requestPublish(solo.ctx, site.id, {
        requestId: rid(),
        revisionId: (await getDraft(solo.ctx, site.id)).revision.id,
      });
      await runJobs('site.publish');
      return publication.id;
    };
    const p1 = await pub();
    await applyEdit(solo.ctx, site.id, {
      baseRevisionId: (await getDraft(solo.ctx, site.id)).revision.id,
      ops: [{ op: 'update_meta', changes: { name: '1人のサイト（改）' } }],
    });
    await pub();
    await expect(
      requestRestoreReview(solo.ctx, site.id, { publicationId: p1 }),
    ).rejects.toMatchObject({ status: 400 });
    const r = await restorePublication(solo.ctx, site.id, { requestId: rid(), publicationId: p1 });
    expect(r.publication).toMatchObject({ kind: 'restore', status: 'succeeded' });
    expect((await listPublications(solo.ctx, site.id)).liveId).toBe(r.publication.id);
  });
});
