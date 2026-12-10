/**
 * P1-A-004（4 回目）：限定した部分修正の「編集の契約」（変えてよい項目・変えない項目・新しい文言・対象）を、通常の
 * サービスの入口（依頼 → ジョブ → P1 の手順 → DB の保存・提案）と PostgreSQL で確かめる。
 *
 * 監査で示された文（「only … The button must not be changed」「変更禁止」「수정 금지」「to Design and Color」
 * 「Change only the button label to Contact us」）と、この試験のために作った文（開発用の固定のサイト＝照明の会社に
 * 合わせた言い回し。判定の集合の課題の文ではない）で、決まった応答（推論の模擬）が頼まれていない項目を変えても、
 * 保存・提案されないこと（直しで頼まれた項目だけになれば版を 1 つ、直らなければ版も提案も作らない）を確かめる
 */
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
import { createOwner } from '../../../test/factories';
import { testDb } from '../../../test/db';
import { editFixtureDoc } from '../ai/fixtures';
import { matrixCases, type MatrixCase } from '../ai/p1/contract.matrix';
import type { CompletionRequest, InferenceProvider } from '../ai/provider';
import { SimulatedProvider } from '../ai/simulated';
import { resetConfigForTests } from '../config';
import { aiRuns, siteRevisions, sites } from '../db/schema';
import { withOrg } from '../db/tenant';
import { JobWorker } from '../jobs/worker';
import { resetServeCacheForTests, serveSite } from '../publish/serve';
import { getStorage } from '../storage';
import { applyProposal, createAiRunHandler, getAiRun, requestAiRun } from './ai';
import type { OrgContext } from './context';
import { requestPublish } from './publications';
import { createPublishHandler } from './publish-build';
import { createSite, getDraft } from './sites';

const { db, close } = testDb();
const orgIds: string[] = [];
const BASE = 'sites.localhost';
const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const ORIGINAL_LABEL = '資料を請求';
const CONTACT = 'pg_cont000001';
const CONTACT_ACTION = { type: 'page', pageId: CONTACT };

const requests: CompletionRequest[] = [];
/** 決まった応答。順に返し、使い切ったら失敗にする（想定より多い推論を見逃さない） */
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
      if (!scripted || !scripted.length) throw new Error(`想定より多い推論（${req.schemaName}）`);
      return {
        text: JSON.stringify(scripted.shift()),
        usage: { inputTokens: 400, outputTokens: 80 },
        usageConfirmed: true,
        latencyMs: 0,
        finishReason: 'stop',
      };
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
    handlers: [createAiRunHandler({ provider }), createPublishHandler()],
    leaseMs: 2000,
    orgIds,
  }).runOnce();
}

/** 開発用の固定のサイト（または、それを変えた文書）に、韓国語の訳（確認済み）を付ける */
function koreanSite(doc: SiteDocument = editFixtureDoc()): SiteDocument {
  doc.meta.languages = [{ lang: 'ko', publish: true }];
  doc.translations = {
    ko: Object.fromEntries(
      translatableFields(doc).map((f) => [
        f.key,
        {
          v: Array.isArray(f.value) ? f.value.map((x) => `KO ${x}`) : `KO ${f.value}`,
          s: 'approved' as const,
          h: sourceHash(f.value),
        },
      ]),
    ),
  };
  return doc;
}

async function seed(ctx: OrgContext, id: string, doc: SiteDocument) {
  await withOrg(db, ctx.orgId, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, id));
    const number = site!.draftRevisionNumber + 1;
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId: id,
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
      .where(eq(sites.id, id));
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
  return res.text();
}

let owner: Awaited<ReturnType<typeof createOwner>>;
let siteId: string;
let host: string;
const savedPipeline = process.env.AI_PIPELINE;

beforeAll(async () => {
  process.env.AI_PIPELINE = 'p1';
  resetConfigForTests();
  owner = await createOwner(db, { orgName: 'P1 の編集の契約（試験）' });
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
  scripted = null;
  resetServeCacheForTests();
  const s = await createSite(owner.ctx, { name: `P1 ${randomUUID().slice(0, 6)}` });
  siteId = s.site.id;
  host = `${s.site.subdomain}.${BASE}`;
  await seed(owner.ctx, siteId, koreanSite());
  // 公開しておく（公開中の版が AI の依頼で変わらないことを確かめる）
  const d = await getDraft(owner.ctx, siteId);
  await requestPublish(owner.ctx, siteId, { requestId: rid(), revisionId: d.revision.id });
  await runJobs('site.publish');
});

type Loc = 'ja' | 'en' | 'ko';
interface EditBody {
  instruction: string;
  mode?: 'apply' | 'propose';
  scope?: string[] | null;
  allowedPaths?: string[];
  contentLocale?: Loc;
  responseLocale?: Loc;
}
async function edit(body: EditBody, ctx: OrgContext = owner.ctx) {
  const d = await getDraft(owner.ctx, siteId);
  const { run } = await requestAiRun(ctx, siteId, {
    kind: 'edit',
    mode: body.mode ?? 'apply',
    instruction: body.instruction,
    ...(body.scope === null ? {} : { scope: body.scope ?? [`page:${HOME}`] }),
    ...(body.allowedPaths ? { allowedPaths: body.allowedPaths } : {}),
    contentLocale: body.contentLocale ?? 'ja',
    responseLocale: body.responseLocale ?? 'ja',
    requestId: rid(),
    baseRevisionId: d.revision.id,
  });
  await runJobs('ai.run');
  return getAiRun(owner.ctx, siteId, run.id);
}
async function revisionIds() {
  return (
    await withOrg(db, owner.ctx.orgId, (tx) =>
      tx
        .select({ id: siteRevisions.id })
        .from(siteRevisions)
        .where(eq(siteRevisions.siteId, siteId)),
    )
  ).map((r) => r.id);
}
async function publishedId() {
  return (
    await withOrg(db, owner.ctx.orgId, (tx) =>
      tx.select({ id: sites.publishedPublicationId }).from(sites).where(eq(sites.id, siteId)),
    )
  )[0]!.id;
}
async function proposalDelta(runId: string) {
  const p = (await proposalOf(runId)) as { ops?: unknown } | null;
  if (!p?.ops) return null;
  const doc = (await getDraft(owner.ctx, siteId)).document;
  return changedLeafPaths(doc, applyOps(doc, p.ops).document);
}
async function proposalOf(runId: string) {
  const [row] = await withOrg(db, owner.ctx.orgId, (tx) =>
    tx.select().from(aiRuns).where(eq(aiRuns.id, runId)),
  );
  return row!.proposal ?? null;
}
/** 公開中の版・公開ページ・版の履歴の記録 */
async function snapshot() {
  return {
    draft: await getDraft(owner.ctx, siteId),
    revisions: await revisionIds(),
    published: await publishedId(),
    ja: await page('/'),
    ko: await page('/ko/'),
  };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;
async function expectLiveUnchanged(was: Snapshot) {
  expect(await publishedId()).toBe(was.published);
  resetServeCacheForTests();
  expect(await page('/')).toBe(was.ja);
  expect(await page('/ko/')).toBe(was.ko);
}
/** 下書き・版の履歴が変わっていない（版も提案も作らない） */
async function expectNothingSaved(was: Snapshot, runId: string) {
  const now = await getDraft(owner.ctx, siteId);
  expect(now.revision.id).toBe(was.draft.revision.id);
  expect(changedLeafPaths(was.draft.document, now.document)).toEqual([]);
  expect(await revisionIds()).toEqual(was.revisions);
  expect(await proposalOf(runId)).toBeNull();
  await expectLiveUnchanged(was);
}
/** 実際に保存された変更（文書全体の変わった葉のパス） */
async function savedDelta(was: Snapshot) {
  return changedLeafPaths(was.draft.document, (await getDraft(owner.ctx, siteId)).document);
}

/** 決まった応答：メインビジュアル（HERO）の props を変える */
const heroOut = (props: Record<string, unknown>, sectionId = HERO, pageId = HOME) => ({
  status: 'ok',
  summary: '変更しました',
  targets: [`section:${sectionId}`],
  ops: [{ op: 'update_section', pageId, sectionId, changes: { props } }],
});

const P = (path: string) => `pages[${HOME}].sections[${HERO}].${path}`;
const KO = (key: string) => `translations.ko.${key}.v`;

/**
 * 監査 4 回目で示された文の再現：ページを選んだ直接保存（変えてよい項目の指定なし）で、決まった応答が見出しと
 * ボタンの文言の両方を変える。頼まれた項目だけを変える直しの出力なら版を 1 つ、直しの後も頼まれていない項目を
 * 変えたままなら保存しない（版も提案も作らない）
 */
describe('P1-A-004（4 回目）：監査で示された文の再現（ページを選んだ直接保存）', () => {
  type Case = {
    name: string;
    instruction: string;
    /** 頼まれた項目（文書全体のパス）と値 */
    path: string;
    value: string;
    /** 頼まれていない項目 */
    other: Record<string, unknown>;
  };
  const CASES: Case[] = [
    {
      name: '監査 1（英語・only と must not be changed）',
      instruction: 'Change only the heading to New Light. The button must not be changed.',
      path: P('props.heading'),
      value: 'New Light',
      other: { primaryCta: { label: 'Shop now', action: CONTACT_ACTION } },
    },
    {
      name: '監査 2（日本語・だけ と 変更禁止）',
      instruction: '見出しだけ変更。ボタンは変更禁止。',
      path: P('props.heading'),
      value: '新しい光',
      other: { primaryCta: { label: 'カタログを見る', action: CONTACT_ACTION } },
    },
    {
      name: '監査 3（韓国語・만 と 수정 금지）',
      instruction: '제목만 바꿔 주세요. 버튼은 수정 금지입니다.',
      path: P('props.heading'),
      value: '새로운 빛',
      other: { primaryCta: { label: '카탈로그 보기', action: CONTACT_ACTION } },
    },
    {
      name: '監査 4（英語・新しい文言の中の Color）',
      instruction: 'Change only the heading to Design and Color',
      path: P('props.heading'),
      value: 'Design and Color',
      other: { primaryCta: { label: 'Shop now', action: CONTACT_ACTION } },
    },
    {
      name: '監査 5（英語・ボタンの文言だけ）',
      instruction: 'Change only the button label to Contact us',
      path: P('props.primaryCta.label'),
      value: 'Contact us',
      other: { heading: 'Contact us today' },
    },
  ];
  const props = (c: Case) =>
    c.path.endsWith('primaryCta.label')
      ? { primaryCta: { label: c.value, action: CONTACT_ACTION } }
      : { heading: c.value };

  it.each(CASES)(
    '$name：直しても頼まれていない項目を変えたままなら、保存せず版も提案も作らない',
    async (c) => {
      const was = await snapshot();
      const wrong = heroOut({ ...props(c), ...c.other });
      scripted = [wrong, wrong];
      const run = await edit({ instruction: c.instruction });
      // 実際に保存された変更を、状態と一緒に比べる（失敗のときに保存された変更が出る）
      expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
        status: 'failed',
        saved: [],
      });
      expect(run.error?.code).toBe('ai_out_of_scope');
      await expectNothingSaved(was, run.id);
    },
  );

  it.each(CASES)(
    '$name：頼まれていない項目も変えた出力は直させ、頼まれた項目だけの出力で版を 1 つ作る',
    async (c) => {
      const was = await snapshot();
      scripted = [heroOut({ ...props(c), ...c.other }), heroOut(props(c))];
      const run = await edit({ instruction: c.instruction });
      expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
        status: 'succeeded',
        saved: [c.path],
      });
      expect(requests).toHaveLength(2);
      expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
      await expectLiveUnchanged(was);
    },
  );
});

/** 直しの依頼（モデルに送った 2 回目の依頼の、直しの文） */
const repairOf = (req: CompletionRequest | undefined) =>
  req?.messages.find((m) => m.role === 'user' && m.content.startsWith('出力に次の問題'))?.content ??
  '';

/**
 * 言い方の組み合わせ（contract.matrix.ts）の見本を、実際のジョブと PostgreSQL で流す。言語 × 変える項目 × かっこの
 * 有無ごとに 1 つ、変えない指示の言い方を回して選ぶ。英語・日本語の依頼は日本語の原文を、韓国語の依頼は韓国語の訳を
 * 変える（ほかの言語は変わらない）。決まった応答は、頼んだ項目に加えて変えないように頼んだ項目（「ほかは変えない」
 * なら別の項目）を変える
 */
describe('P1-A-004（4 回目）：言い方の組み合わせの見本（実際のジョブと PostgreSQL）', () => {
  const FORMS = ['passive', 'prohibit', 'rest', 'touch', 'leave', 'do-not'];
  const sample: MatrixCase[] = [];
  let n = 0;
  for (const lang of ['en', 'ja', 'ko'] as const)
    for (const change of ['heading', 'subheading', 'ctaLabel'] as const)
      for (const quoted of [true, false]) {
        const form = FORMS[n++ % FORMS.length]!;
        const pick = matrixCases().find(
          (c) =>
            c.lang === lang &&
            c.change === change &&
            c.quoted === quoted &&
            // かっこのある値は紛らわしい値（接続詞・句読点・項目の言葉）、かっこのない値は普通の文言
            c.adversarialValue === quoted &&
            c.form.endsWith(`+${form}`),
        );
        if (pick) sample.push(pick);
      }
  const FIELD_PROP: Record<'heading' | 'subheading' | 'ctaLabel', string> = {
    heading: 'props.heading',
    subheading: 'props.subheading',
    ctaLabel: 'props.primaryCta.label',
  };
  const propsFor = (f: 'heading' | 'subheading' | 'ctaLabel', v: string) =>
    f === 'ctaLabel' ? { primaryCta: { label: v, action: CONTACT_ACTION } } : { [f]: v };
  const otherOf = (c: MatrixCase) => {
    const y =
      c.keep === 'cta'
        ? 'ctaLabel'
        : (c.keep ?? (c.change === 'heading' ? 'subheading' : 'heading'));
    return propsFor(y, c.lang === 'ko' ? '바뀐 문구' : 'Changed');
  };
  // 韓国語の訳を変えると、訳の値（v）と状態（s：AI が変えた訳）が変わる
  const savedPaths = (c: MatrixCase) => {
    const key = `section:${HERO}.${FIELD_PROP[c.change]}`;
    return c.lang === 'ko'
      ? [`translations.ko.${key}.s`, KO(key)].sort()
      : [P(FIELD_PROP[c.change])];
  };
  const bodyOf = (c: MatrixCase): EditBody => ({
    instruction: c.text,
    contentLocale: c.lang === 'ko' ? 'ko' : 'ja',
    responseLocale: c.lang,
  });

  it('見本は 3 言語 × 3 項目 × かっこの有無の 18 件', () => {
    expect(sample).toHaveLength(18);
    expect(new Set(sample.map((c) => c.form.split('+')[1])).size).toBe(FORMS.length);
  });

  it.each(sample.map((c) => [c.text, c] as const))(
    '%s → 頼まれていない項目も変えた出力は直させ、頼まれた項目だけの出力で版を 1 つ作る',
    async (_t, c) => {
      const was = await snapshot();
      scripted = [
        heroOut({ ...propsFor(c.change, c.value), ...otherOf(c) }),
        heroOut(propsFor(c.change, c.value)),
      ];
      const run = await edit(bodyOf(c));
      expect({ status: run.status, saved: (await savedDelta(was)).sort() }).toEqual({
        status: 'succeeded',
        saved: savedPaths(c),
      });
      expect(requests).toHaveLength(2);
      expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
      await expectLiveUnchanged(was);
    },
  );

  it.each(sample.map((c) => [c.text, c] as const))(
    '%s → 直しても頼まれていない項目を変えたままなら、保存しない',
    async (_t, c) => {
      const was = await snapshot();
      const wrong = heroOut({ ...propsFor(c.change, c.value), ...otherOf(c) });
      scripted = [wrong, wrong];
      const run = await edit(bodyOf(c));
      expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
        status: 'failed',
        saved: [],
      });
      expect(run.error?.code).toBe('ai_out_of_scope');
      await expectNothingSaved(was, run.id);
    },
  );
});

describe('P1-A-004（4 回目）：ほかの単一の項目・提案・複数の項目・部品の単位の変更', () => {
  it('ボタンのリンク先だけ（文言は変えない）：文言も変えた出力は直させ、リンク先だけを保存する', async () => {
    const was = await snapshot();
    const PRODUCT = { type: 'page', pageId: 'pg_prod000001' };
    scripted = [
      heroOut({ primaryCta: { label: '製品を見る', action: PRODUCT } }),
      heroOut({ primaryCta: { label: ORIGINAL_LABEL, action: PRODUCT } }),
    ];
    const run = await edit({
      instruction: 'ボタンのリンク先を製品ページに変えて。文言は変えないで。',
    });
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: [P('props.primaryCta.action.pageId')],
    });
    expect(repairOf(requests[1])).toContain(`section:${HERO}.props.primaryCta.label`);
    await expectLiveUnchanged(was);
  });

  // 4 回目の修正の後の回帰：今の文言を示したかっこ（「ボタンの文言「資料を請求」を短くして」）は新しい文言として検査せず、
  // 短くした文言を保存する。ほかの項目も変えた出力は直させ、直らなければ保存しない
  it('今の文言を示したかっこ：短くした文言だけを保存する（見出しも変えた出力は直させる）', async () => {
    const was = await snapshot();
    const CONTACT = { type: 'page', pageId: 'pg_cont000001' };
    scripted = [
      heroOut({ heading: '新しい光', primaryCta: { label: '資料', action: CONTACT } }),
      heroOut({ primaryCta: { label: '資料', action: CONTACT } }),
    ];
    const run = await edit({ instruction: `ボタンの文言「${ORIGINAL_LABEL}」を短くしてください` });
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: [P('props.primaryCta.label')],
    });
    expect(requests).toHaveLength(2);
    await expectLiveUnchanged(was);
  });

  it('今の文言を示したかっこ：直しても見出しを変えたままなら保存しない', async () => {
    const was = await snapshot();
    const CONTACT = { type: 'page', pageId: 'pg_cont000001' };
    const wrong = heroOut({ heading: '新しい光', primaryCta: { label: '資料', action: CONTACT } });
    scripted = [wrong, wrong];
    const run = await edit({ instruction: `ボタンの文言「${ORIGINAL_LABEL}」を短くしてください` });
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('ai_out_of_scope');
    await expectNothingSaved(was, run.id);
  });

  const SUB = '照明で、店はもっと良くなる。';
  const NARROW = `小見出しだけ「${SUB}」に変えて。見出しとボタンはそのまま。`;
  const WIDE_PATHS = ['props.heading', 'props.subheading', 'props.primaryCta'];

  it('変えてよい項目の指定（見出し・小見出し・ボタン）より狭い依頼の提案：見出しも変えた出力は直させ、小見出しだけを提案する。適用まで版を作らない', async () => {
    const was = await snapshot();
    const right = heroOut({ subheading: SUB });
    scripted = [heroOut({ subheading: SUB, heading: '新しい光' }), right];
    const run = await edit({
      instruction: NARROW,
      mode: 'propose',
      scope: [`section:${HERO}`],
      allowedPaths: WIDE_PATHS,
    });
    expect(run.status).toBe('succeeded');
    expect(repairOf(requests[1])).toMatch(
      /見出し・ボタンの文言・ボタンのリンク先は変えないように頼まれています/,
    );
    expect((await proposalOf(run.id))!.ops).toEqual(right.ops);
    expect(await revisionIds()).toEqual(was.revisions);
    await applyProposal(owner.ctx, siteId, run.id);
    expect(await savedDelta(was)).toEqual([P('props.subheading')]);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  it('同じ提案で、直しても見出しを変えたままなら、提案を作らない', async () => {
    const was = await snapshot();
    const wrong = heroOut({ subheading: SUB, heading: '新しい光' });
    scripted = [wrong, wrong];
    const run = await edit({
      instruction: NARROW,
      mode: 'propose',
      scope: [`section:${HERO}`],
      allowedPaths: WIDE_PATHS,
    });
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('ai_out_of_scope');
    await expectNothingSaved(was, run.id);
  });

  it('本当に複数の項目を頼んだ依頼（見出しとボタンの文言）は、両方を 1 回で保存する', async () => {
    const was = await snapshot();
    scripted = [
      heroOut({
        heading: 'New Light',
        primaryCta: { label: 'See the catalog', action: CONTACT_ACTION },
      }),
    ];
    const run = await edit({
      instruction: 'Change the heading to "New Light" and the button text to "See the catalog".',
      responseLocale: 'en',
    });
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: [P('props.heading'), P('props.primaryCta.label')],
    });
    expect(requests).toHaveLength(1);
    await expectLiveUnchanged(was);
  });

  it('部品の削除は名指しした部品だけ：ほかの部品を消した出力は直させ、名指しした部品の削除だけを保存する', async () => {
    const was = await snapshot();
    const remove = (sectionId: string) => ({
      status: 'ok',
      summary: '削除しました',
      targets: [`section:${sectionId}`],
      ops: [{ op: 'remove_section', pageId: HOME, sectionId }],
    });
    scripted = [remove('sec_feat000001'), remove('sec_text000001')];
    const run = await edit({ instruction: '「私たちについて」の部品を削除して' });
    expect(run.status).toBe('succeeded');
    const after = (await getDraft(owner.ctx, siteId)).document;
    expect(after.pages[0]!.sections.map((s) => s.id)).toEqual([HERO, 'sec_feat000001']);
    // 消した部品の訳（韓国語）のほかは同じ
    expect(
      (await savedDelta(was)).filter(
        (p) => !p.startsWith('translations.ko.section:sec_text000001'),
      ),
    ).toEqual([`pages[${HOME}].sections[]`]);
    await expectLiveUnchanged(was);
  });
});

describe('P1-A-004（4 回目）：新しい文言と、モデルの宣言した対象', () => {
  it('かっこの新しい文言と違う値は直させ、文言どおりになれば保存する。直らなければ保存しない', async () => {
    let was = await snapshot();
    scripted = [heroOut({ heading: '新しい灯り' }), heroOut({ heading: '新しい光' })];
    let run = await edit({ instruction: '見出しを「新しい光」に変えて' });
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: [P('props.heading')],
    });
    expect(repairOf(requests[1])).toMatch(/依頼の新しい文言は「新しい光」です/);
    requests.length = 0;
    was = await snapshot();
    scripted = [heroOut({ heading: '新しい灯り' }), heroOut({ heading: '新しい灯り' })];
    run = await edit({ instruction: '見出しを「新しい光」に変えて' });
    expect(run.status).toBe('failed');
    await expectNothingSaved(was, run.id);
  });

  it('モデルがページ全体を対象と宣言しても、契約の外（特長の見出し）の変更は保存しない', async () => {
    const was = await snapshot();
    const wide = {
      status: 'ok',
      summary: '見出しを変更しました',
      targets: [`page:${HOME}`],
      ops: [
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: HERO,
          changes: { props: { heading: '新しい光' } },
        },
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: 'sec_feat000001',
          changes: { props: { heading: '新しい光の特長' } },
        },
      ],
    };
    scripted = [wide, wide];
    const run = await edit({ instruction: '見出しだけ「新しい光」に変えて' });
    expect(run.status).toBe('failed');
    expect(run.error?.code).toBe('ai_out_of_scope');
    await expectNothingSaved(was, run.id);
  });
});

describe('P1-A-004（4 回目）：決まらない依頼・食い違う依頼・権限（推論しない・版を作らない）', () => {
  it.each([
    ['対象が決まらない本文', '本文を短くして', 'ja', /どの部品の本文/],
    ['範囲にない項目（価格）', 'Change only the price to "¥12,000"', 'en', /No price was found/],
    [
      '「だけ」と、その外の項目の変更',
      '見出しだけ変えて、ボタンの文言も「見る」にして',
      'ja',
      /見出しだけを変えるように書かれています/,
    ],
    [
      '「変える」と「変えない」の両方',
      'ボタンの文言を変えて。ボタンは変えないで',
      'ja',
      /「変える」指示と「変えない」指示の両方/,
    ],
    ['変えない指示だけ', '버튼은 바꾸지 마세요.', 'ko', /바꾸지 않을 것만/],
    ['向きの読めない限定した依頼', 'The heading, only.', 'en', /isn't clear/],
  ] as const)('%s：「%s」→ 確かめの質問だけ', async (_name, instruction, lang, question) => {
    const was = await snapshot();
    scripted = [];
    const run = await edit({ instruction, responseLocale: lang });
    expect(run.status).toBe('needs_input');
    expect(run.questions![0]).toMatch(question);
    expect(requests).toHaveLength(0);
    await expectNothingSaved(was, run.id);
  });

  it('閲覧だけの権限では依頼できない（推論も版もない）', async () => {
    const was = await snapshot();
    scripted = [heroOut({ heading: '新しい光' })];
    await expect(
      edit({ instruction: '見出しだけ「新しい光」に変えて' }, { ...owner.ctx, role: 'viewer' }),
    ).rejects.toThrow();
    expect(requests).toHaveLength(0);
    expect(await revisionIds()).toEqual(was.revisions);
    await expectLiveUnchanged(was);
  });
});

/**
 * 証跡用：P1_EVIDENCE_OUT を置いたときだけ、依頼ごとの結果（状態・推論の回数・増えた版・実際に保存された変化・提案）を
 * JSON Lines で書く（試験の判定には使わない）
 */
async function record(
  name: string,
  body: EditBody,
  scriptedAs: string,
  run: {
    id: string;
    status: string;
    error?: { code?: string } | null;
    questions?: string[] | null;
  },
  was: Snapshot,
) {
  const out = process.env.P1_EVIDENCE_OUT;
  if (!out) return;
  const { appendFileSync } = await import('node:fs');
  const row = {
    case: name,
    instruction: body.instruction,
    mode: body.mode ?? 'apply',
    scope: body.scope ?? [`page:${HOME}`],
    allowedPaths: body.allowedPaths ?? null,
    scripted: scriptedAs,
    status: run.status,
    error: run.error?.code ?? null,
    questions: run.questions ?? null,
    inferenceCalls: requests.length,
    revisionsAdded: (await revisionIds()).length - was.revisions.length,
    savedDelta: await savedDelta(was),
    proposal: (await proposalOf(run.id)) ? 'created' : null,
    // 提案の操作を、その時の下書きに当てたときの変化（提案を作らなければ null）
    proposalDelta: await proposalDelta(run.id),
  };
  appendFileSync(out, JSON.stringify(row) + '\n');
}

const PROD = 'pg_prod000001';
const FORM = 'sec_form000001';
const SCN = (pageId: string, path: string) => `pages[${pageId}].scene.${path}`;

/**
 * 監査 5 回目で示された 4 件の再現：変えない項目の消失（部品の削除）、フォームの項目の変更、限定した依頼の
 * 範囲の広がり（読めない限定・3D の一部の項目）、かっこのない文言の 2 つの読み方。決まった応答（wrong）が
 * 守る項目・頼まれていない項目を変えても、保存・提案されないこと。直しの出力（right）が契約に合えば版を 1 つ作る
 */
describe('P1-A-004（5 回目）：監査で示された 4 件の再現（実際のジョブと PostgreSQL）', () => {
  type R5 = {
    name: string;
    body: EditBody;
    wrong: unknown;
    right: unknown;
    rightDelta: string[];
  };
  const removeHero = {
    status: 'ok',
    summary: 'メインビジュアルを削除しました',
    targets: [`page:${HOME}`],
    ops: [{ op: 'remove_section', pageId: HOME, sectionId: HERO }],
  };
  const formMessage = {
    status: 'ok',
    summary: '送信後の文を変えました',
    targets: [`section:${FORM}`],
    ops: [
      {
        op: 'update_section',
        pageId: CONTACT,
        sectionId: FORM,
        changes: { props: { successMessage: 'Thank you for your interest.' } },
      },
    ],
  };
  const contactTitle = {
    status: 'ok',
    summary: 'ページのタイトルを変えました',
    targets: [`page:${CONTACT}`],
    ops: [{ op: 'update_page', pageId: CONTACT, changes: { title: 'カタログのご請求' } }],
  };
  const scene = (changes: Record<string, unknown>) => ({
    status: 'ok',
    summary: '3D の表示を変えました',
    targets: [`page:${PROD}`],
    ops: [{ op: 'update_scene', pageId: PROD, changes }],
  });
  const CASES: R5[] = [
    {
      name: '指摘 1：見出し以外を変える依頼で、見出しを含む部品を削除（直接保存）',
      body: { instruction: 'Change everything except the heading', responseLocale: 'en' },
      wrong: removeHero,
      right: heroOut({ subheading: 'Light for quiet rooms' }),
      rightDelta: [P('props.subheading')],
    },
    {
      name: '指摘 1：同じ依頼の提案',
      body: {
        instruction: 'Change everything except the heading',
        responseLocale: 'en',
        mode: 'propose',
      },
      wrong: removeHero,
      right: heroOut({ subheading: 'Light for quiet rooms' }),
      rightDelta: [],
    },
    {
      name: '指摘 2：フォームを変えない依頼で、送信後の文を変える（フォームのページ）',
      body: {
        instruction: 'Keep the form unchanged and redesign everything else',
        responseLocale: 'en',
        scope: [`page:${CONTACT}`],
      },
      wrong: formMessage,
      right: contactTitle,
      rightDelta: [`pages[${CONTACT}].title`],
    },
    {
      name: '指摘 3B：3D の回転の速さだけの依頼で、カメラの距離も変える',
      body: {
        instruction: 'Change only the 3D rotation speed',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      wrong: scene({ motion: { rotateSpeed: 12 }, camera: { distance: 8 } }),
      right: scene({ motion: { rotateSpeed: 12 } }),
      rightDelta: [SCN(PROD, 'motion.rotateSpeed')],
    },
    {
      name: '指摘 4：かっこのない文言「Design and Color」の一部（Design）だけにする',
      body: { instruction: 'Change only the heading to Design and Color', responseLocale: 'en' },
      wrong: heroOut({ heading: 'Design' }),
      right: heroOut({ heading: 'Design and Color' }),
      rightDelta: [P('props.heading')],
    },
  ];

  it.each(CASES)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'failed',
      saved: [],
    });
    expect(run.error?.code).toBe('ai_out_of_scope');
    expect(requests).toHaveLength(2);
    await expectNothingSaved(was, run.id);
  });

  it.each(CASES)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    expect(requests).toHaveLength(2);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: c.rightDelta,
    });
    if (c.body.mode === 'propose') {
      // 提案は適用まで版を作らない。適用すると、直しの出力の変化だけが保存される
      expect(await revisionIds()).toEqual(was.revisions);
      await applyProposal(owner.ctx, siteId, run.id);
      expect(await savedDelta(was)).toEqual([P('props.subheading')]);
      expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    } else expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  it('指摘 3A：読めない限定（Only make it brighter）は、推論せずに確かめる（版を作らない）', async () => {
    const was = await snapshot();
    const body: EditBody = { instruction: 'Only make it brighter', responseLocale: 'en' };
    scripted = [
      heroOut({ heading: 'Bright', primaryCta: { label: 'Go', action: CONTACT_ACTION } }),
    ];
    const run = await edit(body);
    await record('指摘 3A', body, 'wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'needs_input',
      saved: [],
    });
    expect(requests).toHaveLength(0);
    expect(run.questions![0]).toMatch(/only/i);
    await expectNothingSaved(was, run.id);
  });

  it('指摘 2 の監査の文のまま（製品ページを選び、フォームのページの部品を変える出力）：保存しない', async () => {
    const was = await snapshot();
    const body: EditBody = {
      instruction: 'Keep the form unchanged and redesign everything else',
      responseLocale: 'en',
      scope: [`page:${PROD}`],
    };
    const wrong = {
      ...formMessage,
      ops: [{ ...formMessage.ops[0], pageId: PROD }],
    };
    scripted = [wrong, wrong];
    const run = await edit(body);
    await record('指摘 2（監査の文のまま）', body, 'wrong,wrong', run, was);
    expect(run.status).toBe('failed');
    await expectNothingSaved(was, run.id);
  });
});

/**
 * 守る値（P1-A-004 の 5 回目）を、構造の変更（隠す・親の項目の削除・3D の削除・項目の削除・同じ id の部品への置き換え）
 * と、翻訳版の編集で確かめる（実際のジョブと PostgreSQL）。直しても守る値を壊したままなら版も提案も作らず、直しの出力が
 * 守る値を壊さなければ、その変更だけを保存する
 */
describe('P1-A-004（5 回目）：構造の変更・翻訳版でも守る値を守る（実際のジョブと PostgreSQL）', () => {
  type SC = {
    name: string;
    body: EditBody;
    wrong: unknown;
    right: unknown;
    rightDelta: string[];
  };
  const out = (ops: unknown[], targets = [`page:${HOME}`]) => ({
    status: 'ok',
    summary: '変更しました',
    targets,
    ops,
  });
  const NEW_SUB = '照明で、店はもっと良くなる。';
  const featItems = editFixtureDoc().pages[0]!.sections.find((s) => s.id === 'sec_feat000001')!
    .props as { items: unknown[] };
  const CASES: SC[] = [
    {
      name: '見出しを守る依頼で、見出しのある部品をスマホで隠す',
      body: { instruction: '見出しは変えないで、ほかは自由に変えてください。' },
      wrong: out([
        {
          op: 'set_section_layout',
          pageId: HOME,
          sectionId: HERO,
          device: 'mobile',
          layout: { hidden: true },
        },
      ]),
      right: heroOut({ subheading: NEW_SUB }),
      rightDelta: [P('props.subheading')],
    },
    {
      name: '同じ依頼の提案',
      body: { instruction: '見出しは変えないで、ほかは自由に変えてください。', mode: 'propose' },
      wrong: out([
        {
          op: 'set_section_layout',
          pageId: HOME,
          sectionId: HERO,
          device: 'mobile',
          layout: { hidden: true },
        },
      ]),
      right: heroOut({ subheading: NEW_SUB }),
      rightDelta: [],
    },
    {
      name: 'ボタンを守る依頼（韓国語）で、ボタンの項目ごと外す（親の項目の削除）',
      body: { instruction: '버튼은 그대로 두고 나머지는 바꿔 주세요.', responseLocale: 'ko' },
      wrong: out([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: HERO,
          changes: {},
          unset: ['props.primaryCta'],
        },
      ]),
      right: heroOut({ subheading: NEW_SUB }),
      rightDelta: [P('props.subheading')],
    },
    {
      name: '3D を守る依頼で、3D を外す',
      body: {
        instruction: 'Keep the 3D scene unchanged and redesign everything else.',
        responseLocale: 'en',
      },
      wrong: out([{ op: 'set_scene', pageId: HOME, scene: null }]),
      right: heroOut({ subheading: NEW_SUB }),
      rightDelta: [P('props.subheading')],
    },
    {
      name: '項目を守る依頼で、特長の項目を 1 つ消す',
      body: { instruction: '項目は変えないで、ほかは自由に変えてください。' },
      wrong: heroOut({ items: featItems.items.slice(0, 1) }, 'sec_feat000001'),
      right: heroOut({ heading: '選ばれる理由' }, 'sec_feat000001'),
      rightDelta: [`pages[${HOME}].sections[sec_feat000001].props.heading`],
    },
    {
      name: '見出しを守る依頼で、メインビジュアルを同じ id の別の部品に置き換える',
      body: { instruction: 'Change everything except the heading', responseLocale: 'en' },
      wrong: out([
        { op: 'remove_section', pageId: HOME, sectionId: HERO },
        {
          op: 'add_section',
          pageId: HOME,
          index: 0,
          section: { id: HERO, type: 'hero', props: { heading: 'New Light' } },
        },
      ]),
      right: heroOut({ subheading: NEW_SUB }),
      rightDelta: [P('props.subheading')],
    },
    {
      name: '翻訳版（韓国語）：제목을 守る依頼で、韓国語の見出しも変える',
      body: {
        instruction: '제목은 그대로 두고 나머지는 바꿔 주세요.',
        contentLocale: 'ko',
        responseLocale: 'ko',
      },
      wrong: heroOut({ heading: '새 제목', subheading: '새 부제목' }),
      right: heroOut({ subheading: '새 부제목' }),
      rightDelta: [
        `translations.ko.section:${HERO}.props.subheading.s`,
        KO(`section:${HERO}.props.subheading`),
      ].sort(),
    },
    {
      name: '送信後の文だけ（かっこの文言）：送信ボタンの文言も変え、文言も違う',
      body: {
        instruction: 'Change only the success message to "Thanks!"',
        responseLocale: 'en',
        scope: [`page:${CONTACT}`],
      },
      wrong: {
        ...out(
          [
            {
              op: 'update_section',
              pageId: CONTACT,
              sectionId: 'sec_form000001',
              changes: { props: { successMessage: 'Thank you', submitLabel: 'Go' } },
            },
          ],
          ['section:sec_form000001'],
        ),
      },
      right: out(
        [
          {
            op: 'update_section',
            pageId: CONTACT,
            sectionId: 'sec_form000001',
            changes: { props: { successMessage: 'Thanks!' } },
          },
        ],
        ['section:sec_form000001'],
      ),
      rightDelta: [`pages[${CONTACT}].sections[sec_form000001].props.successMessage`],
    },
  ];

  it.each(CASES)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'failed',
      saved: [],
    });
    expect(run.error?.code).toBe('ai_out_of_scope');
    expect(requests).toHaveLength(2);
    await expectNothingSaved(was, run.id);
  });

  it.each(CASES)('$name：直しの出力が守る値を壊さなければ、それだけを保存・提案する', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    expect(requests).toHaveLength(2);
    expect({ status: run.status, saved: (await savedDelta(was)).sort() }).toEqual({
      status: 'succeeded',
      saved: c.rightDelta,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      await applyProposal(owner.ctx, siteId, run.id);
      expect(await savedDelta(was)).toEqual([P('props.subheading')]);
    }
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  it.each([
    ['読めない具体的な項目', 'Change only the 3D glow', 'en', `page:${PROD}`, /glow/],
    [
      '区切りが 2 通りに読める文言',
      'Change the heading to Design and Color',
      'en',
      `page:${HOME}`,
      /quotes/,
    ],
    [
      '守れない項目（価格）',
      '価格は変えないで、見出しを「新しい光」にして',
      'ja',
      `page:${HOME}`,
      /価格/,
    ],
    ['限定だけで項目のない依頼（韓国語）', '밝게만 해 주세요', 'ko', `page:${HOME}`, /만/],
    [
      '変えるとも変えないとも読めない名指し（広い依頼）',
      'Redesign everything. The button is sacred.',
      'en',
      `page:${HOME}`,
      /button/i,
    ],
    [
      '変えるとも変えないとも読めない名指し（韓国語）',
      '전부 바꿔 주세요. 제목은 중요해요.',
      'ko',
      `page:${HOME}`,
      /제목/,
    ],
    [
      '変えるとも変えないとも読めない部品の名指し',
      '全体を作り直して。特長は聖域です。',
      'ja',
      `page:${HOME}`,
      /部品/,
    ],
  ] as const)(
    '%s：「%s」→ 推論せずに確かめる（版を作らない）',
    async (_n, instruction, lang, scope, q) => {
      const was = await snapshot();
      scripted = [];
      const body: EditBody = { instruction, responseLocale: lang, scope: [scope] };
      const run = await edit(body);
      await record(instruction, body, 'none', run, was);
      expect(run.status).toBe('needs_input');
      expect(run.questions![0]).toMatch(q);
      expect(requests).toHaveLength(0);
      await expectNothingSaved(was, run.id);
    },
  );

  it('本当に広い依頼（限定しない）は、複数の部品の変更を 1 回で保存する（守る値のない依頼の対照）', async () => {
    const was = await snapshot();
    scripted = [
      out([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: HERO,
          changes: { props: { subheading: NEW_SUB } },
        },
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: 'sec_feat000001',
          changes: { props: { heading: '選ばれる理由' } },
        },
      ]),
    ];
    const run = await edit({ instruction: 'いい感じにして' });
    expect({ status: run.status, saved: (await savedDelta(was)).sort() }).toEqual({
      status: 'succeeded',
      saved: [
        P('props.subheading'),
        `pages[${HOME}].sections[sec_feat000001].props.heading`,
      ].sort(),
    });
    expect(requests).toHaveLength(1);
    await expectLiveUnchanged(was);
  });

  it('部品の追加（構造の変更の対照）：既存の部品を残した追加を 1 回で保存する', async () => {
    const was = await snapshot();
    scripted = [
      out([
        {
          op: 'add_section',
          pageId: HOME,
          section: {
            id: 'sec_show000001',
            type: 'text',
            props: { heading: 'ショールーム', body: '東京のショールームで実物を確かめられます。' },
          },
        },
      ]),
    ];
    const run = await edit({ instruction: 'トップにショールームの案内の部品を追加して' });
    expect(run.status).toBe('succeeded');
    expect(await savedDelta(was)).toContain(`pages[${HOME}].sections[]`);
    expect(requests).toHaveLength(1);
    await expectLiveUnchanged(was);
  });
});

/**
 * 監査 6 回目で示された 3 件と食い違いの再現（実際のジョブと PostgreSQL。推論は決まった応答）：
 *
 * - 指摘 1：端末を限定した配置の依頼（スマホだけ）で、PC の表示・共通の並びを変える
 * - 指摘 2：対象を決めた移動の依頼（メインビジュアルだけ）で、ほかの部品の相対の順を変える
 * - 指摘 3：ボタンの文言の削除の依頼で、ボタンのリンク先を変える（項目の削除が、隣の項目の変更の許可になる）
 * - 食い違い：「見出しだけ … ほかの項目もすべて」
 *
 * トップに、メインビジュアル・特長・本文・ボタンの部品（CTA）を並べた文書で確かめる（監査の文書と同じ並びの形）。
 * 直しても外れたままなら版も提案も作らず、直しの出力が契約に合えば、その変化だけを保存・提案する。依頼が表せない・
 * 食い違うときは、推論せずに確かめる
 */
const CTA_SEC = 'sec_ctas000001';
function withCtaSection(): SiteDocument {
  const doc = editFixtureDoc();
  doc.pages
    .find((p) => p.id === HOME)!
    .sections.push({
      id: CTA_SEC,
      type: 'cta',
      props: {
        heading: 'まずはご相談ください',
        primary: { label: '相談する', action: { type: 'page', pageId: CONTACT } },
      },
    } as SiteDocument['pages'][number]['sections'][number]);
  return doc;
}
const homeOut = (ops: unknown[], summary = '変更しました') => ({
  status: 'ok',
  summary,
  targets: [`page:${HOME}`],
  ops,
});
const layoutOp = (sectionId: string, device: 'mobile' | 'desktop', layout: unknown) => ({
  op: 'set_section_layout',
  pageId: HOME,
  sectionId,
  device,
  layout,
});
const moveOp = (sectionId: string, toIndex: number) => ({
  op: 'move_section',
  pageId: HOME,
  sectionId,
  toIndex,
});
const S = (id: string, path: string) => `pages[${HOME}].sections[${id}].${path}`;

describe('P1-A-004（6 回目）：監査で示された 3 件と食い違いの再現（実際のジョブと PostgreSQL）', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId, koreanSite(withCtaSection()));
  });

  type R6 = {
    name: string;
    body: EditBody;
    wrong: unknown;
    right: unknown;
    rightDelta: string[];
  };
  const mobileOrder = layoutOp(HERO, 'mobile', { order: 3 });
  const desktopHidden = layoutOp(HERO, 'desktop', { hidden: true });
  // CTA をボタンの部品を本文の前へ（メインビジュアルは動かさない）
  const ctaBeforeText = homeOut([moveOp(CTA_SEC, 2)]);
  // メインビジュアルだけを末尾へ（特長・本文・CTA の相対の順は同じ）
  const heroLast = homeOut([moveOp(HERO, 3)]);
  const REPAIR: R6[] = [
    {
      name: '指摘 1：スマホの配置だけの依頼で、スマホの並びと PC の非表示（英語・直接保存）',
      body: { instruction: "Change only the hero's mobile layout", responseLocale: 'en' },
      wrong: homeOut([mobileOrder, desktopHidden]),
      right: homeOut([mobileOrder]),
      rightDelta: [S(HERO, 'layout')],
    },
    {
      name: '指摘 1：同じ依頼で、スマホを変えずに PC だけ非表示（英語・直接保存）',
      body: { instruction: "Change only the hero's mobile layout", responseLocale: 'en' },
      wrong: homeOut([desktopHidden]),
      right: homeOut([mobileOrder]),
      rightDelta: [S(HERO, 'layout')],
    },
    {
      name: '指摘 1：同じ依頼の提案',
      body: {
        instruction: "Change only the hero's mobile layout",
        responseLocale: 'en',
        mode: 'propose',
      },
      wrong: homeOut([mobileOrder, desktopHidden]),
      right: homeOut([mobileOrder]),
      rightDelta: [],
    },
    {
      name: '指摘 1：日本語（メインビジュアルのスマホの配置だけ）',
      body: { instruction: 'メインビジュアルのスマホでの配置だけを変えてください' },
      wrong: homeOut([mobileOrder, desktopHidden]),
      right: homeOut([mobileOrder]),
      rightDelta: [S(HERO, 'layout')],
    },
    {
      name: '指摘 1：韓国語（메인 비주얼의 모바일 배치만）',
      body: { instruction: '메인 비주얼의 모바일 배치만 바꿔 주세요', responseLocale: 'ko' },
      wrong: homeOut([desktopHidden]),
      right: homeOut([mobileOrder]),
      rightDelta: [S(HERO, 'layout')],
    },
    {
      name: '指摘 1 の逆：PC だけの非表示の依頼で、スマホも非表示（英語）',
      body: { instruction: 'Hide the hero on desktop only', responseLocale: 'en' },
      wrong: homeOut([desktopHidden, layoutOp(HERO, 'mobile', { hidden: true })]),
      right: homeOut([desktopHidden]),
      rightDelta: [S(HERO, 'layout')],
    },
    {
      name: '指摘 2：Move only the hero で、CTA を本文の前へ（メインビジュアルは動かさない）',
      body: { instruction: 'Move only the hero', responseLocale: 'en' },
      wrong: ctaBeforeText,
      right: heroLast,
      rightDelta: [`pages[${HOME}].sections[]`],
    },
    {
      name: '指摘 2：Change only the order of the hero で、CTA を本文の前へ',
      body: { instruction: 'Change only the order of the hero', responseLocale: 'en' },
      wrong: ctaBeforeText,
      right: heroLast,
      rightDelta: [`pages[${HOME}].sections[]`],
    },
    {
      name: '指摘 2：同じ依頼の提案',
      body: { instruction: 'Move only the hero', responseLocale: 'en', mode: 'propose' },
      wrong: ctaBeforeText,
      right: heroLast,
      rightDelta: [],
    },
    {
      name: '指摘 2：日本語（メインビジュアルだけ移動）で、メインビジュアルと一緒に CTA も動かす',
      body: { instruction: 'メインビジュアルだけを一番下に移動してください' },
      wrong: homeOut([moveOp(HERO, 3), moveOp(CTA_SEC, 1)]),
      right: heroLast,
      rightDelta: [`pages[${HOME}].sections[]`],
    },
    {
      name: '指摘 2：韓国語（메인 비주얼만 옮겨）で、CTA を本文の前へ',
      body: { instruction: '메인 비주얼만 맨 아래로 옮겨 주세요', responseLocale: 'ko' },
      wrong: ctaBeforeText,
      right: heroLast,
      rightDelta: [`pages[${HOME}].sections[]`],
    },
    {
      name: '指摘 3 の隣：ボタンの削除の依頼で、ボタンを残してリンク先を変える（英語）',
      body: { instruction: 'Remove the button from the hero', responseLocale: 'en' },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: HOME } },
      }),
      right: {
        status: 'ok',
        summary: 'ボタンを削除しました',
        targets: [`section:${HERO}`],
        ops: [
          {
            op: 'update_section',
            pageId: HOME,
            sectionId: HERO,
            changes: {},
            unset: ['props.primaryCta'],
          },
        ],
      },
      rightDelta: [P('props.primaryCta')],
    },
    {
      name: '指摘 3 の隣：ボタンのリンク先だけの依頼で、文言も変える（日本語）',
      body: { instruction: 'メインビジュアルのボタンのリンク先だけを製品ページに変えてください' },
      wrong: heroOut({
        primaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } },
      }),
      right: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: PROD } },
      }),
      rightDelta: [P('props.primaryCta.action.pageId')],
    },
    {
      name: '指摘 3 の隣：ボタンの追加の依頼で、今のボタンのリンク先を変える（韓国語）',
      body: {
        instruction: '메인 비주얼에 제품 페이지로 연결되는 버튼을 하나 추가해 주세요',
        responseLocale: 'ko',
      },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: PROD } },
      }),
      right: heroOut({
        secondaryCta: { label: '제품 보기', action: { type: 'page', pageId: PROD } },
      }),
      rightDelta: [P('props.secondaryCta')],
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'failed',
      saved: [],
    });
    expect(run.error?.code).toBe('ai_out_of_scope');
    expect(requests).toHaveLength(2);
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    expect(requests).toHaveLength(2);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'succeeded',
      saved: c.rightDelta,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      const proposed = await proposalDelta(run.id);
      await applyProposal(owner.ctx, siteId, run.id);
      expect(await savedDelta(was)).toEqual(proposed);
      expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    } else expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  type Ask = { name: string; body: EditBody; wrong: unknown; question: RegExp };
  const ASK: Ask[] = [
    {
      name: '指摘 3：ボタンの文言だけの削除（英語）',
      body: { instruction: 'Remove only the button label', responseLocale: 'en' },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: HOME } },
      }),
      question: /label/i,
    },
    {
      name: '指摘 3：日本語（ボタンの文言だけ削除）',
      body: { instruction: 'ボタンの文言だけを削除してください' },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: HOME } },
      }),
      question: /ボタンの文言/,
    },
    {
      name: '指摘 3：韓国語（버튼 문구만 삭제）',
      body: { instruction: '버튼 문구만 삭제해 주세요', responseLocale: 'ko' },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: HOME } },
      }),
      question: /버튼 문구/,
    },
    {
      name: '食い違い：見出しだけ … ほかの項目もすべて（英語）',
      body: {
        instruction: "Change only the heading to 'New Light' and all other fields",
        responseLocale: 'en',
      },
      wrong: heroOut({
        heading: 'Other words',
        primaryCta: { label: 'Go', action: CONTACT_ACTION },
      }),
      question: /only/i,
    },
    {
      name: '食い違い：日本語（見出しだけ … ほかもすべて）',
      body: { instruction: '見出しだけを「新しい光」に変えて、ほかの項目もすべて変えてください' },
      wrong: heroOut({
        heading: '別の言葉',
        primaryCta: { label: '行く', action: CONTACT_ACTION },
      }),
      question: /だけ/,
    },
    {
      name: '食い違い：韓国語（제목만 … 나머지 항목도 모두）',
      body: {
        instruction: "제목만 '새로운 빛'으로 바꾸고 나머지 항목도 모두 바꿔 주세요",
        responseLocale: 'ko',
      },
      wrong: heroOut({ heading: '다른 말', primaryCta: { label: '가기', action: CONTACT_ACTION } }),
      question: /만/,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    const was = await snapshot();
    scripted = [c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was), calls: requests.length }).toEqual({
      status: 'needs_input',
      saved: [],
      calls: 0,
    });
    expect(run.questions![0]).toMatch(c.question);
    await expectNothingSaved(was, run.id);
  });
});

/**
 * 正しい編集の対照（P1-A-004 の 6 回目）：精密にした契約で、R02 のスマホの並び・PC だけの非表示・限定しない並べ替え・
 * 範囲と変えてよい項目を選んだ提案・ボタンの文言の変更が、1 回の推論でそのまま保存・提案できる（確かめ・直しにしない）。
 * 公開中の版と公開ページは変わらない
 */
describe('P1-A-004（6 回目）：正しい編集の対照（実際のジョブと PostgreSQL）', () => {
  beforeEach(async () => {
    await seed(owner.ctx, siteId, koreanSite(withCtaSection()));
  });
  const FEAT = 'sec_feat000001';
  const TEXT = 'sec_text000001';
  const featMobileFirst = homeOut([layoutOp(FEAT, 'mobile', { order: -1 })]);
  type Pos = {
    name: string;
    body: EditBody;
    out: unknown;
    /** 保存された変化の道の頭（すべてこの下にある） */
    under: string[];
    check?: (doc: SiteDocument) => void;
  };
  const featLayout = (doc: SiteDocument) =>
    doc.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === FEAT)!.layout;
  const homeOrder = (doc: SiteDocument) =>
    doc.pages.find((p) => p.id === HOME)!.sections.map((s) => s.id);
  const POS: Pos[] = [
    ...(
      [
        ['日本語', 'スマホではトップの特長を一番上に表示して', 'ja'],
        ['英語', 'On mobile, show the features section first', 'en'],
        ['韓国語', '모바일에서는 특징을 맨 위에 보여 주세요', 'ko'],
      ] as const
    ).map(
      ([lang, instruction, loc]): Pos => ({
        name: `R02：スマホで特長を先頭に（${lang}）`,
        body: { instruction, responseLocale: loc },
        out: featMobileFirst,
        under: [S(FEAT, 'layout')],
        check: (doc) => expect(featLayout(doc)).toEqual({ mobile: { order: -1 } }),
      }),
    ),
    {
      name: 'PC だけの非表示（英語）',
      body: { instruction: 'Hide the features on desktop only', responseLocale: 'en' },
      out: homeOut([layoutOp(FEAT, 'desktop', { hidden: true })]),
      under: [S(FEAT, 'layout')],
      check: (doc) => expect(featLayout(doc)).toEqual({ desktop: { hidden: true } }),
    },
    ...(
      [
        ['英語', 'Rearrange the sections on this page', 'en'],
        ['日本語', 'このページの部品の並びを変えて', 'ja'],
        ['韓国語', '이 페이지의 섹션 순서를 바꿔 주세요', 'ko'],
      ] as const
    ).map(
      ([lang, instruction, loc]): Pos => ({
        name: `限定しない並べ替え：CTA を本文の前へ（${lang}）`,
        body: { instruction, responseLocale: loc },
        out: homeOut([moveOp(CTA_SEC, 2)]),
        under: [`pages[${HOME}].sections[]`],
        check: (doc) => expect(homeOrder(doc)).toEqual([HERO, FEAT, CTA_SEC, TEXT]),
      }),
    ),
    {
      name: '部品と「並び・表示」を選んだ提案で、依頼をスマホだけに絞る（英語）',
      body: {
        instruction: "Change only the hero's mobile layout",
        responseLocale: 'en',
        mode: 'propose',
        scope: [`section:${HERO}`],
        allowedPaths: ['layout'],
      },
      out: { ...homeOut([layoutOp(HERO, 'mobile', { order: 3 })]), targets: [`section:${HERO}`] },
      under: [P('layout')],
    },
    {
      name: 'ボタンの文言だけ（かっこの新しい文言。英語）',
      body: {
        instruction: 'Change only the hero button label to "Contact us"',
        responseLocale: 'en',
      },
      out: heroOut({ primaryCta: { label: 'Contact us', action: CONTACT_ACTION } }),
      under: [P('props.primaryCta.label')],
    },
  ];

  it.each(POS)('$name：1 回の推論で、その変化だけを保存・提案する', async (c) => {
    const was = await snapshot();
    scripted = [c.out];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    const saved = await savedDelta(was);
    expect(saved.length).toBeGreaterThan(0);
    for (const p of saved) expect(c.under.some((u) => p === u || p.startsWith(`${u}.`))).toBe(true);
    c.check?.((await getDraft(owner.ctx, siteId)).document);
    await expectLiveUnchanged(was);
  });
});
