import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { OpenAiCompatibleProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import { aiRunCalls, aiRuns, jobs, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { createAiRunHandler, getAiRun, getAiUsage, listAiRuns, requestAiRun } from './ai';
import { settleCall } from './ai-metering';
import type { OrgContext } from './context';
import { createSite, getDraft } from './sites';

// D-13（再監査の指摘 4）：無料の枠の推論の原価を、利用量が確かめられないときも少なく数えない。
// 推論は OpenAI 互換のアダプター（本番と同じ）を、模擬の通信（fetchImpl）でつなぐ。本文は模擬の推論が作り、
// 利用量の報告の有無・形と、送った後の時間切れを試験ごとに選ぶ。有料の推論は使わない。
// 単価：100万トークンあたり 1,000 円・出力は最大 1,000 トークン（部分修正の1回の推論は、見込みの上限が約 10 円、
// 模擬の実際の原価が約 4 円）。

const { db, close } = testDb();
const ENV = {
  BILLING_DRIVER: 'stripe',
  STRIPE_SECRET_KEY: 'sk_test_unused',
  STRIPE_WEBHOOK_SECRET: 'whsec_unused',
  STRIPE_PRICE_PERSONAL_MONTHLY: 'price_s',
  STRIPE_PRICE_TEAM_MONTHLY: 'price_b',
  AI_FREE_ALLOWANCE_YEN: '100',
  AI_FREE_RUN_MAX_YEN: '20',
  AI_PRICE_INPUT_YEN_PER_MTOK: '1000',
  AI_PRICE_OUTPUT_YEN_PER_MTOK: '1000',
  AI_MAX_OUTPUT_TOKENS: '1000',
};
beforeAll(() => {
  Object.assign(process.env, ENV);
  resetConfigForTests();
});
afterAll(async () => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  resetConfigForTests();
  await close();
});

async function withEnv<T>(env: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  resetConfigForTests();
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) process.env[k] = v;
    resetConfigForTests();
  }
}

type Mode =
  | 'valid'
  | 'zero'
  | 'missing'
  | 'invalid'
  | 'timeout'
  | 'http408'
  | 'http429'
  | 'http429zero'
  | 'refused';

/** 模擬の通信：呼ばれるたびに modes を順に使う。送った回数を数える */
function transport(modes: Mode[]) {
  const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
  const sent: Mode[] = [];
  const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
    const mode = modes[Math.min(sent.length, modes.length - 1)]!;
    sent.push(mode);
    const body = JSON.parse(String(init!.body)) as {
      messages: { role: 'system' | 'user'; content: string }[];
      max_tokens: number;
    };
    if (mode === 'refused')
      // 接続を拒まれた：要求を送る前の失敗（Node の fetch と同じ形の誤り）
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
          code: 'ECONNREFUSED',
        }),
      });
    if (mode === 'http408' || mode === 'http429' || mode === 'http429zero')
      // HTTP の誤りの応答（要求は届いている）。http429zero は確かな 0 の利用量の報告つき
      return new Response(
        JSON.stringify({
          error: { message: mode === 'http408' ? 'request timeout' : 'rate limited' },
          ...(mode === 'http429zero' ? { usage: { prompt_tokens: 0, completion_tokens: 0 } } : {}),
        }),
        {
          status: mode === 'http408' ? 408 : 429,
          headers: { 'content-type': 'application/json' },
        },
      );
    if (mode === 'timeout')
      // 要求は届いたが、応答が返る前に時間切れになる
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted', 'AbortError')),
          { once: true },
        ),
      );
    const r = await sim.complete({
      messages: body.messages,
      schemaName: 'x',
      maxTokens: body.max_tokens,
      temperature: 0,
    });
    const usage =
      mode === 'valid'
        ? { prompt_tokens: r.usage.inputTokens, completion_tokens: r.usage.outputTokens }
        : mode === 'zero'
          ? { prompt_tokens: 0, completion_tokens: 0 }
          : mode === 'invalid'
            ? { prompt_tokens: -1, completion_tokens: 'many' }
            : undefined;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: r.text }, finish_reason: 'stop' }],
        ...(usage ? { usage } : {}),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  return {
    sent,
    provider: () =>
      new OpenAiCompatibleProvider({
        baseUrl: 'http://inference.invalid/v1',
        model: 'mock/model',
        revision: 'mock',
        responseFormat: 'json_object',
        timeoutMs: 300,
        fetchImpl: fetchImpl as typeof fetch,
      }),
  };
}

/** その組織の待機中の AI ジョブを（再試行の待ち時間を飛ばして）1件実行する */
async function runOnce(t: ReturnType<typeof transport>, orgId: string) {
  await db.execute(
    sql`update jobs set run_at = now() where type = 'ai.run' and status = 'queued' and org_id = ${orgId}::uuid`,
  );
  return new JobWorker({
    db,
    handlers: [createAiRunHandler({ provider: t.provider })],
    leaseMs: 5000,
    orgIds: [orgId],
  }).runOnce();
}

const rid = () => `req_${randomUUID()}`;

async function freeOwner(name: string) {
  const o = await createOwner(db, { orgName: name });
  const { site } = await createSite(o.ctx, { name });
  const doc = editFixtureDoc();
  await withOrg(db, o.ctx.orgId, async (tx) => {
    const [s] = await tx.select().from(sites).where(eq(sites.id, site.id));
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId: site.id,
        orgId: o.ctx.orgId,
        number: s!.draftRevisionNumber + 1,
        parentRevisionId: s!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
        authorUserId: o.user.id,
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: s!.draftRevisionNumber + 1 })
      .where(eq(sites.id, site.id));
  });
  return { ...o, siteId: site.id };
}

async function ask(ctx: OrgContext, siteId: string) {
  const draft = await getDraft(ctx, siteId);
  return requestAiRun(ctx, siteId, {
    kind: 'edit',
    instruction: '製品だけ半分の速さで回して',
    requestId: rid(),
    baseRevisionId: draft.revision.id,
  });
}

const callsOf = (runId: string) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(aiRunCalls)
      .where(eq(aiRunCalls.runId, runId))
      .orderBy(aiRunCalls.attempt, aiRunCalls.seq),
  );
const runRow = async (runId: string) =>
  (await withSystem(db, (tx) => tx.select().from(aiRuns).where(eq(aiRuns.id, runId))))[0]!;
const personal = async (ctx: OrgContext) => (await getAiUsage(ctx)).personal!;
const yen = (micro: number) => micro / 1_000_000;

describe('利用量の報告による精算（D-13、再監査の指摘 4）', () => {
  it('確かな利用量は実際の原価で精算し、確保の残りを戻す', async () => {
    const o = await freeOwner('確かな利用量');
    const t = transport(['valid']);
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
    const [call] = await callsOf(run.id);
    expect(call).toMatchObject({ status: 'settled', attempt: 1, seq: 1 });
    expect(call!.costMicroYen!).toBeGreaterThan(0);
    expect(call!.costMicroYen!).toBeLessThan(call!.holdMicroYen);
    expect((await runRow(run.id)).costMicroYen).toBe(call!.costMicroYen);
    const p = await personal(o.ctx);
    expect(p).toMatchObject({ reservedYen: 0, heldYen: 0 });
    expect(p.usedYen).toBeCloseTo(yen(call!.costMicroYen!), 6);
  });

  it('明示の 0 は 0 で精算し、報告がない・不正な利用量は押さえた額（最悪の原価）のまま数える', async () => {
    const zero = await freeOwner('明示の 0');
    const tz = transport(['zero']);
    const z = await ask(zero.ctx, zero.siteId);
    await runOnce(tz, zero.ctx.orgId);
    expect((await callsOf(z.run.id))[0]).toMatchObject({ status: 'settled', costMicroYen: 0 });
    expect((await personal(zero.ctx)).usedYen).toBe(0);

    for (const mode of ['missing', 'invalid'] as const) {
      const o = await freeOwner(`利用量 ${mode}`);
      const t = transport([mode]);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      // 推論は成功し、下書きは保存される。原価は確かめられないため押さえた額で数える
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const [call] = await callsOf(run.id);
      expect([mode, call!.status, call!.costMicroYen]).toEqual([mode, 'unconfirmed', null]);
      expect((await runRow(run.id)).costMicroYen).toBe(call!.holdMicroYen);
      const p = await personal(o.ctx);
      expect(p.usedYen).toBeCloseTo(yen(call!.holdMicroYen), 6);
      expect(p.heldYen).toBeCloseTo(yen(call!.holdMicroYen), 6);
      expect(p.reservedYen).toBe(0);
    }
  });

  it('確かめられない押さえは、次の依頼の確保に使えない。推論サービスの記録と照合して精算すると戻る', async () => {
    // 枠 20 円・確保 15 円：押さえ（約 10 円）が残る間は残りが 15 円に足りない
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '20', AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('押さえの再利用');
      const t = transport(['missing', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      const [call] = await callsOf(run.id);
      expect(call!.status).toBe('unconfirmed');
      expect(await personal(o.ctx)).toMatchObject({ exhausted: true });
      await expect(ask(o.ctx, o.siteId)).rejects.toMatchObject({
        status: 402,
        code: 'ai_free_allowance_exhausted',
      });
      // 後から「届いていない」として押さえを外すことはできない（外せるのは確かな利用量の照合だけ）
      expect(await settleCall(db, o.ctx.orgId, call!.id, { kind: 'not_dispatched' })).toBe(false);
      expect(await settleCall(db, o.ctx.orgId, call!.id, { kind: 'unconfirmed' })).toBe(false);
      expect(await personal(o.ctx)).toMatchObject({ exhausted: true });
      // 照合（推論サービスの記録で確かな利用量が分かった）→ 実際の原価で精算し、残りが戻る
      expect(
        await settleCall(db, o.ctx.orgId, call!.id, {
          kind: 'confirmed',
          costMicroYen: 4_000_000,
          inputTokens: 3_000,
          outputTokens: 1_000,
        }),
      ).toBe(true);
      expect((await runRow(run.id)).costMicroYen).toBe(4_000_000);
      expect((await personal(o.ctx)).usedYen).toBe(4);
      expect((await ask(o.ctx, o.siteId)).created).toBe(true);
      // 同じ推論の精算は1回だけ（再び送っても変わらない）
      expect(await settleCall(db, o.ctx.orgId, call!.id, { kind: 'unconfirmed' })).toBe(false);
      expect(
        await settleCall(db, o.ctx.orgId, call!.id, {
          kind: 'confirmed',
          costMicroYen: 1,
          inputTokens: 1,
          outputTokens: 0,
        }),
      ).toBe(false);
      expect((await callsOf(run.id))[0]!.costMicroYen).toBe(4_000_000);
    });
  });
});

describe('送った後の時間切れと再試行（D-13、再監査の指摘 4）', () => {
  it('時間切れの推論は押さえたまま再試行し、再試行の推論の原価と合わせて数える（押さえを戻さない）', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '25' }, async () => {
      const o = await freeOwner('時間切れの後の再試行');
      const t = transport(['timeout', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      const waiting = await getAiRun(o.ctx, o.siteId, run.id);
      expect(waiting).toMatchObject({ status: 'queued', error: { code: 'ai_timeout' } });
      const [first] = await callsOf(run.id);
      expect(first).toMatchObject({ status: 'unconfirmed', attempt: 1 });
      // 再試行の待ちの間：確保（25 円）のまま
      expect((await personal(o.ctx)).reservedYen).toBe(25);
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      expect(calls.map((c) => [c.attempt, c.status])).toEqual([
        [1, 'unconfirmed'],
        [2, 'settled'],
      ]);
      const charged = calls[0]!.holdMicroYen + calls[1]!.costMicroYen!;
      expect((await runRow(run.id)).costMicroYen).toBe(charged);
      expect((await personal(o.ctx)).usedYen).toBeCloseTo(yen(charged), 6);
      expect(t.sent).toEqual(['timeout', 'valid']);
    });
  });

  it('再試行を待つ間に照合した原価は、再試行の後も記録のとおり（二重にも少なくも数えない）', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '25' }, async () => {
      const o = await freeOwner('再試行の前の照合');
      const t = transport(['timeout', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      const [first] = await callsOf(run.id);
      expect(first!.status).toBe('unconfirmed');
      expect((await runRow(run.id)).costMicroYen).toBe(first!.holdMicroYen);
      expect(
        await settleCall(db, o.ctx.orgId, first!.id, {
          kind: 'confirmed',
          costMicroYen: 3_000_000,
          inputTokens: 2_000,
          outputTokens: 1_000,
        }),
      ).toBe(true);
      expect((await runRow(run.id)).costMicroYen).toBe(3_000_000);
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      const charged = 3_000_000 + calls[1]!.costMicroYen!;
      expect((await runRow(run.id)).costMicroYen).toBe(charged);
      expect((await personal(o.ctx)).usedYen).toBeCloseTo(yen(charged), 6);
    });
  });

  it('記録より前の試行の原価（実行の行だけにある）は、記録に引き継いで次の推論の判定に数える', async () => {
    const o = await freeOwner('記録より前の試行');
    const t = transport(['valid']);
    const { run } = await ask(o.ctx, o.siteId);
    // 推論1回ごとの記録を入れる前の版で、1回目の試行が 6 円を使って再試行を待っている状態
    await withSystem(db, async (tx) => {
      await tx
        .update(jobs)
        .set({ attempts: 1 })
        .where(eq(jobs.id, (await runRow(run.id)).jobId!));
      await tx
        .update(aiRuns)
        .set({ attempts: 1, costMicroYen: 6_000_000 })
        .where(eq(aiRuns.id, run.id));
    });
    await runOnce(t, o.ctx.orgId);
    expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
    const calls = await callsOf(run.id);
    expect(calls.map((c) => [c.attempt, c.seq, c.status, c.costMicroYen === null])).toEqual([
      [0, 0, 'settled', false],
      [2, 1, 'settled', false],
    ]);
    expect(calls[0]!.costMicroYen).toBe(6_000_000);
    const charged = 6_000_000 + calls[1]!.costMicroYen!;
    expect((await runRow(run.id)).costMicroYen).toBe(charged);
    expect((await personal(o.ctx)).usedYen).toBeCloseTo(yen(charged), 6);
  });

  it('時間切れの押さえと次の推論の見込みが確保を超えるなら、再試行で推論せずに止める（押さえは戻さない）', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('時間切れと小さい確保');
      const t = transport(['timeout', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      await runOnce(t, o.ctx.orgId);
      const done = await getAiRun(o.ctx, o.siteId, run.id);
      expect(done).toMatchObject({ status: 'failed', error: { code: 'ai_run_budget' } });
      expect(t.sent).toEqual(['timeout']);
      const calls = await callsOf(run.id);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.status).toBe('unconfirmed');
      const p = await personal(o.ctx);
      expect(p.reservedYen).toBe(0);
      expect(p.usedYen).toBeCloseTo(yen(calls[0]!.holdMicroYen), 6);
      expect(p.heldYen).toBeCloseTo(yen(calls[0]!.holdMicroYen), 6);
    });
  });

  it('ワーカーが推論の途中で止まった（未精算の押さえ）後の再試行は、その押さえを数え、終わっても戻さない', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('ワーカーの中断');
      const t = transport(['valid']);
      const { run } = await ask(o.ctx, o.siteId);
      // 1回目の試行で推論を送った直後にワーカーが止まった状態（押さえだけが残り、ジョブは再試行を待つ）
      const hold = 10_000_000;
      const [pending] = await withSystem(db, async (tx) => {
        await tx
          .update(jobs)
          .set({ attempts: 1 })
          .where(eq(jobs.id, (await runRow(run.id)).jobId!));
        await tx.update(aiRuns).set({ attempts: 1 }).where(eq(aiRuns.id, run.id));
        return tx
          .insert(aiRunCalls)
          .values({ orgId: o.ctx.orgId, runId: run.id, attempt: 1, seq: 1, holdMicroYen: hold })
          .returning();
      });
      expect((await personal(o.ctx)).reservedYen).toBe(15);
      // 再試行（2回目）：未精算の押さえ 10 円＋次の推論の見込み 約 10 円 > 15 円 → 推論しない
      await runOnce(t, o.ctx.orgId);
      expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'ai_run_budget' },
      });
      expect(t.sent).toEqual([]);
      // 終わっても、未精算の押さえは戻さない
      expect((await runRow(run.id)).costMicroYen).toBe(hold);
      const p = await personal(o.ctx);
      expect(p.reservedYen).toBe(0);
      expect(p.usedYen).toBe(10);
      expect(p.heldYen).toBe(10);
      // 止まったワーカーが後から確かな利用量で精算した（または照合した）ら、実際の原価に下がる
      expect(
        await settleCall(db, o.ctx.orgId, pending!.id, {
          kind: 'confirmed',
          costMicroYen: 3_500_000,
          inputTokens: 2_500,
          outputTokens: 1_000,
        }),
      ).toBe(true);
      expect((await personal(o.ctx)).usedYen).toBe(3.5);
    });
  });

  it('ジョブの喪失で実行を失敗に確定するときも、未精算の押さえを原価に数える', async () => {
    const o = await freeOwner('ジョブの喪失');
    const { run } = await ask(o.ctx, o.siteId);
    const r = await runRow(run.id);
    await withSystem(db, async (tx) => {
      await tx
        .insert(aiRunCalls)
        .values({ orgId: o.ctx.orgId, runId: run.id, attempt: 1, seq: 1, holdMicroYen: 7_000_000 });
      await tx.update(aiRuns).set({ status: 'running' }).where(eq(aiRuns.id, run.id));
      await tx.update(jobs).set({ status: 'failed' }).where(eq(jobs.id, r.jobId!));
    });
    await listAiRuns(o.ctx, o.siteId); // 取り残しの確定（reconcileStale）
    const after = await runRow(run.id);
    expect(after).toMatchObject({ status: 'failed', costMicroYen: 7_000_000 });
    expect((await personal(o.ctx)).usedYen).toBe(7);
  });

  it('同じジョブがもう一度届いても（成功の後）、推論の記録を増やさず二重に数えない', async () => {
    const o = await freeOwner('再配達');
    const t = transport(['valid']);
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const before = await callsOf(run.id);
    const used = (await personal(o.ctx)).usedYen;
    await db.execute(
      sql`update jobs set status = 'queued', run_at = now(), locked_by = null, lease_expires_at = null where id = (select job_id from ai_runs where id = ${run.id}::uuid)`,
    );
    await runOnce(t, o.ctx.orgId);
    expect(await callsOf(run.id)).toHaveLength(before.length);
    expect((await personal(o.ctx)).usedYen).toBe(used);
    expect(t.sent).toEqual(['valid']);
  });
});

describe('HTTP の誤りの応答と、送る前の失敗（D-13、再監査の指摘 5）', () => {
  it('408 の応答は押さえたまま数え、失敗で終わっても枠に戻さず、次の依頼の確保にも使えない', async () => {
    // 枠 20 円・確保 15 円：押さえ（約 10 円）が残る間は残りが 15 円に足りない
    await withEnv({ AI_FREE_ALLOWANCE_YEN: '20', AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('408 の応答');
      const t = transport(['http408']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'ai_rejected' },
      });
      const calls = await callsOf(run.id);
      expect(calls.map((c) => [c.status, c.costMicroYen])).toEqual([['unconfirmed', null]]);
      expect((await runRow(run.id)).costMicroYen).toBe(calls[0]!.holdMicroYen);
      const p = await personal(o.ctx);
      expect(p.reservedYen).toBe(0);
      expect(p.usedYen).toBeCloseTo(yen(calls[0]!.holdMicroYen), 6);
      expect(p.heldYen).toBeCloseTo(yen(calls[0]!.holdMicroYen), 6);
      await expect(ask(o.ctx, o.siteId)).rejects.toMatchObject({
        status: 402,
        code: 'ai_free_allowance_exhausted',
      });
      expect(t.sent).toEqual(['http408']);
    });
  });

  it('429 の押さえは再試行に使えない：押さえ＋次の推論の見込みが確保を超えるなら、再試行で推論しない', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('429 と小さい確保');
      const t = transport(['http429', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      // 再試行を待つ間：押さえは残り、確保（15 円）のまま
      expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
        status: 'queued',
        error: { code: 'ai_rate_limited' },
      });
      const [first] = await callsOf(run.id);
      expect(first).toMatchObject({ attempt: 1, status: 'unconfirmed' });
      expect((await personal(o.ctx)).reservedYen).toBe(15);
      await runOnce(t, o.ctx.orgId);
      expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
        status: 'failed',
        error: { code: 'ai_run_budget' },
      });
      expect(t.sent).toEqual(['http429']);
      expect(await callsOf(run.id)).toHaveLength(1);
      const p = await personal(o.ctx);
      expect(p.reservedYen).toBe(0);
      expect(p.usedYen).toBeCloseTo(yen(first!.holdMicroYen), 6);
      expect(p.heldYen).toBeCloseTo(yen(first!.holdMicroYen), 6);
    });
  });

  it('429 の後の再試行は、押さえを数えたうえで推論し、押さえと実際の原価の合計で数える', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '25' }, async () => {
      const o = await freeOwner('429 の後の再試行');
      const t = transport(['http429', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      expect(calls.map((c) => [c.attempt, c.status])).toEqual([
        [1, 'unconfirmed'],
        [2, 'settled'],
      ]);
      const charged = calls[0]!.holdMicroYen + calls[1]!.costMicroYen!;
      expect((await runRow(run.id)).costMicroYen).toBe(charged);
      expect((await personal(o.ctx)).usedYen).toBeCloseTo(yen(charged), 6);
      expect(t.sent).toEqual(['http429', 'valid']);
    });
  });

  it('確かな 0 の利用量が付いた 429 は 0 で精算し、押さえを外して再試行できる', async () => {
    // 押さえが残れば（約 10 円＋見込み約 10 円 > 15 円）再試行できない確保で確かめる
    await withEnv({ AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('確かな 0 の 429');
      const t = transport(['http429zero', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      expect(calls.map((c) => [c.attempt, c.status, c.costMicroYen === 0])).toEqual([
        [1, 'settled', true],
        [2, 'settled', false],
      ]);
      expect((await runRow(run.id)).costMicroYen).toBe(calls[1]!.costMicroYen);
      const p = await personal(o.ctx);
      expect(p).toMatchObject({ reservedYen: 0, heldYen: 0 });
      expect(p.usedYen).toBeCloseTo(yen(calls[1]!.costMicroYen!), 6);
    });
  });

  it('送る前の失敗だと分かるもの（接続を拒まれた）は 0 で精算し、押さえを外して再試行できる', async () => {
    await withEnv({ AI_FREE_RUN_MAX_YEN: '15' }, async () => {
      const o = await freeOwner('接続の拒否');
      const t = transport(['refused', 'valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
        status: 'queued',
        error: { code: 'ai_unavailable' },
      });
      expect((await callsOf(run.id))[0]).toMatchObject({ status: 'settled', costMicroYen: 0 });
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      expect(calls.map((c) => [c.attempt, c.status])).toEqual([
        [1, 'settled'],
        [2, 'settled'],
      ]);
      expect((await runRow(run.id)).costMicroYen).toBe(calls[1]!.costMicroYen);
      expect(await personal(o.ctx)).toMatchObject({ reservedYen: 0, heldYen: 0 });
    });
  });
});

describe('単価が分からない実推論は推論を始めない（P1-A-002、設定の読み込み → ワーカー）', () => {
  const PRICE_KEYS = ['AI_PRICE_INPUT_YEN_PER_MTOK', 'AI_PRICE_OUTPUT_YEN_PER_MTOK'] as const;
  /** 単価を設定・削除して読み直し、終わったら試験の既定（1,000 円）に戻す */
  async function withPrices<T>(
    input: string | undefined,
    output: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    for (const [k, v] of [
      [PRICE_KEYS[0], input],
      [PRICE_KEYS[1], output],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetConfigForTests();
    try {
      return await fn();
    } finally {
      for (const k of PRICE_KEYS) process.env[k] = ENV[k];
      resetConfigForTests();
    }
  }
  const jobOf = async (runId: string) =>
    (
      await withSystem(db, (tx) =>
        tx
          .select()
          .from(jobs)
          .where(sql`${jobs.payload}->>'runId' = ${runId}`),
      )
    )[0]!;

  it.each([
    ['両方とも未設定', undefined, undefined],
    ['入力だけ未設定', undefined, '1000'],
    ['出力だけ未設定', '1000', undefined],
    ['入力が空', '', '1000'],
    ['入力が空白だけ', '  ', '1000'],
  ])(
    '%s：推論サービスに 0 回、押さえなし、版なしで失敗し、確保を戻す（再試行しない）',
    async (name, input, output) => {
      await withPrices(input, output, async () => {
        const o = await freeOwner(`単価なし ${name}`);
        const before = await getDraft(o.ctx, o.siteId);
        const t = transport(['valid']);
        const { run } = await ask(o.ctx, o.siteId);
        await runOnce(t, o.ctx.orgId);

        expect(t.sent).toEqual([]);
        expect(await getAiRun(o.ctx, o.siteId, run.id)).toMatchObject({
          status: 'failed',
          error: { code: 'ai_pricing_unknown', retryable: false },
        });
        expect(await callsOf(run.id)).toEqual([]);
        expect((await runRow(run.id)).costMicroYen).toBe(0);
        const after = await getDraft(o.ctx, o.siteId);
        expect(after.revision.id).toBe(before.revision.id);
        expect(await personal(o.ctx)).toMatchObject({ reservedYen: 0, heldYen: 0, usedYen: 0 });
        const job = await jobOf(run.id);
        expect(job.status).toBe('failed');
        expect(job.lastError).toMatchObject({ code: 'ai_pricing_unknown', retryable: false });
        // 再試行の待ちを飛ばしても推論しない
        await runOnce(t, o.ctx.orgId);
        expect(t.sent).toEqual([]);
      });
    },
  );

  it('明示の 0 は推論し、推論ごとの記録に 0 円の単価（未設定の null ではない）を残して 0 で精算する', async () => {
    await withPrices('0', '0', async () => {
      const o = await freeOwner('明示の無料の単価');
      const t = transport(['valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      expect(t.sent.length).toBeGreaterThan(0);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const calls = await callsOf(run.id);
      expect(calls.length).toBe(t.sent.length);
      for (const c of calls)
        expect(c).toMatchObject({
          status: 'settled',
          priceInputYenPerMTok: 0,
          priceOutputYenPerMTok: 0,
          holdMicroYen: 0,
          costMicroYen: 0,
        });
      expect((await runRow(run.id)).costMicroYen).toBe(0);
      expect((await personal(o.ctx)).usedYen).toBe(0);
    });
  });

  it('有料の単価は入力・出力の別に推論ごとの記録に残し、その単価で精算する', async () => {
    await withPrices('300', '1200', async () => {
      const o = await freeOwner('有料の単価');
      const t = transport(['valid']);
      const { run } = await ask(o.ctx, o.siteId);
      await runOnce(t, o.ctx.orgId);
      expect((await getAiRun(o.ctx, o.siteId, run.id)).status).toBe('succeeded');
      const [call] = await callsOf(run.id);
      expect(call).toMatchObject({
        status: 'settled',
        priceInputYenPerMTok: 300,
        priceOutputYenPerMTok: 1200,
      });
      expect(call!.costMicroYen).toBe(
        Math.round(call!.inputTokens! * 300 + call!.outputTokens! * 1200),
      );
      expect((await runRow(run.id)).costMicroYen).toBe(call!.costMicroYen);
    });
  });
});
