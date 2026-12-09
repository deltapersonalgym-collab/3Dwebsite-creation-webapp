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
import { REVIEW_VERSION } from '../ai/p1/render-review';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { getConfig, resetConfigForTests } from '../config';
import { aiRuns, siteRevisions, sites } from '../db/schema';
import { withOrg } from '../db/tenant';
import { AppError } from '../errors';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { applyProposal, createAiRunHandler, getAiRun, requestAiRun } from './ai';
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
const provider = (): InferenceProvider => {
  const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
  return {
    driver: sim.driver,
    model: sim.model,
    revision: sim.revision,
    simulated: true,
    async complete(req) {
      requests.push(req);
      return sim.complete(req);
    },
  };
};

const rid = () => `req_${randomUUID()}`;

async function runJobs(type: 'ai.run' | 'site.publish') {
  await db.execute(
    sql`update jobs set run_at = now() where type = ${type} and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  return new JobWorker({
    db,
    handlers: [
      createAiRunHandler({
        provider,
        renderReviewer: () => new BrowserRenderer(getConfig().SITE_RUNTIME_DIR),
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

beforeAll(async () => {
  process.env.AI_PIPELINE = 'p1';
  resetConfigForTests();
  owner = await createOwner(db, { orgName: 'P1 の部分修正（試験）' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(async () => {
  if (savedPipeline === undefined) delete process.env.AI_PIPELINE;
  else process.env.AI_PIPELINE = savedPipeline;
  resetConfigForTests();
  await close();
});
beforeEach(async () => {
  requests.length = 0;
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
