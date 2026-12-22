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
import { editFixtureDoc } from '../ai/fixtures';
import type { Reviewer } from '../ai/p1/render-review';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import { aiRuns, jobs, siteRevisions, sites } from '../db/schema';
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
const KEYS = ['AI_PIPELINE', 'AI_RENDER_REVIEW', 'AI_RENDER_REVIEW_MS', 'AI_TIMEOUT_MS'] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
function config(env: Partial<Record<(typeof KEYS)[number], string>> = {}) {
  for (const k of KEYS) {
    const v = env[k] ?? (k === 'AI_PIPELINE' ? 'p1' : saved[k]);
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
}
async function request(b: Body) {
  const d = await getDraft(owner.ctx, siteId);
  const { run } = await requestAiRun(owner.ctx, siteId, {
    kind: b.kind ?? 'edit',
    ...(b.kind === 'draft' ? {} : { mode: b.mode ?? 'apply' }),
    instruction: b.instruction,
    ...(b.scope ? { scope: b.scope } : {}),
    ...(b.contentLocale ? { contentLocale: b.contentLocale } : {}),
    responseLocale: 'ja',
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
