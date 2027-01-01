import { randomUUID } from 'node:crypto';
import { validateDocument, type SiteDocument } from '@mirai/site-schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc, lightingFacts } from '../ai/fixtures';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import { aiRuns, jobs, organizations, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { getJob } from '../jobs/queue';
import { JobWorker } from '../jobs/worker';
import {
  cancelAiRun,
  createAiRunHandler,
  getAiRun,
  getAiUsage,
  listAiRuns,
  requestAiRun,
} from './ai';
import type { OrgContext } from './context';
import { createFact, reviewFact } from './facts';
import { applyEdit, createSite, getDraft, listRevisions, undoRevision } from './sites';

const { db, close } = testDb();

/** 推論の差し替え：既定は待ち時間なしの模擬。試験ごとに前後の処理を挟める */
let makeProvider: () => InferenceProvider = () =>
  new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
/**
 * この試験の組織のジョブだけを処理する。同じ DB を並行して使う他の試験ファイルの AI ジョブを取らない
 * （以前は組織を絞らず、他のファイルの待機中のジョブを実行・中止してしまい、そちらの試験が「queued のまま」で失敗した）
 */
const orgIds: string[] = [];
const worker = () =>
  new JobWorker({
    db,
    handlers: [createAiRunHandler({ provider: () => makeProvider() })],
    leaseMs: 600,
    orgIds,
  });

/** 待機中の AI ジョブを（再試行の待ち時間を飛ばして）1件実行する */
async function runJob() {
  await db.execute(
    sql`update jobs set run_at = now() where type = 'ai.run' and status = 'queued' and org_id in (${sql.join(
      orgIds.map((o) => sql`${o}::uuid`),
      sql`, `,
    )})`,
  );
  return worker().runOnce();
}

/** 試験用の固定サイト（トップと製品ページに回転する3D演出）を下書きに入れる */
async function seed(ctx: OrgContext, siteId: string, doc: SiteDocument = editFixtureDoc()) {
  await withOrg(db, ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: ctx.orgId,
        number,
        parentRevisionId: site!.draftRevisionId,
        schemaVersion: doc.schemaVersion,
        document: doc,
        source: 'import',
        summary: '試験用のサイト',
      })
      .returning();
    await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: number })
      .where(eq(sites.id, siteId));
  });
}

async function addFacts(ctx: OrgContext, siteId: string) {
  for (const f of lightingFacts()) {
    const created = await createFact(ctx, siteId, {
      key: f.key,
      category: f.category,
      label: f.label,
      value: f.value,
    });
    if (f.status === 'verified') await reviewFact(ctx, siteId, created.id, { status: 'verified' });
  }
}

const rid = () => `req_${randomUUID()}`;

async function ask(
  ctx: OrgContext,
  siteId: string,
  body: Record<string, unknown>,
): Promise<Awaited<ReturnType<typeof requestAiRun>>> {
  const draft = await getDraft(ctx, siteId);
  return requestAiRun(ctx, siteId, {
    requestId: rid(),
    baseRevisionId: draft.revision.id,
    ...body,
  });
}

const BRIEF =
  '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。';

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;

beforeAll(async () => {
  // 原価の計算を確かめるため単価を設定する（100万トークンあたり 入力30円・出力120円）
  process.env.AI_PRICE_INPUT_YEN_PER_MTOK = '30';
  process.env.AI_PRICE_OUTPUT_YEN_PER_MTOK = '120';
  resetConfigForTests();
  owner = await createOwner(db, { orgName: 'ヒカリ照明（試験）' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(async () => {
  delete process.env.AI_PRICE_INPUT_YEN_PER_MTOK;
  delete process.env.AI_PRICE_OUTPUT_YEN_PER_MTOK;
  resetConfigForTests();
  await close();
});
beforeEach(async () => {
  // 前の試験で積んだまま残ったジョブを実行しないよう止めておく
  await db.execute(
    sql`update jobs set status = 'cancelled' where type = 'ai.run' and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  makeProvider = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
  const s = await createSite(owner.ctx, { name: `試験サイト ${randomUUID().slice(0, 6)}` });
  siteId = s.site.id;
});

describe('初稿の生成（R01）：P0 の手順（AI_DRAFT=pipeline）', () => {
  beforeAll(() => {
    process.env.AI_DRAFT = 'pipeline';
    resetConfigForTests();
  });
  afterAll(() => {
    delete process.env.AI_DRAFT;
    resetConfigForTests();
  });
  it('依頼文と事業情報から複数ページの下書きを作り、版・モデル・利用量を記録する', async () => {
    await addFacts(owner.ctx, siteId);
    const before = await getDraft(owner.ctx, siteId);
    const { run, created } = await ask(owner.ctx, siteId, {
      kind: 'draft',
      instruction:
        '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。',
    });
    expect(created).toBe(true);
    expect(run.status).toBe('queued');
    expect(await runJob()).toBe(true);

    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('succeeded');
    expect(done.inputRevisionId).toBe(before.revision.id);
    expect(done.resultRevisionId).toBeTruthy();
    expect(done).toMatchObject({
      simulated: true,
      model: 'simulated-rules',
      promptVersion: expect.stringMatching(/^prompt-/),
      catalogVersion: expect.stringMatching(/^catalog-/),
      attempts: 1,
    });
    expect(done.usage.calls).toBe(1);
    expect(done.usage.inputTokens).toBeGreaterThan(0);
    expect(done.usage.costYen).toBeGreaterThan(0);

    const after = await getDraft(owner.ctx, siteId);
    expect(after.revision.id).toBe(done.resultRevisionId);
    expect(after.revision.source).toBe('ai');
    expect(after.document.pages.length).toBeGreaterThanOrEqual(3);
    const text = JSON.stringify(after.document);
    expect(text).toContain('39,800円');
    expect(text).not.toContain('120社'); // 未確認の実績は載せない
  });
});

describe('初稿の生成：見た目と構成を決めてから書く手順（既定）', () => {
  /** Looks at the run while the model answers, as the studio does */
  const watched = (at: string, look: () => Promise<void>) => () => {
    const inner = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
    return Object.assign(Object.create(inner) as InferenceProvider, {
      complete: async (request: CompletionRequest) => {
        if (JSON.stringify(request.messages).includes(at)) await look();
        return inner.complete(request);
      },
    });
  };
  const aiRevisions = async () =>
    (await listRevisions(owner.ctx, siteId)).revisions.filter((r) => r.source === 'ai').length;

  it('確認済みの事業情報で3Dのあるサイトを作り、途中の様子を返し、1つの版だけを残す', async () => {
    await addFacts(owner.ctx, siteId);
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, { kind: 'draft', instruction: BRIEF });
    const seen: Awaited<ReturnType<typeof getAiRun>>[] = [];
    makeProvider = watched('【文章】', async () => {
      seen.push(await getAiRun(owner.ctx, siteId, run.id));
    });
    await runJob();

    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toMatchObject({ status: 'running', progress: { step: 'write' } });
    expect(seen[0]!.progress!.pages!.length).toBeGreaterThanOrEqual(2);
    // What is shown while it grows is a site like any other
    expect(validateDocument(seen[0]!.progress!.document)).toMatchObject({ ok: true });

    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done).toMatchObject({
      status: 'succeeded',
      progress: null,
      inputRevisionId: before.revision.id,
      promptVersion: expect.stringMatching(/^design-/),
      attempts: 1,
    });
    expect(done.usage.calls).toBeGreaterThanOrEqual(2);
    expect(done.usage.costYen).toBeGreaterThan(0);
    const after = await getDraft(owner.ctx, siteId);
    expect(after.revision).toMatchObject({ id: done.resultRevisionId, source: 'ai' });
    expect(await aiRevisions()).toBe(1);
    expect(after.document.pages.length).toBeGreaterThanOrEqual(3);
    expect(after.document.pages[0]!.scene!.objects!.length).toBeGreaterThan(0);
    const text = JSON.stringify(after.document);
    expect(text).toContain('39,800円');
    expect(text).not.toContain('120社');
  });

  it('途中で中止したら、途中の様子も版も残さない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, { kind: 'draft', instruction: BRIEF });
    makeProvider = watched('【文章】', async () => {
      await cancelAiRun(owner.ctx, siteId, run.id);
    });
    await runJob();
    expect(await getAiRun(owner.ctx, siteId, run.id)).toMatchObject({
      status: 'cancelled',
      progress: null,
      resultRevisionId: null,
    });
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
  });

  it.each(['invalid_json', 'http_500'])(
    'モデルが使える返事をしなければ（%s）、下書きを変えずに失敗を返す',
    async (marker) => {
      const before = await getDraft(owner.ctx, siteId);
      const { run } = await ask(owner.ctx, siteId, {
        kind: 'draft',
        instruction: `${BRIEF} [[sim:${marker}]]`,
      });
      for (let i = 0; i < 5; i++) await runJob();
      const done = await getAiRun(owner.ctx, siteId, run.id);
      expect(done).toMatchObject({ status: 'failed', progress: null, resultRevisionId: null });
      expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
      expect(await aiRevisions()).toBe(0);
    },
  );
});

describe('会話で 3D と見た目を変える', () => {
  const withoutSight = (doc: SiteDocument) => ({
    ...doc,
    theme: null,
    pages: doc.pages.map(({ scene: _scene, ...page }) => ({
      ...page,
      sections: page.sections.map(({ style: _style, ...section }) => section),
    })),
  });
  /** A site the AI has made, and a request about it. */
  async function afterDraft(instruction: string, more: Record<string, unknown> = {}) {
    await ask(owner.ctx, siteId, { kind: 'draft', instruction: BRIEF });
    await runJob();
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, { kind: 'edit', instruction, ...more });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    return { before, done, after: await getDraft(owner.ctx, siteId) };
  }

  it('「3Dをケーキに変えて」は 3D だけを変え、1つの版を残し、取り消せる', async () => {
    const { before, done, after } = await afterDraft('3Dをケーキに変えて');
    expect(done).toMatchObject({
      status: 'succeeded',
      summary: '3D と見た目を変えました',
      promptVersion: expect.stringContaining('restyle-'),
      usage: { calls: 1 },
    });
    expect(done.changes!.every((c) => c.scope === 'scene')).toBe(true);
    expect(after.revision.number).toBe(before.revision.number + 1);
    expect(after.document.theme).toEqual(before.document.theme);
    expect(withoutSight(after.document)).toEqual(withoutSight(before.document));
    expect(after.document.pages[0]!.scene!.objects!.map((o) => o.name)).toContain('下の段');

    await undoRevision(owner.ctx, siteId, done.resultRevisionId!, {
      baseRevisionId: after.revision.id,
    });
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
  });

  it('見た目を変えても、文章・リンク・ページ・フォームは変わらない', async () => {
    const { before, after } = await afterDraft('サイト全体を暗くして、色は青に');
    expect(after.document.theme.colors).not.toEqual(before.document.theme.colors);
    expect(withoutSight(after.document)).toEqual(withoutSight(before.document));
  });

  it('3D と文章を一緒に頼んでも、1つの版になる', async () => {
    const { before, done, after } = await afterDraft(
      '3Dをケーキに変えて。トップページの見出しを「甘い朝」に変えて',
    );
    expect(done.status).toBe('succeeded');
    expect(after.revision.number).toBe(before.revision.number + 1);
    expect(after.document.pages[0]!.sections[0]!.props).toMatchObject({ heading: '甘い朝' });
    expect(after.document.pages[0]!.scene!.objects!.map((o) => o.name)).toContain('下の段');
  });

  it('サイト全体の見た目は、ページだけを選んだ依頼では変えずに質問する', async () => {
    await ask(owner.ctx, siteId, { kind: 'draft', instruction: BRIEF });
    await runJob();
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: 'もっと落ち着いた雰囲気に',
      scope: [`page:${before.document.pages[0]!.id}`],
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done).toMatchObject({ status: 'needs_input', resultRevisionId: null });
    expect(done.questions!.join()).toContain('サイト全体');
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
  });
});

describe('部分修正（R02）', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId);
  });

  it('「製品だけ半分の速さで回して」は製品ページの回転だけを変え、取り消せる', async () => {
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('succeeded');
    expect(done.changes).toEqual([
      { scope: 'scene', label: '「リングライト R1」の3D演出の回転速度を変更' },
    ]);
    const after = await getDraft(owner.ctx, siteId);
    expect(after.document.pages[1]!.scene!.motion.rotateSpeed).toBe(3);
    expect(after.document.pages[0]!.scene!.motion.rotateSpeed).toBe(6);

    await undoRevision(owner.ctx, siteId, done.resultRevisionId!, {
      baseRevisionId: after.revision.id,
    });
    const undone = await getDraft(owner.ctx, siteId);
    expect(undone.document.pages[1]!.scene!.motion.rotateSpeed).toBe(6);
  });

  it('確認の質問には、直した依頼の全体で再依頼する（元の依頼は付けない）', async () => {
    const first = await ask(owner.ctx, siteId, { kind: 'edit', instruction: 'いい感じにして' });
    await runJob();
    const q = await getAiRun(owner.ctx, siteId, first.run.id);
    expect(q.status).toBe('needs_input');
    expect(q.questions!.length).toBeGreaterThan(0);
    expect(q.resultRevisionId).toBeNull();

    const second = await ask(owner.ctx, siteId, {
      parentRunId: first.run.id,
      instruction: '製品ページの回転を半分の速さにしてください',
    });
    expect(second.run.kind).toBe('edit');
    expect(second.run.instruction).toBe('製品ページの回転を半分の速さにしてください');
    await runJob();
    expect((await getAiRun(owner.ctx, siteId, second.run.id)).status).toBe('succeeded');
  });

  it('利用者が選んだ対象の外を変える結果は保存しない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
      scope: ['section:sec_hero000001'],
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('failed');
    expect(done.error!.code).toBe('ai_out_of_scope');
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
  });
});

describe('失敗・再試行・重複送信・上限（R03）', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId);
  });

  it('同じ requestId の再送は1件にまとめ、実行中は別の依頼を受け付けない', async () => {
    const draft = await getDraft(owner.ctx, siteId);
    const body = {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
      requestId: rid(),
      baseRevisionId: draft.revision.id,
    };
    const [a, b] = await Promise.all([
      requestAiRun(owner.ctx, siteId, body),
      requestAiRun(owner.ctx, siteId, body),
    ]);
    expect(a.run.id).toBe(b.run.id);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    await expect(
      ask(owner.ctx, siteId, { kind: 'edit', instruction: '色を青に' }),
    ).rejects.toMatchObject({ status: 409, code: 'ai_busy' });
    const jobsForRun = await db
      .select()
      .from(jobs)
      .where(sql`payload->>'runId' = ${a.run.id}`);
    expect(jobsForRun).toHaveLength(1);
    await runJob();
    expect((await getAiRun(owner.ctx, siteId, a.run.id)).status).toBe('succeeded');
  });

  it('完了後にジョブが再配送されても、版・利用量を二重に計上しない（R09）', async () => {
    await seed(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('succeeded');
    const before = await getAiUsage(owner.ctx);
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    const revisionsBefore = (await getDraft(owner.ctx, siteId)).revision.number;
    // ワーカーが完了を記録する前に止まった場合と同じく、同じジョブがもう一度届く
    await db.execute(
      sql`update jobs set status = 'queued', run_at = now(), locked_by = null, lease_expires_at = null where id = ${row!.jobId}`,
    );
    await runJob();
    const [again] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect(again!.costMicroYen).toBe(row!.costMicroYen);
    expect(again!.calls).toBe(row!.calls);
    expect((await getDraft(owner.ctx, siteId)).revision.number).toBe(revisionsBefore);
    const after = await getAiUsage(owner.ctx);
    expect(after.usedYen).toBe(before.usedYen);
    expect(after.runs).toBe(before.runs);
  });

  it('全組織の原価の上限に達したら新しい依頼を止め、運営者への知らせは月1回', async () => {
    process.env.AI_PLATFORM_MONTHLY_BUDGET_YEN = '0';
    resetConfigForTests();
    try {
      for (let i = 0; i < 2; i++)
        await expect(
          ask(owner.ctx, siteId, { kind: 'edit', instruction: '製品だけ半分の速さで回して' }),
        ).rejects.toMatchObject({ status: 503, code: 'ai_platform_budget' });
      const notices = await withSystem(db, (tx) =>
        tx
          .select()
          .from(jobs)
          .where(
            sql`${jobs.type} = 'billing.notice' and ${jobs.payload}->>'kind' = 'ai_platform_budget'`,
          ),
      );
      expect(notices).toHaveLength(1);
    } finally {
      delete process.env.AI_PLATFORM_MONTHLY_BUDGET_YEN;
      resetConfigForTests();
    }
  });

  it('壊れた出力が直らなければ失敗とし、下書きは元のまま・利用量は記録する', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: `製品だけ半分の速さで回して [[sim:invalid_json]] ${randomUUID()}`,
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('failed');
    expect(done.error).toMatchObject({ code: 'ai_invalid_output', retryable: false });
    expect(done.usage.calls).toBe(2);
    expect(done.usage.costYen).toBeGreaterThan(0);
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
  });

  it('一時的な接続失敗はジョブの再試行で回復し、両方の試行の利用量を数える', async () => {
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: `製品だけ半分の速さで回して [[sim:unavailable_once]] ${randomUUID()}`,
    });
    await runJob();
    const waiting = await getAiRun(owner.ctx, siteId, run.id);
    expect(waiting.status).toBe('queued');
    expect(waiting.error).toMatchObject({ code: 'ai_unavailable', retryable: true });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('succeeded');
    expect(done.attempts).toBe(2);
    expect(done.error).toBeNull();
  });

  it('時間切れが続けば最終的に失敗とし、元の版を残す', async () => {
    makeProvider = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 20 });
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して [[sim:timeout]]',
    });
    for (let i = 0; i < 3; i++) await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('failed');
    expect(done.error).toMatchObject({ code: 'ai_timeout', retryable: true });
    expect(done.attempts).toBe(3);
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
    // 失敗した依頼は同じ内容で再試行できる
    const retry = await ask(owner.ctx, siteId, { parentRunId: run.id });
    expect(retry.run.instruction).toBe(done.instruction);
  });

  it('月間の上限に達していると受け付けない（402）', async () => {
    await withSystem(db, (tx) =>
      tx
        .update(organizations)
        .set({ aiMonthlyBudgetYen: 0 })
        .where(eq(organizations.id, owner.ctx.orgId)),
    );
    try {
      await expect(
        ask(owner.ctx, siteId, { kind: 'edit', instruction: '製品だけ半分の速さで回して' }),
      ).rejects.toMatchObject({ status: 402, code: 'ai_budget_exceeded' });
      const usage = await getAiUsage(owner.ctx);
      expect(usage.exceeded).toBe(true);
      expect(usage.usedYen).toBeGreaterThan(0);
    } finally {
      await withSystem(db, (tx) =>
        tx
          .update(organizations)
          .set({ aiMonthlyBudgetYen: null })
          .where(eq(organizations.id, owner.ctx.orgId)),
      );
    }
  });
});

describe('運営者による一時停止（R11）', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId);
  });

  it.each([
    ['一時停止', { AI_ENABLED: 'false' }],
    ['AI を付けない設定', { AI_DRIVER: 'none' }],
  ])('%s：新しい依頼を 503 で断り、待機中の依頼も保存せずに終える', async (_, env) => {
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    resetConfigForTests();
    try {
      await expect(
        ask(owner.ctx, siteId, { kind: 'edit', instruction: '色を青に' }),
      ).rejects.toMatchObject({ status: 503, code: 'ai_disabled' });
      const before = await getDraft(owner.ctx, siteId);
      await runJob();
      const done = await getAiRun(owner.ctx, siteId, run.id);
      expect(done.status).toBe('failed');
      expect(done.error!.code).toBe('ai_disabled');
      expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
      // 手動の編集は続けられる
      await applyEdit(owner.ctx, siteId, {
        baseRevisionId: before.revision.id,
        ops: [{ op: 'update_meta', changes: { name: '手動で変更' } }],
      });
    } finally {
      vi.unstubAllEnvs();
      resetConfigForTests();
    }
  });
});

describe('中止と同時編集', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId);
  });

  it('待機中の依頼を中止するとジョブも止まり、何も保存しない', async () => {
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    const cancelled = await cancelAiRun(owner.ctx, siteId, run.id);
    expect(cancelled.status).toBe('cancelled');
    const raw = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect((await getJob(db, raw[0]!.jobId!))!.status).toBe('cancelled');
    expect(await runJob()).toBe(false);
  });

  it('推論中に中止すると、結果が届いても下書きに反映しない', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    makeProvider = () => {
      const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
      return {
        ...sim,
        driver: sim.driver,
        model: sim.model,
        revision: sim.revision,
        simulated: true,
        async complete(req: CompletionRequest) {
          started();
          await gate; // 中止を待ってから応答する（中断を無視する推論サーバーを想定）
          return sim.complete({ ...req, signal: undefined });
        },
      };
    };
    const before = await getDraft(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    const job = runJob();
    await inFlight;
    expect((await getAiRun(owner.ctx, siteId, run.id)).status).toBe('running');
    await cancelAiRun(owner.ctx, siteId, run.id);
    release();
    await job;
    // ワーカーは中止を検知して先に戻る。遅れて届いた結果の処理（利用量の記録）が終わるまで待つ
    let done = await getAiRun(owner.ctx, siteId, run.id);
    for (let i = 0; i < 40 && done.usage.calls === 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      done = await getAiRun(owner.ctx, siteId, run.id);
    }
    expect(done.status).toBe('cancelled');
    expect(done.usage.calls).toBe(1); // 中止しても消費した推論は原価に数える
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(before.revision.id);
  });

  it('生成中に別の箇所が編集されたら最新版へ適用し、同じ箇所なら保存しない', async () => {
    const editDuring = (ops: unknown[]) => {
      makeProvider = () => {
        const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
        return {
          ...sim,
          driver: sim.driver,
          model: sim.model,
          revision: sim.revision,
          simulated: true,
          async complete(req: CompletionRequest) {
            const d = await getDraft(owner.ctx, siteId);
            await applyEdit(owner.ctx, siteId, { baseRevisionId: d.revision.id, ops });
            return sim.complete(req);
          },
        };
      };
    };
    // 別の箇所（トップの見出し）→ 再適用して成功
    editDuring([
      {
        op: 'update_section',
        pageId: 'pg_home000001',
        sectionId: 'sec_hero000001',
        changes: { props: { heading: '手動で変更した見出し' } },
      },
    ]);
    const a = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    await runJob();
    const doneA = await getAiRun(owner.ctx, siteId, a.run.id);
    expect(doneA.status).toBe('succeeded');
    expect(doneA.notes).toContain('生成中に保存された他の編集のあとに適用しました');
    const docA = (await getDraft(owner.ctx, siteId)).document;
    expect(docA.pages[1]!.scene!.motion.rotateSpeed).toBe(3);
    expect(JSON.stringify(docA)).toContain('手動で変更した見出し');

    // 同じ箇所（製品ページの3D演出）→ 保存しない
    editDuring([
      {
        op: 'set_scene',
        pageId: 'pg_prod000001',
        scene: {
          ...docA.pages[1]!.scene!,
          motion: { ...docA.pages[1]!.scene!.motion, rotateSpeed: 9 },
        },
      },
    ]);
    const b = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    await runJob();
    const doneB = await getAiRun(owner.ctx, siteId, b.run.id);
    expect(doneB.status).toBe('failed');
    expect(doneB.error!.code).toBe('ai_conflict');
    expect((await getDraft(owner.ctx, siteId)).document.pages[1]!.scene!.motion.rotateSpeed).toBe(
      9,
    );
  });

  it('ジョブだけが異常終了した実行は、次の一覧・依頼で失敗として確定する', async () => {
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    const raw = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    await db.update(jobs).set({ status: 'failed' }).where(eq(jobs.id, raw[0]!.jobId!));
    const list = await listAiRuns(owner.ctx, siteId);
    expect(list[0]).toMatchObject({ id: run.id, status: 'failed' });
    expect(list[0]!.error!.code).toBe('ai_job_lost');
  });
});

describe('組織間分離', () => {
  it('他組織の AI 実行は参照・中止できない', async () => {
    await seed(owner.ctx, siteId);
    const { run } = await ask(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '製品だけ半分の速さで回して',
    });
    const other = await createOwner(db, { orgName: '別の組織' });
    await expect(getAiRun(other.ctx, siteId, run.id)).rejects.toMatchObject({ status: 404 });
    await expect(listAiRuns(other.ctx, siteId)).rejects.toMatchObject({ status: 404 });
    await expect(cancelAiRun(other.ctx, siteId, run.id)).rejects.toMatchObject({ status: 404 });
    await expect(
      requestAiRun(other.ctx, siteId, {
        kind: 'edit',
        instruction: 'x',
        requestId: rid(),
        baseRevisionId: run.requestedRevisionId,
      }),
    ).rejects.toMatchObject({ status: 404 });
    const rows = await withOrg(db, other.ctx.orgId, (tx) => tx.select().from(aiRuns));
    expect(rows).toHaveLength(0);
    await cancelAiRun(owner.ctx, siteId, run.id);
  });
});
