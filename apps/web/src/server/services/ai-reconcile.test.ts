import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { runAdminCommand } from '../admin';
import { editFixtureDoc } from '../ai/fixtures';
import { OpenAiCompatibleProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import { aiRunCalls, aiRuns, auditEvents, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { createAiRunHandler, getAiUsage, requestAiRun } from './ai';
import { parseUsageRecords, reconcileAiUsage } from './ai-reconcile';
import type { OrgContext } from './context';
import { createSite, getDraft } from './sites';

// P1-D13-5：推論サービスの利用の記録との照合。推論は OpenAI 互換のアダプター（本番と同じ）を模擬の通信でつなぎ、
// 利用量の報告がない応答・応答の前の時間切れで「押さえたまま」の推論を作ってから、利用の記録で精算する。
// 単価：100万トークンあたり 1,000 円（ai-usage-accounting.test.ts と同じ。推論の時の単価として記録に残り、照合はその
// 単価で精算する）。有料の推論は使わない。

const { db, close } = testDb();
const ENV = {
  // 無料のチーム（利用者ごとの無料の枠で数える）。ai-usage-accounting.test.ts と同じ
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
  AI_CLIENT_REQUEST_ID_HEADER: 'X-Client-Request-Id',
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

/** 模擬の通信：missing は利用量の報告なし（x-request-id つき）、timeout は応答の前の時間切れ。送った見出しを記録する */
function transport(mode: 'missing' | 'timeout') {
  const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 1000 });
  const sent: { clientRequestId: string | null; providerRequestId: string }[] = [];
  const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init!.headers);
    const providerRequestId = `req_${randomUUID().slice(0, 8)}`;
    sent.push({ clientRequestId: headers.get('x-client-request-id'), providerRequestId });
    if (mode === 'timeout')
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener(
          'abort',
          () => reject(new DOMException('The operation was aborted', 'AbortError')),
          { once: true },
        ),
      );
    const body = JSON.parse(String(init!.body)) as {
      messages: { role: 'system' | 'user'; content: string }[];
      max_tokens: number;
    };
    const r = await sim.complete({
      messages: body.messages,
      schemaName: 'x',
      maxTokens: body.max_tokens,
      temperature: 0,
    });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: r.text }, finish_reason: 'stop' }] }),
      {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-request-id': providerRequestId },
      },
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
        clientRequestIdHeader: 'X-Client-Request-Id',
        fetchImpl: fetchImpl as typeof fetch,
      }),
  };
}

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
    requestId: `req_${randomUUID()}`,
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
const runCost = async (runId: string) =>
  (await withSystem(db, (tx) => tx.select().from(aiRuns).where(eq(aiRuns.id, runId))))[0]!
    .costMicroYen;
const auditsOf = (orgId: string) =>
  withSystem(db, (tx) =>
    tx
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.action, 'ai.usage_reconciled'))),
  );
const usage = { inputTokens: 1500, outputTokens: 120 };
const cost = (usage.inputTokens + usage.outputTokens) * 1000;

describe('推論サービスの利用の記録との照合（P1-D13-5）', () => {
  it('利用量の報告がない推論は、推論サービスの要求の ID で照合して確かな原価で精算し、枠に戻す。何度流しても同じ', async () => {
    const o = await freeOwner('照合：要求の ID');
    const t = transport('missing');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const [call] = await callsOf(run.id);
    // 記録の ID を要求の見出しで送り、推論サービスの ID を記録した
    expect(t.sent[0]!.clientRequestId).toBe(call!.id);
    expect(call).toMatchObject({
      status: 'unconfirmed',
      providerRequestId: t.sent[0]!.providerRequestId,
      reconciledAt: null,
    });
    expect((await getAiUsage(o.ctx)).personal!.heldYen).toBeCloseTo(call!.holdMicroYen / 1e6, 6);

    const records = [{ requestId: t.sent[0]!.providerRequestId, ...usage }];
    const r1 = await reconcileAiUsage(db, records, { source: 'usage-test.json' });
    expect(r1.settled).toEqual([
      expect.objectContaining({
        callId: call!.id,
        holdMicroYen: call!.holdMicroYen,
        costMicroYen: cost,
      }),
    ]);
    expect(r1.releasedMicroYen).toBe(call!.holdMicroYen - cost);
    const [after] = await callsOf(run.id);
    expect(after).toMatchObject({ status: 'settled', costMicroYen: cost, ...usage });
    expect(after!.reconciledAt).toBeInstanceOf(Date);
    expect(await runCost(run.id)).toBe(cost);
    const p = await getAiUsage(o.ctx);
    expect(p.personal!.heldYen).toBe(0);
    expect(p.personal!.usedYen).toBeCloseTo(cost / 1e6, 6);
    const audits = await auditsOf(o.ctx.orgId);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ targetType: 'ai_run', targetId: run.id, actorUserId: null });
    expect(audits[0]!.data).toMatchObject({
      source: 'usage-test.json',
      callId: call!.id,
      from: 'unconfirmed',
      costYen: cost / 1e6,
      ...usage,
    });

    // 2 回目：精算済みは変えず、監査ログも増えない
    const r2 = await reconcileAiUsage(db, records, { source: 'usage-test.json' });
    expect(r2.settled).toEqual([]);
    expect(r2.alreadySettled).toEqual([records[0]!.requestId]);
    expect(await runCost(run.id)).toBe(cost);
    expect(await auditsOf(o.ctx.orgId)).toHaveLength(1);
  });

  it('応答の前の時間切れ（推論サービスの ID がない）は、送った記録の ID で照合する。試しの実行は何も変えない', async () => {
    const o = await freeOwner('照合：記録の ID');
    const t = transport('timeout');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const calls = await callsOf(run.id);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.status === 'unconfirmed' && c.providerRequestId === null)).toBe(
      true,
    );
    const records = calls.map((c) => ({ requestId: c.id, inputTokens: 900, outputTokens: 0 }));
    const before = await runCost(run.id);

    const dry = await reconcileAiUsage(db, records, { source: 'x', dryRun: true });
    expect(dry.settled).toHaveLength(calls.length);
    expect(await runCost(run.id)).toBe(before);
    expect((await callsOf(run.id)).every((c) => c.status === 'unconfirmed')).toBe(true);
    expect(await auditsOf(o.ctx.orgId)).toHaveLength(0);

    const real = await reconcileAiUsage(db, records, { source: 'x' });
    expect(real.settled).toHaveLength(calls.length);
    expect(await runCost(run.id)).toBe(calls.length * 900 * 1000);
    expect(await auditsOf(o.ctx.orgId)).toHaveLength(calls.length);
  });

  it('同じ ID に違う利用量の記録・当たる推論のない記録は精算しない。推論中かもしれない新しい押さえは触らない', async () => {
    const o = await freeOwner('照合：衝突と推論中');
    const t = transport('missing');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const [call] = await callsOf(run.id);
    const pid = t.sent[0]!.providerRequestId;
    // 推論中の押さえ（pending）を2つ作る：新しいもの（推論中かもしれない）と、2時間前のもの（止まって残った）
    // （推論の時の単価つき。この版の押さえと同じ）
    const price = { priceInputYenPerMTok: 1000, priceOutputYenPerMTok: 1000 };
    const [fresh, stale] = await withOrg(db, o.ctx.orgId, (tx) =>
      tx
        .insert(aiRunCalls)
        .values([
          {
            orgId: o.ctx.orgId,
            runId: run.id,
            attempt: 9,
            seq: 1,
            holdMicroYen: 5_000_000,
            ...price,
          },
          {
            orgId: o.ctx.orgId,
            runId: run.id,
            attempt: 9,
            seq: 2,
            holdMicroYen: 5_000_000,
            createdAt: new Date(Date.now() - 2 * 3_600_000),
            ...price,
          },
        ])
        .returning(),
    );
    const r = await reconcileAiUsage(
      db,
      [
        { requestId: pid, ...usage },
        { requestId: pid, inputTokens: 1, outputTokens: 1 },
        { requestId: 'req_nowhere', ...usage },
        { requestId: fresh!.id, ...usage },
        { requestId: stale!.id, inputTokens: 0, outputTokens: 0 },
      ],
      { source: 'x' },
    );
    expect(r.conflicts).toEqual([pid]);
    expect(r.unmatched).toEqual(['req_nowhere']);
    expect(r.inFlight).toEqual([fresh!.id]);
    // 止まって残った押さえは、記録の確かな 0 で 0 に精算する（推論サービスの記録が「原価なし」を示す）
    expect(r.settled.map((x) => x.callId)).toEqual([stale!.id]);
    const rows = await callsOf(run.id);
    expect(rows.find((x) => x.id === call!.id)!.status).toBe('unconfirmed');
    expect(rows.find((x) => x.id === fresh!.id)!.status).toBe('pending');
    expect(rows.find((x) => x.id === stale!.id)).toMatchObject({
      status: 'settled',
      costMicroYen: 0,
    });
  });

  // P1-A-001：同じ推論の 2 つの ID（送った記録の ID と推論サービスの ID）。並び順に依らず、推論ごとに 1 回だけ判断する
  async function unconfirmedCall(name: string) {
    const o = await freeOwner(name);
    const t = transport('missing');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const [call] = await callsOf(run.id);
    expect(call).toMatchObject({ status: 'unconfirmed' });
    return { o, run, call: call!, pid: t.sent[0]!.providerRequestId };
  }
  for (const order of ['記録の ID が先', '推論サービスの ID が先'] as const) {
    it(`同じ推論の 2 つの ID に同じ利用量：1 回だけ精算する（${order}）。試しと実際の合計が同じ、2 回目は何も変えない`, async () => {
      const { o, run, call, pid } = await unconfirmedCall(`照合：別名・同じ（${order}）`);
      const aliases = [
        { requestId: call.id, ...usage },
        { requestId: pid, ...usage },
      ];
      const records = order === '記録の ID が先' ? aliases : [...aliases].reverse();
      const ids = [call.id, pid].sort();
      const heldBefore = (await getAiUsage(o.ctx)).personal!.heldYen;

      const dry = await reconcileAiUsage(db, records, {
        source: 'alias.json',
        dryRun: true,
      });
      expect(dry.settled).toEqual([
        expect.objectContaining({ callId: call.id, requestIds: ids, costMicroYen: cost }),
      ]);
      expect(dry.releasedMicroYen).toBe(call.holdMicroYen - cost);
      expect(dry.conflicts).toEqual([]);
      expect(dry.alreadySettled).toEqual([]);
      expect((await callsOf(run.id))[0]!.status).toBe('unconfirmed');
      expect(await auditsOf(o.ctx.orgId)).toHaveLength(0);

      const real = await reconcileAiUsage(db, records, { source: 'alias.json' });
      expect(real.settled).toEqual(dry.settled);
      expect(real.releasedMicroYen).toBe(dry.releasedMicroYen);
      expect(real.alreadySettled).toEqual([]);
      expect(real.conflicts).toEqual([]);
      expect((await callsOf(run.id))[0]).toMatchObject({
        status: 'settled',
        costMicroYen: cost,
        providerRequestId: pid,
        ...usage,
      });
      expect(await runCost(run.id)).toBe(cost);
      const p = await getAiUsage(o.ctx);
      expect(p.personal!.heldYen).toBeCloseTo(heldBefore - call.holdMicroYen / 1e6, 6);
      expect(p.personal!.usedYen).toBeCloseTo(cost / 1e6, 6);
      const audits = await auditsOf(o.ctx.orgId);
      expect(audits).toHaveLength(1);
      expect(audits[0]!.data).toMatchObject({
        callId: call.id,
        requestIds: ids,
        costYen: cost / 1e6,
      });

      // 同じ記録をもう一度：2 つの ID とも精算済み。原価・監査ログは変わらない
      const again = await reconcileAiUsage(db, records, { source: 'alias.json' });
      expect(again.settled).toEqual([]);
      expect(again.alreadySettled).toEqual(ids);
      expect(again.releasedMicroYen).toBe(0);
      expect(await runCost(run.id)).toBe(cost);
      expect(await auditsOf(o.ctx.orgId)).toHaveLength(1);
    });

    it(`同じ推論の 2 つの ID に違う利用量：精算せず押さえたまま、衝突として報告する（${order}）`, async () => {
      const { o, run, call, pid } = await unconfirmedCall(`照合：別名・違う（${order}）`);
      const aliases = [
        { requestId: call.id, ...usage },
        { requestId: pid, inputTokens: usage.inputTokens + 1, outputTokens: usage.outputTokens },
      ];
      const records = order === '記録の ID が先' ? aliases : [...aliases].reverse();
      const ids = [call.id, pid].sort();
      const before = await getAiUsage(o.ctx);
      for (const dryRun of [true, false]) {
        const r = await reconcileAiUsage(db, records, { source: 'alias.json', dryRun });
        expect(r.settled).toEqual([]);
        expect(r.releasedMicroYen).toBe(0);
        expect(r.alreadySettled).toEqual([]);
        expect(r.conflicts).toEqual(ids);
        expect(r.conflictDetails).toEqual([
          { reason: 'usage_mismatch', callIds: [call.id], requestIds: ids },
        ]);
      }
      expect((await callsOf(run.id))[0]).toMatchObject({
        status: 'unconfirmed',
        costMicroYen: null,
      });
      expect(await runCost(run.id)).toBe(call.holdMicroYen);
      expect((await getAiUsage(o.ctx)).personal).toEqual(before.personal);
      expect(await auditsOf(o.ctx.orgId)).toHaveLength(0);
      // 運用のコマンドも衝突を失敗（1）で返す
      const dir = mkdtempSync(path.join(tmpdir(), 'reconcile-'));
      const file = path.join(dir, 'alias.json');
      writeFileSync(file, JSON.stringify(records));
      const cli = await runAdminCommand(db, ['ai', 'reconcile', file]);
      expect(cli.code).toBe(1);
      expect(cli.message).toContain('衝突');
      expect((await callsOf(run.id))[0]!.status).toBe('unconfirmed');
    });
  }

  it('1 つの ID が 2 つの推論に当たるときは、どちらも精算しない（ほかの ID で当たっても）', async () => {
    const a = await unconfirmedCall('照合：あいまいな ID・A');
    const b = await unconfirmedCall('照合：あいまいな ID・B');
    // B の推論サービスの ID を A の記録の ID と同じにする（推論サービスが ID を使い回した場合）
    await withSystem(db, (tx) =>
      tx
        .update(aiRunCalls)
        .set({ providerRequestId: a.call.id })
        .where(eq(aiRunCalls.id, b.call.id)),
    );
    const r = await reconcileAiUsage(
      db,
      [
        { requestId: a.call.id, ...usage },
        { requestId: a.pid, ...usage },
      ],
      { source: 'x' },
    );
    expect(r.settled).toEqual([]);
    expect(r.conflicts).toEqual([a.call.id, a.pid].sort());
    expect(r.conflictDetails).toEqual([
      {
        reason: 'ambiguous_id',
        callIds: [a.call.id, b.call.id].sort(),
        requestIds: [a.call.id, a.pid].sort(),
      },
    ]);
    expect((await callsOf(a.run.id))[0]!.status).toBe('unconfirmed');
    expect((await callsOf(b.run.id))[0]!.status).toBe('unconfirmed');
  });

  it('記録のファイル（JSON・CSV）を読み、運用のコマンドで照合する（形の不正な行は数えて失敗を返す）', async () => {
    expect(
      parseUsageRecords(
        'request_id,input_tokens,output_tokens\nreq_a,10,2\nreq b,1,1\nreq_c,-1,0\nreq_d,3,4',
      ),
    ).toEqual({
      records: [
        { requestId: 'req_a', inputTokens: 10, outputTokens: 2 },
        { requestId: 'req_d', inputTokens: 3, outputTokens: 4 },
      ],
      invalid: 2,
    });
    expect(
      parseUsageRecords('{"data":[{"id":"req_x","prompt_tokens":5,"completion_tokens":1}]}'),
    ).toEqual({ records: [{ requestId: 'req_x', inputTokens: 5, outputTokens: 1 }], invalid: 0 });

    const o = await freeOwner('照合：運用のコマンド');
    const t = transport('missing');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const dir = mkdtempSync(path.join(tmpdir(), 'reconcile-'));
    const file = path.join(dir, 'usage.csv');
    writeFileSync(
      file,
      `request_id,input_tokens,output_tokens\n${t.sent[0]!.providerRequestId},${usage.inputTokens},${usage.outputTokens}\n`,
    );
    const dry = await runAdminCommand(db, ['ai', 'reconcile', file, '--dry-run']);
    expect(dry.code).toBe(0);
    expect(dry.message).toContain('試し');
    expect((await callsOf(run.id))[0]!.status).toBe('unconfirmed');
    const done = await runAdminCommand(db, ['ai', 'reconcile', file]);
    expect(done.code).toBe(0);
    expect(done.message).toContain('精算 1件');
    expect((await callsOf(run.id))[0]).toMatchObject({ status: 'settled', costMicroYen: cost });
    expect((await auditsOf(o.ctx.orgId))[0]!.data).toMatchObject({ source: 'usage.csv' });
    expect((await runAdminCommand(db, ['ai', 'reconcile'])).code).toBe(2);
  });
});

// P1-A-002：遅れて届いた利用量は、推論の時の単価で精算する（今の設定の単価ではない）。推論の時の単価が記録にない
// 推論（この版より前の推論）は、原価を決められないので押さえたまま残し、理由を報告する。明示の 0 円は 0 で精算する
describe('推論の時の単価で精算する（P1-A-002）', () => {
  function setPrices(input: number, output = input) {
    process.env.AI_PRICE_INPUT_YEN_PER_MTOK = String(input);
    process.env.AI_PRICE_OUTPUT_YEN_PER_MTOK = String(output);
    resetConfigForTests();
  }
  afterEach(() => setPrices(1000));
  const priced = (inYen: number, outYen = inYen) =>
    usage.inputTokens * inYen + usage.outputTokens * outYen;

  async function unconfirmedAt(name: string, inYen: number, outYen = inYen) {
    setPrices(inYen, outYen);
    const o = await freeOwner(name);
    const t = transport('missing');
    const { run } = await ask(o.ctx, o.siteId);
    await runOnce(t, o.ctx.orgId);
    const [call] = await callsOf(run.id);
    expect(call).toMatchObject({
      status: 'unconfirmed',
      priceInputYenPerMTok: inYen,
      priceOutputYenPerMTok: outYen,
    });
    return { o, run, call: call!, pid: t.sent[0]!.providerRequestId };
  }

  it('単価を変えた後に届いた有料の推論の利用量は、推論の時の単価で精算する（運用のコマンド）', async () => {
    const a = await unconfirmedAt('単価：変更の後の取り込み', 1000);
    const heldBefore = (await getAiUsage(a.o.ctx)).personal!.heldYen;
    setPrices(3000, 6000); // 推論の後に単価を変えた
    const dir = mkdtempSync(path.join(tmpdir(), 'reconcile-'));
    const file = path.join(dir, 'late.csv');
    writeFileSync(
      file,
      `request_id,input_tokens,output_tokens\n${a.pid},${usage.inputTokens},${usage.outputTokens}\n`,
    );
    const out = await runAdminCommand(db, ['ai', 'reconcile', file]);
    expect(out.code).toBe(0);
    const want = priced(1000);
    expect((await callsOf(a.run.id))[0]).toMatchObject({ status: 'settled', costMicroYen: want });
    expect(await runCost(a.run.id)).toBe(want);
    const u = (await getAiUsage(a.o.ctx)).personal!;
    expect(u.usedYen).toBeCloseTo(want / 1e6, 6);
    expect(u.heldYen).toBeCloseTo(heldBefore - a.call.holdMicroYen / 1e6, 6);
    const [audit] = await auditsOf(a.o.ctx.orgId);
    expect(audit!.data).toMatchObject({
      costYen: want / 1e6,
      priceInputYenPerMTok: 1000,
      priceOutputYenPerMTok: 1000,
    });
  });

  it('2 つの単価にまたがる記録を 1 回で取り込むと、推論ごとにその時の単価で精算する', async () => {
    const a = await unconfirmedAt('単価：2 つの単価・前', 1000);
    const b = await unconfirmedAt('単価：2 つの単価・後', 2000, 3000);
    expect(b.call.holdMicroYen).toBeGreaterThan(a.call.holdMicroYen);
    setPrices(5000);
    const records = [
      { requestId: b.pid, ...usage },
      { requestId: a.pid, ...usage },
    ];
    const dry = await reconcileAiUsage(db, records, { source: 'two-rates.json', dryRun: true });
    const real = await reconcileAiUsage(db, records, { source: 'two-rates.json' });
    expect(real.settled).toEqual(dry.settled);
    const byCall = Object.fromEntries(real.settled.map((x) => [x.callId, x.costMicroYen]));
    expect(byCall).toEqual({ [a.call.id]: priced(1000), [b.call.id]: priced(2000, 3000) });
    expect(real.releasedMicroYen).toBe(
      a.call.holdMicroYen - priced(1000) + b.call.holdMicroYen - priced(2000, 3000),
    );
    expect(await runCost(a.run.id)).toBe(priced(1000));
    expect(await runCost(b.run.id)).toBe(priced(2000, 3000));
    expect((await getAiUsage(b.o.ctx)).personal!.usedYen).toBeCloseTo(priced(2000, 3000) / 1e6, 6);
    expect((await auditsOf(b.o.ctx.orgId))[0]!.data).toMatchObject({
      priceInputYenPerMTok: 2000,
      priceOutputYenPerMTok: 3000,
      costYen: priced(2000, 3000) / 1e6,
    });
  });

  it('推論の時の単価が記録にない推論は、今の単価で精算せず押さえたまま、理由を報告する', async () => {
    const a = await unconfirmedAt('単価：記録なし', 1000);
    // この版より前の推論（単価の列がない）と同じ状態にする
    await withSystem(db, (tx) =>
      tx
        .update(aiRunCalls)
        .set({ priceInputYenPerMTok: null, priceOutputYenPerMTok: null })
        .where(eq(aiRunCalls.id, a.call.id)),
    );
    const before = await getAiUsage(a.o.ctx);
    const records = [
      { requestId: a.call.id, ...usage },
      { requestId: a.pid, ...usage },
    ];
    for (const dryRun of [true, false]) {
      const r = await reconcileAiUsage(db, records, { source: 'old.json', dryRun });
      expect(r.settled).toEqual([]);
      expect(r.releasedMicroYen).toBe(0);
      expect(r.pricingUnknown).toEqual([
        expect.objectContaining({
          callId: a.call.id,
          requestIds: [a.call.id, a.pid].sort(),
          holdMicroYen: a.call.holdMicroYen,
          explanation: expect.stringContaining('単価'),
        }),
      ]);
    }
    expect((await callsOf(a.run.id))[0]).toMatchObject({
      status: 'unconfirmed',
      costMicroYen: null,
    });
    expect(await runCost(a.run.id)).toBe(a.call.holdMicroYen);
    expect((await getAiUsage(a.o.ctx)).personal).toEqual(before.personal);
    expect(await auditsOf(a.o.ctx.orgId)).toHaveLength(0);
    const dir = mkdtempSync(path.join(tmpdir(), 'reconcile-'));
    const file = path.join(dir, 'old.json');
    writeFileSync(file, JSON.stringify(records));
    const cli = await runAdminCommand(db, ['ai', 'reconcile', file]);
    expect(cli.code).toBe(1);
    expect(cli.message).toContain('単価の記録がない');
    expect((await callsOf(a.run.id))[0]!.status).toBe('unconfirmed');
  });

  it('明示の 0 円で動かした推論は、今の単価が有料でも 0 円で精算する（単価の記録がないものと区別する）', async () => {
    const a = await unconfirmedAt('単価：明示の 0 円', 0);
    expect(a.call.holdMicroYen).toBe(0);
    setPrices(1000);
    const r = await reconcileAiUsage(db, [{ requestId: a.pid, ...usage }], { source: 'free.json' });
    expect(r.pricingUnknown).toEqual([]);
    expect(r.settled).toEqual([expect.objectContaining({ callId: a.call.id, costMicroYen: 0 })]);
    expect((await callsOf(a.run.id))[0]).toMatchObject({
      status: 'settled',
      costMicroYen: 0,
      ...usage,
    });
    expect(await runCost(a.run.id)).toBe(0);
    expect((await getAiUsage(a.o.ctx)).personal).toMatchObject({ usedYen: 0, heldYen: 0 });
    expect((await auditsOf(a.o.ctx.orgId))[0]!.data).toMatchObject({
      costYen: 0,
      priceInputYenPerMTok: 0,
      priceOutputYenPerMTok: 0,
    });
  });
});
