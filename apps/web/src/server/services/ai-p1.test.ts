/**
 * P1 の部分修正の端から端まで（P1 の要件）：日本語の管理画面から、韓国語版の見出しだけを AI に直させる。
 * 生成の手順を P1（AI_PIPELINE=p1）にして、通常の API と同じサービスの入口（依頼 → ジョブ → 提案 → 人が適用）を通し、
 * - 推論に渡す文脈は選んだ部品だけ（ほかの部品の文章を送らない）
 * - 変わるのは韓国語の見出しの訳だけ（日本語の原文・ほかの部品・ほかの訳・3D は変わらない）
 * - 公開中の版（公開ページ）は、次の公開まで変わらない
 * - 依頼の後に同じ訳が変わったら、提案を適用しない（版の衝突の確かめ）
 * を確かめる。
 */
import { randomUUID } from 'node:crypto';
import { sourceHash, translatableFields, type SiteDocument } from '@mirai/site-schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { BrowserRenderer } from '../ai/p1/browser-reviewer';
import { P1_EDIT_PROMPT_VERSION } from '../ai/p1/edit';
import { P1_PROMPT_VERSION } from '../ai/p1/prompts';
import { REVIEW_VERSION, type RenderIssue, type Reviewer } from '../ai/p1/render-review';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { getConfig, resetConfigForTests } from '../config';
import { aiRuns, siteRevisions, sites } from '../db/schema';
import { withOrg } from '../db/tenant';
import { AppError } from '../errors';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { applyProposal, cancelAiRun, createAiRunHandler, getAiRun, requestAiRun } from './ai';
import type { OrgContext } from './context';
import { requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { applyEdit, createSite, getDraft } from './sites';

const { db, close } = testDb();
const orgIds: string[] = [];
const BASE = 'sites.localhost';
const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const HEADING_KEY = `section:${HERO}.props.heading`;
const ORIGINAL_HEADING = '空間を照らす、静かな光';
const LONG_KO = '히카리 조명의 매장과 사무실을 위한 LED 조명 라인업';

/** 推論への依頼を記録する（文脈が選んだ部品だけかを確かめる） */
const requests: CompletionRequest[] = [];
/**
 * 決まった応答（P1-A-004）。設定したときは模擬の推論の代わりに、順に返す（手元の実モデルの誤りを再現する）。
 * 使い切ったら失敗にする（想定より多く推論したことを見逃さない）
 */
let scripted: unknown[] | null = null;
const provider = (): InferenceProvider => {
  const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
  return {
    driver: sim.driver,
    model: sim.model,
    revision: sim.revision,
    simulated: true,
    async complete(req) {
      requests.push(req);
      if (scripted) {
        if (!scripted.length) throw new Error(`想定より多い推論（${req.schemaName}）`);
        return {
          text: JSON.stringify(scripted.shift()),
          usage: { inputTokens: 400, outputTokens: 80 },
          usageConfirmed: true,
          latencyMs: 0,
          finishReason: 'stop',
        };
      }
      return sim.complete(req);
    },
  };
};

const rid = () => `req_${randomUUID()}`;

/** 描画の確認の部品の差し替え（P1-A-005。期限・中止の試験で、終わらない描画を使う） */
let reviewerOverride: Reviewer | null = null;

async function runJobs(type: 'ai.run' | 'site.publish') {
  await db.execute(
    sql`update jobs set run_at = now() where type = ${type} and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  return new JobWorker({
    db,
    handlers: [
      createAiRunHandler({
        provider,
        renderReviewer: () => reviewerOverride ?? new BrowserRenderer(getConfig().SITE_RUNTIME_DIR),
      }),
      createPublishHandler(),
    ],
    leaseMs: 2000,
    orgIds,
  }).runOnce();
}

function koreanSite(): SiteDocument {
  const doc = editFixtureDoc();
  doc.meta.languages = [{ lang: 'ko', publish: true }];
  doc.translations = {
    ko: Object.fromEntries(
      translatableFields(doc).map((f) => [
        f.key,
        {
          v: Array.isArray(f.value)
            ? f.value.map((x) => `KO ${x}`)
            : f.key === HEADING_KEY
              ? LONG_KO
              : `KO ${f.value}`,
          s: 'approved' as const,
          h: sourceHash(f.value),
        },
      ]),
    ),
  };
  return doc;
}

async function seed(ctx: OrgContext, siteId: string, doc: SiteDocument) {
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

async function page(path: string) {
  const res = await serveSite(new Request(`http://${host}${path}`), host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
  return { status: res.status, text: await res.text() };
}

async function proposeKoHeading() {
  const d = await getDraft(owner.ctx, siteId);
  const { run } = await requestAiRun(owner.ctx, siteId, {
    kind: 'edit',
    mode: 'propose',
    instruction: '韓国語版の見出しだけ短くして',
    scope: [`section:${HERO}`],
    allowedPaths: ['props.heading'],
    contentLocale: 'ko',
    responseLocale: 'ja',
    requestId: rid(),
    baseRevisionId: d.revision.id,
  });
  await runJobs('ai.run');
  return getAiRun(owner.ctx, siteId, run.id);
}

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;
let host: string;
const savedPipeline = process.env.AI_PIPELINE;
const savedDraft = process.env.AI_DRAFT;

beforeAll(async () => {
  process.env.AI_PIPELINE = 'p1';
  process.env.AI_DRAFT = 'pipeline';
  resetConfigForTests();
  owner = await createOwner(db, { orgName: 'P1 の部分修正（試験）' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(async () => {
  if (savedPipeline === undefined) delete process.env.AI_PIPELINE;
  else process.env.AI_PIPELINE = savedPipeline;
  if (savedDraft === undefined) delete process.env.AI_DRAFT;
  else process.env.AI_DRAFT = savedDraft;
  resetConfigForTests();
  await close();
});
beforeEach(async () => {
  requests.length = 0;
  scripted = null;
  reviewerOverride = null;
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: `P1 ${randomUUID().slice(0, 6)}` });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
  await seed(owner.ctx, siteId, koreanSite());
  // 公開しておく（公開中の版が AI の提案・適用で変わらないことを確かめる）
  const d = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: d.revision.id });
  await runJobs('site.publish');
});

describe('P1：日本語の管理画面から韓国語の見出しだけを直す（提案 → 人が適用）', () => {
  it('韓国語の見出しの訳だけが変わり、日本語の原文・ほかの部品・ほかの訳・公開中の版は変わらない', async () => {
    const before = (await getDraft(owner.ctx, siteId)).document;
    const [published] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select({ id: sites.publishedPublicationId }).from(sites).where(eq(sites.id, siteId)),
    );
    expect(published!.id).toBeTruthy();
    const liveKo = await page('/ko/');
    const liveJa = await page('/');
    expect(liveKo.status).toBe(200);
    expect(liveKo.text).toContain(LONG_KO);

    const run = await proposeKoHeading();
    expect(run.status).toBe('succeeded');
    // P1 の手順で実行したことを記録する
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect(row!.promptVersion).toBe(P1_EDIT_PROMPT_VERSION);
    // 推論に渡したのは選んだ部品だけ（同じページのほかの部品・ほかのページの文章を送らない）
    expect(requests).toHaveLength(1);
    const sent = requests[0]!.messages.map((m) => m.content).join('\n');
    expect(sent).toContain(HERO);
    expect(sent).not.toContain('sec_spec000001');
    expect(sent).not.toMatch(/KO .*特長|調光・調色に対応/);
    // 提案の段階では下書きは変わらない
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before);
    // 提案は韓国語の見出しの訳だけ（日本語の管理画面の言語で要約）
    const ops = row!.proposal!.ops as {
      op: string;
      lang?: string;
      entries?: Record<string, { v: string; s: string }>;
    }[];
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ op: 'set_translations', lang: 'ko' });
    expect(Object.keys(ops[0]!.entries!)).toEqual([HEADING_KEY]);
    expect(run.summary).toMatch(/[ぁ-んァ-ン一-龥]/);

    await applyProposal(owner.ctx, siteId, run.id);
    const after = (await getDraft(owner.ctx, siteId)).document;
    const ko = after.translations!.ko![HEADING_KEY]!;
    expect(ko.v).not.toBe(LONG_KO);
    expect(String(ko.v).length).toBeLessThan(LONG_KO.length);
    expect(ko.v).toMatch(/[가-힣]/);
    expect(ko.s).toBe('approved');
    // 韓国語の見出しの訳のほかは、文書全体が同じ
    const strip = (d: SiteDocument) => {
      const c = structuredClone(d);
      delete c.translations!.ko![HEADING_KEY];
      return c;
    };
    expect(strip(after)).toEqual(strip(before));
    const hero = after.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === HERO)!;
    expect((hero.props as { heading: string }).heading).toBe(ORIGINAL_HEADING);

    // 公開中の版は次の公開まで変わらない（公開ページは前の見出しのまま）
    const [still] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select({ id: sites.publishedPublicationId }).from(sites).where(eq(sites.id, siteId)),
    );
    expect(still!.id).toBe(published!.id);
    resetServeCacheForTests();
    expect((await page('/ko/')).text).toBe(liveKo.text);
    expect((await page('/')).text).toBe(liveJa.text);
  });

  it('依頼の後に同じ韓国語の見出しを人が直したら、提案を適用しない（版の衝突）', async () => {
    const run = await proposeKoHeading();
    expect(run.status).toBe('succeeded');
    const d = await getDraft(owner.ctx, siteId);
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: d.revision.id,
      ops: [
        {
          op: 'set_translations',
          lang: 'ko',
          entries: {
            [HEADING_KEY]: {
              v: '사람이 고친 제목',
              s: 'approved',
              h: sourceHash(ORIGINAL_HEADING),
            },
          },
        },
      ],
    });
    const err = await applyProposal(owner.ctx, siteId, run.id).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('ai_stale');
    const now = (await getDraft(owner.ctx, siteId)).document;
    expect(now.translations!.ko![HEADING_KEY]!.v).toBe('사람이 고친 제목');
  });

  it('a proposal that takes out an entry is stale once somebody has translated that entry', async () => {
    const run = await proposeKoHeading();
    const { navigation } = (await getDraft(owner.ctx, siteId)).document;
    const last = navigation.items.at(-1)!;
    const ops = [{ op: 'set_navigation' as const, items: navigation.items.slice(0, -1) }];
    await withOrg(db, owner.ctx.orgId, async (tx) => {
      const [row] = await tx.select().from(aiRuns).where(eq(aiRuns.id, run.id));
      const proposal = { ...row!.proposal!, ops, targets: ['navigation'] };
      await tx.update(aiRuns).set({ proposal }).where(eq(aiRuns.id, run.id));
    });
    const key = `nav:${last.id}.label`;
    const entry = { v: '문의하기', s: 'approved' as const, h: sourceHash(last.label) };
    await applyEdit(owner.ctx, siteId, {
      baseRevisionId: (await getDraft(owner.ctx, siteId)).revision.id,
      ops: [{ op: 'set_translations', lang: 'ko', entries: { [key]: entry } }],
    });
    await expect(applyProposal(owner.ctx, siteId, run.id)).rejects.toMatchObject({
      code: 'ai_stale',
    });
    const now = (await getDraft(owner.ctx, siteId)).document;
    expect(now.navigation).toEqual(navigation);
    expect(now.translations!.ko![key]!.v).toBe('문의하기');
  });
});

/** 中止の合図が来るまで終わらない描画（P1-A-005）。始まったこと・受けた合図・後片付けを記録する */
function hangingReviewer() {
  let started!: () => void;
  const r = {
    version: 'hanging-job-1',
    started: new Promise<void>((resolve) => (started = resolve)),
    signals: [] as (AbortSignal | undefined)[],
    cleaned: 0,
    review(_doc: SiteDocument, _lang: string, signal?: AbortSignal) {
      r.signals.push(signal);
      started();
      return new Promise<RenderIssue[]>((_, reject) => {
        signal?.addEventListener('abort', () => {
          r.cleaned++;
          reject(new Error('描画を中止しました'));
        });
      });
    },
  };
  return r;
}

/** 描画の確認を on にし、時間の上限を短くして試す */
async function withReview<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const saved = { review: process.env.AI_RENDER_REVIEW, ms: process.env.AI_RENDER_REVIEW_MS };
  process.env.AI_RENDER_REVIEW = 'on';
  process.env.AI_RENDER_REVIEW_MS = String(ms);
  resetConfigForTests();
  try {
    return await fn();
  } finally {
    for (const [k, v] of [
      ['AI_RENDER_REVIEW', saved.review],
      ['AI_RENDER_REVIEW_MS', saved.ms],
    ] as const)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    resetConfigForTests();
  }
}

const BRIEF =
  '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。';

describe('P1 の初稿：描画の確認の 1 つの期限と利用者の中止（P1-A-005、ジョブと DB）', () => {
  const revisions = async () =>
    (
      await withOrg(db, owner.ctx.orgId, (tx) =>
        tx
          .select({ id: siteRevisions.id })
          .from(siteRevisions)
          .where(eq(siteRevisions.siteId, siteId)),
      )
    ).length;

  it('最初の描画で期限が来たら、描画を中止させ、検証済みの初稿を保存する（修正の推論はしない）', async () => {
    const reviewer = hangingReviewer();
    reviewerOverride = reviewer;
    await withReview(300, async () => {
      const revs = await revisions();
      const d = await getDraft(owner.ctx, siteId);
      const { run } = await requestAiRun(owner.ctx, siteId, {
        kind: 'draft',
        instruction: BRIEF,
        requestId: rid(),
        baseRevisionId: d.revision.id,
      });
      const t0 = Date.now();
      await runJobs('ai.run');
      expect(Date.now() - t0).toBeLessThan(10_000);
      const done = await getAiRun(owner.ctx, siteId, run.id);
      expect(done.status).toBe('succeeded');
      expect(done.resultRevisionId).toBeTruthy();
      expect(await revisions()).toBe(revs + 1);
      // 推論は初稿の分だけ（計画 1 回 + ページの数）。期限の後に修正の推論を始めない
      const after = (await getDraft(owner.ctx, siteId)).document;
      expect(requests.every((r) => r.schemaName !== 'site_edit')).toBe(true);
      expect(done.usage.calls).toBe(1 + after.pages.length);
      expect(done.usage.calls).toBe(requests.length);
      // 描画の部品は期限の合図を受けて後片付けをした
      expect(reviewer.signals[0]?.aborted).toBe(true);
      expect(reviewer.cleaned).toBe(1);
    });
  });

  it('描画の途中で利用者が中止したら、描画を中止させ、初稿を保存せず、使った推論を数える', async () => {
    const reviewer = hangingReviewer();
    reviewerOverride = reviewer;
    await withReview(60_000, async () => {
      const before = await getDraft(owner.ctx, siteId);
      const revs = await revisions();
      const { run } = await requestAiRun(owner.ctx, siteId, {
        kind: 'draft',
        instruction: BRIEF,
        requestId: rid(),
        baseRevisionId: before.revision.id,
      });
      const working = runJobs('ai.run');
      await reviewer.started;
      await cancelAiRun(owner.ctx, siteId, run.id);
      await working;
      const done = await getAiRun(owner.ctx, siteId, run.id);
      expect(done.status).toBe('cancelled');
      expect(done.resultRevisionId).toBeFalsy();
      expect(await revisions()).toBe(revs);
      const now = await getDraft(owner.ctx, siteId);
      expect(now.revision.id).toBe(before.revision.id);
      expect(reviewer.signals[0]?.aborted).toBe(true);
      expect(reviewer.cleaned).toBe(1);
      // 中止までに使った推論（初稿の分）は数える（ワーカーは中止で先に戻り、処理の後始末が使用量を足す）
      expect(requests.length).toBeGreaterThan(0);
      await expect
        .poll(async () => (await getAiRun(owner.ctx, siteId, run.id)).usage.calls, {
          timeout: 5_000,
        })
        .toBe(requests.length);
      expect((await getAiRun(owner.ctx, siteId, run.id)).status).toBe('cancelled');
      expect(await revisions()).toBe(revs);
    });
  });
});

describe('P1 の初稿：描画の確認と修正（AI_RENDER_REVIEW=on）', () => {
  it('描画できない環境（ブラウザ・公開用の実行部品がない）では、検証済みの初稿をそのまま保存し、確認の版を記録する', async () => {
    const saved = { review: process.env.AI_RENDER_REVIEW, dir: process.env.SITE_RUNTIME_DIR };
    process.env.AI_RENDER_REVIEW = 'on';
    process.env.SITE_RUNTIME_DIR = '/nonexistent/site-runtime';
    resetConfigForTests();
    try {
      const d = await getDraft(owner.ctx, siteId);
      const { run } = await requestAiRun(owner.ctx, siteId, {
        kind: 'draft',
        instruction:
          '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。',
        requestId: rid(),
        baseRevisionId: d.revision.id,
      });
      await runJobs('ai.run');
      const done = await getAiRun(owner.ctx, siteId, run.id);
      expect(done.status).toBe('succeeded');
      expect(done.resultRevisionId).toBeTruthy();
      expect(done.promptVersion).toBe(`${P1_PROMPT_VERSION}+${REVIEW_VERSION}`);
      // 修正の推論はしない（計画 1 回 + ページの数）
      const after = (await getDraft(owner.ctx, siteId)).document;
      expect(done.usage.calls).toBe(1 + after.pages.length);
    } finally {
      for (const [k, v] of [
        ['AI_RENDER_REVIEW', saved.review],
        ['SITE_RUNTIME_DIR', saved.dir],
      ] as const)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      resetConfigForTests();
    }
  });
});

/**
 * P1-A-004（F14）：開発用の課題 E04・E13 の手元の実モデルの誤り（直接保存の依頼）を、決まった応答で再現し、通常の
 * サービスの入口（依頼 → ジョブ → DB）で、頼まれた対象・項目だけが変わること、対象がはっきりしなければ確かめて版を
 * 作らないことを確かめる。部品を選んだ提案の流れ（提案 → 人が適用）も確かめる
 */
describe('P1-A-004：依頼の意図と違う対象を変えない（直接保存・部品の提案、決まった応答）', () => {
  const PROD = 'pg_prod000001';
  const PHERO = 'sec_phero00001';
  const CONTACT = 'pg_cont000001';
  const NEW_HEADING = 'R1 のある空間';

  async function edit(body: {
    instruction: string;
    mode?: 'apply' | 'propose';
    scope?: string[];
    allowedPaths?: string[];
    contentLocale?: 'ja' | 'ko';
  }) {
    const d = await getDraft(owner.ctx, siteId);
    const { run } = await requestAiRun(owner.ctx, siteId, {
      kind: 'edit',
      mode: body.mode ?? 'apply',
      instruction: body.instruction,
      ...(body.scope ? { scope: body.scope } : {}),
      ...(body.allowedPaths ? { allowedPaths: body.allowedPaths } : {}),
      contentLocale: body.contentLocale ?? 'ja',
      responseLocale: 'ja',
      requestId: rid(),
      baseRevisionId: d.revision.id,
    });
    await runJobs('ai.run');
    return getAiRun(owner.ctx, siteId, run.id);
  }
  /** 直しの依頼（「出力に次の問題…」）の文 */
  const repairOf = (req: CompletionRequest) =>
    req.messages.find((m) => m.role === 'user' && m.content.startsWith('出力に次の問題'))
      ?.content ?? '';
  const revisions = async () =>
    (
      await withOrg(db, owner.ctx.orgId, (tx) =>
        tx
          .select({ id: siteRevisions.id })
          .from(siteRevisions)
          .where(eq(siteRevisions.siteId, siteId)),
      )
    ).length;
  const publishedId = async () =>
    (
      await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.select({ id: sites.publishedPublicationId }).from(sites).where(eq(sites.id, siteId)),
      )
    )[0]!.id;
  const heading = (d: SiteDocument, sectionId: string) =>
    (
      d.pages.flatMap((p) => p.sections).find((s) => s.id === sectionId)!.props as {
        heading: string;
      }
    ).heading;
  /** 公開中の版・公開ページが変わっていない */
  async function expectLiveUnchanged(published: string | null, ko: string, ja: string) {
    expect(await publishedId()).toBe(published);
    resetServeCacheForTests();
    expect((await page('/ko/')).text).toBe(ko);
    expect((await page('/')).text).toBe(ja);
  }
  async function live() {
    return {
      published: await publishedId(),
      ko: (await page('/ko/')).text,
      ja: (await page('/')).text,
    };
  }

  /** E04 の手元の実モデルの誤り：ページの追加の依頼で、既存のページ（資料請求）に「施工事例」の部品を足した */
  const E04_WRONG = {
    status: 'ok',
    summary: '施工事例のページを追加しました',
    targets: [`page:${CONTACT}`],
    ops: [
      {
        op: 'add_section',
        pageId: CONTACT,
        section: {
          id: 'new:cases',
          type: 'text',
          props: { heading: '施工事例', body: '店舗やオフィスでの設置の例を紹介します。' },
        },
      },
    ],
  };
  const E04_RIGHT = (nav: SiteDocument['navigation']['items']) => ({
    status: 'ok',
    summary: '施工事例のページを追加しました',
    targets: ['pages', 'navigation'],
    ops: [
      {
        op: 'add_page',
        page: {
          id: 'new:cases',
          slug: 'cases',
          title: '施工事例',
          kind: 'case',
          sections: [
            {
              id: 'new:casetext',
              type: 'text',
              props: { heading: '施工事例', body: '店舗やオフィスでの設置の例を紹介します。' },
            },
          ],
        },
      },
      {
        op: 'set_navigation',
        items: [...nav, { id: 'new:navcases', label: '施工事例', pageId: 'new:cases' }],
      },
    ],
  });
  /** E13 の手元の実モデルの誤り：見出しの変更の依頼で、ページのタイトル（メニュー・タブの名前）を変えた */
  const E13_WRONG = {
    status: 'ok',
    summary: `見出しを「${NEW_HEADING}」に変更しました`,
    targets: [`page:${PROD}`],
    ops: [{ op: 'update_page', pageId: PROD, changes: { title: NEW_HEADING } }],
  };
  const E13_RIGHT = {
    status: 'ok',
    summary: `見出しを「${NEW_HEADING}」に変更しました`,
    targets: [`section:${PHERO}`],
    ops: [
      {
        op: 'update_section',
        pageId: PROD,
        sectionId: PHERO,
        changes: { props: { heading: NEW_HEADING } },
      },
    ],
  };

  it('E04（直接保存）：ページの追加を既存のページへの部品の追加にしたら直させ、新しいページとメニューの末尾の項目だけを足す', async () => {
    const before = (await getDraft(owner.ctx, siteId)).document;
    const was = await live();
    const revs = await revisions();
    scripted = [E04_WRONG, E04_RIGHT(before.navigation.items)];
    const run = await edit({ instruction: '施工事例のページを追加して' });
    expect(run.status).toBe('succeeded');
    // 範囲を選ばないページの追加は、対象の特定の推論をしない（pages を対象に、修正 1 回 + 直し 1 回）
    expect(requests.map((r) => r.schemaName)).toEqual(['site_edit', 'site_edit']);
    const repair = repairOf(requests[1]!);
    expect(repair).toMatch(/add_page/);
    expect(repair).toMatch(new RegExp(`既存のページ（${CONTACT}）は変えない`));
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(await revisions()).toBe(revs + 1);
    // 既存のページ（部品・3D・タイトル）は同じで、末尾に施工事例のページが 1 つ増えた
    expect(after.pages.slice(0, before.pages.length)).toEqual(before.pages);
    expect(after.pages).toHaveLength(before.pages.length + 1);
    const added = after.pages.at(-1)!;
    expect(added.title).toBe('施工事例');
    expect(added.id).toMatch(/^pg_/);
    // メニューは既存の項目（名前・リンク先・並び）を変えずに、新しいページの項目だけを末尾に足した
    expect(after.navigation.items.slice(0, -1)).toEqual(before.navigation.items);
    expect(after.navigation.items.at(-1)).toMatchObject({ label: '施工事例', pageId: added.id });
    // ほかの言語（韓国語の訳）・テーマ・サイトの情報は変わらない
    expect(after.translations).toEqual(before.translations);
    expect(after.theme).toEqual(before.theme);
    expect(after.meta).toEqual(before.meta);
    await expectLiveUnchanged(was.published, was.ko, was.ja);
  });

  it('E04（直接保存）：直させても既存のページに足し続けるなら、保存せずに失敗にする（版を作らない）', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const was = await live();
    const revs = await revisions();
    scripted = [E04_WRONG, E04_WRONG];
    const run = await edit({ instruction: '施工事例のページを追加して' });
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('ai_out_of_scope');
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect(JSON.stringify(row!.error)).toMatch(/新しいページの追加/);
    expect(run.resultRevisionId).toBeFalsy();
    expect(await revisions()).toBe(revs);
    const now = await getDraft(owner.ctx, siteId);
    expect(now.revision.id).toBe(before.revision.id);
    expect(now.document).toEqual(before.document);
    await expectLiveUnchanged(was.published, was.ko, was.ja);
  });

  it('E13（直接保存・ページを選ぶ）：見出しの依頼でページのタイトルを変えたら直させ、先頭の部品の見出しだけを変える', async () => {
    const before = (await getDraft(owner.ctx, siteId)).document;
    const was = await live();
    const revs = await revisions();
    scripted = [E13_WRONG, E13_RIGHT];
    const run = await edit({
      instruction: `見出しを「${NEW_HEADING}」に変えて`,
      scope: [`page:${PROD}`],
    });
    expect(run.status).toBe('succeeded');
    expect(requests.map((r) => r.schemaName)).toEqual(['site_edit', 'site_edit']);
    expect(repairOf(requests[1]!)).toMatch(
      new RegExp(`section:${PHERO} の props.heading「リングライト R1」`),
    );
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(await revisions()).toBe(revs + 1);
    expect(heading(after, PHERO)).toBe(NEW_HEADING);
    // ページのタイトル・メニューの名前は変わらない
    const prod = after.pages.find((p) => p.id === PROD)!;
    expect(prod.title).toBe('リングライト R1');
    expect(after.navigation).toEqual(before.navigation);
    // 変わったのはその見出しだけ（ほかの部品・ページ・訳（韓国語の訳は前の値のまま）・3D は同じ）
    const strip = (d: SiteDocument) => {
      const c = structuredClone(d);
      (
        c.pages.find((p) => p.id === PROD)!.sections.find((s) => s.id === PHERO)!.props as {
          heading?: string;
        }
      ).heading = '';
      return c;
    };
    expect(strip(after)).toEqual(strip(before));
    expect(after.translations).toEqual(before.translations);
    await expectLiveUnchanged(was.published, was.ko, was.ja);
  });

  it('E13（部品を選んだ提案）：選んだ部品の見出しだけを提案し、人が適用するまで下書きも版も変えない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const was = await live();
    const revs = await revisions();
    scripted = [E13_WRONG, E13_RIGHT];
    const run = await edit({
      instruction: `見出しを「${NEW_HEADING}」に変えて`,
      mode: 'propose',
      scope: [`section:${PHERO}`],
      allowedPaths: ['props.heading'],
    });
    expect(run.status).toBe('succeeded');
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect(row!.proposal!.ops).toEqual(E13_RIGHT.ops);
    expect(await revisions()).toBe(revs);
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);

    await applyProposal(owner.ctx, siteId, run.id);
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(await revisions()).toBe(revs + 1);
    expect(heading(after, PHERO)).toBe(NEW_HEADING);
    expect(after.pages.find((p) => p.id === PROD)!.title).toBe('リングライト R1');
    expect(after.navigation).toEqual(before.document.navigation);
    expect(after.translations).toEqual(before.document.translations);
    await expectLiveUnchanged(was.published, was.ko, was.ja);
  });

  it('部品を選んだ提案でページの追加を頼まれたら、推論せずに確かめ、提案も版も作らない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const revs = await revisions();
    scripted = [];
    const run = await edit({
      instruction: '施工事例のページを追加して',
      mode: 'propose',
      scope: [`section:${PHERO}`],
      allowedPaths: ['props.heading'],
    });
    expect(run.status).toBe('needs_input');
    expect(run.questions).toHaveLength(1);
    expect(run.questions![0]).toMatch(/新しいページとして追加しますか/);
    expect(requests).toHaveLength(0);
    expect(run.usage.calls).toBe(0);
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
    );
    expect(row!.proposal).toBeNull();
    expect(await revisions()).toBe(revs);
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
  });

  it('範囲を選ばない見出しの依頼で、対象の候補が複数なら、候補を挙げて確かめ、版を作らない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const revs = await revisions();
    scripted = [{ status: 'ok', targets: [`page:${HOME}`, `page:${PROD}`] }];
    const run = await edit({ instruction: '見出しを「新しい光」に変えて' });
    expect(run.status).toBe('needs_input');
    expect(run.questions![0]).toMatch(/どの見出しを変えますか/);
    expect(run.questions![0]).toMatch(/「トップ」の「空間を照らす、静かな光」/);
    // 対象の特定の 1 回だけで、修正の推論はしない
    expect(requests.map((r) => r.schemaName)).toEqual(['site_locate']);
    expect(run.usage.calls).toBe(1);
    expect(await revisions()).toBe(revs);
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
  });

  it('対象を決められない依頼でモデルが確かめたら、その質問を返し、版を作らない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const revs = await revisions();
    scripted = [{ status: 'needs_input', questions: ['どのページの、何を変えますか？'] }];
    const run = await edit({ instruction: 'いい感じにして' });
    expect(run.status).toBe('needs_input');
    expect(run.questions).toEqual(['どのページの、何を変えますか？']);
    expect(await revisions()).toBe(revs);
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
  });

  /**
   * E05 の手元の実モデルの誤り（再評価で見つけた）：「スマホではトップの特長を一番上に」で、対象を種類なしの id で返し
   * （F19 で補う）、メインビジュアルのスマホの並びを変えた
   */
  const HOME = 'pg_home000001';
  const HERO = 'sec_hero000001';
  const FEAT = 'sec_feat000001';
  const layoutOp = (sectionId: string) => ({
    status: 'ok',
    summary: 'スマホではトップの特長を一番上に表示するように変更しました',
    targets: [sectionId],
    ops: [
      {
        op: 'set_section_layout',
        pageId: HOME,
        sectionId,
        device: 'mobile',
        layout: { order: -1 },
      },
    ],
  });

  it('E05（直接保存・範囲を選ばない）：「特長」の依頼でメインビジュアルの並びを変えたら直させ、特長のスマホの並びだけを変える', async () => {
    const before = (await getDraft(owner.ctx, siteId)).document;
    const was = await live();
    const revs = await revisions();
    scripted = [
      { status: 'ok', targets: [`section:${HERO}`, `page:${HOME}`] },
      layoutOp(HERO),
      layoutOp(FEAT),
    ];
    const run = await edit({ instruction: 'スマホではトップの特長を一番上に表示して' });
    expect(run.status).toBe('succeeded');
    expect(requests.map((r) => r.schemaName)).toEqual(['site_locate', 'site_edit', 'site_edit']);
    const repair = repairOf(requests[2]!);
    expect(repair).toMatch(/「特長」（features）の部品/);
    expect(repair).toMatch(new RegExp(`section:${HERO}（hero）`));
    expect(repair).toMatch(new RegExp(`section:${FEAT}（トップ）`));
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(await revisions()).toBe(revs + 1);
    const home = after.pages.find((p) => p.id === HOME)!;
    const feat = home.sections.find((s) => s.id === FEAT)!;
    expect(feat.layout?.mobile?.order).toBe(-1);
    // 変わったのは特長のスマホの並びだけ（メインビジュアル・ほかの部品・ページ・メニュー・訳・3D は同じ）
    const strip = (d: SiteDocument) => {
      const c = structuredClone(d);
      const f = c.pages.find((p) => p.id === HOME)!.sections.find((x) => x.id === FEAT)!;
      delete f.layout;
      return c;
    };
    expect(strip(after)).toEqual(strip(before));
    expect(home.sections.find((s) => s.id === HERO)).toEqual(
      before.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === HERO),
    );
    expect(after.navigation).toEqual(before.navigation);
    expect(after.translations).toEqual(before.translations);
    await expectLiveUnchanged(was.published, was.ko, was.ja);
  });

  it('E05：直させてもメインビジュアルを変え続けるなら保存しない。部品を選んだときは、選択と文が合えば選択どおり、食い違えば確かめる', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const revs = await revisions();
    scripted = [{ status: 'ok', targets: [`page:${HOME}`] }, layoutOp(HERO), layoutOp(HERO)];
    const failed = await edit({ instruction: 'スマホではトップの特長を一番上に表示して' });
    expect(failed.status).toBe('failed');
    expect(failed.error?.code).toBe('ai_out_of_scope');
    expect(await revisions()).toBe(revs);
    expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);

    // 利用者がメインビジュアルを選び、依頼の文は「特長」：どちらを変えるか決まらないので、推論せずに確かめる
    // （P1-A-004 の 7 回目・追加の監査 D。以前は選択で文を黙って上書きしていた）
    requests.length = 0;
    scripted = [layoutOp(HERO)];
    const mismatch = await edit({
      instruction: 'スマホではトップの特長を一番上に表示して',
      scope: [`section:${HERO}`],
    });
    expect(mismatch.status).toBe('needs_input');
    expect(mismatch.questions![0]).toMatch(/特長/);
    expect(requests).toHaveLength(0);
    expect(await revisions()).toBe(revs);

    // 選択と文が合う（特長を選んで「特長を一番上に」）ときは、選択どおりに変える
    requests.length = 0;
    scripted = [layoutOp(FEAT)];
    const chosen = await edit({
      instruction: 'スマホではトップの特長を一番上に表示して',
      scope: [`section:${FEAT}`],
    });
    expect(chosen.status).toBe('succeeded');
    expect(requests.map((r) => r.schemaName)).toEqual(['site_edit']);
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(
      after.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === FEAT)!.layout?.mobile
        ?.order,
    ).toBe(-1);
    expect(await revisions()).toBe(revs + 1);
  });

  it('E12（直接保存）：何も変わらない出力は一度直させ、それでも変わらなければ「変更なし」として版を作らない（F20）', async () => {
    const before = await getDraft(owner.ctx, siteId);
    const was = await live();
    const revs = await revisions();
    const heroHeading = heading(before.document, HERO);
    const rewrite = {
      status: 'ok',
      summary: 'すべての対象を修正しました',
      targets: [HERO],
      ops: [
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: HERO,
          changes: { props: { heading: heroHeading } },
        },
      ],
    };
    scripted = [{ status: 'ok', targets: [`page:${HOME}`] }, rewrite, rewrite];
    const run = await edit({ instruction: 'いい感じにして' });
    expect(requests.map((r) => r.schemaName)).toEqual(['site_locate', 'site_edit', 'site_edit']);
    expect(repairOf(requests[2]!)).toMatch(/何も変わりません/);
    expect(run.status).toBe('succeeded');
    expect(run.summary).toBe('変更なし');
    expect(run.notes).toContain('変更はありませんでした');
    expect(run.resultRevisionId).toBeNull();
    expect(await revisions()).toBe(revs);
    const now = await getDraft(owner.ctx, siteId);
    expect(now.revision.id).toBe(before.revision.id);
    expect(now.document).toEqual(before.document);
    await expectLiveUnchanged(was.published, was.ko, was.ja);

    // 直しで質問を返せば、その質問を返す（版を作らない）
    requests.length = 0;
    scripted = [
      { status: 'ok', targets: [`page:${HOME}`] },
      rewrite,
      { status: 'needs_input', questions: ['どこを、どう変えますか？'] },
    ];
    const asked = await edit({ instruction: 'いい感じにして' });
    expect(asked.status).toBe('needs_input');
    expect(asked.questions).toEqual(['どこを、どう変えますか？']);
    expect(await revisions()).toBe(revs);
  });
  describe('P1-A-004（2 回目）：ページを選んだ見出しだけの依頼は、決まった見出しの文言だけを変える（変えてよい項目の指定なし）', () => {
    const NEW = 'やわらかな光の店';
    const CONTACT_ACTION = { type: 'page', pageId: CONTACT };
    const out = (sectionId: string, props: Record<string, unknown>) => ({
      status: 'ok',
      summary: `見出しを「${NEW}」に変更しました`,
      targets: [`section:${sectionId}`],
      ops: [{ op: 'update_section', pageId: HOME, sectionId, changes: { props } }],
    });
    const RIGHT = out(HERO, { heading: NEW });
    /** 誤り：見出しではなく小見出しだけを変えた */
    const SUB_ONLY = out(HERO, { subheading: NEW });
    /** 誤り：同じページのほかの部品（特長）の見出しを変えた */
    const OTHER_SECTION = out('sec_feat000001', { heading: NEW });
    /** 誤り：見出しと一緒にボタン（CTA）の文言も変えた */
    const WITH_CTA = out(HERO, {
      heading: NEW,
      primaryCta: { label: 'カタログを見る', action: CONTACT_ACTION },
    });
    const ask = () => edit({ instruction: `見出しを「${NEW}」に変えて`, scope: [`page:${HOME}`] });
    /** 変わったのがトップのメインビジュアルの見出し（原文）だけ */
    function expectOnlyHeroHeading(before: SiteDocument, after: SiteDocument) {
      expect(heading(after, HERO)).toBe(NEW);
      const strip = (d: SiteDocument) => {
        const c = structuredClone(d);
        (
          c.pages.find((p) => p.id === HOME)!.sections.find((x) => x.id === HERO)!.props as {
            heading?: string;
          }
        ).heading = '';
        return c;
      };
      expect(strip(after)).toEqual(strip(before));
      // メニュー・ページのタイトル・ほかの言語（韓国語の訳）は変わらない
      expect(after.navigation).toEqual(before.navigation);
      expect(after.pages.map((p) => p.title)).toEqual(before.pages.map((p) => p.title));
      expect(after.translations).toEqual(before.translations);
    }

    it('正しい見出しだけの出力は、推論 1 回で版を 1 つ作り、その見出しだけを変える', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const was = await live();
      const revs = await revisions();
      scripted = [RIGHT];
      const run = await ask();
      expect(run.status).toBe('succeeded');
      expect(requests.map((r) => r.schemaName)).toEqual(['site_edit']);
      // 文脈と使える操作は決まった見出しだけ（同じページのほかの部品の文章を送らない）
      const sent = requests[0]!.messages.map((m) => m.content).join('\n');
      expect(sent).toContain(HERO);
      expect(sent).toContain('props.heading');
      expect(sent).not.toContain('調光');
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeroHeading(before, (await getDraft(owner.ctx, siteId)).document);
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });

    it.each([
      ['小見出しだけを変えた', SUB_ONLY, `section:${HERO}.props.subheading`],
      ['ほかの部品の見出しを変えた', OTHER_SECTION, 'update_section（sec_feat000001）'],
      ['見出しと一緒にボタンの文言を変えた', WITH_CTA, `section:${HERO}.props.primaryCta.label`],
    ])('%s出力は直させ、直しの後の正しい出力で版を 1 つだけ作る', async (_name, wrong, shown) => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const was = await live();
      const revs = await revisions();
      scripted = [wrong, RIGHT];
      const run = await ask();
      expect(run.status).toBe('succeeded');
      expect(requests.map((r) => r.schemaName)).toEqual(['site_edit', 'site_edit']);
      const repair = repairOf(requests[1]!);
      expect(repair).toContain(shown);
      expect(repair).toMatch(
        new RegExp(
          `section:${HERO}\\.props\\.heading（今は「${ORIGINAL_HEADING}」）だけ|update_section`,
        ),
      );
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeroHeading(before, (await getDraft(owner.ctx, siteId)).document);
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });

    it.each([
      ['小見出しだけを変えた', SUB_ONLY],
      ['ほかの部品の見出しを変えた', OTHER_SECTION],
      ['見出しと一緒にボタンの文言を変えた', WITH_CTA],
    ])('直させても%sままなら、保存せずに失敗にする（版を作らない）', async (_name, wrong) => {
      const before = await getDraft(owner.ctx, siteId);
      const was = await live();
      const revs = await revisions();
      scripted = [wrong, wrong];
      const run = await ask();
      expect(run.status).toBe('failed');
      expect(run.error?.code).toBe('ai_out_of_scope');
      expect(run.error?.retryable).toBe(false);
      expect(requests).toHaveLength(2);
      expect(run.resultRevisionId).toBeFalsy();
      expect(await revisions()).toBe(revs);
      const now = await getDraft(owner.ctx, siteId);
      expect(now.revision.id).toBe(before.revision.id);
      expect(now.document).toEqual(before.document);
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });

    it('見出しとボタンの文言を名指しした依頼は、両方を変えてよい（行き先は変えない）', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const revs = await revisions();
      scripted = [WITH_CTA];
      const run = await edit({
        instruction: `見出しを「${NEW}」に、ボタンの文言を「カタログを見る」に変えて`,
        scope: [`page:${HOME}`],
      });
      expect(run.status).toBe('succeeded');
      expect(requests).toHaveLength(1);
      expect(await revisions()).toBe(revs + 1);
      const after = (await getDraft(owner.ctx, siteId)).document;
      const hero = after.pages[0]!.sections.find((x) => x.id === HERO)!.props as {
        heading: string;
        primaryCta: { label: string; action: unknown };
      };
      expect(hero.heading).toBe(NEW);
      expect(hero.primaryCta).toEqual({ label: 'カタログを見る', action: CONTACT_ACTION });
      expect(after.navigation).toEqual(before.navigation);
      expect(after.translations).toEqual(before.translations);
    });

    it('ページを 2 つ選んだ見出しだけの依頼は、推論せずに候補を挙げて確かめ、版を作らない', async () => {
      const before = await getDraft(owner.ctx, siteId);
      const revs = await revisions();
      scripted = [];
      const run = await edit({
        instruction: `見出しを「${NEW}」に変えて`,
        scope: [`page:${HOME}`, `page:${PROD}`],
      });
      expect(run.status).toBe('needs_input');
      expect(run.questions![0]).toMatch(/どの見出しを変えますか/);
      expect(run.questions![0]).toContain(`「トップ」の「${ORIGINAL_HEADING}」`);
      expect(run.questions![0]).toContain('「リングライト R1」の「リングライト R1」');
      expect(requests).toHaveLength(0);
      expect(await revisions()).toBe(revs);
      expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
    });

    it('部品を選んだ提案（変えてよい項目 props.heading）は従来どおり：ボタンも変えた出力は直させ、見出しだけを提案する', async () => {
      const before = await getDraft(owner.ctx, siteId);
      const was = await live();
      const revs = await revisions();
      scripted = [WITH_CTA, RIGHT];
      const run = await edit({
        instruction: `見出しを「${NEW}」に変えて`,
        mode: 'propose',
        scope: [`section:${HERO}`],
        allowedPaths: ['props.heading'],
      });
      expect(run.status).toBe('succeeded');
      // 4 回目から：変えてよい項目の指定は編集の契約との重なりになり、契約の検査が先に直させる（P0 の検査も後で働く）
      const repair = repairOf(requests[1]!);
      expect(repair).toMatch(
        /変えてよいのは section:sec_hero000001\.props\.heading（今は「[^」]+」）だけ/,
      );
      expect(repair).toContain(`section:${HERO}.props.primaryCta.label`);
      const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
      );
      expect(row!.proposal!.ops).toEqual(RIGHT.ops);
      expect(await revisions()).toBe(revs);
      expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
      await applyProposal(owner.ctx, siteId, run.id);
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeroHeading(before.document, (await getDraft(owner.ctx, siteId)).document);
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });

    it('韓国語版の見出しだけの依頼（ページを選ぶ・直接保存）：ボタンの訳も変えた出力は直させ、韓国語の見出しの訳だけを変える', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const was = await live();
      const revs = await revisions();
      const KO = '부드러운 빛의 매장';
      const koOut = (props: Record<string, unknown>) => ({
        status: 'ok',
        summary: '韓国語の見出しを変更しました',
        targets: [`section:${HERO}`],
        ops: [{ op: 'update_section', pageId: HOME, sectionId: HERO, changes: { props } }],
      });
      scripted = [
        koOut({ heading: KO, primaryCta: { label: '카탈로그 보기', action: CONTACT_ACTION } }),
        koOut({ heading: KO }),
      ];
      const run = await edit({
        instruction: `韓国語版の見出しを「${KO}」に変えて`,
        scope: [`page:${HOME}`],
        contentLocale: 'ko',
      });
      expect(run.status).toBe('succeeded');
      expect(repairOf(requests[1]!)).toContain(`section:${HERO}.props.primaryCta.label`);
      expect(await revisions()).toBe(revs + 1);
      const after = (await getDraft(owner.ctx, siteId)).document;
      expect(after.translations!.ko![HEADING_KEY]!.v).toBe(KO);
      // 韓国語の見出しの訳のほかは、日本語の原文・ボタンの訳・メニューを含めて同じ
      const strip = (d: SiteDocument) => {
        const c = structuredClone(d);
        delete c.translations!.ko![HEADING_KEY];
        return c;
      };
      expect(strip(after)).toEqual(strip(before));
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });
  });

  /**
   * P1-A-004（3 回目）：監査で示された文（かっこのない新しい文言・「ボタンは変更しないで」・「leave the CTA
   * unchanged」）と、ここで作った日本語・英語・韓国語の言い換えで、ページを選んだ直接保存（変えてよい項目の指定なし）が
   * 見出しだけを変えること。変えない指示・新しい文言の中の言葉で範囲を広げず、本当に複数の項目を頼んだ依頼は両方を
   * 変え、食い違う依頼は推論せずに確かめる。通常の入口（依頼 → ジョブ → DB）と決まった応答で確かめる
   */
  describe('P1-A-004（3 回目）：変えない指示・新しい文言の中の言葉で範囲を広げない（ページを選んだ直接保存）', () => {
    const CONTACT_ACTION = { type: 'page', pageId: CONTACT };
    const ORIGINAL_CTA = { label: '資料を請求', action: CONTACT_ACTION };
    const ORIGINAL_SUB = '店舗・オフィス向けのLED照明をつくっています。';
    const out = (props: Record<string, unknown>, sectionId = HERO) => ({
      status: 'ok',
      summary: '見出しを変更しました',
      targets: [`section:${sectionId}`],
      ops: [{ op: 'update_section', pageId: HOME, sectionId, changes: { props } }],
    });
    type Case = [name: string, instruction: string, value: string, locale: 'ja' | 'ko'];
    const HEADING_ONLY: Case[] = [
      [
        '監査 1（英語・かっこのない新しい文言）',
        'Change the heading to New Light',
        'New Light',
        'ja',
      ],
      [
        '監査 2（日本語・ボタンは変更しない）',
        '見出しを「新しい光」に変えて。ボタンは変更しないで。',
        '新しい光',
        'ja',
      ],
      [
        '監査 3（英語・CTA はそのまま）',
        'Change the heading to "New Light" and leave the CTA unchanged.',
        'New Light',
        'ja',
      ],
      [
        '日本語の言い換え（かっこなし・小見出しとボタンはそのまま）',
        '見出しを新しい光に変えて、小見出しとボタンはそのままにして',
        '新しい光',
        'ja',
      ],
      [
        '韓国語版（かっこなし・버튼은 그대로）',
        '제목을 새로운 빛으로 바꾸고 버튼은 그대로 두세요',
        '새로운 빛',
        'ko',
      ],
    ];
    const ask = (instruction: string, contentLocale: 'ja' | 'ko', extra = {}) =>
      edit({ instruction, scope: [`page:${HOME}`], contentLocale, ...extra });
    const hero = (d: SiteDocument) =>
      d.pages.find((p) => p.id === HOME)!.sections.find((x) => x.id === HERO)!.props as {
        heading: string;
        subheading?: string;
        primaryCta?: { label: string; action: unknown };
      };
    const ko = (d: SiteDocument, key: string) => d.translations!.ko![key]!.v;
    /** 変わったのが、メインビジュアルの見出し（原文、または韓国語の訳）だけ */
    function expectOnlyHeading(
      before: SiteDocument,
      after: SiteDocument,
      value: string,
      locale: 'ja' | 'ko',
    ) {
      const expected = structuredClone(before);
      if (locale === 'ja') hero(expected).heading = value;
      const strip = (d: SiteDocument) => {
        const c = structuredClone(d);
        if (locale === 'ko') delete c.translations!.ko![HEADING_KEY];
        return c;
      };
      if (locale === 'ko') {
        expect(ko(after, HEADING_KEY)).toBe(value);
        expect(hero(after).heading).toBe(ORIGINAL_HEADING);
      } else expect(hero(after).heading).toBe(value);
      expect(strip(after)).toEqual(strip(expected));
      // ボタン（文言・リンク先）・小見出し・ほかの部品・メニュー・ページのタイトル・ほかの言語は変わらない
      expect(hero(after).primaryCta).toEqual(ORIGINAL_CTA);
      expect(hero(after).subheading).toBe(ORIGINAL_SUB);
      expect(after.navigation).toEqual(before.navigation);
      expect(after.pages.map((p) => p.title)).toEqual(before.pages.map((p) => p.title));
      expect(ko(after, `section:${HERO}.props.primaryCta.label`)).toBe(
        ko(before, `section:${HERO}.props.primaryCta.label`),
      );
    }

    it.each(HEADING_ONLY)(
      '%s：見出しとボタンを変えた出力は直させ、見出しだけの出力で版を 1 つ作る',
      async (_name, instruction, value, locale) => {
        const before = (await getDraft(owner.ctx, siteId)).document;
        const was = await live();
        const revs = await revisions();
        scripted = [
          out({ heading: value, primaryCta: { label: 'Shop now', action: CONTACT_ACTION } }),
          out({ heading: value }),
        ];
        const run = await ask(instruction, locale);
        expect(run.status).toBe('succeeded');
        expect(requests.map((r) => r.schemaName)).toEqual(['site_edit', 'site_edit']);
        // 文脈・使える操作は決まった見出しだけ（ほかの部品の文章を送らない）
        const sent = requests[0]!.messages.map((m) => m.content).join('\n');
        expect(sent).toMatch(/### 変更してよい項目\nprops\.heading\n/);
        expect(sent).not.toContain('調光');
        const repair = repairOf(requests[1]!);
        expect(repair).toContain(`section:${HERO}.props.primaryCta.label`);
        expect(repair).toMatch(/依頼は見出しだけの変更です/);
        expect(await revisions()).toBe(revs + 1);
        expectOnlyHeading(before, (await getDraft(owner.ctx, siteId)).document, value, locale);
        await expectLiveUnchanged(was.published, was.ko, was.ja);
      },
    );

    it.each(HEADING_ONLY)(
      '%s：直させても見出しとボタンを変えたままなら、保存せずに失敗にする（版を作らない）',
      async (_name, instruction, value, locale) => {
        const before = await getDraft(owner.ctx, siteId);
        const was = await live();
        const revs = await revisions();
        const wrong = out({
          heading: value,
          primaryCta: { label: 'Shop now', action: CONTACT_ACTION },
        });
        scripted = [wrong, wrong];
        const run = await ask(instruction, locale);
        expect(run.status).toBe('failed');
        expect(run.error?.code).toBe('ai_out_of_scope');
        expect(requests).toHaveLength(2);
        expect(run.resultRevisionId).toBeFalsy();
        expect(await revisions()).toBe(revs);
        const now = await getDraft(owner.ctx, siteId);
        expect(now.revision.id).toBe(before.revision.id);
        expect(now.document).toEqual(before.document);
        await expectLiveUnchanged(was.published, was.ko, was.ja);
      },
    );

    it('変えないように頼まれた項目をプロンプトに示し、正しい出力は推論 1 回で版を 1 つ作る', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const revs = await revisions();
      scripted = [out({ heading: '新しい光' })];
      const run = await ask('見出しを「新しい光」に変えて。ボタンは変更しないで。', 'ja');
      expect(run.status).toBe('succeeded');
      expect(requests).toHaveLength(1);
      const sent = requests[0]!.messages.map((m) => m.content).join('\n');
      expect(sent).toMatch(
        /### 変えないように頼まれた項目\nボタンの文言、ボタンのリンク先（今の値のまま残す）/,
      );
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeading(before, (await getDraft(owner.ctx, siteId)).document, '新しい光', 'ja');
    });

    it('見出しと小見出しを変えた出力も直させる（直しの後の見出しだけの出力で版を 1 つ）', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const revs = await revisions();
      scripted = [
        out({ heading: 'New Light', subheading: 'Light for calm rooms' }),
        out({ heading: 'New Light' }),
      ];
      const run = await ask('Change the heading to New Light', 'ja');
      expect(run.status).toBe('succeeded');
      expect(repairOf(requests[1]!)).toContain(`section:${HERO}.props.subheading`);
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeading(before, (await getDraft(owner.ctx, siteId)).document, 'New Light', 'ja');
    });

    it.each([
      [
        '日本語',
        '見出しを新しい光に、ボタンの文言をカタログを見るに変えて',
        '新しい光',
        'カタログを見る',
        'ja',
      ],
      [
        '英語',
        'Change the heading to New Light and the button to Shop now',
        'New Light',
        'Shop now',
        'ja',
      ],
      [
        '韓国語版',
        '제목은 새로운 빛으로, 버튼은 카탈로그 보기로 바꿔 주세요',
        '새로운 빛',
        '카탈로그 보기',
        'ko',
      ],
    ] as const)(
      '本当に複数の項目の依頼（%s）：見出しとボタンの文言を変え、リンク先・小見出しは変えない',
      async (_name, instruction, h, label, locale) => {
        const before = (await getDraft(owner.ctx, siteId)).document;
        const was = await live();
        const revs = await revisions();
        scripted = [out({ heading: h, primaryCta: { label, action: CONTACT_ACTION } })];
        const run = await ask(instruction, locale);
        expect(run.status).toBe('succeeded');
        expect(requests).toHaveLength(1);
        const sent = requests[0]!.messages.map((m) => m.content).join('\n');
        expect(sent).toMatch(/### 変更してよい項目\nprops\.heading, props\.primaryCta\.label\n/);
        expect(await revisions()).toBe(revs + 1);
        const after = (await getDraft(owner.ctx, siteId)).document;
        const LABEL_KEY = `section:${HERO}.props.primaryCta.label`;
        if (locale === 'ko') {
          expect(ko(after, HEADING_KEY)).toBe(h);
          expect(ko(after, LABEL_KEY)).toBe(label);
          expect(hero(after)).toEqual(hero(before));
        } else {
          expect(hero(after).heading).toBe(h);
          expect(hero(after).primaryCta).toEqual({ label, action: CONTACT_ACTION });
          expect(after.translations).toEqual(before.translations);
        }
        expect(hero(after).subheading).toBe(ORIGINAL_SUB);
        expect(after.navigation).toEqual(before.navigation);
        // ほかの部品・ページは同じ
        const others = (d: SiteDocument) =>
          d.pages.map((p) => ({ ...p, sections: p.sections.filter((x) => x.id !== HERO) }));
        expect(others(after)).toEqual(others(before));
        await expectLiveUnchanged(was.published, was.ko, was.ja);
      },
    );

    it('本当に複数の項目の依頼でも、頼まれていないリンク先の変更は直させ、直らなければ保存しない', async () => {
      const before = await getDraft(owner.ctx, siteId);
      const revs = await revisions();
      const moved = out({
        heading: 'New Light',
        primaryCta: { label: 'Shop now', action: { type: 'page', pageId: PROD } },
      });
      scripted = [moved, moved];
      const run = await ask('Change the heading to New Light and the button to Shop now', 'ja');
      expect(run.status).toBe('failed');
      expect(run.error?.code).toBe('ai_out_of_scope');
      expect(repairOf(requests[1]!)).toContain(`section:${HERO}.props.primaryCta.action.pageId`);
      expect(await revisions()).toBe(revs);
      expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
    });

    it.each([
      [
        '日本語',
        'ボタンの文言を「カタログを見る」に変えて。ボタンは変えないで',
        'ja',
        /ボタンの文言（今は「資料を請求」）を「変える」指示と「変えない」指示の両方/,
      ],
      [
        '英語',
        'Change the button text to Shop now but keep the button',
        'en',
        /both asks to change and to keep the button label \(now "資料を請求"\)/,
      ],
      [
        '韓国語',
        '버튼 문구를 바꾸되 버튼은 그대로 두세요',
        'ko',
        /버튼 문구\(현재 "資料を請求"\)를 바꾸라는 지시와 바꾸지 말라는 지시/,
      ],
    ] as const)(
      '「変える」と「変えない」が食い違う依頼（%s）：推論せずに今の値を示して確かめ、版を作らない',
      async (_name, instruction, responseLocale, question) => {
        const before = await getDraft(owner.ctx, siteId);
        const revs = await revisions();
        scripted = [];
        const d = await getDraft(owner.ctx, siteId);
        const { run } = await requestAiRun(owner.ctx, siteId, {
          kind: 'edit',
          mode: 'apply',
          instruction,
          scope: [`page:${HOME}`],
          contentLocale: 'ja',
          responseLocale,
          requestId: rid(),
          baseRevisionId: d.revision.id,
        });
        await runJobs('ai.run');
        const got = await getAiRun(owner.ctx, siteId, run.id);
        expect(got.status).toBe('needs_input');
        expect(got.questions![0]).toMatch(question);
        expect(requests).toHaveLength(0);
        expect(await revisions()).toBe(revs);
        expect((await getDraft(owner.ctx, siteId)).document).toEqual(before.document);
      },
    );

    it('対象の見出しがはっきりしない（ページを 2 つ選んだ）依頼は、変えない指示があっても推論せずに候補を挙げて確かめる', async () => {
      const revs = await revisions();
      scripted = [];
      const run = await edit({
        instruction: '見出しを新しい光に変えて。ボタンはそのままで',
        scope: [`page:${HOME}`, `page:${PROD}`],
      });
      expect(run.status).toBe('needs_input');
      expect(run.questions![0]).toMatch(/どの見出しを変えますか/);
      expect(run.questions![0]).toContain(`「トップ」の「${ORIGINAL_HEADING}」`);
      expect(requests).toHaveLength(0);
      expect(await revisions()).toBe(revs);
    });

    it('部品を選んだ提案（変えてよい項目の指定なし）：範囲は選んだ部品の見出しだけで、ボタンも変えた出力は直させて提案する', async () => {
      const before = await getDraft(owner.ctx, siteId);
      const was = await live();
      const revs = await revisions();
      scripted = [
        out({ heading: 'New Light', primaryCta: { label: 'Shop now', action: CONTACT_ACTION } }),
        out({ heading: 'New Light' }),
      ];
      const run = await edit({
        instruction: 'Change the heading to "New Light" and leave the CTA unchanged.',
        mode: 'propose',
        scope: [`section:${HERO}`],
      });
      expect(run.status).toBe('succeeded');
      expect(repairOf(requests[1]!)).toContain(`section:${HERO}.props.primaryCta.label`);
      const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
        tx.select().from(aiRuns).where(eq(aiRuns.id, run.id)),
      );
      expect(row!.proposal!.ops).toEqual(out({ heading: 'New Light' }).ops);
      // 提案だけでは版を作らない（人が適用して 1 つ）
      expect(await revisions()).toBe(revs);
      await applyProposal(owner.ctx, siteId, run.id);
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeading(
        before.document,
        (await getDraft(owner.ctx, siteId)).document,
        'New Light',
        'ja',
      );
      await expectLiveUnchanged(was.published, was.ko, was.ja);
    });

    // 4 回目で変えた期待：3 回目は範囲が決まらないまま推論して、変えない項目だけを確かめた。4 回目は、範囲にない項目
    // （このページに画像はない）を含む限定した依頼（ボタンはそのまま）を、推論せずに確かめる（ページ全体に広げない）
    it('範囲にない項目（画像）を含む限定した依頼は、推論せずに確かめ、版を作らない（4 回目で変更）', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const revs = await revisions();
      scripted = [];
      const run = await ask('見出しを新しい光に変えて、画像も明るくして。ボタンはそのままで', 'ja');
      expect(run.status).toBe('needs_input');
      expect(run.questions![0]).toMatch(/画像が見つかりません/);
      expect(requests).toHaveLength(0);
      expect(await revisions()).toBe(revs);
      expect((await getDraft(owner.ctx, siteId)).document).toEqual(before);
    });

    it('範囲を狭めない広い依頼でも、変えないように頼まれたボタンの変更は直させる', async () => {
      const before = (await getDraft(owner.ctx, siteId)).document;
      const revs = await revisions();
      scripted = [
        out({
          heading: '新しい光',
          primaryCta: { label: 'カタログを見る', action: CONTACT_ACTION },
        }),
        out({ heading: '新しい光' }),
      ];
      const run = await ask('全体的にもっと明るい雰囲気にして。ボタンはそのままで', 'ja');
      expect(run.status).toBe('succeeded');
      const repair = repairOf(requests[1]!);
      expect(repair).toMatch(/変えないように頼まれた項目（ボタンの文言）が変わっています/);
      expect(repair).toContain(`section:${HERO}.props.primaryCta.label`);
      expect(await revisions()).toBe(revs + 1);
      expectOnlyHeading(before, (await getDraft(owner.ctx, siteId)).document, '新しい光', 'ja');
    });
  });
});
