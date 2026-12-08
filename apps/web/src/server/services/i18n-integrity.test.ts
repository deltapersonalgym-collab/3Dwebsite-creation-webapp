/**
 * 多言語の完全性（P0：VX-A-001・VX-A-002・VX-A-004）。画面を通さず、API と同じサービスの入口から確かめる。
 * - 訳の書き込みの検証（存在・訳せる項目・型・言語・プロトタイプの名前、1件でも不正なら全体を断る）
 * - 承認と原文の結びつき（承認後に原文が変わった訳は公開できない）
 * - AI の訳の提案の鮮度（依頼の後に原文・訳が変わった提案は適用しない）
 */
import { randomUUID } from 'node:crypto';
import {
  sourceHash,
  translatableFields,
  translationStates,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { aiRuns, jobs, siteRevisions, sites } from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { AppError } from '../errors';
import { JobWorker } from '../jobs/worker';
import { applyProposal, createAiRunHandler, discardProposal, getAiRun, requestAiRun } from './ai';
import type { OrgContext } from './context';
import { requestPublish } from './publications';
import { applyEdit, createSite, getDraft, undoRevision } from './sites';

const { db, close } = testDb();

let makeProvider: () => InferenceProvider = () =>
  new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
const orgIds: string[] = [];

/** この試験の組織の AI ジョブを1件実行する */
async function runJob() {
  await db.execute(
    sql`update jobs set run_at = now() where type = 'ai.run' and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  return new JobWorker({
    db,
    handlers: [createAiRunHandler({ provider: () => makeProvider() })],
    leaseMs: 2000,
    orgIds,
  }).runOnce();
}

const rid = () => `req_${randomUUID()}`;
const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const HEADING_KEY = `section:${HERO}.props.heading`;
const ORIGINAL_HEADING = '空間を照らす、静かな光';
const LONG_KO = '히카리 조명의 매장과 사무실을 위한 LED 조명 라인업';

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

/** 日本語のサイトに韓国語版（公開の対象）を足し、すべての項目に承認済みの訳を付ける */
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

async function edit(ctx: OrgContext, siteId: string, ops: unknown[]) {
  const d = await getDraft(ctx, siteId);
  return applyEdit(ctx, siteId, { baseRevisionId: d.revision.id, ops });
}

async function revisionCount(siteId: string) {
  const rows = await withOrg(db, owner.ctx.orgId, (tx) =>
    tx.select({ id: siteRevisions.id }).from(siteRevisions).where(eq(siteRevisions.siteId, siteId)),
  );
  return rows.length;
}

async function rejection(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    return e as AppError;
  }
  throw new Error('拒否されませんでした');
}

/** 韓国語版の見出しを短くする部品単位の提案（模擬AI）を作る */
async function proposeKoHeading(ctx: OrgContext, siteId: string) {
  const d = await getDraft(ctx, siteId);
  const { run } = await requestAiRun(ctx, siteId, {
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
  await runJob();
  const done = await getAiRun(ctx, siteId, run.id);
  // 処理されなかったときは、ジョブの状態（中止・別のワーカーの処理中など）を失敗の説明に出す
  expect(done.status, await jobTrace(run.id)).toBe('succeeded');
  return done;
}

/** AI の実行のジョブの状態（失敗の原因を追うため） */
async function jobTrace(runId: string): Promise<string> {
  const rows = await withSystem(db, (tx) =>
    tx
      .select({
        status: jobs.status,
        lockedBy: jobs.lockedBy,
        attempts: jobs.attempts,
        runAt: jobs.runAt,
        orgId: jobs.orgId,
      })
      .from(jobs)
      .innerJoin(aiRuns, eq(aiRuns.jobId, jobs.id))
      .where(eq(aiRuns.id, runId)),
  );
  return `job=${JSON.stringify(rows[0] ?? null)}`;
}

let owner: Awaited<ReturnType<typeof createOwner>>;
let other: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;

beforeAll(async () => {
  owner = await createOwner(db, { orgName: '多言語の完全性（試験）' });
  other = await createOwner(db, { orgName: '別の組織（試験）' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(close);
beforeEach(async () => {
  await db.execute(
    sql`update jobs set status = 'cancelled' where status in ('queued', 'running') and org_id = ${owner.ctx.orgId}::uuid`,
  );
  makeProvider = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
  const s = await createSite(owner.ctx, { name: `多言語 ${randomUUID().slice(0, 6)}` });
  siteId = s.site.id;
  await seed(owner.ctx, siteId, koreanSite());
});

describe('訳の書き込みの検証（VX-A-001・API の入口）', () => {
  it.each([
    ['構造（URL）', 'page:pg_prod000001.slug', 'evil', 'not_translatable'],
    ['リンク先', `section:${HERO}.props.primaryCta.action.pageId`, HOME, 'not_translatable'],
    ['3D の型', 'scene:pg_prod000001.preset', 'walkthrough', 'not_translatable'],
    ['存在しない部品', 'section:sec_nope000001.props.heading', 'x', 'not_found'],
    ['型の違う値', HEADING_KEY, 123, 'type'],
    ['プロトタイプの名前', `section:${HERO}.props.__proto__.x`, 'x', 'unsafe'],
    ['constructor', `section:${HERO}.constructor.prototype.x`, 'x', 'unsafe'],
  ])('%s は保存しない（版を作らない）', async (_label, key, v, problem) => {
    const before = await revisionCount(siteId);
    const err = await rejection(
      edit(owner.ctx, siteId, [
        { op: 'set_translations', lang: 'ko', entries: { [key]: { v, s: 'approved', h: 'x' } } },
      ]),
    );
    expect([400, 409]).toContain(err.status);
    expect(err.code).toMatch(/^edit_(invalid|not_found)$/);
    if (problem !== 'unsafe' || err.details)
      expect(JSON.stringify(err.details ?? {})).toMatch(
        problem === 'unsafe' ? /unsafe|format/ : new RegExp(problem),
      );
    expect(await revisionCount(siteId)).toBe(before);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('JSON の own property の __proto__ を含む編集は、検証で捨てずに 400 で断る', async () => {
    const d = await getDraft(owner.ctx, siteId);
    const raw = JSON.parse(
      `{"baseRevisionId":"${d.revision.id}","ops":[{"op":"update_section","pageId":"${HOME}","sectionId":"${HERO}","changes":{"__proto__":{"props":{"heading":"x"}}}}]}`,
    );
    const err = await rejection(applyEdit(owner.ctx, siteId, raw));
    expect(err.status).toBe(400);
    expect((await getDraft(owner.ctx, siteId)).revision.id).toBe(d.revision.id);
  });

  it('追加していない言語・既定の言語の訳は保存しない', async () => {
    for (const lang of ['en', 'ja']) {
      const err = await rejection(
        edit(owner.ctx, siteId, [
          {
            op: 'set_translations',
            lang,
            entries: { [HEADING_KEY]: { v: 'Heading', s: 'approved', h: 'x' } },
          },
        ]),
      );
      expect(err.code).toBe('edit_invalid');
    }
  });

  it('正しい訳と不正な訳を1回の編集に混ぜると、全体を保存しない', async () => {
    const before = await getDraft(owner.ctx, siteId);
    await rejection(
      edit(owner.ctx, siteId, [
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: HERO,
          changes: { props: { subheading: '変えたつもりの文' } },
        },
        {
          op: 'set_translations',
          lang: 'ko',
          entries: {
            [HEADING_KEY]: { v: '새 제목', s: 'approved', h: 'x' },
            'page:pg_prod000001.slug': { v: 'evil', s: 'approved', h: 'x' },
          },
        },
      ]),
    );
    const after = await getDraft(owner.ctx, siteId);
    expect(after.revision.id).toBe(before.revision.id);
    expect(after.document).toEqual(before.document);
  });

  it('他の組織のサイトには、正しい訳でも書き込めない', async () => {
    const d = await getDraft(owner.ctx, siteId);
    const err = await rejection(
      applyEdit(other.ctx, siteId, {
        baseRevisionId: d.revision.id,
        ops: [
          {
            op: 'set_translations',
            lang: 'ko',
            entries: { [HEADING_KEY]: { v: '침입', s: 'approved', h: 'x' } },
          },
        ],
      }),
    );
    expect(err.status).toBe(404);
  });
});

describe('承認と原文の結びつき（VX-A-002）', () => {
  it('韓国語を承認した後に日本語の原文を変えると公開できず、確認し直すと公開できる', async () => {
    // 承認済みの状態では公開できる（受け付ける）
    // 日本語の原文を変える
    await edit(owner.ctx, siteId, [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: HERO,
        changes: { props: { heading: '新しい日本語の見出し' } },
      },
    ]);
    const d = await getDraft(owner.ctx, siteId);
    expect(translationStates(d.document, 'ko').find((s) => s.key === HEADING_KEY)!.state).toBe(
      'stale',
    );
    const err = await rejection(
      requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: d.revision.id }),
    );
    expect(err.status).toBe(422);
    expect(err.code).toBe('publish_check_failed');
    expect(JSON.stringify(err.details)).toContain('translation_stale');

    // 古い目印のまま「承認済み」と送っても公開できない
    await edit(owner.ctx, siteId, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: {
          [HEADING_KEY]: {
            v: LONG_KO,
            s: 'approved',
            h: sourceHash(ORIGINAL_HEADING),
          },
        },
      },
    ]);
    const d2 = await getDraft(owner.ctx, siteId);
    expect(
      JSON.stringify(
        (
          await rejection(
            requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: d2.revision.id }),
          )
        ).details,
      ),
    ).toContain('translation_stale');

    // 新しい原文に対して確認し直すと公開できる
    await edit(owner.ctx, siteId, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: {
          [HEADING_KEY]: { v: '새 제목', s: 'approved', h: sourceHash('新しい日本語の見出し') },
        },
      },
    ]);
    const d3 = await getDraft(owner.ctx, siteId);
    const ok = await requestPublish(owner.ctx, siteId, {
      requestId: rid(),
      revisionId: d3.revision.id,
    });
    expect(ok.created).toBe(true);
  });

  it('原文の変更を取り消すと、承認は元の原文に結びついたまま有効に戻る', async () => {
    const r = await edit(owner.ctx, siteId, [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: HERO,
        changes: { props: { heading: '一時的な見出し' } },
      },
    ]);
    const d = await getDraft(owner.ctx, siteId);
    await undoRevision(owner.ctx, siteId, r.revision.id, { baseRevisionId: d.revision.id });
    const back = await getDraft(owner.ctx, siteId);
    expect(translationStates(back.document, 'ko').every((s) => s.state === 'approved')).toBe(true);
  });
});

describe('AI の訳の提案の鮮度（VX-A-004）', () => {
  it('依頼の後に日本語の原文が変わったら、提案を適用せず、下書き・訳・状態を変えない', async () => {
    const run = await proposeKoHeading(owner.ctx, siteId);
    await edit(owner.ctx, siteId, [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: HERO,
        changes: { props: { heading: '依頼の後に変えた原文' } },
      },
    ]);
    const before = await getDraft(owner.ctx, siteId);
    const count = await revisionCount(siteId);
    const err = await rejection(applyProposal(owner.ctx, siteId, run.id));
    expect(err.status).toBe(409);
    expect(err.code).toBe('ai_stale');
    const after = await getDraft(owner.ctx, siteId);
    expect(after.document).toEqual(before.document);
    expect(after.document.translations!.ko![HEADING_KEY]!.v).toBe(LONG_KO);
    expect(await revisionCount(siteId)).toBe(count);
    expect((await getAiRun(owner.ctx, siteId, run.id)).decision).toBe('stale');
    // 2回目も適用しない（状態は stale のまま）
    expect((await rejection(applyProposal(owner.ctx, siteId, run.id))).code).toBe(
      'ai_not_proposed',
    );
  });

  it('依頼の後に同じ訳が手で変わったら、提案を適用しない（手の変更を上書きしない）', async () => {
    const run = await proposeKoHeading(owner.ctx, siteId);
    await edit(owner.ctx, siteId, [
      {
        op: 'set_translations',
        lang: 'ko',
        entries: {
          [HEADING_KEY]: {
            v: '손으로 고친 제목',
            s: 'approved',
            h: sourceHash(ORIGINAL_HEADING),
          },
        },
      },
    ]);
    expect((await rejection(applyProposal(owner.ctx, siteId, run.id))).code).toBe('ai_stale');
    expect((await getDraft(owner.ctx, siteId)).document.translations!.ko![HEADING_KEY]!.v).toBe(
      '손으로 고친 제목',
    );
  });

  it('関係のない手の編集は残したまま、提案を適用する', async () => {
    const run = await proposeKoHeading(owner.ctx, siteId);
    await edit(owner.ctx, siteId, [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: 'sec_text000001',
        changes: { props: { heading: '関係のない手の編集' } },
      },
    ]);
    await applyProposal(owner.ctx, siteId, run.id);
    const d = await getDraft(owner.ctx, siteId);
    const ko = d.document.translations!.ko![HEADING_KEY]!;
    expect(ko.v).not.toBe(LONG_KO);
    expect(LONG_KO.startsWith(String(ko.v))).toBe(true);
    // 人が変更前後を見て適用した提案の訳は確認済み
    expect(ko.s).toBe('approved');
    expect(JSON.stringify(d.document)).toContain('関係のない手の編集');
    expect(translationStates(d.document, 'ko').find((s) => s.key === HEADING_KEY)!.state).not.toBe(
      'stale',
    );
    expect((await getAiRun(owner.ctx, siteId, run.id)).decision).toBe('applied');
  });

  it('同時に2回適用しても版は1つだけ、破棄した提案・食い違う2つ目の提案は適用しない', async () => {
    const a = await proposeKoHeading(owner.ctx, siteId);
    const b = await proposeKoHeading(owner.ctx, siteId);
    const c = await proposeKoHeading(owner.ctx, siteId);
    // b は同じ訳を別の文に変える提案（AI の出力が食い違う場合）にする
    await withOrg(db, owner.ctx.orgId, async (tx) => {
      const [row] = await tx.select().from(aiRuns).where(eq(aiRuns.id, b.id));
      const ops = structuredClone(row!.proposal!.ops) as {
        op: string;
        entries?: Record<string, { v: unknown }>;
      }[];
      ops[0]!.entries![HEADING_KEY]!.v = '다른 제목';
      await tx
        .update(aiRuns)
        .set({ proposal: { ...row!.proposal!, ops } })
        .where(eq(aiRuns.id, b.id));
    });
    const count = await revisionCount(siteId);
    const results = await Promise.allSettled([
      applyProposal(owner.ctx, siteId, a.id),
      applyProposal(owner.ctx, siteId, a.id),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await revisionCount(siteId)).toBe(count + 1);
    // 同じ訳を変える別の提案は、先の適用と重なるため適用しない
    expect((await rejection(applyProposal(owner.ctx, siteId, b.id))).code).toBe('ai_stale');
    // 破棄した提案は適用できない
    await discardProposal(owner.ctx, siteId, c.id);
    expect((await rejection(applyProposal(owner.ctx, siteId, c.id))).code).toBe('ai_not_proposed');
    expect(await revisionCount(siteId)).toBe(count + 1);
    // 他の組織からは適用・破棄できない
    expect((await rejection(applyProposal(other.ctx, siteId, b.id))).status).toBe(404);
    expect((await rejection(discardProposal(other.ctx, siteId, b.id))).status).toBe(404);
  });

  it('翻訳版の AI の編集を直接保存する依頼では、訳を下書き（未確認）にする。提案を人が適用したときだけ確認済み（P0-08）', async () => {
    const d = await getDraft(owner.ctx, siteId);
    const { run } = await requestAiRun(owner.ctx, siteId, {
      kind: 'edit',
      instruction: '韓国語版の見出しだけ短くして',
      scope: [`section:${HERO}`],
      contentLocale: 'ko',
      requestId: rid(),
      baseRevisionId: d.revision.id,
    });
    await runJob();
    expect((await getAiRun(owner.ctx, siteId, run.id)).status).toBe('succeeded');
    const after = await getDraft(owner.ctx, siteId);
    const entry = after.document.translations!.ko![HEADING_KEY]!;
    expect(entry.v).not.toBe(LONG_KO);
    expect(entry.s).toBe('draft');
    // 下書きの訳があるため、そのままでは公開できない
    const err = await rejection(
      requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: after.revision.id }),
    );
    expect(JSON.stringify(err.details)).toContain('translation_unapproved');
  });

  it('AI の翻訳の作業中に原文が変わったら、訳を保存せずに失敗とする（再依頼できる）', async () => {
    // 韓国語の訳を1件（トップのページ名）消して、AI 翻訳の対象にする
    const TITLE_KEY = `page:${HOME}.title`;
    await edit(owner.ctx, siteId, [
      { op: 'set_translations', lang: 'ko', entries: { [TITLE_KEY]: null } },
    ]);
    let changed = false;
    makeProvider = () => {
      const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
      return {
        ...sim,
        driver: sim.driver,
        model: sim.model,
        revision: sim.revision,
        simulated: true,
        async complete(req: CompletionRequest) {
          if (!changed) {
            changed = true;
            await edit(owner.ctx, siteId, [
              { op: 'update_page', pageId: HOME, changes: { title: 'ホーム' } },
            ]);
          }
          return sim.complete(req);
        },
      };
    };
    const d = await getDraft(owner.ctx, siteId);
    const { run } = await requestAiRun(owner.ctx, siteId, {
      kind: 'translate',
      contentLocale: 'ko',
      requestId: rid(),
      baseRevisionId: d.revision.id,
    });
    await runJob();
    const done = await getAiRun(owner.ctx, siteId, run.id);
    expect(done.status).toBe('failed');
    expect(done.error!.code).toBe('ai_conflict');
    expect(done.error!.retryable).toBe(true);
    const after = await getDraft(owner.ctx, siteId);
    expect(after.document.translations!.ko![TITLE_KEY]).toBeUndefined();
    expect(after.document.pages[0]!.title).toBe('ホーム');
    // 利用量は記録する（推論は行った）
    const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
      tx
        .select()
        .from(aiRuns)
        .where(and(eq(aiRuns.id, run.id), eq(aiRuns.orgId, owner.ctx.orgId))),
    );
    expect(row!.calls).toBeGreaterThan(0);
  });
});
