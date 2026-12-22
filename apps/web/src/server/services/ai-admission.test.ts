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
import { AiError, type InferenceProvider } from '../ai/provider';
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
// AI は模擬の推論（SimulatedProvider）。単価・枠・1回の確保の額は試験用の値：
// 100万トークンあたり 1,000 円・出力は最大 1,000 トークン（模擬の部分修正の1回の推論は、最悪の見込み約 10 円・
// 実際の原価約 4 円）、無料の枠 25 円、1回の依頼に確保する額 20 円。1回の依頼は確保の額（＜枠）を超えない。

const { db, close } = testDb();
const FREE_ALLOWANCE_YEN = 25;
const RESERVE_YEN = 20;
const ENV = {
  BILLING_DRIVER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_unused',
  STRIPE_WEBHOOK_SECRET: 'whsec_unused',
  STRIPE_PRICE_PERSONAL_MONTHLY: 'price_s',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_b',
  AI_FREE_ALLOWANCE_YEN: String(FREE_ALLOWANCE_YEN),
  AI_FREE_RUN_MAX_YEN: String(RESERVE_YEN),
  AI_PRICE_INPUT_YEN_PER_MTOK: '1000',
  AI_PRICE_OUTPUT_YEN_PER_MTOK: '1000',
  AI_MAX_OUTPUT_TOKENS: '1000',
};

/** 試験の間だけ設定を変える */
async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  resetConfigForTests();
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetConfigForTests();
  }
}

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
async function runJobs(
  type: 'ai.run' | 'site.publish',
  provider: () => InferenceProvider = () =>
    new SimulatedProvider({ latencyMs: 0, timeoutMs: 5000 }),
) {
  const handlers =
    type === 'ai.run' ? [createAiRunHandler({ provider })] : [createPublishHandler()];
  const w = new JobWorker({ db, handlers, leaseMs: 5000, orgIds });
  // 待機中がなくなるまで（再試行の待ち時間を飛ばす）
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

const rid = () => `req_${randomUUID()}`;

/** 有料の契約（運営者による個別の契約・ビジネス）を付ける */
async function grantBusiness(orgId: string) {
  await withSystem(db, async (tx) => {
    await tx.insert(billingAccounts).values({ orgId }).onConflictDoNothing();
    await tx
      .update(billingAccounts)
      .set({ source: 'manual', plan: 'team' })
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

async function ask(
  ctx: OrgContext,
  siteId: string,
  requestId = rid(),
  instruction = '製品だけ半分の速さで回して',
) {
  const draft = await getDraft(ctx, siteId);
  return requestAiRun(ctx, siteId, {
    kind: 'edit',
    instruction,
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
  const personalOf = async (ctx: OrgContext) => (await getAiUsage(ctx)).personal!;
  const costYenOf = async (runId: string) => (await runsOf(runId))[0]!.costMicroYen / 1_000_000;

  it('無料の組織をいくつ作っても・加わっても枠は1つ。作業の前に1回分を確保し、残りが足りなければ理由と戻る日を示して止める。手動の編集・保存・公開・配信は続く', async () => {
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
    expect(usage0.personal).toMatchObject({
      allowanceYen: FREE_ALLOWANCE_YEN,
      reserveYen: RESERVE_YEN,
      usedYen: 0,
      exhausted: false,
    });

    // 自分で作った組織 B・招待で加わった組織 C（どちらも無料）
    const b = await anotherOrg(a.user.id, '無料の組織 B');
    const siteB = await siteWithContent(b.ctx);
    const other = track(await createOwner(db, { orgName: '無料の組織 C' }));
    const cCtx = await join(other.ctx, a.user, 'editor');
    const siteC = await siteWithContent(other.ctx);

    // 1) 組織 A の依頼：受付の時に 20 円を確保。作業の前の時点で、組織 B からの依頼は残り 5 円で確保できず断る
    const r1 = await ask(a.ctx, site.id);
    expect((await runsOf(r1.run.id))[0]).toMatchObject({
      charge: 'personal',
      reservedMicroYen: RESERVE_YEN * 1_000_000,
      costMicroYen: 0,
    });
    expect(await personalOf(b.ctx)).toMatchObject({
      reservedYen: RESERVE_YEN,
      usedYen: RESERVE_YEN,
      exhausted: true,
    });
    await expect(ask(b.ctx, siteB.id)).rejects.toMatchObject({
      status: 402,
      code: 'ai_free_allowance_exhausted',
    });
    // 2) 実行して精算：実際の原価（確保の額以下）だけを数え、使わなかった分は戻る
    await runJobs('ai.run');
    expect((await getAiRun(a.ctx, site.id, r1.run.id)).status).toBe('succeeded');
    const cost1 = await costYenOf(r1.run.id);
    expect(cost1).toBeGreaterThan(0);
    expect(cost1).toBeLessThanOrEqual(RESERVE_YEN);
    expect(await personalOf(b.ctx)).toMatchObject({ reservedYen: 0, exhausted: false });
    expect((await personalOf(b.ctx)).usedYen).toBeCloseTo(cost1, 6);

    // 3) 組織 B の依頼：残り（25 − 約4 円）が 20 円以上なので受け付ける
    const r2 = await ask(b.ctx, siteB.id);
    await runJobs('ai.run');
    expect((await getAiRun(b.ctx, siteB.id, r2.run.id)).status).toBe('succeeded');
    const cost2 = await costYenOf(r2.run.id);
    expect(cost2).toBeLessThanOrEqual(RESERVE_YEN);

    // 4) 残りが 20 円を下回った：どの無料の組織でも、理由と戻る日を示して止める
    for (const [ctx, siteId] of [
      [a.ctx, site.id],
      [b.ctx, siteB.id],
      [cCtx, siteC.id],
    ] as const) {
      const u = await getAiUsage(ctx);
      expect(u.charge).toBe('personal');
      expect(u.personal!.usedYen).toBeCloseTo(cost1 + cost2, 6);
      expect(u.personal!.usedYen).toBeLessThanOrEqual(FREE_ALLOWANCE_YEN);
      expect(u.personal!.exhausted).toBe(true);
      expect(u.blocked).toBe('free_allowance_exhausted');
      const err = await ask(ctx, siteId).catch((e: unknown) => e);
      expect(err).toMatchObject({ status: 402, code: 'ai_free_allowance_exhausted' });
      // 理由と戻る日（来月1日 0時、Asia/Tokyo）
      const details = (
        err as {
          details: {
            resetAt: Date;
            allowanceYen: number;
            reserveYen: number;
            remainingYen: number;
          };
        }
      ).details;
      expect(details).toMatchObject({ allowanceYen: FREE_ALLOWANCE_YEN, reserveYen: RESERVE_YEN });
      expect(details.remainingYen).toBeCloseTo(FREE_ALLOWANCE_YEN - cost1 - cost2, 6);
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
    const rows = await withSystem(db, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.siteId, siteC.id)),
    );
    expect(rows).toHaveLength(0);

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

  it('1回の依頼は確保の額を超えない：最初の推論の見込みが超えるなら推論の前に止め、修正の推論が超えるならそこで止める（下書きは変わらず、使わなかった分は戻る）', async () => {
    // 確保 5 円：最初の推論の見込み（約 10 円）が超えるため、推論をせずに止める
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '100', AI_FREE_RUN_MAX_YEN: '5' }, async () => {
      const o = track(await createOwner(db, { orgName: '確保が小さい' }));
      const site = await siteWithContent(o.ctx);
      const before = (await getDraft(o.ctx, site.id)).revision.id;
      const { run } = await ask(o.ctx, site.id);
      await runJobs('ai.run');
      const done = await getAiRun(o.ctx, site.id, run.id);
      expect(done.status).toBe('failed');
      expect(done.error).toMatchObject({ code: 'ai_run_budget', retryable: false });
      expect(done.usage.calls).toBe(0);
      expect(await costYenOf(run.id)).toBe(0);
      expect((await getDraft(o.ctx, site.id)).revision.id).toBe(before);
      expect(await personalOf(o.ctx)).toMatchObject({ usedYen: 0, reservedYen: 0 });
    });
    // 確保 12 円：壊れた出力の後の修正の推論（見込み約 10 円）で超えるため、1回目の後で止める
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '100', AI_FREE_RUN_MAX_YEN: '12' }, async () => {
      const o = track(await createOwner(db, { orgName: '修正で超える' }));
      const site = await siteWithContent(o.ctx);
      const before = (await getDraft(o.ctx, site.id)).revision.id;
      const { run } = await ask(
        o.ctx,
        site.id,
        rid(),
        '製品だけ半分の速さで回して [[sim:invalid_json]]',
      );
      await runJobs('ai.run');
      const done = await getAiRun(o.ctx, site.id, run.id);
      expect(done.status).toBe('failed');
      expect(done.error).toMatchObject({ code: 'ai_run_budget' });
      expect(done.usage.calls).toBe(1);
      const cost = await costYenOf(run.id);
      expect(cost).toBeGreaterThan(0);
      expect(cost).toBeLessThanOrEqual(12);
      expect((await getDraft(o.ctx, site.id)).revision.id).toBe(before);
      expect((await personalOf(o.ctx)).usedYen).toBeCloseTo(cost, 6);
    });
  });

  it('再試行も同じ確保の中で数える：前の試行の原価と次の推論の見込みが確保を超えるなら、再試行で推論しない', async () => {
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '100', AI_FREE_RUN_MAX_YEN: '12' }, async () => {
      const o = track(await createOwner(db, { orgName: '再試行と確保' }));
      const site = await siteWithContent(o.ctx);
      // 推論はするが、応答の後で接続が切れる（利用量は発生し、再試行できる失敗）
      const flaky = (): InferenceProvider => {
        const inner = new SimulatedProvider({ latencyMs: 0, timeoutMs: 5000 });
        return {
          driver: inner.driver,
          model: inner.model,
          revision: inner.revision,
          simulated: true,
          async complete(req) {
            const r = await inner.complete(req);
            throw new AiError('ai_unavailable', '接続が切れました（模擬）', true, undefined, {
              ...r.usage,
              calls: 1,
              latencyMs: 0,
            });
          },
        };
      };
      const { run } = await ask(o.ctx, site.id);
      await runJobs('ai.run', flaky);
      const done = await getAiRun(o.ctx, site.id, run.id);
      expect(done.status).toBe('failed');
      expect(done.error).toMatchObject({ code: 'ai_run_budget' });
      expect(done.attempts).toBe(2);
      expect(done.usage.calls).toBe(1);
      const cost = await costYenOf(run.id);
      expect(cost).toBeGreaterThan(0);
      expect(cost).toBeLessThanOrEqual(12);
      expect(await personalOf(o.ctx)).toMatchObject({ reservedYen: 0 });
      expect((await personalOf(o.ctx)).usedYen).toBeCloseTo(cost, 6);
    });
  });

  it('有料のチームの依頼はチームの枠から引く（確保なし）。無料の枠の残りが足りない人も、有料のチームでは使える', async () => {
    await withEnv({ AI_FREE_ALLOWANCE_YEN: String(RESERVE_YEN) }, async () => {
      const u = track(await createOwner(db, { orgName: '個人（無料）' }));
      const personalSite = await siteWithContent(u.ctx);
      await ask(u.ctx, personalSite.id);
      await runJobs('ai.run');
      const personalBefore = await personalOf(u.ctx);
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
      const [queued] = await runsOf(run.id);
      expect(queued).toMatchObject({ charge: 'org', reservedMicroYen: 0 });
      await runJobs('ai.run');
      expect((await getAiRun(ctx, teamSite.id, run.id)).status).toBe('succeeded');
      const [row] = await runsOf(run.id);
      expect(row!.createdBy).toBe(u.user.id);
      // チームの利用が増え、個人の無料の枠は増えない
      const after = await getAiUsage(ctx);
      expect(after.usedYen).toBeCloseTo(before.usedYen + row!.costMicroYen / 1_000_000, 6);
      expect((await personalOf(u.ctx)).usedYen).toBeCloseTo(personalBefore.usedYen, 6);
      // 監査の記録に課金先が残る
      const [audit] = await withSystem(db, (tx) =>
        tx.select().from(auditEvents).where(eq(auditEvents.targetId, run.id)),
      );
      expect(audit!.data).toMatchObject({ charge: 'org' });
    });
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
    await withEnv({ AI_PLATFORM_MONTHLY_BUDGET_YEN: '0' }, async () => {
      for (const [ctx, siteId] of [
        [o.ctx, site.id],
        [team.ctx, teamSite.id],
      ] as const) {
        const err = await ask(ctx, siteId).catch((e: unknown) => e);
        expect(err).toMatchObject({ status: 503, code: 'ai_platform_budget' });
        expect((err as { details: { resetAt: Date } }).details.resetAt).toBeTruthy();
      }
    });
    // 断った依頼は確保を残さない
    expect((await personalOf(o.ctx)).reservedYen).toBe(0);
  });

  it('無料の枠の設定がなければ無料の組織で AI を使えない（上限なしにはしない）。有料のチームは使える', async () => {
    const before = process.env.AI_FREE_ALLOWANCE_YEN;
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
      process.env.AI_FREE_ALLOWANCE_YEN = before;
      resetConfigForTests();
    }
  });

  it('別々の組織からの同時の依頼は、確保の合計が枠を超えない分だけ受け付ける。再送は同じ依頼で二重に確保せず、終われば精算して戻る', async () => {
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '50' }, async () => {
      const x = track(await createOwner(db, { orgName: '同時の依頼 X' }));
      const y = await anotherOrg(x.user.id, '同時の依頼 Y');
      const z = await anotherOrg(x.user.id, '同時の依頼 Z');
      const targets = [
        [x.ctx, (await siteWithContent(x.ctx)).id],
        [y.ctx, (await siteWithContent(y.ctx)).id],
        [z.ctx, (await siteWithContent(z.ctx)).id],
      ] as const;
      const ids = [rid(), rid(), rid()];
      const results = await Promise.allSettled(
        targets.map(([ctx, siteId], i) => ask(ctx, siteId, ids[i])),
      );
      const ok = results.flatMap((r, i) => (r.status === 'fulfilled' ? [i] : []));
      const refused = results.flatMap((r, i) => (r.status === 'rejected' ? [i] : []));
      // 枠 50 円・確保 20 円：2件だけ（40 円）。3件目は残り 10 円で確保できない
      expect(ok).toHaveLength(2);
      expect(refused).toHaveLength(1);
      expect((results[refused[0]!] as PromiseRejectedResult).reason).toMatchObject({
        status: 402,
        code: 'ai_free_allowance_exhausted',
      });
      expect(await personalOf(x.ctx)).toMatchObject({ reservedYen: 40, usedYen: 40 });

      // 同じ依頼の再送（通信の失敗の後など）は、実行中でも同じ依頼を返し、確保を増やさない
      const runIds: string[] = [];
      for (const i of ok) {
        const [ctx, siteId] = targets[i]!;
        const first = (results[i] as PromiseFulfilledResult<Awaited<ReturnType<typeof ask>>>).value;
        const again = await ask(ctx, siteId, ids[i]);
        expect(again).toMatchObject({ created: false, run: { id: first.run.id } });
        runIds.push(first.run.id);
      }
      expect((await personalOf(x.ctx)).reservedYen).toBe(40);

      // 実行して精算：実際の原価だけを数え、確保は戻る。終わった後の再送も同じ依頼
      await runJobs('ai.run');
      const costs = await Promise.all(runIds.map(costYenOf));
      for (const c of costs) expect(c).toBeLessThanOrEqual(RESERVE_YEN);
      const settled = await personalOf(x.ctx);
      expect(settled.reservedYen).toBe(0);
      expect(settled.usedYen).toBeCloseTo(costs[0]! + costs[1]!, 6);
      const [ctx0, site0] = targets[ok[0]!]!;
      expect(await ask(ctx0, site0, ids[ok[0]!])).toMatchObject({
        created: false,
        run: { id: runIds[0] },
      });
      const [{ n }] = (
        await withSystem(db, (tx) =>
          tx.execute<{ n: string }>(
            sql`select count(*) as n from ai_runs where created_by = ${x.user.id}`,
          ),
        )
      ).rows as [{ n: string }];
      expect(Number(n)).toBe(2);
      // 戻った分で、断られた組織からも依頼できる
      const [ctxR, siteR] = targets[refused[0]!]!;
      expect((await ask(ctxR, siteR)).created).toBe(true);
    });
  });
});
