import { randomUUID } from 'node:crypto';
import {
  applyOps,
  changedLeafPaths,
  sourceHash,
  translatableFields,
  type SiteDocument,
} from '@mirai/site-schema';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { testDb } from '../../../test/db';
import { createOwner } from '../../../test/factories';
import { editFixtureDoc, lightingFacts } from '../ai/fixtures';
import { BriefPlan, groundPlan, P1_MAX_PAGES, type BriefPlanOk } from '../ai/p1/brief-plan';
import { FAMILY_GUIDES } from '../ai/p1/guidance';
import type { Reviewer } from '../ai/p1/render-review';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { getConfig, resetConfigForTests } from '../config';
import { aiRunCalls, aiRuns, jobs, siteRevisions, sites } from '../db/schema';
import { withOrg } from '../db/tenant';
import { JobError, JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { createAiRunHandler, getAiRun, jobTimeoutMs, requestAiRun } from './ai';
import { requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { createSite, getDraft } from './sites';

/**
 * 2 回目の監査者（Antigravity・Gemini 4 Neon）の指摘 P1-C-001〜004 を、実際の経路（requestAiRun → JobWorker → P1 の手順 →
 * PostgreSQL への保存・提案）で確かめる。推論だけを決まった応答にする。依頼の文の組み合わせの表は
 * ai/p1/contract.r12.test.ts。
 *
 * どの試験も：頼まれていない出力は、直しの機会の後も版・提案を作らない。正しい出力は頼まれた変更だけを保存・提案する。公開中の
 * 版・公開ページ（既定の言語・訳した言語）・版の履歴は変わらない
 */

const { db, close } = testDb();
const orgIds: string[] = [];
const BASE = 'sites.localhost';
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const TEXT = 'sec_text000001';
type Loc = 'ja' | 'en' | 'ko';
type Props = Record<string, unknown>;

const requests: CompletionRequest[] = [];
/** 決まった応答。順に返し、使い切ったら失敗にする（想定より多い推論を見逃さない） */
let scripted: unknown[] = [];
/** 応答を返す直前の処理（中断が返事と同時に届く試験） */
let onReply: ((req: CompletionRequest) => unknown) | null = null;
const provider = (): InferenceProvider => {
  const sim = new SimulatedProvider({ latencyMs: 0, timeoutMs: 2000 });
  return {
    driver: sim.driver,
    model: sim.model,
    revision: sim.revision,
    simulated: true,
    async complete(req) {
      requests.push(req);
      const reply = onReply ? await onReply(req) : scripted.shift();
      if (reply === 'SIM') return sim.complete(req);
      if (reply === undefined) throw new Error(`想定より多い推論（${req.schemaName}）`);
      return {
        text: JSON.stringify(reply),
        usage: { inputTokens: 400, outputTokens: 80 },
        usageConfirmed: true,
        latencyMs: 0,
        finishReason: 'stop',
      };
    },
  };
};
const rid = () => `req_${randomUUID()}`;

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId = '';
let host = '';
const KEYS = [
  'AI_PIPELINE',
  'AI_DRAFT',
  'AI_RENDER_REVIEW',
  'AI_RENDER_REVIEW_MS',
  'AI_TIMEOUT_MS',
] as const;
/** The drafts here are those of the pipeline under test */
const USUAL: Partial<Record<(typeof KEYS)[number], string>> = {
  AI_PIPELINE: 'p1',
  AI_DRAFT: 'pipeline',
};
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
function config(env: Partial<Record<(typeof KEYS)[number], string>> = {}) {
  for (const k of KEYS) {
    const v = env[k] ?? USUAL[k] ?? saved[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}

beforeAll(async () => {
  config();
  owner = await createOwner(db, { orgName: 'P1-C の試験' });
  orgIds.push(owner.ctx.orgId);
});
afterAll(async () => {
  for (const k of KEYS)
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  resetConfigForTests();
  await close();
});
beforeEach(async () => {
  // 前の試験が途中で終わって残したジョブを、この試験で動かさない
  await db.execute(
    sql`update jobs set status = 'cancelled' where status in ('queued', 'running') and org_id = ${owner.ctx.orgId}::uuid`,
  );
  requests.length = 0;
  scripted = [];
  onReply = null;
  config();
});

async function runJobs(type: 'ai.run' | 'site.publish', renderReviewer?: () => Reviewer) {
  await db.execute(
    sql`update jobs set run_at = now() where type = ${type} and status = 'queued' and org_id = ${owner.ctx.orgId}::uuid`,
  );
  return new JobWorker({
    db,
    handlers: [createAiRunHandler({ provider, renderReviewer }), createPublishHandler()],
    leaseMs: 5000,
    orgIds,
  }).runOnce();
}

/** サイトを作り、文書（とほかの言語の確認済みの訳）を入れて公開する */
async function site(doc: SiteDocument = editFixtureDoc(), other: Loc = 'ko') {
  doc.meta.languages = [{ lang: other, publish: true }];
  doc.translations = {
    [other]: Object.fromEntries(
      translatableFields(doc).map((f) => [
        f.key,
        {
          v: Array.isArray(f.value) ? f.value.map((x) => `T ${x}`) : `T ${f.value}`,
          s: 'approved' as const,
          h: sourceHash(f.value),
        },
      ]),
    ),
  };
  const s = await createSite(owner.ctx, {
    name: `C ${randomUUID().slice(0, 6)}`,
    lang: doc.meta.locale.slice(0, 2) as Loc,
  });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
  await withOrg(db, owner.ctx.orgId, async (tx) => {
    const [row] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const number = row!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId,
        orgId: owner.ctx.orgId,
        number,
        parentRevisionId: row!.draftRevisionId,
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
  const d = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: d.revision.id });
  await runJobs('site.publish');
}

async function page(path: string) {
  resetServeCacheForTests();
  const res = await serveSite(new Request(`http://${host}${path}`), host, path, {
    db,
    storage: getStorage(),
    cacheMs: 0,
    sitesBaseDomain: BASE,
    httpsOnly: false,
    now: Date.now,
  });
  return res.text();
}
const org = <T>(fn: Parameters<typeof withOrg<T>>[2]) => withOrg(db, owner.ctx.orgId, fn);
async function live() {
  const [row] = await org((tx) =>
    tx.select({ id: sites.publishedPublicationId }).from(sites).where(eq(sites.id, siteId)),
  );
  const other = (await getDraft(owner.ctx, siteId)).document.meta.languages![0]!.lang;
  return { published: row!.id, main: await page('/'), other: await page(`/${other}/`) };
}
async function snapshot() {
  const revisions = await org((tx) =>
    tx.select({ id: siteRevisions.id }).from(siteRevisions).where(eq(siteRevisions.siteId, siteId)),
  );
  return {
    draft: await getDraft(owner.ctx, siteId),
    revisions: revisions.map((r) => r.id).sort(),
    live: await live(),
  };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
const runRow = async (id: string) =>
  (await org((tx) => tx.select().from(aiRuns).where(eq(aiRuns.id, id))))[0]!;

interface Body {
  kind?: 'edit' | 'draft';
  instruction: string;
  mode?: 'apply' | 'propose';
  scope?: string[];
  contentLocale?: Loc;
  responseLocale?: Loc;
}
async function request(b: Body) {
  const d = await getDraft(owner.ctx, siteId);
  const { run } = await requestAiRun(owner.ctx, siteId, {
    kind: b.kind ?? 'edit',
    ...(b.kind === 'draft' ? {} : { mode: b.mode ?? 'apply' }),
    instruction: b.instruction,
    ...(b.scope ? { scope: b.scope } : {}),
    ...(b.contentLocale ? { contentLocale: b.contentLocale } : {}),
    responseLocale: b.responseLocale ?? 'ja',
    requestId: rid(),
    baseRevisionId: d.revision.id,
  });
  const [job] = await db
    .select()
    .from(jobs)
    .where(sql`${jobs.payload}->>'runId' = ${run.id}`);
  return { run, job: job! };
}
async function edit(b: Body) {
  const { run } = await request(b);
  await runJobs('ai.run');
  return getAiRun(owner.ctx, siteId, run.id);
}
/** 版も提案も作らず、下書き・公開中の版・公開ページが変わらない */
async function expectNothingSaved(was: Snapshot, runId: string) {
  const now = await snapshot();
  expect(changedLeafPaths(was.draft.document, now.draft.document)).toEqual([]);
  expect(now.revisions).toEqual(was.revisions);
  expect(now.live).toEqual(was.live);
  expect((await runRow(runId)).proposal ?? null).toBeNull();
}
/** 保存なら版が 1 つ増え、提案なら版は増えない。どちらも変化（文書全体の変わった葉のパス）と結果の文書を返す */
async function result(was: Snapshot, runId: string, mode: 'apply' | 'propose') {
  const now = await snapshot();
  expect(now.live).toEqual(was.live);
  expect(now.revisions.length - was.revisions.length).toBe(mode === 'apply' ? 1 : 0);
  let after = now.draft.document;
  if (mode === 'propose') {
    expect(changedLeafPaths(was.draft.document, after)).toEqual([]);
    const p = (await runRow(runId)).proposal as { ops: never } | null;
    expect(p?.ops).toBeTruthy();
    after = applyOps(was.draft.document, p!.ops).document;
  }
  return { after, delta: changedLeafPaths(was.draft.document, after).sort() };
}

const out = (ops: unknown[], target: string) => ({
  status: 'ok',
  summary: '変更しました',
  targets: [target],
  ops,
});
const update = (sectionId: string, props: Props) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId,
  changes: { props },
});
const addFaq = (heading = 'よくある質問') => ({
  op: 'add_section',
  pageId: HOME,
  section: {
    id: 'sec_newfaq00001',
    type: 'faq',
    props: {
      heading,
      items: [{ id: 'itm_newfaq0001', question: '保証は？', answer: '確認中です' }],
    },
  },
});
const addText = (heading = '勝手な本文') => ({
  op: 'add_section',
  pageId: HOME,
  section: { id: 'sec_newtext0001', type: 'text', props: { heading, body: '頼んでいない部品' } },
});
const P = (id: string, path: string) => `pages[${HOME}].sections[${id}].${path}`;
const types = (d: SiteDocument) => d.pages[0]!.sections.map((x) => x.type);
const props = (d: SiteDocument, id: string) =>
  d.pages[0]!.sections.find((x) => x.id === id)!.props as unknown as Props;

interface Case {
  name: string;
  doc?: () => SiteDocument;
  other?: Loc;
  body: Omit<Body, 'mode'>;
  wrong: unknown;
  right: unknown;
  /** 正しい出力で変わる葉 */
  delta: string[];
  check?: (d: SiteDocument) => void;
}
/** 保存・提案の両方で：外れた出力 2 回 → 何も残さない、外れ → 正しい → 1 回だけ残す、正しい → 1 回の推論で残す */
function cases(list: Case[]) {
  for (const c of list)
    for (const mode of ['apply', 'propose'] as const) {
      it(`${c.name}・${mode}：直しの後も外れた出力なら、版も提案も作らない`, async () => {
        await site(c.doc?.(), c.other);
        const was = await snapshot();
        scripted = [c.wrong, c.wrong];
        const run = await edit({ ...c.body, mode });
        expect({ status: run.status, code: run.error?.code, calls: requests.length }).toEqual({
          status: 'failed',
          code: 'ai_out_of_scope',
          calls: 2,
        });
        await expectNothingSaved(was, run.id);
      });
      it(`${c.name}・${mode}：直した出力・初めから正しい出力は、頼まれた変更だけを 1 回残す`, async () => {
        for (const replies of [[c.wrong, c.right], [c.right]]) {
          await site(c.doc?.(), c.other);
          const was = await snapshot();
          requests.length = 0;
          scripted = [...replies];
          const run = await edit({ ...c.body, mode });
          expect(run.error ?? null).toBeNull();
          expect(requests).toHaveLength(replies.length);
          const r = await result(was, run.id, mode);
          expect(r.delta).toEqual([...c.delta].sort());
          c.check?.(r.after);
        }
      });
    }
}
/** 推論の前に確かめる：推論 0 回・版も提案も作らない */
async function expectAsks(b: Body, doc?: SiteDocument) {
  await site(doc);
  for (const mode of ['apply', 'propose'] as const) {
    const was = await snapshot();
    requests.length = 0;
    const run = await edit({ ...b, mode });
    expect({ status: run.status, calls: requests.length }, b.instruction).toEqual({
      status: 'needs_input',
      calls: 0,
    });
    await expectNothingSaved(was, run.id);
  }
}
const headless = (id: string) => () => {
  const d = editFixtureDoc();
  delete props(d, id).heading;
  return d;
};
const noButton = () => {
  const d = editFixtureDoc();
  delete props(d, HERO).primaryCta;
  return d;
};
const cta = (label: string, pageId = CONT) => ({ label, action: { type: 'page', pageId } });

describe('P1-C-001：部品を選んだ「部品の追加」', () => {
  const SECTIONS = `pages[${HOME}].sections[]`;
  cases([
    ...(
      [
        ['ja', 'よくある質問の部品を追加して'],
        ['en', 'Add a FAQ section'],
        ['ko', '자주 묻는 질문 섹션을 추가해 주세요'],
      ] as const
    ).map(
      ([l, instruction]): Case => ({
        name: `${l}：違う種類の部品を足す出力`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([addText()], `section:${HERO}`),
        right: out([addFaq()], `section:${HERO}`),
        delta: [SECTIONS],
        check: (d) => expect(types(d)).toEqual(['hero', 'features', 'text', 'faq']),
      }),
    ),
    ...(
      [
        ['ja', '見出しが「アルファ」のよくある質問の部品を追加して', 'アルファ'],
        ['en', 'Add a FAQ section with heading "Alpha"', 'Alpha'],
      ] as const
    ).map(
      ([l, instruction, word]): Case => ({
        name: `${l}：選んだ部品（見出しなし）の見出しを書き換えて終わる出力`,
        doc: headless(TEXT),
        body: { instruction, scope: [`section:${TEXT}`] },
        wrong: out([update(TEXT, { heading: word })], `section:${TEXT}`),
        right: out([addFaq(word)], `section:${TEXT}`),
        delta: [SECTIONS],
        check: (d) => {
          expect(props(d, 'sec_newfaq00001').heading).toBe(word);
          expect(props(d, TEXT).heading).toBeUndefined();
        },
      }),
    ),
  ]);

  it('足し先に名指しした部品と、選んだ部品が違えば、推論せずに確かめる', async () => {
    for (const instruction of [
      '特長に項目を1つ追加して',
      'Add an item to the features',
      '특징 섹션에 항목을 하나 추가해 주세요',
    ])
      await expectAsks({ instruction, scope: [`section:${HERO}`] });
  });
});

describe('P1-C-002：文章の言語を省略した依頼（サイト全体の AI の依頼欄）', () => {
  const site2 = (locale: 'ko-KR' | 'en-US') => () => {
    const d = editFixtureDoc();
    d.meta.locale = locale;
    return d;
  };
  cases(
    (
      [
        ['ko-KR', '제목을 "새로운 빛"으로 바꿔 주세요', '새로운 빛', '전혀 다른 제목'],
        ['en-US', 'Change the heading to "New Light"', 'New Light', 'Something else'],
      ] as const
    ).flatMap(([locale, instruction, right, wrong]) =>
      [`page:${HOME}`, `section:${HERO}`].map(
        (scope): Case => ({
          name: `${locale}・${scope}：頼まれた文言と違う見出し`,
          doc: site2(locale),
          other: 'ja',
          body: { instruction, scope: [scope] },
          wrong: out([update(HERO, { heading: wrong })], `section:${HERO}`),
          right: out([update(HERO, { heading: right })], `section:${HERO}`),
          delta: [P(HERO, 'props.heading')],
          check: (d) => expect(props(d, HERO).heading).toBe(right),
        }),
      ),
    ),
  );

  it('モデルに伝える文章の言語も、省略と明示で同じ（P0・P1）', async () => {
    for (const AI_PIPELINE of ['p0', 'p1']) {
      config({ AI_PIPELINE });
      const seen: string[] = [];
      for (const contentLocale of [undefined, 'ko'] as const) {
        await site(site2('ko-KR')(), 'ja');
        requests.length = 0;
        scripted = [out([update(HERO, { heading: '새로운 빛' })], `section:${HERO}`)];
        const run = await edit({
          instruction: '제목을 "새로운 빛"으로 바꿔 주세요',
          scope: [`section:${HERO}`],
          contentLocale,
        });
        expect(run.status).toBe('succeeded');
        seen.push(JSON.stringify(requests[0]!.messages));
      }
      expect(seen[0], AI_PIPELINE).toBe(seen[1]);
    }
  });
});

describe('P1-C-004：足すボタンの数・リンク先', () => {
  const one = [P(HERO, 'props.primaryCta')];
  const button = (p: Props) => out([update(HERO, p)], `section:${HERO}`);
  cases([
    ...(
      [
        ['ja', 'ボタンを1つ追加して'],
        ['en', 'Add a button'],
        ['ko', '버튼을 하나 추가해 주세요'],
      ] as const
    ).map(
      ([l, instruction]): Case => ({
        name: `${l}：1 つの依頼に 2 つ足す出力`,
        doc: noButton,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: button({ primaryCta: cta('資料を請求'), secondaryCta: cta('相談する') }),
        right: button({ primaryCta: cta('資料を請求') }),
        delta: one,
        check: (d) => expect(props(d, HERO).secondaryCta).toBeUndefined(),
      }),
    ),
    {
      name: '2 つの依頼に 1 つ足す出力',
      doc: noButton,
      body: { instruction: 'ボタンを2つ追加して', scope: [`section:${HERO}`] },
      wrong: button({ primaryCta: cta('資料を請求') }),
      right: button({ primaryCta: cta('資料を請求'), secondaryCta: cta('相談する') }),
      delta: [...one, P(HERO, 'props.secondaryCta')],
    },
    {
      name: '名指ししたリンク先と違うボタン（F26）',
      doc: noButton,
      body: { instruction: 'Add a button linking to the product page', scope: [`section:${HERO}`] },
      wrong: button({ primaryCta: cta('見る', CONT) }),
      right: button({ primaryCta: cta('見る', PROD) }),
      delta: one,
    },
  ]);

  it('足せる数より多いボタンの依頼は、推論せずに確かめる', async () => {
    await expectAsks({ instruction: 'ボタンを2つ追加して', scope: [`section:${HERO}`] });
  });
});

describe('P1-C-003：中断の後に保存しない・確認の期限とジョブの制限時間', () => {
  const heading = out([update(HERO, { heading: '新しい光' })], `section:${HERO}`);
  const body: Body = {
    instruction: '見出しを「新しい光」に変えて',
    scope: [`section:${HERO}`],
    contentLocale: 'ja',
  };
  const BRIEF =
    '店舗向けの LED 照明の会社です。製品リングライト R1 を紹介し、資料請求につなげたい。';
  /** 描くたびに、最初のページのメインビジュアルの見出しの折り返しを報告する */
  const reviewer = () => {
    const r: Reviewer & { n: number } = {
      version: 'fake',
      n: 0,
      async review(doc) {
        r.n++;
        const p = doc.pages[0]!;
        return [
          {
            kind: 'heading_lines',
            pageId: p.id,
            sectionId: p.sections.find((x) => x.type === 'hero')!.id,
            viewport: 'mobile',
            measured: 5,
            limit: 3,
          },
        ];
      },
    };
    return r;
  };
  /** 処理だけを直接動かし、返事と同時に中断する（ワーカーは中断と同時に手を離し、処理は動き続ける） */
  async function interrupted(b: Body, code: string) {
    const { run, job } = await request(b);
    const was = await snapshot();
    const ctl = new AbortController();
    onReply = () => {
      ctl.abort(new JobError('中断', code, code === 'timeout'));
      return heading;
    };
    const thrown = await createAiRunHandler({ provider })
      .run({ job: { ...job, attempts: 1 }, db, signal: ctl.signal })
      .then(
        () => null,
        (err: unknown) => err as JobError,
      );
    await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
    return { run, was, thrown };
  }
  const EXPECT = { lock_lost: 'running', timeout: 'queued', cancelled: 'cancelled' } as const;

  for (const AI_PIPELINE of ['p0', 'p1'])
    for (const mode of ['apply', 'propose'] as const)
      for (const code of ['lock_lost', 'timeout', 'cancelled'] as const)
        it(`${AI_PIPELINE}・${mode}：返事と同時に ${code} が届いたら、保存も提案もしない`, async () => {
          config({ AI_PIPELINE });
          await site();
          const r = await interrupted({ ...body, mode }, code);
          expect(r.thrown?.code).toBe(code === 'timeout' ? 'ai_timeout' : code);
          await expectNothingSaved(r.was, r.run.id);
          const row = await runRow(r.run.id);
          expect(row.status).toBe(EXPECT[code]);
          expect(row.resultRevisionId).toBeNull();
          // 使った推論は、引き継いだ実行（lock_lost）でなければ実行に数える
          expect(row.calls).toBe(code === 'lock_lost' ? 0 : 1);
        });

  it('対照：中断がなければ、同じ返事を 1 回保存する', async () => {
    for (const AI_PIPELINE of ['p0', 'p1']) {
      config({ AI_PIPELINE });
      await site();
      const was = await snapshot();
      requests.length = 0;
      scripted = [heading];
      const run = await edit(body);
      expect(run.status).toBe('succeeded');
      expect((await result(was, run.id, 'apply')).delta).toEqual([P(HERO, 'props.heading')]);
    }
  });

  it('ほかのワーカーが引き継いだ実行（試行が進んだ）は、合図が届いていなくても保存・提案・確定しない', async () => {
    for (const mode of ['apply', 'propose'] as const) {
      await site();
      const { run, job } = await request({ ...body, mode });
      const was = await snapshot();
      onReply = async () => {
        await org((tx) => tx.update(aiRuns).set({ attempts: 2 }).where(eq(aiRuns.id, run.id)));
        return heading;
      };
      const handler = createAiRunHandler({ provider });
      const go = handler.run({
        job: { ...job, attempts: 1 },
        db,
        signal: new AbortController().signal,
      });
      if (mode === 'apply') await expect(go).rejects.toMatchObject({ code: 'lock_lost' });
      else await go.catch(() => undefined);
      await expectNothingSaved(was, run.id);
      expect((await runRow(run.id)).status).toBe('running');
      await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
    }
  });

  for (const code of ['lock_lost', 'timeout', 'cancelled'] as const)
    it(`描画の確認の修正の推論が返るのと同時に ${code} が届いたら、初稿を保存せず、描き直しも始めない`, async () => {
      config({ AI_RENDER_REVIEW: 'on' });
      await site();
      const { run, job } = await request({ kind: 'draft', instruction: BRIEF });
      const was = await snapshot();
      const ctl = new AbortController();
      const rv = reviewer();
      onReply = () => {
        if (!rv.n) return 'SIM';
        ctl.abort(new JobError('中断', code, code === 'timeout'));
        return { status: 'needs_input', questions: ['どの見出しですか'] };
      };
      await expect(
        createAiRunHandler({ provider, renderReviewer: () => rv }).run({
          job: { ...job, attempts: 1 },
          db,
          signal: ctl.signal,
        }),
      ).rejects.toMatchObject({ code: code === 'timeout' ? 'ai_timeout' : code });
      expect(rv.n).toBe(1);
      await expectNothingSaved(was, run.id);
      expect((await runRow(run.id)).status).toBe(EXPECT[code]);
      await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
    });

  it('ジョブの残り時間が確認の期限より短ければ、残り時間で確認を打ち切り、検証済みの初稿を保存する', async () => {
    config({ AI_RENDER_REVIEW: 'on', AI_RENDER_REVIEW_MS: '60000' });
    /** 合図が来るまで終わらない描画 */
    const slow: Reviewer = {
      version: 'slow',
      review: (_d, _l, signal) =>
        new Promise((_, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('中止'))),
        ),
    };
    for (const [timeoutMs, reviews] of [
      [7_000, true],
      // 保存の余裕しか残っていなければ、確認を飛ばす
      [4_000, false],
    ] as const) {
      await site();
      const { run, job } = await request({ kind: 'draft', instruction: BRIEF });
      await db.update(jobs).set({ timeoutMs }).where(eq(jobs.id, job.id));
      const was = await snapshot();
      onReply = () => 'SIM';
      let started = 0;
      const t0 = Date.now();
      await runJobs('ai.run', () => ({
        ...slow,
        review: (...a) => (started++, slow.review(...a)),
      }));
      expect(Date.now() - t0).toBeLessThan(timeoutMs);
      expect(started).toBe(reviews ? 1 : 0);
      expect((await runRow(run.id)).status).toBe('succeeded');
      expect((await db.select().from(jobs).where(eq(jobs.id, job.id)))[0]!.status).toBe(
        'succeeded',
      );
      const now = await snapshot();
      expect(now.revisions.length - was.revisions.length).toBe(1);
      expect(now.live).toEqual(was.live);
    }
  });

  it('ジョブの制限時間：P0 は今までどおり。P1 は続けて行う推論と確認の期限を足し、確認の期限より必ず長い', async () => {
    config({ AI_PIPELINE: 'p0', AI_RENDER_REVIEW: 'on' });
    for (const kind of ['draft', 'edit', 'translate'])
      expect(jobTimeoutMs(kind, false)).toBe(270_000);
    config({ AI_RENDER_REVIEW: 'off' });
    expect(jobTimeoutMs('edit', true)).toBe(270_000);
    expect(jobTimeoutMs('edit', false)).toBe(510_000);
    expect(jobTimeoutMs('translate', false)).toBe(270_000);
    expect(jobTimeoutMs('draft', false)).toBe(750_000);
    config({ AI_RENDER_REVIEW: 'on' });
    expect(jobTimeoutMs('draft', false)).toBe(845_000);
    config({ AI_RENDER_REVIEW: 'on', AI_RENDER_REVIEW_MS: '600000', AI_TIMEOUT_MS: '1000' });
    expect(jobTimeoutMs('draft', false)).toBeGreaterThan(600_000);
    // 依頼したジョブにも、この制限時間が入る
    config({ AI_RENDER_REVIEW: 'on' });
    await site();
    const { job } = await request({ kind: 'draft', instruction: BRIEF });
    expect(job.timeoutMs).toBe(845_000);
    await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
  });
});

/*
 * Round 13 of the independent audit, through the same path (requestAiRun -> JobWorker -> runEditP1 -> PostgreSQL):
 * P1-C-001 (returned), P1-C-006 (new) and feedback 1-4. The tables of sentences are in ai/p1/contract.r13.test.ts.
 */
const FEAT = 'sec_feat000001';
const SECTIONS = `pages[${HOME}].sections[]`;
const addFeatures = (o: { index?: number; pageId?: string; heading?: string } = {}) => ({
  op: 'add_section',
  pageId: o.pageId ?? HOME,
  ...(o.index === undefined ? {} : { index: o.index }),
  section: {
    id: 'sec_newfeat0001',
    type: 'features',
    props: {
      heading: o.heading ?? '新しい特長',
      items: [{ id: 'itm_newfeat001', title: '省電力', body: '消費電力を抑えます' }],
    },
  },
});
const moveSection = (sectionId: string, toIndex: number) => ({
  op: 'move_section',
  pageId: HOME,
  sectionId,
  toIndex,
});

describe('Round 13, P1-C-001: adding to the section that is named as the owner', () => {
  const newItem = { id: 'itm_new0000001', title: '新しい項目', body: '説明' };
  const withItem = () =>
    update(FEAT, { items: [...(props(editFixtureDoc(), FEAT).items as unknown[]), newItem] });
  const TEXTS = {
    item: [
      ['ja', '特長の部品の項目を追加して'],
      ['en', 'Add a features section item'],
      ['ko', '특징 섹션의 항목을 추가해 주세요'],
    ],
    heading: [
      ['ja', '特長の部品の見出しを追加して'],
      ['en', "Add the features section's heading"],
      ['ko', '특징 섹션의 제목을 추가해 주세요'],
    ],
    button: [
      ['ja', 'メインビジュアルの部品のボタンを追加して'],
      ['en', "Add the hero section's button"],
      ['ko', '히어로 섹션의 버튼을 추가해 주세요'],
    ],
  } as const;
  cases([
    ...TEXTS.item.map(
      ([l, instruction]): Case => ({
        name: `${l}: a new section instead of an item`,
        body: { instruction, scope: [`section:${FEAT}`] },
        wrong: out([addFeatures()], `section:${FEAT}`),
        right: out([withItem()], `section:${FEAT}`),
        delta: [P(FEAT, 'props.items[]')],
        check: (d) => expect(types(d)).toEqual(['hero', 'features', 'text']),
      }),
    ),
    ...TEXTS.heading.map(
      ([l, instruction]): Case => ({
        name: `${l}: a new section instead of a heading`,
        doc: headless(FEAT),
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([addFeatures()], `page:${HOME}`),
        right: out([update(FEAT, { heading: '特長' })], `page:${HOME}`),
        delta: [P(FEAT, 'props.heading')],
        check: (d) => expect(types(d)).toEqual(['hero', 'features', 'text']),
      }),
    ),
    ...TEXTS.button.map(
      ([l, instruction]): Case => ({
        name: `${l}: a new section instead of a button`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([addText()], `section:${HERO}`),
        right: out([update(HERO, { secondaryCta: cta('相談する') })], `section:${HERO}`),
        delta: [P(HERO, 'props.secondaryCta')],
        check: (d) => expect(types(d)).toEqual(['hero', 'features', 'text']),
      }),
    ),
  ]);

  it('another section selected, or no such section on the page: asks without inference', async () => {
    for (const [, instruction] of [...TEXTS.item, ...TEXTS.heading])
      for (const scope of [`section:${HERO}`, `page:${CONT}`])
        await expectAsks({ instruction, scope: [scope] });
    for (const [, instruction] of TEXTS.button)
      for (const scope of [`section:${FEAT}`, `page:${CONT}`])
        await expectAsks({ instruction, scope: [scope] });
  });

  it('wording without a part to put it in: asks without inference in every scope', async () => {
    for (const instruction of [
      '特長に「保証あり」を追加して',
      'Add "Warranty" to the features section',
      '특징 섹션에 "보증 포함"을 추가해 주세요',
    ])
      for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
        await expectAsks({ instruction, scope: [scope] });
  });
});

describe('Round 13, P1-C-001: the owner is named by another word than a section type', () => {
  const VOICE = 'sec_voic000001';
  const SERVICE = 'sec_serv000001';
  const HEADINGS = {
    ja: ['お客様の声', 'サービス内容'],
    en: ['Testimonials', 'Our services'],
    ko: ['고객 후기', '서비스 안내'],
  } as const;
  /** The home page with two more lists of cards, so that the type alone doesn't say which one is meant */
  const lists = (l: Loc) => () => {
    const d = editFixtureDoc();
    const home = d.pages[0]!;
    const like = home.sections.find((x) => x.id === FEAT)!;
    [VOICE, SERVICE].forEach((id, i) => {
      const copy = structuredClone(like);
      copy.id = id;
      Object.assign(copy.props, {
        heading: HEADINGS[l][i],
        items: [{ id: `itm_${id.slice(4)}`, title: '既存の項目', body: '説明' }],
      });
      home.sections.push(copy);
    });
    return d;
  };
  const newItem = { id: 'itm_new0000001', title: '新しい項目', body: '説明' };
  const into = (l: Loc, id: string) =>
    update(id, { items: [...(props(lists(l)(), id).items as unknown[]), newItem] });
  const ADD = [
    ['ja', 'お客様の声に項目を追加して'],
    ['en', 'Add an item to the testimonials'],
    ['ko', '고객 후기 섹션에 항목을 추가해 주세요'],
  ] as const;
  const FIVE = ['hero', 'features', 'text', 'features', 'features'];
  /** The whole site: the API takes a proposal only with a scope */
  const WHOLE: Pick<Body, 'mode' | 'scope'>[] = [
    { mode: 'apply' },
    { mode: 'apply', scope: ['site'] },
    { mode: 'propose', scope: ['site'] },
  ];
  cases([
    ...ADD.map(
      ([l, instruction]): Case => ({
        name: `${l}: the item in another list of the page`,
        doc: lists(l),
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([into(l, FEAT)], `page:${HOME}`),
        right: out([into(l, VOICE)], `page:${HOME}`),
        delta: [P(VOICE, 'props.items[]')],
        check: (d) => expect(types(d)).toEqual(FIVE),
      }),
    ),
    ...(
      [
        ['ja', 'サービスに項目を追加して、お客様の声の見出しを「A」に変えて'],
        ['en', 'Add an item to our services and change the heading of the testimonials to "A"'],
        ['ko', '서비스에 항목을 추가하고 고객 후기의 제목을 "A"로 바꿔 주세요'],
      ] as const
    ).map(
      ([l, instruction]): Case => ({
        name: `${l}: the second change in the section of the first one`,
        doc: lists(l),
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([into(l, SERVICE), update(SERVICE, { heading: 'A' })], `page:${HOME}`),
        right: out([into(l, SERVICE), update(VOICE, { heading: 'A' })], `page:${HOME}`),
        delta: [P(SERVICE, 'props.items[]'), P(VOICE, 'props.heading')],
      }),
    ),
    ...(
      [
        ['ja', 'ファーストビューにボタンを追加して'],
        ['en', 'Add a button to the banner'],
        ['ko', '배너에 버튼을 추가해 주세요'],
      ] as const
    ).map(
      ([l, instruction]): Case => ({
        name: `${l}: a new section instead of a button in the main visual`,
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([addText()], `page:${HOME}`),
        right: out([update(HERO, { secondaryCta: cta('相談する') })], `page:${HOME}`),
        delta: [P(HERO, 'props.secondaryCta')],
        check: (d) => expect(types(d)).toEqual(['hero', 'features', 'text']),
      }),
    ),
  ]);

  it('nothing is selected and the search returns another section: only the named one can get the item', async () => {
    for (const [l, instruction] of ADD)
      for (const whole of WHOLE)
        for (const repaired of [true, false]) {
          await site(lists(l)());
          const was = await snapshot();
          requests.length = 0;
          const wrong = out([into(l, FEAT)], `section:${FEAT}`);
          scripted = [
            { status: 'ok', targets: [`section:${FEAT}`] },
            wrong,
            repaired ? out([into(l, VOICE)], `section:${VOICE}`) : wrong,
          ];
          const run = await edit({ instruction, ...whole });
          expect(requests, instruction).toHaveLength(3);
          if (repaired)
            expect((await result(was, run.id, whole.mode!)).delta).toEqual([
              P(VOICE, 'props.items[]'),
            ]);
          else {
            expect(run.error?.code).toBe('ai_out_of_scope');
            await expectNothingSaved(was, run.id);
          }
        }
  });

  it('no section has the name, or it is not in the selection: asks without inference', async () => {
    for (const [l, instruction] of ADD) {
      for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
        await expectAsks({ instruction, scope: [scope] });
      for (const scope of [`section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
        await expectAsks({ instruction, scope: [scope] }, lists(l)());
    }
    // The known word "pricing" is no section type
    for (const instruction of [
      '料金の部品の項目を追加して',
      "Add the pricing section's item",
      '가격 섹션의 항목을 추가해 주세요',
      'フッターにボタンを追加して',
      'Add a button to the footer',
      '푸터에 버튼을 추가해 주세요',
    ])
      for (const scope of [`page:${HOME}`, `section:${HERO}`])
        await expectAsks({ instruction, scope: [scope] });
  });

  it('nothing is selected and no section has the name: asks after the search, without an edit inference', async () => {
    for (const [, instruction] of ADD)
      for (const whole of WHOLE) {
        await site();
        const was = await snapshot();
        requests.length = 0;
        scripted = [{ status: 'ok', targets: [`section:${FEAT}`] }];
        const run = await edit({ instruction, ...whole });
        expect({ status: run.status, calls: requests.map((r) => r.schemaName) }).toEqual({
          status: 'needs_input',
          calls: ['site_locate'],
        });
        await expectNothingSaved(was, run.id);
      }
  });

  it('something is added to an item, or a new section to a named one: asks without inference', async () => {
    for (const instruction of [
      '各項目に説明を追加して',
      'Add a description to each item',
      '각 항목에 설명을 추가해 주세요',
      'フッターに部品を1つ追加して',
      'Add a FAQ section to the footer',
      '푸터에 자주 묻는 질문 섹션을 추가해 주세요',
    ])
      for (const scope of [`page:${HOME}`, `section:${FEAT}`])
        await expectAsks({ instruction, scope: [scope] });
  });

  describe('a change, a move, a hide or a removal names the section', () => {
    const drop = (sectionId: string) => ({ op: 'remove_section', pageId: HOME, sectionId });
    const hide = (sectionId: string) => ({
      op: 'set_section_layout',
      pageId: HOME,
      sectionId,
      device: 'mobile',
      layout: { hidden: true },
    });
    const order = (d: SiteDocument) => d.pages[0]!.sections.map((x) => x.id);
    /** The kinds of a request: the operation, what it changes, and what is left of the page */
    const KINDS = {
      removal: {
        op: (id: string) => drop(id),
        delta: [SECTIONS],
        after: [HERO, FEAT, TEXT, SERVICE],
        texts: {
          ja: 'お客様の声の部品を削除して',
          en: 'Delete the testimonials section',
          ko: '고객 후기 섹션을 삭제해 주세요',
        },
      },
      heading: {
        op: (id: string) => update(id, { heading: 'A' }),
        delta: [P(VOICE, 'props.heading')],
        after: [HERO, FEAT, TEXT, VOICE, SERVICE],
        texts: {
          ja: 'お客様の声の見出しを「A」に変えて',
          en: 'Change the heading of the testimonials section to "A"',
          ko: '고객 후기의 제목을 "A"로 바꿔 주세요',
        },
      },
      move: {
        op: (id: string) => moveSection(id, 0),
        delta: [SECTIONS],
        after: [VOICE, HERO, FEAT, TEXT, SERVICE],
        texts: {
          ja: 'お客様の声を一番上に移動して',
          en: 'Move the testimonials to the top',
          ko: '고객 후기를 맨 위로 옮겨 주세요',
        },
      },
      hide: {
        op: (id: string) => hide(id),
        delta: [P(VOICE, 'layout')],
        after: [HERO, FEAT, TEXT, VOICE, SERVICE],
        texts: {
          ja: 'お客様の声をスマホで非表示にして',
          en: 'Hide the testimonials on mobile',
          ko: '고객 후기를 모바일에서 숨겨 주세요',
        },
      },
    } as const;
    const LANGS = ['ja', 'en', 'ko'] as const;
    const ALSO = {
      ja: '特長に項目を追加して、お客様の声の部品を削除して',
      en: 'Add an item to the features section and delete the testimonials section',
      ko: '특징에 항목을 추가하고, 고객 후기 섹션을 삭제해 주세요',
    } as const;
    /** Only one section is of the type "features" */
    const mixed = (l: Loc) => () => {
      const d = lists(l)();
      for (const x of d.pages[0]!.sections)
        if (x.id === VOICE || x.id === SERVICE)
          Object.assign(x, {
            type: 'cases',
            props: {
              heading: props(d, x.id).heading,
              items: [{ id: `itm_${x.id.slice(4)}`, title: '既存の事例', summary: '説明' }],
            },
          });
      return d;
    };
    cases([
      ...LANGS.map(
        (l): Case => ({
          name: `${l}: an item for the features, and the features are removed`,
          doc: mixed(l),
          body: { instruction: ALSO[l], scope: [`page:${HOME}`] },
          wrong: out([drop(FEAT)], `page:${HOME}`),
          right: out([into(l, FEAT), drop(VOICE)], `page:${HOME}`),
          delta: [P(FEAT, 'props.items[]'), SECTIONS],
        }),
      ),
      ...Object.entries(KINDS).flatMap(([kind, k]) =>
        LANGS.map(
          (l): Case => ({
            name: `${l}: ${kind} of the features instead`,
            doc: lists(l),
            body: { instruction: k.texts[l], scope: [`page:${HOME}`] },
            wrong: out([k.op(FEAT)], `page:${HOME}`),
            right: out([k.op(VOICE)], `page:${HOME}`),
            delta: [...k.delta],
            check: (d) => expect(order(d)).toEqual(k.after),
          }),
        ),
      ),
      ...LANGS.map(
        (l): Case => ({
          name: `${l}: the named section is selected, and another one is removed`,
          doc: lists(l),
          body: { instruction: KINDS.removal.texts[l], scope: [`section:${VOICE}`] },
          wrong: out([drop(FEAT)], `section:${VOICE}`),
          right: out([drop(VOICE)], `section:${VOICE}`),
          delta: [SECTIONS],
          check: (d) => expect(order(d)).toEqual(KINDS.removal.after),
        }),
      ),
      ...LANGS.map(
        (l): Case => ({
          name: `${l}: an item for the features, and the other list is removed`,
          doc: mixed(l),
          body: { instruction: ALSO[l], scope: [`page:${HOME}`] },
          wrong: out([into(l, FEAT), drop(SERVICE)], `page:${HOME}`),
          right: out([into(l, FEAT), drop(VOICE)], `page:${HOME}`),
          delta: [P(FEAT, 'props.items[]'), SECTIONS],
          check: (d) => expect(order(d)).toEqual(KINDS.removal.after),
        }),
      ),
    ]);

    for (const l of LANGS) {
      it(`${l}: nothing is selected and the search returns another section: only the named one can change`, async () => {
        for (const kind of ['removal', 'heading'] as const)
          for (const whole of WHOLE)
            for (const repaired of [true, false]) {
              const { op, delta, texts } = KINDS[kind];
              await site(lists(l)());
              const was = await snapshot();
              requests.length = 0;
              const wrong = out([op(FEAT)], `section:${FEAT}`);
              scripted = [
                { status: 'ok', targets: [`section:${FEAT}`] },
                wrong,
                repaired ? out([op(VOICE)], `section:${VOICE}`) : wrong,
              ];
              const run = await edit({ instruction: texts[l], ...whole });
              expect(requests, texts[l]).toHaveLength(3);
              if (repaired)
                expect((await result(was, run.id, whole.mode!)).delta).toEqual([...delta]);
              else {
                expect(run.error?.code).toBe('ai_out_of_scope');
                await expectNothingSaved(was, run.id);
              }
            }
      });

      it(`${l}: no section has the name: asks without inference, whatever is selected`, async () => {
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
          await expectAsks({ instruction: KINDS.removal.texts[l], scope: [scope] });
        for (const instruction of [
          KINDS.heading.texts[l],
          KINDS.move.texts[l],
          KINDS.hide.texts[l],
          ALSO[l],
        ])
          for (const scope of [`page:${HOME}`, `section:${FEAT}`])
            await expectAsks({ instruction, scope: [scope] });
      });

      it(`${l}: the section is not the selected one: asks without inference`, async () => {
        for (const kind of ['removal', 'heading', 'move', 'hide'] as const)
          for (const scope of [`section:${FEAT}`, `page:${CONT}`])
            await expectAsks({ instruction: KINDS[kind].texts[l], scope: [scope] }, lists(l)());
      });

      it(`${l}: two sections have the name: asks without inference`, async () => {
        for (const kind of ['removal', 'heading'] as const) {
          const d = lists(l)();
          props(d, TEXT).heading = props(d, VOICE).heading;
          await expectAsks({ instruction: KINDS[kind].texts[l], scope: [`page:${HOME}`] }, d);
        }
      });
    }

    it('nothing is selected and no section has the name: asks after the search, without an edit inference', async () => {
      for (const kind of ['removal', 'heading', 'hide'] as const)
        for (const l of LANGS)
          for (const whole of WHOLE) {
            await site();
            const was = await snapshot();
            requests.length = 0;
            scripted = [{ status: 'ok', targets: [`section:${FEAT}`] }];
            const run = await edit({ instruction: KINDS[kind].texts[l], ...whole });
            expect({ status: run.status, calls: requests.map((r) => r.schemaName) }).toEqual({
              status: 'needs_input',
              calls: ['site_locate'],
            });
            await expectNothingSaved(was, run.id);
          }
    });

    it('a button, an image or an item of a section that is not there: asks without inference', async () => {
      for (const instruction of [
        'お客様の声のボタンの文言を「A」に変えて',
        'フッターのボタンを削除して',
        'お客様の声の項目の順番を入れ替えて',
        'Change the button label of the testimonials section to "A"',
        'Remove the button in the footer',
        'Reorder the items in the testimonials',
        '고객 후기의 버튼 문구를 "A"로 바꿔 주세요',
        '푸터의 버튼을 삭제해 주세요',
        '고객 후기의 항목 순서를 바꿔 주세요',
      ])
        await expectAsks({ instruction, scope: [`page:${HOME}`] });
    });
  });
});

describe('Round 13, P1-C-006: a section added at a place', () => {
  const EXISTING = [
    ['ja', '特長の部品を一番上に追加して'],
    ['en', 'Add another features section at the top'],
    ['ko', '특징 섹션을 맨 위에 추가해 주세요'],
  ] as const;
  const ABSENT = [
    ['ja', 'よくある質問の部品を一番上に追加して'],
    ['en', 'Add a FAQ section at the top'],
    ['ko', '자주 묻는 질문 섹션을 맨 위에 추가해 주세요'],
  ] as const;
  const COUNTED = [
    ['ja', 'よくある質問の部品を2番目に追加して'],
    ['en', 'Add a FAQ section as the second section'],
    ['ko', '자주 묻는 질문 섹션을 두 번째에 추가해 주세요'],
  ] as const;
  const COUNTED_MOVE = [
    ['ja', '特長の部品を3番目に移動して'],
    ['en', 'Move the features section to third place'],
    ['ko', '특징 섹션을 세 번째로 옮겨 주세요'],
  ] as const;
  cases([
    ...EXISTING.flatMap(([l, instruction]) =>
      [`page:${HOME}`, `section:${FEAT}`].map(
        (scope): Case => ({
          name: `${l} ${scope}: the existing section is moved and nothing is added`,
          body: { instruction, scope: [scope] },
          wrong: out([moveSection(FEAT, 0)], scope),
          right: out([addFeatures({ index: 0 })], scope),
          delta: [SECTIONS],
          check: (d) => {
            expect(types(d)).toEqual(['features', 'hero', 'features', 'text']);
            expect(d.pages[0]!.sections[2]!.id).toBe(FEAT);
          },
        }),
      ),
    ),
    ...ABSENT.map(
      ([l, instruction]): Case => ({
        name: `${l}: a type that is not on the page, added at the wrong place`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([addFaq()], `section:${HERO}`),
        right: out([{ ...addFaq(), index: 0 }], `section:${HERO}`),
        delta: [SECTIONS],
        check: (d) => expect(types(d)).toEqual(['faq', 'hero', 'features', 'text']),
      }),
    ),
    // A place that is counted from the top
    ...COUNTED.map(
      ([l, instruction]): Case => ({
        name: `${l}: the second place, added at the end`,
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([addFaq()], `page:${HOME}`),
        right: out([{ ...addFaq(), index: 1 }], `page:${HOME}`),
        delta: [SECTIONS],
        check: (d) => expect(types(d)).toEqual(['hero', 'faq', 'features', 'text']),
      }),
    ),
    ...COUNTED_MOVE.map(
      ([l, instruction]): Case => ({
        name: `${l}: an existing section moved to another place than the third`,
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([moveSection(FEAT, 0)], `page:${HOME}`),
        right: out([moveSection(FEAT, 2)], `page:${HOME}`),
        delta: [SECTIONS],
        check: (d) => expect(types(d)).toEqual(['hero', 'text', 'features']),
      }),
    ),
  ]);

  it('a place that the page does not have, or for an item: asks without inference', async () => {
    for (const instruction of [
      'よくある質問の部品を9番目に追加して',
      'Add a FAQ section second from the bottom',
      '자주 묻는 질문 섹션을 두 번째와 세 번째에 추가해 주세요',
      '項目を2番目に追加して',
      'Add an item as the first item',
      '항목을 두 번째에 추가해 주세요',
    ])
      await expectAsks({ instruction, scope: [`page:${HOME}`] });
  });
});

describe('Round 13, feedback 2 and 3: compound requests and added buttons', () => {
  const both = (heading: string, faq = 'よくある質問') => [update(HERO, { heading }), addFaq(faq)];
  cases([
    ...(
      [
        ['ja', '見出しを「新しい光」に変えて、よくある質問の部品を追加して', '新しい光'],
        ['en', 'Change the heading to "New Light" and add a FAQ section', 'New Light'],
      ] as const
    ).map(
      ([l, instruction, heading]): Case => ({
        name: `${l}: only half of "change the heading and add a section"`,
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([addFaq()], `page:${HOME}`),
        right: out(both(heading), `page:${HOME}`),
        delta: [P(HERO, 'props.heading'), SECTIONS],
        check: (d) => {
          expect(props(d, HERO).heading).toBe(heading);
          expect(types(d)).toEqual(['hero', 'features', 'text', 'faq']);
        },
      }),
    ),
    ...(
      [
        ['ja', '「製品を見る」という製品ページにリンクするボタンを追加して', '製品を見る'],
        ['en', 'Add a button "See Products" linking to the product page', 'See Products'],
      ] as const
    ).map(
      ([l, instruction, label]): Case => ({
        name: `${l}: the right destination with another label`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([update(HERO, { secondaryCta: cta('違う文言', PROD) })], `section:${HERO}`),
        right: out([update(HERO, { secondaryCta: cta(label, PROD) })], `section:${HERO}`),
        delta: [P(HERO, 'props.secondaryCta')],
        check: (d) => expect(props(d, HERO).secondaryCta).toEqual(cta(label, PROD)),
      }),
    ),
  ]);

  it('a link to a page that does not exist: asks without inference', async () => {
    for (const instruction of [
      'Add a button "Careers" linking to the careers page',
      '採用ページにリンクするボタンを追加して',
      '채용 페이지로 연결되는 버튼을 추가해 주세요',
    ])
      await expectAsks({ instruction, scope: [`section:${HERO}`] });
  });
});

describe('Round 13, feedback 3: where a button leads, and pages named in Japanese with kana', () => {
  const primary = (o: Props) =>
    update(HERO, { primaryCta: { ...(props(editFixtureDoc(), HERO).primaryCta as Props), ...o } });
  const toProduct = { action: { type: 'page', pageId: PROD } };
  cases([
    ...(
      [
        ['ja', '「相談する」というお問い合わせページへのボタンを追加して', '相談する'],
        ['en', 'Add a button "Get in touch" linking to contact', 'Get in touch'],
        ['ko', '"문의하기"라는 문의로 연결되는 버튼을 추가해 주세요', '문의하기'],
      ] as const
    ).map(
      ([l, instruction, label]): Case => ({
        name: `${l}: a new button with the right label that leads to another page`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([update(HERO, { secondaryCta: cta(label, PROD) })], `section:${HERO}`),
        right: out([update(HERO, { secondaryCta: cta(label, CONT) })], `section:${HERO}`),
        delta: [P(HERO, 'props.secondaryCta')],
        check: (d) => expect(props(d, HERO).secondaryCta).toEqual(cta(label, CONT)),
      }),
    ),
    ...(
      [
        ['ja', 'ボタンを押したら製品ページに飛ぶようにして'],
        ['en', 'Change the hero button to go to the product page'],
        ['ko', '버튼 링크를 제품으로 바꿔 주세요'],
      ] as const
    ).map(
      ([l, instruction]): Case => ({
        name: `${l}: another label instead of the link that was asked for`,
        body: { instruction, scope: [`section:${HERO}`] },
        wrong: out([primary({ label: '製品を見る' })], `section:${HERO}`),
        right: out([primary(toProduct)], `section:${HERO}`),
        delta: [P(HERO, 'props.primaryCta.action.pageId')],
        check: (d) => expect(props(d, HERO).primaryCta).toMatchObject(toProduct),
      }),
    ),
  ]);

  it('a destination that is not on this site: asks without inference', async () => {
    for (const instruction of [
      '「フォローする」というInstagramにリンクするボタンを追加して',
      'Change the button label to "Follow us" and link it to Instagram',
      '인스타그램으로 연결되는 버튼이 있는 CTA 섹션을 추가해 주세요',
    ])
      for (const scope of [`page:${HOME}`, `section:${HERO}`])
        await expectAsks({ instruction, scope: [scope] });
  });

  it('another page is named, must stay as it is, or should be deleted: asks without inference', async () => {
    await expectAsks({
      instruction: 'お問い合わせページの見出しを「ご相談」に変えて',
      scope: [`page:${HOME}`],
    });
    await expectAsks({
      instruction: 'お問い合わせページは変えないで、見出しを「ご相談」に変えて',
      scope: [`page:${CONT}`],
    });
    await expectAsks({ instruction: 'お問い合わせページを消して', scope: [`page:${CONT}`] });
  });
});

describe('Round 13, feedback 1: only a run that still owns the request stores or reports a result', () => {
  const heading = out([update(HERO, { heading: '新しい光' })], `section:${HERO}`);
  const body: Body = {
    instruction: '見出しを「新しい光」に変えて',
    scope: [`section:${HERO}`],
    contentLocale: 'ja',
  };
  const MODES = ['apply', 'propose'] as const;
  /**
   * Runs the handler alone and calls `atSave` when it opens the transaction that stores the result: after the reply was
   * received, checked and paid for (the first transaction after the reply settles the cost, the second one stores)
   */
  async function saving(
    mode: 'apply' | 'propose',
    atSave: (x: { runId: string; ctl: AbortController }) => Promise<void>,
  ) {
    await site();
    const { run, job } = await request({ ...body, mode });
    const was = await snapshot();
    const ctl = new AbortController();
    let replied = false;
    let opened = 0;
    onReply = () => {
      replied = true;
      return heading;
    };
    const hooked = new Proxy(db, {
      get(target, key) {
        if (key !== 'transaction') return Reflect.get(target, key, target) as unknown;
        return async (...args: Parameters<typeof db.transaction>) => {
          if (replied && ++opened === 2) await atSave({ runId: run.id, ctl });
          return target.transaction(...args);
        };
      },
    });
    const done = await createAiRunHandler({ provider })
      .run({ job: { ...job, attempts: 1 }, db: hooked, signal: ctl.signal })
      .then(
        (value) => ({ value, thrown: null }),
        (err: unknown) => ({ value: null, thrown: err as JobError }),
      );
    await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
    expect(opened).toBeGreaterThanOrEqual(2);
    return { run, was, done, row: await runRow(run.id) };
  }
  /** Another transaction holds the run while the result is being stored; the interruption arrives during that wait */
  async function whileLocked(runId: string, interrupt: () => void) {
    let locked!: () => void;
    let release!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const released = new Promise<void>((r) => (release = r));
    const holder = org(async (tx) => {
      await tx.select({ id: aiRuns.id }).from(aiRuns).where(eq(aiRuns.id, runId)).for('update');
      locked();
      await released;
    });
    await isLocked;
    void (async () => {
      for (let i = 0; i < 100; i++) {
        const r = await db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
        );
        if (r.rows[0]!.n > 0) break;
        await new Promise((res) => setTimeout(res, 20));
      }
      interrupt();
      release();
      await holder;
    })();
  }

  for (const mode of MODES)
    for (const [code, status] of [
      ['timeout', 'queued'],
      ['cancelled', 'cancelled'],
      ['lock_lost', 'running'],
    ] as const)
      it(`${mode}: ${code} arrives while the result waits for the run's row: nothing is stored or reported`, async () => {
        const r = await saving(mode, ({ runId, ctl }) =>
          whileLocked(runId, () =>
            ctl.abort(new JobError('interrupted', code, code === 'timeout')),
          ),
        );
        expect(r.done.value).toBeNull();
        expect(r.done.thrown?.code).toBe(code === 'timeout' ? 'ai_timeout' : code);
        await expectNothingSaved(r.was, r.run.id);
        expect(r.row.status).toBe(status);
        // The inference is counted once, unless another worker owns the run
        expect(r.row.calls).toBe(code === 'lock_lost' ? 0 : 1);
      });

  for (const mode of MODES)
    it(`${mode}: another worker took the run over before the result was stored: lock_lost, and nothing is stored`, async () => {
      const r = await saving(mode, async ({ runId }) => {
        await org((tx) => tx.update(aiRuns).set({ attempts: 2 }).where(eq(aiRuns.id, runId)));
      });
      expect(r.done.thrown?.code).toBe('lock_lost');
      await expectNothingSaved(r.was, r.run.id);
      expect(r.row.status).toBe('running');
      expect(r.row.summary).toBeNull();
    });

  for (const [name, reply] of [
    ['asks', { status: 'needs_input', questions: ['どの見出しですか'] }],
    ['refuses', { status: 'refused', reason: '対応していません' }],
    ['has no usable answer', { status: 'unknown' }],
    ['has the same edit', heading],
  ] as const)
    it(`another worker took the run over and finished it, then the first one ${name}: the run counts only the inference of its own worker`, async () => {
      await site();
      const { run, job } = await request(body);
      const work = (attempts: number) =>
        createAiRunHandler({ provider }).run({
          job: { ...job, attempts },
          db,
          signal: new AbortController().signal,
        });
      let taken = false;
      let second = false;
      onReply = async () => {
        if (second) return heading;
        if (!taken) {
          taken = second = true;
          await work(2);
          second = false;
        }
        return reply;
      };
      await work(1).catch(() => undefined);
      await db.execute(sql`update jobs set status = 'cancelled' where id = ${job.id}`);
      const row = await runRow(run.id);
      expect(row).toMatchObject({
        status: 'succeeded',
        attempts: 2,
        calls: 1,
        inputTokens: 400,
        outputTokens: 80,
      });
      expect(row.questions ?? []).toEqual([]);
      // What the first worker used is not lost: every inference has its own record, and the cost is their sum
      const ledger = await org((tx) =>
        tx.select().from(aiRunCalls).where(eq(aiRunCalls.runId, run.id)),
      );
      expect(ledger).toHaveLength(requests.length);
      expect(new Set(ledger.map((c) => c.attempt))).toEqual(new Set([1, 2]));
      expect(row.costMicroYen).toBe(ledger.reduce((n, c) => n + (c.costMicroYen ?? 0), 0));
    });

  for (const mode of MODES)
    it(`${mode}: the user cancelled before the result was stored: reported as cancelled, never as stored`, async () => {
      const r = await saving(mode, async ({ runId }) => {
        await org((tx) =>
          tx.update(aiRuns).set({ status: 'cancelled' }).where(eq(aiRuns.id, runId)),
        );
      });
      expect(r.done).toEqual({ value: { status: 'cancelled' }, thrown: null });
      await expectNothingSaved(r.was, r.run.id);
      expect(r.row.status).toBe('cancelled');
      expect(r.row.calls).toBe(1);
    });

  it('control: without an interruption the result is stored once and reported', async () => {
    for (const mode of MODES) {
      const r = await saving(mode, async () => undefined);
      expect(r.done.value).toEqual({ status: mode === 'apply' ? 'succeeded' : 'proposed' });
      expect((await result(r.was, r.run.id, mode)).delta).toEqual([P(HERO, 'props.heading')]);
      expect(r.row.calls).toBe(1);
    }
  });
});

describe("Round 13, feedback 4: the page limit behind a draft job's time limit", () => {
  const KINDS = ['home', 'product', 'service', 'case', 'about', 'custom'] as const;
  const planWith = (n: number, family: BriefPlanOk['family'], contact: boolean): BriefPlanOk => ({
    status: 'ok',
    siteName: 'Lighting',
    goal: 'More requests for documents',
    audience: 'Shop owners',
    primaryAction: 'document_request',
    family,
    scene: { subject: 'Ring light' },
    messages: ['Dimmable ring light'],
    pages: KINDS.slice(0, n).map((kind, i) => ({
      key: `p${i}`,
      kind: contact && n > 1 && i === n - 1 ? ('contact' as const) : kind,
      sections: i
        ? (['hero', 'text', 'cta'] as const).slice()
        : (['hero', 'features'] as const).slice(),
    })),
    cta: { label: 'Request documents' },
  });

  /** Every number of pages the planning schema allows, for each family, with and without a contact page */
  const plans = () =>
    (Object.keys(FAMILY_GUIDES) as BriefPlanOk['family'][]).flatMap((family) =>
      [false, true].flatMap((contact) =>
        [1, 2, 3, 4, 5, 6].map((n) => {
          const plan = planWith(n, family, contact);
          return {
            name: `${family}, ${n} pages${contact ? ' with a contact page' : ''}`,
            plan,
            grounded: groundPlan(plan, lightingFacts(), [], 'ja'),
          };
        }),
      ),
    );

  it("the job's time limit covers every page that a plan can become", () => {
    config({ AI_RENDER_REVIEW: 'off' });
    const c = getConfig();
    for (const { name, grounded } of plans()) {
      // One planning call, then the pages in groups; each call can be repeated once
      const steps = 1 + Math.ceil(grounded.pages.length / c.AI_P1_PAGE_CONCURRENCY);
      expect(jobTimeoutMs('draft', false), name).toBeGreaterThanOrEqual(
        c.AI_TIMEOUT_MS * 2 * steps + 30_000,
      );
    }
  });

  it('the planning schema, the grounded plan and the time limit share one page limit', () => {
    const page = { key: 'p', kind: 'custom', sections: ['text'] };
    const input = (n: number) => ({
      ...planWith(1, 'product_turntable', false),
      pages: Array.from({ length: n }, (_, i) => ({ ...page, key: `p${i}` })),
    });
    expect(BriefPlan.safeParse(input(P1_MAX_PAGES)).success).toBe(true);
    expect(BriefPlan.safeParse(input(P1_MAX_PAGES + 1)).success).toBe(false);
    for (const { name, grounded } of plans())
      expect(grounded.pages.length, name).toBeLessThanOrEqual(P1_MAX_PAGES);
  });

  it('every plan keeps its pages and gets exactly one page with a form, never the home page', () => {
    for (const { name, plan, grounded } of plans()) {
      expect(
        grounded.pages.map((p) => p.key),
        name,
      ).toEqual(expect.arrayContaining(plan.pages.map((p) => p.key)));
      const forms = grounded.pages.filter((p) => p.sections.includes('contact_form'));
      expect(
        forms.map((p) => p.key),
        name,
      ).toEqual([grounded.formKey]);
      expect(forms[0]!.home, name).toBe(false);
      // The page with the form does not send visitors to itself
      expect(forms[0]!.sections, name).not.toContain('cta');
    }
  });
});

/*
 * Round 14 of the independent audit, through the same path. The tables of sentences are in ai/p1/contract.r14.test.ts.
 */
describe('Round 14, P1-C-007: a part that is put, made or needed in a named section', () => {
  const VOICE = 'sec_voic000001';
  /** The home page with a second list of cards, which has the name as its heading */
  const voices = (heading: string) => () => {
    const d = editFixtureDoc();
    const home = d.pages[0]!;
    const copy = structuredClone(home.sections.find((x) => x.id === FEAT)!);
    copy.id = VOICE;
    Object.assign(copy.props, {
      heading,
      items: [{ id: 'itm_voic000001', title: '既存の項目', body: '説明' }],
    });
    home.sections.push(copy);
    return d;
  };
  const newItem = { id: 'itm_new0000001', title: '新しい項目', body: '説明' };
  const into = (d: SiteDocument, id: string) =>
    update(id, { items: [...(props(d, id).items as unknown[]), newItem] });
  const TEXTS = [
    ['ja', 'お客様の声', 'お客様の声に項目を入れて'],
    ['en', 'Testimonials', 'Put an item in the Testimonials section'],
    ['ko', '고객 후기', '고객 후기 섹션에 항목을 하나 만들어 주세요'],
  ] as const;
  cases(
    TEXTS.map(([l, heading, instruction]): Case => {
      const doc = voices(heading);
      return {
        name: `${l}: the item in the other list of the page`,
        doc,
        body: { instruction, scope: [`page:${HOME}`] },
        wrong: out([into(doc(), FEAT)], `page:${HOME}`),
        right: out([into(doc(), VOICE)], `page:${HOME}`),
        delta: [P(VOICE, 'props.items[]')],
      };
    }),
  );

  it('the named place is not in the selection, or not on the site: asks without inference', async () => {
    for (const [, heading, instruction] of TEXTS) {
      await expectAsks({ instruction, scope: [`section:${FEAT}`] }, voices(heading)());
      await expectAsks({ instruction, scope: [`page:${HOME}`] });
    }
    for (const instruction of [
      'フッターにボタンを置いて',
      'Put a button in the "Footer" section',
      '버튼을 푸터에 놓아 주세요',
    ])
      await expectAsks({ instruction, scope: [`page:${HOME}`] });
  });
});

describe('the questions in Korean', () => {
  it.each([
    ['이미지를 삭제해 주세요', '삭제할 이미지가 없습니다.'],
    ['메인 비주얼에 메뉴를 추가해 주세요', '메뉴는 메인 비주얼 섹션에 추가할 수 없습니다'],
    ['제목을 삭제해 주세요', '제목이 필요해서 삭제할 수 없습니다. 새 제목을 적거나'],
  ])('particles fit the word before them: %s', async (instruction, text) => {
    await site();
    const run = await edit({ instruction, scope: [`page:${HOME}`], responseLocale: 'ko' });
    expect(run.status).toBe('needs_input');
    expect(run.questions?.join(' ')).toContain(text);
  });
});

/*
 * Round 15: requests whose contract itself was wrong, through the same path. The right output was refused, and the wrong one was saved
 * after the repair. The tables of sentences are in ai/p1/contract.r15.test.ts.
 */
describe('Round 15: words of a text, and what a text is to be like', () => {
  cases([
    {
      name: 'a language is not the new wording of the heading',
      body: { instruction: '見出しを英語にして', scope: [`section:${HERO}`] },
      wrong: out([update(HERO, { subheading: '英語' })], `section:${HERO}`),
      right: out([update(HERO, { heading: 'Quiet light for your room' })], `section:${HERO}`),
      delta: [P(HERO, 'props.heading')],
    },
    {
      name: 'the heading that is to stay is not called "変更なし"',
      body: {
        instruction: '本文を短くして、見出しは変更なしで',
        scope: [`section:${TEXT}`],
      },
      wrong: out([update(TEXT, { body: '短い本文です', heading: '変更なし' })], `section:${TEXT}`),
      right: out([update(TEXT, { body: '短い本文です' })], `section:${TEXT}`),
      delta: [P(TEXT, 'props.body')],
    },
    {
      name: 'words that leave the body do not take the section with them',
      body: {
        instruction: '本文から「照明設計から施工まで、」を削除して',
        scope: [`section:${TEXT}`],
      },
      wrong: out([{ op: 'remove_section', pageId: HOME, sectionId: TEXT }], `section:${TEXT}`),
      right: out([update(TEXT, { body: 'ひとつのチームで担当します。' })], `section:${TEXT}`),
      delta: [P(TEXT, 'props.body')],
    },
  ]);

  it('words to include in the body are asked back without inference, and the text stays', async () => {
    for (const instruction of [
      '本文の最後に「創業50年」と書いて',
      '本文に「創業50年」を含めて',
      'Include "Since 1970" in the body',
      'End the body with "Since 1970"',
      '본문에 "50년 전통"을 포함해 주세요',
    ])
      await expectAsks({ instruction, scope: [`section:${TEXT}`] });
  });
});

/** The home page of the fixture with a FAQ and a text that has the name as its heading */
const longPage = (named = 'お客様の声') => {
  const d = editFixtureDoc();
  const s = (id: string, type: string, p: Props) =>
    ({ id, type, props: p }) as unknown as SiteDocument['pages'][number]['sections'][number];
  d.pages[0]!.sections.push(
    s(PEOPLE, 'text', { heading: named, body: '使った人の話です' }),
    s(FAQ, 'faq', {
      heading: 'よくあるご質問',
      items: [
        { id: 'itm_faq0000001', question: '納期は？', answer: '4 週間です' },
        { id: 'itm_faq0000002', question: '保証は？', answer: '2 年です' },
      ],
    }),
  );
  return d;
};
const PEOPLE = 'sec_peop000001';
const FAQ = 'sec_faq0000001';
const laidOut = (sectionId: string, device: 'mobile' | 'desktop', layout: Props) => ({
  op: 'set_section_layout',
  pageId: HOME,
  sectionId,
  device,
  layout,
});
const removed = (sectionId: string) => ({ op: 'remove_section', pageId: HOME, sectionId });
const hidden = (id: string) => [
  laidOut(id, 'mobile', { hidden: true }),
  laidOut(id, 'desktop', { hidden: true }),
];
const toTop = (sectionId: string) => ({
  op: 'move_section',
  pageId: HOME,
  sectionId,
  toIndex: 0,
});
const NEW_QUESTION = { id: 'itm_newfaq0001', question: '送料は？', answer: '確認中です' };
/** The FAQ gets a new item, at the end or at an index */
const withItem = (at?: number) => {
  const items = [
    ...(longPage().pages[0]!.sections.find((x) => x.id === FAQ)!.props as { items: unknown[] })
      .items,
  ];
  items.splice(at ?? items.length, 0, NEW_QUESTION);
  return update(FAQ, { items });
};

describe('Round 15: exceptions and bans next to a change of the whole page', () => {
  const on = `page:${HOME}`;
  const right = out([update(TEXT, { body: '新しい本文です' })], on);
  const delta = [P(TEXT, 'props.body')];
  cases([
    {
      name: 'the excepted section is not removed',
      doc: longPage,
      body: { instruction: 'よくある質問を除いて、全体を書き直して', scope: [on] },
      wrong: out([removed(FAQ)], on),
      right,
      delta,
    },
    {
      name: 'the excepted headings are not the only thing that may change',
      body: { instruction: 'Rewrite everything besides the headings', scope: [on] },
      wrong: out([update(TEXT, { heading: '新しい見出し' })], on),
      right,
      delta,
    },
    {
      name: 'no new sections',
      body: { instruction: '페이지를 차분하게 바꿔 주세요. 새 섹션 없이요', scope: [on] },
      wrong: out([addText()], on),
      right,
      delta,
    },
    {
      name: 'the sections do not move on one device either',
      body: { instruction: "Make the page calmer. Don't move the sections.", scope: [on] },
      wrong: out([laidOut(TEXT, 'mobile', { order: -5 })], on),
      right,
      delta,
    },
  ]);

  it('a part whose direction nobody can read is asked back', async () => {
    for (const instruction of [
      '全体を書き直して、見出しは飛ばして',
      'Rewrite everything bar the headings',
      '전체를 다시 써 주세요. 제목은 빼 주세요',
    ])
      await expectAsks({ instruction, scope: [on] });
  });
});

describe('Round 15: two clauses about two sections', () => {
  const on = `page:${HOME}`;
  const layout = (d: SiteDocument, id: string) =>
    d.pages[0]!.sections.find((s) => s.id === id)!.layout ?? null;
  cases([
    {
      name: 'the hero is improved, and only the FAQ is hidden',
      doc: longPage,
      body: { instruction: 'Improve the hero and hide the FAQ', scope: [on] },
      wrong: out([...hidden(HERO), ...hidden(FAQ)], on),
      right: out([update(HERO, { subheading: '新しい説明です' }), ...hidden(FAQ)], on),
      delta: [P(HERO, 'props.subheading'), P(FAQ, 'layout')],
      check: (d) => {
        expect(layout(d, FAQ)).toEqual({ mobile: { hidden: true }, desktop: { hidden: true } });
        expect(layout(d, HERO)).toBeNull();
      },
    },
    {
      name: 'only the FAQ moves',
      doc: longPage,
      body: {
        instruction: '特長を分かりやすくして、よくある質問は一番上に移動して',
        scope: [on],
      },
      wrong: out([toTop(FEAT), toTop(FAQ)], on),
      right: out([toTop(FAQ)], on),
      delta: [`pages[${HOME}].sections[]`],
    },
  ]);

  it('a clause that only tells something is asked back', async () => {
    for (const instruction of [
      'メインビジュアルを直したので、よくある質問を隠して',
      'We rewrote the hero. Hide the FAQ.',
      '메인 비주얼을 바꿨으니 자주 묻는 질문을 숨겨 주세요',
    ])
      await expectAsks({ instruction, scope: [on] }, longPage());
  });
});

describe('Round 15: a section named by its heading, next to a clause that adds something', () => {
  const on = `page:${HOME}`;
  const items = `${P(FAQ, 'props.items')}[]`;
  cases([
    {
      name: 'the quoted section is hidden, not the FAQ that gets the item',
      doc: longPage,
      body: {
        instruction: 'よくある質問に項目を1つ入れて、「お客様の声」の部品を隠して',
        scope: [on],
      },
      wrong: out([withItem(), ...hidden(FAQ)], on),
      right: out([withItem(), ...hidden(PEOPLE)], on),
      delta: [items, P(PEOPLE, 'layout')],
    },
    {
      name: 'the quoted section is hidden, also when it comes first',
      doc: longPage,
      body: {
        instruction: 'Hide the "お客様の声" section and put an item in the FAQ',
        scope: [on],
      },
      wrong: out([...hidden(FAQ), withItem()], on),
      right: out([...hidden(PEOPLE), withItem()], on),
      delta: [items, P(PEOPLE, 'layout')],
    },
    {
      name: 'the quoted section stays as it is',
      doc: longPage,
      body: {
        instruction: '자주 묻는 질문에 항목을 추가하고 "お客様の声" 섹션은 그대로 두세요',
        scope: [on],
      },
      wrong: out([withItem(), update(PEOPLE, { body: '新しい本文です' })], on),
      right: out([withItem()], on),
      delta: [items],
    },
    {
      name: 'a wording is replaced in the section that has it',
      doc: longPage,
      body: {
        instruction: 'Hide the FAQ and rename "お客様の声" to "みんなの声"',
        scope: [on],
      },
      wrong: out([...hidden(FAQ), update(TEXT, { heading: 'みんなの声' })], on),
      right: out([...hidden(FAQ), update(PEOPLE, { heading: 'みんなの声' })], on),
      delta: [P(FAQ, 'layout'), P(PEOPLE, 'props.heading')],
    },
  ]);
});

describe('Round 15: "it" after an addition', () => {
  const on = `page:${HOME}`;
  const items = `${P(FAQ, 'props.items')}[]`;
  cases([
    {
      name: 'the new item is second, and the section stays where it is',
      doc: longPage,
      body: { instruction: 'よくある質問に項目を1つ追加して、2番目に置いて', scope: [on] },
      wrong: out([withItem(), toTop(FAQ)], on),
      right: out([withItem(1)], on),
      delta: [items],
    },
    {
      name: 'the new item is first, not last',
      doc: longPage,
      body: { instruction: 'Add an item to the FAQ and put it at the top', scope: [on] },
      wrong: out([withItem()], on),
      right: out([withItem(0)], on),
      delta: [items],
    },
  ]);

  it.each([
    'メインビジュアルにボタンを追加して、スマホでは隠して',
    'Add a button to the hero and hide it on mobile',
    'Put an image in the hero and hide it on mobile',
  ])('asks before anything is generated: %s', async (instruction) => {
    await expectAsks({ instruction, scope: [on] }, longPage());
  });
});

describe('Round 15: a section that is put on the page', () => {
  const on = `page:${HOME}`;
  const faq = {
    id: 'sec_newfaq0001',
    type: 'faq',
    props: { heading: 'ご質問', items: [NEW_QUESTION] },
  };
  cases([
    {
      name: 'a counted section is a new one, and the FAQ that is there stays as it is',
      doc: longPage,
      body: { instruction: 'よくある質問の部品を1つ置いて', scope: [on] },
      wrong: out([update(FAQ, { heading: '書き直した見出し' })], on),
      right: out([{ op: 'add_section', pageId: HOME, section: faq }], on),
      delta: [`pages[${HOME}].sections[]`],
    },
  ]);

  it.each(['よくある質問の部品を置いて', 'Put the FAQ section on the page'])(
    'asks before anything is generated: %s',
    async (instruction) => {
      await expectAsks({ instruction, scope: [on] }, longPage());
    },
  );
});

describe('Round 15: a question is answered with the corrected request', () => {
  const on = `page:${HOME}`;
  /** Asks, then sends the request again the way the question asks for, as the studio does: only what the person wrote */
  async function correct(first: Body, instruction: string, replies: unknown[]) {
    const asked = await edit(first);
    expect(asked.status).toBe('needs_input');
    requests.length = 0;
    scripted = [...replies];
    const d = await getDraft(owner.ctx, siteId);
    const { run } = await requestAiRun(owner.ctx, siteId, {
      parentRunId: asked.id,
      instruction,
      requestId: rid(),
      baseRevisionId: d.revision.id,
    });
    await runJobs('ai.run');
    return { asked, run: await getAiRun(owner.ctx, siteId, run.id) };
  }

  it.each([
    {
      locale: 'en' as Loc,
      ask: 'Shorten the text',
      again: 'Shorten the body of the "私たちについて" section',
      op: update(TEXT, { body: '短い本文' }),
      delta: [P(TEXT, 'props.body')],
    },
    {
      locale: 'ja' as Loc,
      ask: '部品を一番上に移動して',
      again: 'よくある質問の部品を一番上に移動して',
      op: toTop(FAQ),
      delta: [`pages[${HOME}].sections[]`],
    },
    {
      locale: 'ko' as Loc,
      ask: '제목을 파란색으로 바꿔 주세요',
      again: '메인 비주얼의 제목을 짧게 해 주세요',
      op: update(HERO, { heading: '光' }),
      delta: [P(HERO, 'props.heading')],
    },
  ])(
    '$locale: "$again" is applied, with the area and the languages of before',
    async ({ locale, ask, again, op, delta }) => {
      await site(longPage());
      const was = await snapshot();
      const { asked, run } = await correct(
        { instruction: ask, scope: [on], responseLocale: locale, contentLocale: 'ja' },
        again,
        [out([op], on)],
      );
      expect({ status: run.status, error: run.error }).toEqual({
        status: 'succeeded',
        error: null,
      });
      expect(run).toMatchObject({
        instruction: again,
        parentRunId: asked.id,
        kind: 'edit',
        mode: 'apply',
        scope: [on],
        responseLocale: locale,
        contentLocale: 'ja',
      });
      expect(requests).toHaveLength(1);
      expect((await result(was, run.id, 'apply')).delta).toEqual(delta);
    },
  );

  it('the words that had to be asked about are not read again', async () => {
    await site(longPage());
    const { run } = await correct(
      { instruction: 'Move a section to the top', scope: [on], responseLocale: 'en' },
      'Move the FAQ to the top',
      [out([toTop(FAQ)], on)],
    );
    expect(run.status).toBe('succeeded');
    expect(JSON.stringify(requests)).not.toContain('Move a section');
  });

  it('a first draft keeps the brief and the answer, and shows no mark of ours', async () => {
    await site();
    const draft = { kind: 'draft' as const, instruction: '照明器具の会社のサイト' };
    scripted = [{ status: 'needs_input', questions: ['どんな行動をしてほしいですか？'] }];
    const { asked, run } = await correct(draft, '資料請求です', []);
    expect(asked.questions).toHaveLength(1);
    const saved = (await runRow(run.id)).instruction;
    expect(saved).toBe('照明器具の会社のサイト\n\n【確認への回答】資料請求です');
    expect(run.instruction).toBe('照明器具の会社のサイト\n\n資料請求です');
  });
});

describe('Round 15: a part of the request that is not understood', () => {
  const on = `page:${HOME}`;
  it.each([
    'よくある質問をやめて、メインビジュアルの見出しを短くして',
    'メインビジュアルは放っておいて、よくある質問を隠して',
    'Turn off the FAQ and shorten the hero heading',
    'Get rid of the FAQ. Also put a photo in the hero',
    '자주 묻는 질문은 무시해 주세요. 메인 비주얼의 제목을 줄여 주세요',
  ])('asks before anything is generated: %s', async (instruction) => {
    await expectAsks({ instruction, scope: [on] }, longPage());
  });
});

describe('Round 15: exceptions with more than one part, and bans without a check', () => {
  const on = `page:${HOME}`;
  const right = out([update(TEXT, { body: '新しい本文です' })], on);
  const delta = [P(TEXT, 'props.body')];
  cases([
    {
      name: 'the second excepted field is not the only thing that may change',
      doc: longPage,
      body: {
        instruction: 'Rewrite everything except the headings and the buttons',
        scope: [on],
      },
      wrong: out([update(HERO, { primaryCta: cta('新しいボタン') })], on),
      right,
      delta,
    },
    {
      name: 'the second excepted section is not removed',
      doc: longPage,
      body: { instruction: 'Rewrite everything excluding the hero and the FAQ', scope: [on] },
      wrong: out([removed(FAQ)], on),
      right,
      delta,
    },
  ]);

  it.each([
    'Rewrite everything aside from the first section',
    '全体を書き直して。最初の部品は除外して',
    '営業時間を除いて全体を書き直して',
    'Rewrite the whole page. Do not delete anything.',
    'ページ全体を書き直して。何も消さないで',
    '페이지 전체를 다시 써 주세요. 섹션 수는 그대로 두세요',
  ])('asks before anything is generated: %s', async (instruction) => {
    await expectAsks({ instruction, scope: [on] }, longPage());
  });
});

describe('Round 15: a thing in a section, a description of a text, and the link of a new button', () => {
  const on = `page:${HOME}`;
  it.each([
    ['よくある質問の最後の質問を消して', on],
    ['Delete a question from the FAQ', on],
    ['자주 묻는 질문의 마지막 질문을 지워 주세요', on],
    ['Remove the last question', `section:${FAQ}`],
    ['本文を「創業50年」を軸に書き直して', `section:${TEXT}`],
    ['Change the ending of the body to "Call us today"', `section:${TEXT}`],
    ['본문의 분위기를 "친근함"으로 바꿔 주세요', `section:${TEXT}`],
  ])('asks before anything is generated: %s', async (instruction, scope) => {
    await expectAsks({ instruction, scope: [scope] }, longPage());
  });

  cases([
    {
      name: 'the link goes to the new button, and the old one keeps its own',
      body: {
        instruction: 'Add a button to the hero and make it link to the product page',
        scope: [on],
      },
      wrong: out(
        [
          update(HERO, {
            primaryCta: cta('資料を請求', PROD),
            secondaryCta: cta('相談する', PROD),
          }),
        ],
        on,
      ),
      right: out([update(HERO, { secondaryCta: cta('相談する', PROD) })], on),
      delta: [P(HERO, 'props.secondaryCta')],
    },
  ]);
});
