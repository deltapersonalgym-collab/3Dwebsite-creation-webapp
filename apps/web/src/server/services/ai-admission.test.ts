import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createOwner,
  lastEmailTo,
  PASSWORD,
  tokenFrom,
  uniqueEmail,
  verifyEmailOf,
} from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import {
  aiRuns,
  auditEvents,
  billingAccounts,
  organizations,
  siteRevisions,
  sites,
} from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { resendEmailVerification, signUp } from './accounts';
import { createAiRunHandler, getAiRun, getAiUsage, requestAiRun } from './ai';
import { resolveOrgContext, type OrgContext } from './context';
import { acceptInvitation, createOrgForUser, inviteMember } from './members';
import { createPublishHandler } from './publish-build';
import { requestPublish } from './publications';
import { applyEdit, createSite, getDraft } from './sites';

// D-13（製品責任者の承認済みの方針）：AI の受付の境界での、メールの確認と利用者ごとの無料の枠。
// 決済サービスを使う設定（API は呼ばない）にして、有料の契約のない組織（free）と有料のチーム（active）を区別する。
// AI は模擬の推論（SimulatedProvider）。単価は試験用の値で、1回の依頼で無料の枠を使い切る大きさにする。

const { db, close } = testDb();
const FREE_ALLOWANCE_YEN = 100;
const ENV = {
  BILLING_DRIVER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_unused',
  STRIPE_WEBHOOK_SECRET: 'whsec_unused',
  STRIPE_PRICE_STARTER: 'price_s',
  STRIPE_PRICE_BUSINESS: 'price_b',
  AI_FREE_ALLOWANCE_YEN: String(FREE_ALLOWANCE_YEN),
  // 100万トークンあたり10万円（1トークン0.1円）。模擬の1回の依頼で数百円になる
  AI_PRICE_INPUT_YEN_PER_MTOK: '100000',
  AI_PRICE_OUTPUT_YEN_PER_MTOK: '100000',
};

beforeAll(() => {
  Object.assign(process.env, ENV);
  resetConfigForTests();
});
afterAll(async () => {
  for (const k of [...Object.keys(ENV), 'AI_PLATFORM_MONTHLY_BUDGET_YEN']) delete process.env[k];
  resetConfigForTests();
  await close();
});

/** この試験の組織の AI・公開のジョブだけを処理する（同じ DB を使う他の試験のジョブを取らない） */
const orgIds: string[] = [];
const track = <T extends { ctx: OrgContext }>(x: T) => {
  orgIds.push(x.ctx.orgId);
  return x;
};
async function runJobs(type: 'ai.run' | 'site.publish') {
  await db.execute(
    sql`update jobs set run_at = now() where type = ${type} and status = 'queued' and org_id in (${sql.join(
      orgIds.map((o) => sql`${o}::uuid`),
      sql`, `,
    )})`,
  );
  const handlers =
    type === 'ai.run'
      ? [
          createAiRunHandler({
            provider: () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 5000 }),
          }),
        ]
      : [createPublishHandler()];
  const w = new JobWorker({ db, handlers, leaseMs: 5000, orgIds });
  while (await w.runOnce()) {
    /* 待機中がなくなるまで */
  }
}

const rid = () => `req_${randomUUID()}`;

/** 有料の契約（運営者による個別の契約・ビジネス）を付ける */
async function grantBusiness(orgId: string) {
  await withSystem(db, async (tx) => {
    await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
    await tx
      .update(billingAccounts)
      .set({ source: 'manual', plan: 'business' })
      .where(eq(billingAccounts.orgId, orgId));
  });
}

/** 試験用の固定サイトを下書きに入れる（AI の部分修正の対象） */
async function siteWithContent(ctx: OrgContext, name = `D-13 ${randomUUID().slice(0, 6)}`) {
  const { site } = await createSite(ctx, { name });
  const doc = editFixtureDoc();
  await withOrg(db, ctx.orgId, async (tx) => {
    const [s] = await tx.select().from(sites).where(eq(sites.id, site.id));
    const number = s!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId: site.id,
        orgId: ctx.orgId,
        number,
        parentRevisionId: s!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, site.id));
  });
  return site;
}

async function ask(ctx: OrgContext, siteId: string, requestId = rid()) {
  const draft = await getDraft(ctx, siteId);
  return requestAiRun(ctx, siteId, {
    kind: 'edit',
    instruction: '製品だけ半分の速さで回して',
    requestId,
    baseRevisionId: draft.revision.id,
  });
}

async function rename(ctx: OrgContext, siteId: string, name: string) {
  const draft = await getDraft(ctx, siteId);
  return applyEdit(ctx, siteId, {
    baseRevisionId: draft.revision.id,
    ops: [{ op: 'update_meta', changes: { name } }],
  });
}

/** 同じ利用者の別の組織（自分で作る） */
async function anotherOrg(userId: string, name: string) {
  const org = await createOrgForUser(db, userId, name);
  return track({ org, ctx: await resolveOrgContext(db, userId, org.id, 'org.view') });
}

/** 既存の利用者を組織へ招待して参加させる */
async function join(owner: OrgContext, user: { id: string; email: string }, role: 'editor') {
  await inviteMember(owner, { email: user.email, role });
  await acceptInvitation(db, user.id, tokenFrom((await lastEmailTo(db, user.email))!.bodyText));
  return resolveOrgContext(db, user.id, owner.orgId, 'org.view');
}

const runsOf = (runId: string) =>
  withSystem(db, (tx) => tx.select().from(aiRuns).where(eq(aiRuns.id, runId)));

describe('メールアドレスの確認（D-13）', () => {
  it('未確認の人は AI を依頼できない（有料のチームでも）。手動の編集・保存はでき、確認の後は依頼できる', async () => {
    const owner = track(await createOwner(db, { orgName: '未確認の組織', verified: false }));
    const site = await siteWithContent(owner.ctx);
    await expect(ask(owner.ctx, site.id)).rejects.toMatchObject({
      status: 403,
      code: 'email_unverified',
    });
    // 有料のチームでも同じ
    await grantBusiness(owner.ctx.orgId);
    await expect(ask(owner.ctx, site.id)).rejects.toMatchObject({ code: 'email_unverified' });
    const usage = await getAiUsage(owner.ctx);
    expect(usage.emailVerified).toBe(false);
    expect(usage.blocked).toBe('email_unverified');
    // 制作スタジオを開いて（下書きの読み込み）、見本を手で編集して保存できる
    const before = await getDraft(owner.ctx, site.id);
    const saved = await rename(owner.ctx, site.id, '手で直した名前');
    expect(saved.revision.number).toBe(before.revision.number + 1);
    expect((await getDraft(owner.ctx, site.id)).document.meta.name).toBe('手で直した名前');
    // AI の実行の記録は作られていない
    const runs = await withSystem(db, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.siteId, site.id)),
    );
    expect(runs).toHaveLength(0);

    // 確認メールを再送し、届いたリンクを開くと依頼できる
    expect(await resendEmailVerification(db, owner.user.id)).toEqual({
      sent: true,
      alreadyVerified: false,
    });
    await verifyEmailOf(db, owner.user.email);
    expect(await resendEmailVerification(db, owner.user.id)).toEqual({
      sent: false,
      alreadyVerified: true,
    });
    const { run, created } = await ask(owner.ctx, site.id);
    expect(created).toBe(true);
    expect((await getAiUsage(owner.ctx)).blocked).toBeNull();
    expect((await runsOf(run.id))[0]!.charge).toBe('org');
  });

  it('招待の受諾（招待のメールに届いた URL）でメールアドレスの確認とする', async () => {
    const owner = track(await createOwner(db, { orgName: '招待する組織' }));
    const email = uniqueEmail('invitee');
    const { user } = await signUp(db, {
      email,
      password: PASSWORD,
      displayName: '招待 花子',
      orgName: '花子の組織',
    });
    const ctx = await join(owner.ctx, user, 'editor');
    await grantBusiness(owner.ctx.orgId);
    expect((await getAiUsage(ctx)).emailVerified).toBe(true);
  });
});

describe('利用者ごとの無料の AI の枠（D-13）', () => {
  it('無料の組織をいくつ作っても・加わっても枠は1つ。使い切ったら理由と戻る日を示して止め、手動の編集・保存・公開・配信は続く', async () => {
    const a = track(await createOwner(db, { orgName: '無料の組織 A' }));
    const site = await siteWithContent(a.ctx);
    // 先に公開しておく（公開中のサイトは AI の枠に関係なく配信を続ける）
    await requestPublish(a.ctx, site.id, {
      requestId: rid(),
      revisionId: (await getDraft(a.ctx, site.id)).revision.id,
    });
    await runJobs('site.publish');
    resetServeCacheForTests();
    const host = `${site.subdomain}.sites.localhost`;
    const serve = async () =>
      (
        await serveSite(new Request(`http://${host}/`), host, '/', {
          db,
          storage: getStorage(),
          cacheMs: 0,
          sitesBaseDomain: 'sites.localhost',
          httpsOnly: false,
          now: Date.now,
        })
      ).status;
    expect(await serve()).toBe(200);

    const usage0 = await getAiUsage(a.ctx);
    expect(usage0.charge).toBe('personal');
    expect(usage0.personal).toMatchObject({ allowanceYen: FREE_ALLOWANCE_YEN, usedYen: 0 });

    // 組織 A で1回：無料の枠から引く
    const { run } = await ask(a.ctx, site.id);
    await runJobs('ai.run');
    const done = await getAiRun(a.ctx, site.id, run.id);
    expect(done.status).toBe('succeeded');
    const [row] = await runsOf(run.id);
    expect(row!.charge).toBe('personal');
    const costYen = row!.costMicroYen / 1_000_000;
    expect(costYen).toBeGreaterThan(FREE_ALLOWANCE_YEN);

    // 自分で作った組織 B・招待で加わった組織 C（どちらも無料）でも、同じ1つの枠を見る
    const b = await anotherOrg(a.user.id, '無料の組織 B');
    const siteB = await siteWithContent(b.ctx);
    const other = track(await createOwner(db, { orgName: '無料の組織 C' }));
    const cCtx = await join(other.ctx, a.user, 'editor');
    const siteC = await siteWithContent(other.ctx);
    for (const [ctx, siteId] of [
      [a.ctx, site.id],
      [b.ctx, siteB.id],
      [cCtx, siteC.id],
    ] as const) {
      const u = await getAiUsage(ctx);
      expect(u.charge).toBe('personal');
      expect(u.personal!.usedYen).toBeCloseTo(costYen, 6);
      expect(u.personal!.exhausted).toBe(true);
      expect(u.blocked).toBe('free_allowance_exhausted');
      const err = await ask(ctx, siteId).catch((e: unknown) => e);
      expect(err).toMatchObject({ status: 402, code: 'ai_free_allowance_exhausted' });
      // 理由と戻る日（来月1日 0時、Asia/Tokyo）
      const details = (err as { details: { resetAt: Date; allowanceYen: number } }).details;
      expect(details.allowanceYen).toBe(FREE_ALLOWANCE_YEN);
      const reset = new Date(details.resetAt);
      expect(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Tokyo',
          day: '2-digit',
          hour: '2-digit',
          hourCycle: 'h23',
        }).format(reset),
      ).toBe('01, 00');
      expect(reset.getTime()).toBeGreaterThan(Date.now());
      expect((err as Error).message).toContain('手動の編集・保存は続けられます');
    }
    // 断った依頼は実行の記録を作らない
    for (const id of [siteB.id, siteC.id]) {
      const rows = await withSystem(db, (tx) =>
        tx.select().from(aiRuns).where(eq(aiRuns.siteId, id)),
      );
      expect(rows).toHaveLength(0);
    }

    // 上限の後も：手動の編集・保存、公開、公開中のサイトの配信は続く
    await rename(a.ctx, site.id, '上限の後に手で直した名前');
    const pub = await requestPublish(a.ctx, site.id, {
      requestId: rid(),
      revisionId: (await getDraft(a.ctx, site.id)).revision.id,
    });
    expect(pub.created).toBe(true);
    await runJobs('site.publish');
    resetServeCacheForTests();
    expect(await serve()).toBe(200);
    await rename(b.ctx, siteB.id, '組織 B でも手で編集');
  });

  it('有料のチームの依頼はチームの枠から引く。無料の枠を使い切った人も、有料のチームでは使える', async () => {
    const u = track(await createOwner(db, { orgName: '個人（無料）' }));
    const personalSite = await siteWithContent(u.ctx);
    await ask(u.ctx, personalSite.id);
    await runJobs('ai.run');
    const personalBefore = (await getAiUsage(u.ctx)).personal!;
    expect(personalBefore.exhausted).toBe(true);

    const team = track(await createOwner(db, { orgName: '有料のチーム' }));
    await grantBusiness(team.ctx.orgId);
    const ctx = await join(team.ctx, u.user, 'editor');
    const teamSite = await siteWithContent(team.ctx);
    const before = await getAiUsage(ctx);
    expect(before.charge).toBe('org');
    expect(before.personal).toBeNull();
    expect(before.blocked).toBeNull();

    const { run } = await ask(ctx, teamSite.id);
    await runJobs('ai.run');
    expect((await getAiRun(ctx, teamSite.id, run.id)).status).toBe('succeeded');
    const [row] = await runsOf(run.id);
    expect(row!.charge).toBe('org');
    expect(row!.createdBy).toBe(u.user.id);
    // チームの利用が増え、個人の無料の枠は増えない
    const after = await getAiUsage(ctx);
    expect(after.usedYen).toBeCloseTo(before.usedYen + row!.costMicroYen / 1_000_000, 6);
    expect((await getAiUsage(u.ctx)).personal!.usedYen).toBeCloseTo(personalBefore.usedYen, 6);
    const [personalRows] = await withSystem(db, (tx) =>
      tx.execute<{ n: string }>(
        sql`select count(*) as n from ai_runs where created_by = ${u.user.id} and charge = 'personal'`,
      ),
    ).then((r) => r.rows);
    expect(Number(personalRows!.n)).toBe(1);
    // 監査の記録に課金先が残る
    const [audit] = await withSystem(db, (tx) =>
      tx.select().from(auditEvents).where(eq(auditEvents.targetId, run.id)),
    );
    expect(audit!.data).toMatchObject({ charge: 'org' });
  });

  it('組織の上限と全体の上限は無料の枠の前後にかかわらず掛かる（理由と戻る日）', async () => {
    const o = track(await createOwner(db, { orgName: '上限の試験（無料）' }));
    const site = await siteWithContent(o.ctx);
    // 組織の上限（個別の設定 0 円）：無料の枠が残っていても止める
    await withSystem(db, (tx) =>
      tx
        .update(organizations)
        .set({ aiMonthlyBudgetYen: 0 })
        .where(eq(organizations.id, o.ctx.orgId)),
    );
    const orgErr = await ask(o.ctx, site.id).catch((e: unknown) => e);
    expect(orgErr).toMatchObject({ status: 402, code: 'ai_budget_exceeded' });
    expect((orgErr as { details: { resetAt: Date } }).details.resetAt).toBeTruthy();
    expect((await getAiUsage(o.ctx)).blocked).toBe('org_budget_exceeded');
    await withSystem(db, (tx) =>
      tx
        .update(organizations)
        .set({ aiMonthlyBudgetYen: null })
        .where(eq(organizations.id, o.ctx.orgId)),
    );

    // 全体の上限（0 円）：無料の組織でも有料のチームでも止める
    const team = track(await createOwner(db, { orgName: '上限の試験（有料）' }));
    await grantBusiness(team.ctx.orgId);
    const teamSite = await siteWithContent(team.ctx);
    process.env.AI_PLATFORM_MONTHLY_BUDGET_YEN = '0';
    resetConfigForTests();
    try {
      for (const [ctx, siteId] of [
        [o.ctx, site.id],
        [team.ctx, teamSite.id],
      ] as const) {
        const err = await ask(ctx, siteId).catch((e: unknown) => e);
        expect(err).toMatchObject({ status: 503, code: 'ai_platform_budget' });
        expect((err as { details: { resetAt: Date } }).details.resetAt).toBeTruthy();
      }
    } finally {
      delete process.env.AI_PLATFORM_MONTHLY_BUDGET_YEN;
      resetConfigForTests();
    }
  });

  it('無料の枠の設定がなければ無料の組織で AI を使えない（上限なしにはしない）。有料のチームは使える', async () => {
    delete process.env.AI_FREE_ALLOWANCE_YEN;
    resetConfigForTests();
    try {
      const o = track(await createOwner(db, { orgName: '枠の設定なし' }));
      const site = await siteWithContent(o.ctx);
      await expect(ask(o.ctx, site.id)).rejects.toMatchObject({
        status: 402,
        code: 'ai_free_allowance_unavailable',
      });
      expect((await getAiUsage(o.ctx)).blocked).toBe('free_allowance_unavailable');
      await grantBusiness(o.ctx.orgId);
      expect((await ask(o.ctx, site.id)).created).toBe(true);
    } finally {
      process.env.AI_FREE_ALLOWANCE_YEN = String(FREE_ALLOWANCE_YEN);
      resetConfigForTests();
    }
  });

  it('別々の組織からの同時の依頼は1件だけ受け付け、再送は同じ依頼にまとめて二重に数えない', async () => {
    const x = track(await createOwner(db, { orgName: '同時の依頼 X' }));
    const y = await anotherOrg(x.user.id, '同時の依頼 Y');
    const z = await anotherOrg(x.user.id, '同時の依頼 Z');
    const [sx, sy, sz] = [
      await siteWithContent(x.ctx),
      await siteWithContent(y.ctx),
      await siteWithContent(z.ctx),
    ];
    const ids = [rid(), rid(), rid()];
    const results = await Promise.allSettled([
      ask(x.ctx, sx.id, ids[0]),
      ask(y.ctx, sy.id, ids[1]),
      ask(z.ctx, sz.id, ids[2]),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const busy = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(busy).toHaveLength(2);
    for (const r of busy)
      expect((r as PromiseRejectedResult).reason).toMatchObject({
        status: 409,
        code: 'ai_free_busy',
      });
    const accepted = (ok[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof ask>>>).value.run;
    const i = results.indexOf(ok[0]!);
    const [ctx, siteId] = [
      [x.ctx, sx.id],
      [y.ctx, sy.id],
      [z.ctx, sz.id],
    ][i]!;

    // 同じ依頼の再送（通信の失敗の後など）は、実行中でも終わった後でも同じ依頼を返す
    const again = await ask(ctx as OrgContext, siteId as string, ids[i]);
    expect(again).toMatchObject({ created: false, run: { id: accepted.id } });
    await runJobs('ai.run');
    const replay = await ask(ctx as OrgContext, siteId as string, ids[i]);
    expect(replay).toMatchObject({ created: false, run: { id: accepted.id } });
    const [row] = await runsOf(accepted.id);
    const usage = await getAiUsage(x.ctx);
    expect(usage.personal!.usedYen).toBeCloseTo(row!.costMicroYen / 1_000_000, 6);
    const [{ n }] = (
      await withSystem(db, (tx) =>
        tx.execute<{ n: string }>(
          sql`select count(*) as n from ai_runs where created_by = ${x.user.id}`,
        ),
      )
    ).rows as [{ n: string }];
    expect(Number(n)).toBe(1);
    // 使い切った後は、どの組織からも理由（使い切り）で断る
    for (const [c, s] of [
      [x.ctx, sx.id],
      [y.ctx, sy.id],
      [z.ctx, sz.id],
    ] as const)
      await expect(ask(c, s)).rejects.toMatchObject({ code: 'ai_free_allowance_exhausted' });
  });
});
