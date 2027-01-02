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
import { createOwner, PNG_1x1 } from '../../../test/factories';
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
import { uploadAsset } from './assets';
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
        .where(eq(siteRevisions.siteId, siteId))
        .orderBy(siteRevisions.number),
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
    errorMessage: (run.error as { message?: string } | null | undefined)?.message ?? null,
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

/**
 * 監査 7 回目で示された 2 件の再現（実際のジョブと PostgreSQL。推論は決まった応答。画像はこの試験でアップロードした素材）：
 *
 * - 指摘 1：操作の向き（削除・追加・書き換え・隠す・見せる）が、ボタンと文言の項目のほかの項目（画像・フォームの入力欄・
 *   3D の演出・部品の表示）で守られていない（削除の依頼で別の画像への差し替え、入力欄の削除の依頼で残った入力欄の書き換え、
 *   3D の削除の依頼でカメラの距離の変更、スマホで既に隠れている部品を「隠して」で表示に戻す、が通る）
 * - 指摘 2：ほかの部品を基準にした移動（「CTA の下へ」「本文の部品の下へ」）で、基準の部品の言葉（CTA・本文）を変える項目と
 *   読み、メインビジュアルのボタンの文言・小見出しの変更を許す（移動は許さない）
 *
 * 直しても外れたままなら版も提案も作らず、直しの出力が契約に合えば、その変化だけを保存・提案する。表せない・決まらない
 * 依頼は推論せずに確かめる。保存した変化は、直しの出力をその時の下書きに当てた変化と同じこと（ほかの部品・訳・メニュー・
 * 公開中の版は変わらない）
 */
const CONT_FORM = 'sec_form000001';
const R7_FEAT = 'sec_feat000001';
const R7_TEXT = 'sec_text000001';
type Assets = { a: string; b: string };
function heroProps(doc: SiteDocument) {
  return doc.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === HERO)!.props as Record<
    string,
    unknown
  >;
}
const unsetHero = (paths: string[]) =>
  homeOut([{ op: 'update_section', pageId: HOME, sectionId: HERO, changes: {}, unset: paths }]);
const formOut = (fields: unknown[]) => ({
  status: 'ok',
  summary: '変更しました',
  targets: [`section:${CONT_FORM}`],
  ops: [
    {
      op: 'update_section',
      pageId: CONTACT,
      sectionId: CONT_FORM,
      changes: { props: { fields } },
    },
  ],
});
const NAME_FIELD = {
  id: 'fld_name000001',
  name: 'name',
  label: 'お名前',
  type: 'text',
  required: true,
};
const prodOut = (ops: unknown[]) => ({
  status: 'ok',
  summary: '変更しました',
  targets: [`scene:${PROD}`],
  ops,
});
type R7Prep = (doc: SiteDocument, assets: Assets) => void;
/**
 * 前の試験で残った AI の作業（決まった応答を使い切って、もう一度待ちになったもの）を止める。残すと後の試験の
 * 決まった応答を使ってしまい、後の試験の結果が前の試験に左右される（6 回目の記録で見た一括の汚れ）
 */
async function clearLeftoverJobs() {
  await db.execute(
    sql`update jobs set status = 'failed' where type = 'ai.run' and status in ('queued', 'running') and org_id = ${owner.ctx.orgId}::uuid`,
  );
}
const heroHiddenOnMobile: R7Prep = (doc) => {
  doc.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === HERO)!.layout = {
    mobile: { hidden: true },
  };
};
const noHeroMedia: R7Prep = (doc) => {
  delete heroProps(doc).media;
};

describe('P1-A-004（7 回目）：監査で示された 2 件の再現（実際のジョブと PostgreSQL）', () => {
  let assets: Assets;
  async function prepare(prep?: R7Prep) {
    await clearLeftoverJobs();
    assets = {
      a: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-a.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
      b: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-b.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
    };
    const doc = withCtaSection();
    heroProps(doc).media = { assetId: assets.a };
    prep?.(doc, assets);
    await seed(owner.ctx, siteId, koreanSite(doc));
  }
  /** 直しの出力をその時の下書きに当てた変化（保存してよい変化のすべて） */
  const deltaOf = (doc: SiteDocument, out: { ops: unknown[] }) =>
    changedLeafPaths(doc, applyOps(doc, out.ops as never).document);

  type R7 = {
    name: string;
    body: EditBody;
    prep?: R7Prep;
    wrong: (x: Assets) => unknown;
    right: (x: Assets) => { ops: unknown[] };
  };
  const removeMedia = () => unsetHero(['props.media']);
  const replaceMedia = (x: Assets) => heroOut({ media: { assetId: x.b } });
  const heroAfterCta = () => homeOut([moveOp(HERO, 3)]);
  const heroAfterText = () => homeOut([moveOp(HERO, 2)]);
  const heroLabel = () => heroOut({ primaryCta: { label: 'Shop now', action: CONTACT_ACTION } });
  const heroSub = () => heroOut({ subheading: '明るさと色を、部屋ごとに。' });
  const REPAIR: R7[] = [
    {
      name: '指摘 1：画像だけの削除で、別の素材に差し替える（英語・直接保存）',
      body: { instruction: 'Remove only the hero image', responseLocale: 'en' },
      wrong: replaceMedia,
      right: removeMedia,
    },
    {
      name: '指摘 1：日本語（メインビジュアルの画像だけ削除）',
      body: { instruction: 'メインビジュアルの画像だけ削除して' },
      wrong: replaceMedia,
      right: removeMedia,
    },
    {
      name: '指摘 1：韓国語（히어로 이미지만 삭제）',
      body: { instruction: '히어로 이미지만 삭제해 주세요', responseLocale: 'ko' },
      wrong: replaceMedia,
      right: removeMedia,
    },
    {
      name: '指摘 1：画像だけの削除の提案（英語）',
      body: { instruction: 'Remove only the hero image', responseLocale: 'en', mode: 'propose' },
      wrong: replaceMedia,
      right: removeMedia,
    },
    {
      name: '指摘 1：入力欄 1 つの削除で、残った入力欄の文言と必須を変える（日本語）',
      body: {
        instruction: 'フォームの「メール」の入力欄だけ削除してください',
        scope: [`page:${CONTACT}`],
      },
      wrong: () => formOut([{ ...NAME_FIELD, label: '氏名', required: false }]),
      right: () => formOut([NAME_FIELD]),
    },
    {
      name: '指摘 1：同じ（英語）',
      body: {
        instruction: 'Remove only the "メール" field from the form',
        scope: [`page:${CONTACT}`],
        responseLocale: 'en',
      },
      wrong: () => formOut([{ ...NAME_FIELD, label: 'Full name', required: false }]),
      right: () => formOut([NAME_FIELD]),
    },
    {
      name: '指摘 1：3D の演出だけの削除で、カメラの距離を変える（英語）',
      body: {
        instruction: 'Remove only the 3D scene',
        scope: [`page:${PROD}`],
        responseLocale: 'en',
      },
      wrong: () =>
        prodOut([{ op: 'update_scene', pageId: PROD, changes: { camera: { distance: 9 } } }]),
      right: () => prodOut([{ op: 'set_scene', pageId: PROD, scene: null }]),
    },
    {
      name: '指摘 1：同じ（日本語）',
      body: { instruction: '製品ページの3D演出だけを削除してください', scope: [`page:${PROD}`] },
      wrong: () =>
        prodOut([{ op: 'update_scene', pageId: PROD, changes: { camera: { distance: 9 } } }]),
      right: () => prodOut([{ op: 'set_scene', pageId: PROD, scene: null }]),
    },
    {
      name: '指摘 1：同じ（韓国語）',
      body: {
        instruction: '3D 연출만 삭제해 주세요',
        scope: [`page:${PROD}`],
        responseLocale: 'ko',
      },
      wrong: () =>
        prodOut([{ op: 'update_scene', pageId: PROD, changes: { camera: { distance: 9 } } }]),
      right: () => prodOut([{ op: 'set_scene', pageId: PROD, scene: null }]),
    },
    {
      name: '指摘 1：スマホで隠れている部品を両方の端末で隠す依頼で、スマホの表示に戻す（英語）',
      body: { instruction: 'Hide only the hero', responseLocale: 'en' },
      prep: heroHiddenOnMobile,
      wrong: () =>
        homeOut([
          layoutOp(HERO, 'mobile', { hidden: false }),
          layoutOp(HERO, 'desktop', { hidden: true }),
        ]),
      right: () =>
        homeOut([
          layoutOp(HERO, 'mobile', { hidden: true }),
          layoutOp(HERO, 'desktop', { hidden: true }),
        ]),
    },
    {
      name: '指摘 2：Move only the hero below the CTA で、メインビジュアルのボタンの文言を変える',
      body: { instruction: 'Move only the hero below the CTA', responseLocale: 'en' },
      wrong: heroLabel,
      right: heroAfterCta,
    },
    {
      name: '指摘 2：Move only the hero below the text section で、小見出しを変える',
      body: { instruction: 'Move only the hero below the text section', responseLocale: 'en' },
      wrong: heroSub,
      right: heroAfterText,
    },
    {
      name: '指摘 2：同じ依頼の提案（CTA の下へ）',
      body: {
        instruction: 'Move only the hero below the CTA',
        responseLocale: 'en',
        mode: 'propose',
      },
      wrong: heroLabel,
      right: heroAfterCta,
    },
    {
      name: '指摘 2：CTA の下へ移動する依頼で、基準の CTA をメインビジュアルの上へ動かす（英語）',
      body: { instruction: 'Move only the hero below the CTA', responseLocale: 'en' },
      wrong: () => homeOut([moveOp(CTA_SEC, 0)]),
      right: heroAfterCta,
    },
    {
      name: '指摘 2：日本語（メインビジュアルだけを CTA の下へ）',
      body: { instruction: 'メインビジュアルだけをCTAの下に移動してください' },
      wrong: heroLabel,
      right: heroAfterCta,
    },
    {
      name: '指摘 2：日本語（メインビジュアルだけを本文の部品の下へ）',
      body: { instruction: 'メインビジュアルだけを本文の部品の下へ移動して' },
      wrong: heroSub,
      right: heroAfterText,
    },
    {
      name: '指摘 2：韓国語（메인 비주얼만 CTA 아래로）',
      body: { instruction: '메인 비주얼만 CTA 아래로 옮겨 주세요', responseLocale: 'ko' },
      wrong: heroLabel,
      right: heroAfterCta,
    },
    {
      name: '指摘 2：韓国語（메인 비주얼만 본문 섹션 아래로）',
      body: { instruction: '메인 비주얼만 본문 섹션 아래로 옮겨 주세요', responseLocale: 'ko' },
      wrong: heroSub,
      right: heroAfterText,
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const wrong = c.wrong(assets);
    scripted = [wrong, wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was), calls: requests.length }).toEqual({
      status: 'failed',
      saved: [],
      calls: 2,
    });
    expect(run.error?.code).toBe('ai_out_of_scope');
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const right = c.right(assets);
    scripted = [c.wrong(assets), right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = deltaOf(was.draft.document, right);
    expect(expected.length).toBeGreaterThan(0);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 2,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  type Ask = {
    name: string;
    body: EditBody;
    prep?: R7Prep;
    wrong: (x: Assets) => unknown;
    question: RegExp;
  };
  const ASK: Ask[] = [
    ...(
      [
        ['英語', 'Remove only the form fields', 'en', /field/i],
        ['日本語', 'フォームの入力欄だけ削除してください', 'ja', /入力欄/],
        ['韓国語', '양식의 입력란만 삭제해 주세요', 'ko', /입력란/],
      ] as const
    ).map(
      ([lang, instruction, loc, question]): Ask => ({
        name: `指摘 1：入力欄をすべて消す依頼（フォームには入力欄が 1 つ以上必要。${lang}）`,
        body: { instruction, scope: [`page:${CONTACT}`], responseLocale: loc },
        wrong: () => formOut([{ ...NAME_FIELD, label: 'X', required: false }]),
        question,
      }),
    ),
    ...(
      [
        ['英語', 'Hide only the hero on mobile', 'en', /mobile/i],
        ['日本語', 'スマホではメインビジュアルだけを非表示にしてください', 'ja', /スマホ/],
        ['韓国語', '모바일에서 메인 비주얼만 숨겨 주세요', 'ko', /모바일/],
      ] as const
    ).map(
      ([lang, instruction, loc, question]): Ask => ({
        name: `指摘 1：スマホで既に隠れている部品を隠す依頼（${lang}）`,
        body: { instruction, responseLocale: loc },
        prep: heroHiddenOnMobile,
        wrong: () => homeOut([layoutOp(HERO, 'mobile', { hidden: false })]),
        question,
      }),
    ),
    {
      name: '指摘 1：画像のあるメインビジュアルに画像を足す（1 つしか持てない：差し替えか確かめる）',
      body: { instruction: 'Add an image to the hero', responseLocale: 'en' },
      wrong: (x) => heroOut({ media: { assetId: x.b } }),
      question: /image/i,
    },
    {
      name: '指摘 2：基準の向きが決まらない移動（next to）',
      body: { instruction: 'Move only the hero next to the CTA', responseLocale: 'en' },
      wrong: heroLabel,
      question: /below|above|before|after/i,
    },
    {
      name: '指摘 2：基準の部品がページにない移動（価格表の下へ）',
      body: { instruction: 'Move only the hero below the pricing table', responseLocale: 'en' },
      wrong: heroLabel,
      question: /price|pricing/i,
    },
    {
      name: '指摘 2：部品の中の項目の移動（見出しをボタンの下へ。項目には並びがない）',
      body: { instruction: 'メインビジュアルの見出しだけをボタンの下に移動して' },
      wrong: heroLabel,
      question: /見出し/,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const wrong = c.wrong(assets);
    scripted = [wrong, wrong];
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
 * 正しい編集の対照（P1-A-004 の 7 回目）：向きを守った契約で、画像の差し替え・削除・追加、3D の削除、入力欄・項目の追加、
 * 隠す・表示に戻す、ほかの部品を基準にした移動（3 言語）、3D の回転の速さが、1 回の推論でそのまま保存・提案できる。
 * 保存した変化は出力をその時の下書きに当てた変化と同じで、公開中の版と公開ページは変わらない
 */
describe('P1-A-004（7 回目）：正しい編集の対照（実際のジョブと PostgreSQL）', () => {
  let assets: Assets;
  async function prepare(prep?: R7Prep) {
    await clearLeftoverJobs();
    assets = {
      a: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-a.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
      b: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-b.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
    };
    const doc = withCtaSection();
    heroProps(doc).media = { assetId: assets.a };
    prep?.(doc, assets);
    await seed(owner.ctx, siteId, koreanSite(doc));
  }
  type Pos = {
    name: string;
    body: EditBody;
    prep?: R7Prep;
    out: (x: Assets) => { ops: unknown[] };
  };
  const featAfterText = () => homeOut([moveOp(R7_FEAT, 2)]);
  const POS: Pos[] = [
    {
      name: '画像の差し替え（英語）',
      body: { instruction: 'Replace the hero image with the new photo', responseLocale: 'en' },
      out: (x) => heroOut({ media: { assetId: x.b } }),
    },
    {
      name: '画像の削除（限定しない。日本語）',
      body: { instruction: 'メインビジュアルの画像を削除してください' },
      out: () => unsetHero(['props.media']),
    },
    {
      name: '画像のないメインビジュアルに画像を足す（韓国語）',
      body: { instruction: '메인 비주얼에 이미지를 추가해 주세요', responseLocale: 'ko' },
      prep: noHeroMedia,
      out: (x) => heroOut({ media: { assetId: x.b } }),
    },
    {
      name: '3D の演出の削除（日本語）',
      body: { instruction: 'このページの3D演出を削除してください', scope: [`page:${PROD}`] },
      out: () => prodOut([{ op: 'set_scene', pageId: PROD, scene: null }]),
    },
    {
      name: '3D の回転の速さだけ（英語。今は 6）',
      body: {
        instruction: 'Change only the 3D rotation speed to 4',
        scope: [`page:${PROD}`],
        responseLocale: 'en',
      },
      out: () =>
        prodOut([{ op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: 4 } } }]),
    },
    {
      name: '入力欄の追加（既存の入力欄は変えない。日本語）',
      body: {
        instruction: 'フォームに電話番号の入力欄を追加してください',
        scope: [`page:${CONTACT}`],
      },
      out: () =>
        formOut([
          NAME_FIELD,
          { id: 'fld_mail000001', name: 'email', label: 'メール', type: 'email', required: true },
          { id: 'fld_tel0000001', name: 'tel', label: '電話番号', type: 'tel', required: false },
        ]),
    },
    {
      name: '特長の項目の追加（既存の項目は変えない。英語）',
      body: {
        instruction: 'Add one item to the features section about warranty',
        responseLocale: 'en',
      },
      out: () =>
        homeOut([
          {
            op: 'update_section',
            pageId: HOME,
            sectionId: R7_FEAT,
            changes: {
              props: {
                items: [
                  { id: 'itm_feat000001', title: '調光', body: '0〜100%で明るさを調整できます。' },
                  { id: 'itm_feat000002', title: '調色', body: '色温度を切り替えられます。' },
                  { id: 'itm_feat000003', title: '保証', body: '5年間の保証が付きます。' },
                ],
              },
            },
          },
        ]),
    },
    {
      name: 'スマホで特長を隠す（英語）',
      body: { instruction: 'Hide the features on mobile', responseLocale: 'en' },
      out: () => homeOut([layoutOp(R7_FEAT, 'mobile', { hidden: true })]),
    },
    {
      name: 'スマホで隠れたメインビジュアルを表示に戻す（英語）',
      body: { instruction: 'Show the hero on mobile again', responseLocale: 'en' },
      prep: heroHiddenOnMobile,
      out: () => homeOut([layoutOp(HERO, 'mobile', { hidden: false })]),
    },
    {
      name: '同じ（日本語：再表示）',
      body: { instruction: 'スマホでメインビジュアルを再表示してください' },
      prep: heroHiddenOnMobile,
      out: () => homeOut([layoutOp(HERO, 'mobile', null)]),
    },
    {
      name: 'ほかの部品を基準にした移動：特長を本文の部品の下へ（英語）',
      body: { instruction: 'Move the features below the text section', responseLocale: 'en' },
      out: featAfterText,
    },
    {
      name: '同じ（日本語）',
      body: { instruction: '特長を「私たちについて」の部品の下に移動してください' },
      out: featAfterText,
    },
    {
      name: '同じ（韓国語）',
      body: { instruction: '특징을 본문 섹션 아래로 옮겨 주세요', responseLocale: 'ko' },
      out: featAfterText,
    },
    {
      name: 'ほかの部品を基準にした移動の提案：メインビジュアルを CTA の下へ（英語）',
      body: { instruction: 'Move the hero below the CTA', responseLocale: 'en', mode: 'propose' },
      out: () => homeOut([moveOp(HERO, 3)]),
    },
  ];

  it.each(POS)('$name：1 回の推論で、その変化だけを保存・提案する', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const out = c.out(assets);
    scripted = [out];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, out.ops as never).document,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });
});

/**
 * P1-A-004（7 回目・追加の監査 A〜E）：節をまたいだ許可の掛け合わせ（A）、追加の種類・数・入れ物とページのメニュー（B）、
 * 明示した禁止（URL・SEO・部品の追加と削除・新しい見出し。C）、対象の特定（ページの名前・同じ種類の部品が 2 つ。D）、
 * 決定的な値（URL・数値・倍率・移動先・食い違う文言。E）。実際のジョブ（requestAiRun → JobWorker → runEditP1）と
 * PostgreSQL で、外れた出力が直らなければ版も提案も作らず、直した出力はその変化だけを保存する
 */
describe('P1-A-004（7 回目・追加の監査 A〜E）：実際のジョブと PostgreSQL', () => {
  async function prepare(prep?: (doc: SiteDocument) => void) {
    await clearLeftoverJobs();
    const doc = withCtaSection();
    prep?.(doc);
    await seed(owner.ctx, siteId, koreanSite(doc));
  }
  const locate = (targets: string[]) => ({ status: 'ok', targets });
  const PROD_HERO = 'sec_phero00001';
  const faqSection = (id = 'sec_faqs000001') => ({
    id,
    type: 'faq',
    props: {
      heading: 'よくある質問',
      items: [{ id: 'itm_faqq000001', question: 'Q', answer: 'A' }],
    },
  });
  const textSection = (id = 'sec_newt000001', heading = '新しい見出し') => ({
    id,
    type: 'text',
    props: { heading, body: '本文' },
  });
  const addSection = (section: unknown, pageId = HOME) => ({ op: 'add_section', pageId, section });
  const NAV = [
    { id: 'nav_home000001', label: 'トップ', pageId: HOME },
    { id: 'nav_prod000001', label: 'リングライト R1', pageId: PROD },
    { id: 'nav_cont000001', label: '資料請求', pageId: CONTACT },
  ];
  const casePage = (id = 'pg_case000001', kind = 'case', slug = 'cases') => ({
    op: 'add_page',
    page: {
      id,
      slug,
      title: '導入事例',
      kind,
      sections: [textSection(`sec_${id.slice(3, 11)}tx01`)],
    },
  });
  /** 操作から宣言する対象（ページの追加・メニュー・色・ページの設定）を決める */
  const pagesOut = (ops: { op: string; pageId?: string; [k: string]: unknown }[]) => ({
    status: 'ok',
    summary: '変更しました',
    targets: [
      ...new Set(
        ops.flatMap((o) =>
          o.op === 'add_page'
            ? ['pages']
            : o.op === 'set_navigation'
              ? ['navigation']
              : o.op === 'update_theme'
                ? ['theme']
                : [`page:${o.pageId}`],
        ),
      ),
    ],
    ops,
  });
  const prodHeroOut = (props: Record<string, unknown>) => heroOut(props, PROD_HERO, PROD);
  const twoHeroes = (doc: SiteDocument) => {
    doc.pages
      .find((p) => p.id === HOME)!
      .sections.push({
        id: 'sec_hero000002',
        type: 'hero',
        props: { heading: '二つ目のメインビジュアル' },
      } as SiteDocument['pages'][number]['sections'][number]);
  };
  const heroThird = (doc: SiteDocument) => {
    const secs = doc.pages.find((p) => p.id === HOME)!.sections;
    const [hero] = secs.splice(0, 1);
    secs.splice(2, 0, hero!);
  };
  const speed = (v: number) => (doc: SiteDocument) => {
    doc.pages.find((p) => p.id === PROD)!.scene!.motion.rotateSpeed = v;
  };
  const sceneSpeed = (v: number) =>
    prodOut([{ op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: v } } }]);

  type Case = {
    name: string;
    body: EditBody;
    prep?: (doc: SiteDocument) => void;
    /** 対象の特定の推論（範囲を選ばないとき）の応答 */
    lead?: unknown[];
    wrong: unknown;
    right: { ops: unknown[] };
  };
  const REPAIR: Case[] = [
    {
      name: 'A：スマホで特長を動かし、PC でメインビジュアルを隠す依頼で、メインビジュアルをスマホで隠す',
      body: {
        instruction: 'Move the features on mobile and hide the hero on desktop',
        responseLocale: 'en',
      },
      wrong: homeOut([
        layoutOp(R7_FEAT, 'mobile', { order: -1 }),
        layoutOp(HERO, 'mobile', { hidden: true }),
      ]),
      right: homeOut([
        layoutOp(R7_FEAT, 'mobile', { order: -1 }),
        layoutOp(HERO, 'desktop', { hidden: true }),
      ]),
    },
    {
      name: 'A：同じ依頼で、特長の PC の並びを変える',
      body: {
        instruction: 'Move the features on mobile and hide the hero on desktop',
        responseLocale: 'en',
      },
      wrong: homeOut([
        layoutOp(R7_FEAT, 'desktop', { order: 2 }),
        layoutOp(HERO, 'desktop', { hidden: true }),
      ]),
      right: homeOut([
        layoutOp(R7_FEAT, 'mobile', { order: -1 }),
        layoutOp(HERO, 'desktop', { hidden: true }),
      ]),
    },
    {
      name: 'A：スマホでメインビジュアルを動かし、PC で隠す依頼で、共通の並びを変える',
      body: {
        instruction: 'Move the hero on mobile and hide the hero on desktop',
        responseLocale: 'en',
      },
      wrong: homeOut([moveOp(HERO, 2), layoutOp(HERO, 'desktop', { hidden: true })]),
      right: homeOut([
        layoutOp(HERO, 'mobile', { order: 5 }),
        layoutOp(HERO, 'desktop', { hidden: true }),
      ]),
    },
    {
      name: 'B：よくある質問だけを足す依頼で、本文の部品を足す（英語）',
      body: { instruction: 'Add only a FAQ section', responseLocale: 'en' },
      wrong: homeOut([addSection(textSection())]),
      right: homeOut([addSection(faqSection())]),
    },
    {
      name: 'B：同じ依頼で、よくある質問と本文の部品を両方足す（英語）',
      body: { instruction: 'Add only a FAQ section', responseLocale: 'en' },
      wrong: homeOut([addSection(faqSection()), addSection(textSection())]),
      right: homeOut([addSection(faqSection())]),
    },
    {
      name: 'B：日本語（よくある質問の部品だけを追加）',
      body: { instruction: 'よくある質問の部品だけを追加してください' },
      wrong: homeOut([addSection(faqSection()), addSection(textSection())]),
      right: homeOut([addSection(faqSection())]),
    },
    {
      name: 'B：韓国語（자주 묻는 질문 섹션만 추가）',
      body: { instruction: '자주 묻는 질문 섹션만 추가해 주세요', responseLocale: 'ko' },
      wrong: homeOut([addSection(textSection())]),
      right: homeOut([addSection(faqSection())]),
    },
    {
      name: 'B：事例のページを 1 つ足す依頼で、会社概要のページも足す（範囲なし）',
      body: { instruction: 'Add one case study page', responseLocale: 'en', scope: null },
      wrong: pagesOut([
        casePage(),
        casePage('pg_abou000001', 'about', 'about'),
        {
          op: 'set_navigation',
          items: [
            ...NAV,
            { id: 'nav_case000001', label: '導入事例', pageId: 'pg_case000001' },
            { id: 'nav_abou000001', label: '会社概要', pageId: 'pg_abou000001' },
          ],
        },
      ]),
      right: pagesOut([
        casePage(),
        {
          op: 'set_navigation',
          items: [...NAV, { id: 'nav_case000001', label: '導入事例', pageId: 'pg_case000001' }],
        },
      ]),
    },
    {
      name: 'B：同じ依頼で、メニューの項目を足さない',
      body: { instruction: 'Add one case study page', responseLocale: 'en', scope: null },
      wrong: pagesOut([casePage()]),
      right: pagesOut([
        casePage(),
        {
          op: 'set_navigation',
          items: [...NAV, { id: 'nav_case000001', label: '導入事例', pageId: 'pg_case000001' }],
        },
      ]),
    },
    {
      name: 'B：同じ依頼で、メニューの項目を先頭に足す',
      body: { instruction: 'Add one case study page', responseLocale: 'en', scope: null },
      wrong: pagesOut([
        casePage(),
        {
          op: 'set_navigation',
          items: [{ id: 'nav_case000001', label: '導入事例', pageId: 'pg_case000001' }, ...NAV],
        },
      ]),
      right: pagesOut([
        casePage(),
        {
          op: 'set_navigation',
          items: [...NAV, { id: 'nav_case000001', label: '導入事例', pageId: 'pg_case000001' }],
        },
      ]),
    },
    {
      name: 'C：URL を変えないサイト全体の作り直しで、ページの URL を変える',
      body: {
        instruction: 'Redesign the whole site but do not change URLs',
        responseLocale: 'en',
        scope: ['site'],
      },
      lead: [locate(['theme', `page:${HOME}`, `page:${PROD}`])],
      wrong: pagesOut([
        { op: 'update_theme', changes: { colors: { primary: '#1d4ed8' } } },
        { op: 'update_page', pageId: PROD, changes: { slug: 'r1' } },
      ]),
      right: pagesOut([{ op: 'update_theme', changes: { colors: { primary: '#1d4ed8' } } }]),
    },
    {
      name: 'C：SEO を変えないサイト全体の作り直しで、SEO の説明を足す',
      body: {
        instruction: 'Redesign the whole site but do not change SEO',
        responseLocale: 'en',
        scope: ['site'],
      },
      lead: [locate(['theme', `page:${HOME}`, `page:${PROD}`])],
      wrong: pagesOut([
        { op: 'update_theme', changes: { colors: { primary: '#1d4ed8' } } },
        { op: 'update_page', pageId: HOME, changes: { seo: { description: '新しい説明' } } },
      ]),
      right: pagesOut([{ op: 'update_theme', changes: { colors: { primary: '#1d4ed8' } } }]),
    },
    {
      name: 'C：部品を足さず消さないページの作り直しで、部品を足す',
      body: {
        instruction: 'Redesign the whole page without adding or removing sections',
        responseLocale: 'en',
      },
      wrong: homeOut([addSection(textSection())]),
      right: heroOut({ subheading: '新しい小見出し' }),
    },
    {
      name: 'C：同じ依頼で、部品を消す',
      body: {
        instruction: 'Redesign the whole page without adding or removing sections',
        responseLocale: 'en',
      },
      wrong: homeOut([{ op: 'remove_section', pageId: HOME, sectionId: R7_TEXT }]),
      right: heroOut({ subheading: '新しい小見出し' }),
    },
    {
      name: 'C：見出しを足さない全体の作り直しで、見出しのある部品を足す',
      body: {
        instruction: 'Redesign everything but do not add any headings',
        responseLocale: 'en',
      },
      wrong: homeOut([addSection(textSection())]),
      right: heroOut({ subheading: '新しい小見出し' }),
    },
    {
      name: 'D：トップのメインビジュアルの見出しだけを変える依頼で、対象の推論が製品ページを指す',
      body: {
        instruction: 'Change only the homepage hero heading to "New Light"',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`section:${PROD_HERO}`])],
      wrong: prodHeroOut({ heading: 'New Light' }),
      right: heroOut({ heading: 'New Light' }),
    },
    {
      name: 'D：逆（製品ページの見出しだけを変える依頼で、対象の推論がトップを指す）',
      body: {
        instruction: 'Change only the product page hero heading to "New Light"',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`section:${HERO}`])],
      wrong: heroOut({ heading: 'New Light' }),
      right: prodHeroOut({ heading: 'New Light' }),
    },
    {
      name: 'E：ボタンのリンク先だけを URL に変える依頼で、トップへのリンクにする',
      body: {
        instruction: 'Change only the hero button link to "https://example.com/contact"',
        responseLocale: 'en',
      },
      wrong: heroOut({
        primaryCta: { label: ORIGINAL_LABEL, action: { type: 'page', pageId: HOME } },
      }),
      right: heroOut({
        primaryCta: {
          label: ORIGINAL_LABEL,
          action: { type: 'url', href: 'https://example.com/contact' },
        },
      }),
    },
    {
      name: 'E：3D の回転の速さだけを 3 にする依頼で、9 にする',
      body: {
        instruction: 'Change only the 3D rotation speed to 3',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      wrong: sceneSpeed(9),
      right: sceneSpeed(3),
    },
    {
      name: 'E：3D の回転の速さだけを半分にする依頼で、6 から 9 にする',
      body: {
        instruction: 'Halve only the 3D rotation speed',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      prep: speed(6),
      wrong: sceneSpeed(9),
      right: sceneSpeed(3),
    },
    {
      name: 'E：スマホでメインビジュアルだけを先頭へ動かす依頼で、末尾へ動かす',
      body: { instruction: 'Move only the hero to the top on mobile', responseLocale: 'en' },
      prep: heroThird,
      wrong: homeOut([layoutOp(HERO, 'mobile', { order: 5 })]),
      right: homeOut([layoutOp(HERO, 'mobile', { order: -1 })]),
    },
    // 7 回目の行列（一覧の 114 の組）で見つけた読み違い：部品の名前の書き方・部品だけの依頼の中身
    {
      name: '行列：「CTA の部品」（空白つき）にボタンを足す依頼で、メインビジュアルにボタンを足す',
      body: { instruction: 'CTA の部品にボタンを追加して' },
      wrong: heroOut({
        secondaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } },
      }),
      right: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: CTA_SEC,
          changes: {
            props: { secondary: { label: '製品を見る', action: { type: 'page', pageId: PROD } } },
          },
        },
      ]),
    },
    {
      name: '行列：特長の部品だけを変える依頼で、見出しと一緒にスマホの並びを変える',
      body: { instruction: 'Change only the features section', responseLocale: 'en' },
      wrong: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_FEAT,
          changes: { props: { heading: '選ばれる理由' } },
        },
        layoutOp(R7_FEAT, 'mobile', { order: -1 }),
      ]),
      right: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_FEAT,
          changes: { props: { heading: '選ばれる理由' } },
        },
      ]),
    },
    // 7 回目の行列（付け足しの文言）：付け足す見出し・ボタン・一覧の項目の、名指しした新しい文言を確かめる
    {
      name: '行列：見出しのない本文の部品に「Our story」を足す依頼で、違う見出しを足す',
      body: {
        instruction: 'Add the heading "Our story" to the text section',
        responseLocale: 'en',
      },
      prep: (doc) => {
        const t = doc.pages[0]!.sections.find((x) => x.id === R7_TEXT)!;
        delete (t.props as { heading?: string }).heading;
      },
      wrong: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_TEXT,
          changes: { props: { heading: 'About us' } },
        },
      ]),
      right: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_TEXT,
          changes: { props: { heading: 'Our story' } },
        },
      ]),
    },
    {
      name: '行列：「Contact us」ボタンを足す依頼（日本語）で、違う文言のボタンを足す',
      body: { instruction: 'メインビジュアルに「Contact us」ボタンを追加して' },
      wrong: heroOut({
        secondaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } },
      }),
      right: heroOut({
        secondaryCta: { label: 'Contact us', action: { type: 'page', pageId: CONTACT } },
      }),
    },
    {
      name: '行列：特長に「Warranty」という項目を足す依頼（英語）で、違う項目を足す',
      body: { instruction: 'Add one feature item called "Warranty"', responseLocale: 'en' },
      wrong: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_FEAT,
          changes: {
            props: {
              items: [
                { id: 'itm_feat000001', title: '調光', body: '0〜100%で明るさを調整できます。' },
                { id: 'itm_feat000002', title: '調色', body: '色温度を切り替えられます。' },
                { id: 'itm_feat000003', title: '長寿命', body: '4万時間使えます。' },
              ],
            },
          },
        },
      ]),
      right: homeOut([
        {
          op: 'update_section',
          pageId: HOME,
          sectionId: R7_FEAT,
          changes: {
            props: {
              items: [
                { id: 'itm_feat000001', title: '調光', body: '0〜100%で明るさを調整できます。' },
                { id: 'itm_feat000002', title: '調色', body: '色温度を切り替えられます。' },
                { id: 'itm_feat000003', title: 'Warranty', body: '5 years.' },
              ],
            },
          },
        },
      ]),
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was) }).toEqual({
      status: 'failed',
      saved: [],
    });
    expect(run.error?.code).toBe('ai_out_of_scope');
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存する', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, c.right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: (c.lead?.length ?? 0) + 2,
    });
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  const ASK: (Omit<Case, 'right'> & { question: RegExp })[] = [
    {
      name: 'D：画面で選んだページ（トップ）と、依頼の文のページ（製品ページ）が食い違う',
      body: {
        instruction: 'Change only the product page hero heading to "New Light"',
        responseLocale: 'en',
      },
      wrong: heroOut({ heading: 'New Light' }),
      question: /page/i,
    },
    {
      name: 'D：メインビジュアルが 2 つあるページで、メインビジュアルだけを動かす',
      body: { instruction: 'Move only the hero', responseLocale: 'en' },
      prep: twoHeroes,
      wrong: homeOut([moveOp('sec_hero000002', 0)]),
      question: /hero|which/i,
    },
    {
      name: 'E：同じ見出しに食い違う 2 つの文言',
      body: {
        instruction: 'Change the heading to "Alpha" and change the heading to "Beta"',
        responseLocale: 'en',
      },
      wrong: heroOut({ heading: 'Gamma' }),
      question: /Alpha|Beta/,
    },
    // 7 回目の行列で見つけた読み違い：足すものが読めない追加・今あるボタンへの文言の「追加」
    {
      name: '行列：製品のページに読めないものを足す依頼で、本文の部品を足す（種類も部品の言葉もない追加）',
      body: {
        instruction: 'Add a testimonial to the product page',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      wrong: {
        status: 'ok',
        summary: '変更しました',
        targets: [`page:${PROD}`],
        ops: [addSection(textSection('sec_newt000002'), PROD)],
      },
      question: /add|section/i,
    },
    {
      name: '行列：製品のページにタイトルを足す依頼（ページのタイトルの追加は型で表せない）で、本文の部品を足す',
      body: {
        instruction: 'Add a title to the product page',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      wrong: {
        status: 'ok',
        summary: '変更しました',
        targets: [`page:${PROD}`],
        ops: [addSection(textSection('sec_newt000002'), PROD)],
      },
      question: /title/i,
    },
    {
      name: '行列：今あるボタンに文言を「追加」する依頼で、副ボタンを足す',
      body: { instruction: 'Add a label to the hero button', responseLocale: 'en' },
      wrong: heroOut({
        secondaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } },
      }),
      question: /label/i,
    },
    {
      name: '行列：今の文言で名指ししたボタン（「お見積もり」）が範囲にない',
      body: { instruction: '「お見積もり」ボタンの文言を「Quote」に変えて' },
      wrong: heroOut({ primaryCta: { label: 'Quote', action: { type: 'page', pageId: CONTACT } } }),
      question: /お見積もり/,
    },
    {
      name: '行列：今の文言で名指ししたボタン（英語。範囲にない）',
      body: {
        instruction: 'Change the label of the "Get a quote" button to "Quote"',
        responseLocale: 'en',
      },
      wrong: heroOut({ primaryCta: { label: 'Quote', action: { type: 'page', pageId: CONTACT } } }),
      question: /Get a quote/,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was), calls: requests.length }).toEqual({
      status: 'needs_input',
      saved: [],
      calls: c.lead?.length ?? 0,
    });
    expect(run.questions![0]).toMatch(c.question);
    await expectNothingSaved(was, run.id);
  });
});

/**
 * P1-A-004（7 回目）の回帰 F25：部品の AI の提案ボタン（3D を選んだときの「回転だけ半分に」「照明を暖かく」）は、述語を
 * 省いた依頼を、画面の範囲（scene:）と変えてよい項目（studio/model.ts の allowedPathsFor）で送る。`1f20dc6` で状態・
 * 倍率・数の値を新しい文言にしないようにしたとき、変える言葉まで落ち、確かめに倒れていた（P1 の手順の画面の試験で
 * 見つけた）。述語のない依頼も、決まった値（半分・3）と項目（回転の速さ・照明）の契約で、実際のジョブと PostgreSQL を通す
 */
describe('P1-A-004（7 回目）：部品の AI の述語のない依頼（F25、実際のジョブと PostgreSQL）', () => {
  const SCENE_PART = [
    'motion',
    'lighting',
    'camera',
    'background',
    'mobile',
    'steps',
    'hotspots',
    'alt',
  ];
  const part = (instruction: string, loc: Loc, mode: 'apply' | 'propose' = 'apply'): EditBody => ({
    instruction,
    scope: [`scene:${PROD}`],
    allowedPaths: SCENE_PART,
    responseLocale: loc,
    mode,
  });
  const speed = (v: number, extra: Record<string, unknown> = {}) =>
    prodOut([
      { op: 'update_scene', pageId: PROD, changes: { motion: { rotateSpeed: v }, ...extra } },
    ]);
  const warm = (extra: Record<string, unknown> = {}) =>
    prodOut([
      { op: 'update_scene', pageId: PROD, changes: { lighting: { preset: 'warm' }, ...extra } },
    ]);
  async function prepare() {
    await clearLeftoverJobs();
    await seed(owner.ctx, siteId, koreanSite(withCtaSection()));
  }
  type F25 = { name: string; body: EditBody; wrong: { ops: unknown[] }; right: { ops: unknown[] } };
  const CASES: F25[] = [
    {
      name: '「回転だけ半分に」（日本語・提案。今は 6）で、2 倍にする',
      body: part('回転だけ半分に', 'ja', 'propose'),
      wrong: speed(12),
      right: speed(3),
    },
    {
      name: '「회전만 절반으로」（韓国語・直接保存）で、半分にしてカメラも変える',
      body: part('회전만 절반으로', 'ko'),
      wrong: speed(3, { camera: { distance: 2 } }),
      right: speed(3),
    },
    {
      name: '「Rotation speed to 3」（英語・直接保存）で、9 にする',
      body: part('Rotation speed to 3', 'en'),
      wrong: speed(9),
      right: speed(3),
    },
    {
      name: '「回転の速さを3に」（日本語・直接保存）で、9 にする',
      body: part('回転の速さを3に', 'ja'),
      wrong: speed(9),
      right: speed(3),
    },
    {
      name: '「照明を暖かく」（日本語・提案）で、照明と一緒に回転を変える',
      body: part('照明を暖かく', 'ja', 'propose'),
      wrong: warm({ motion: { rotateSpeed: 3 } }),
      right: warm(),
    },
  ];

  it.each(CASES)('$name：正しい出力は 1 回の推論で、その変化だけを保存・提案する', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, c.right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  it.each(CASES)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, code: run.error?.code, calls: requests.length }).toEqual({
      status: 'failed',
      code: 'ai_out_of_scope',
      calls: 2,
    });
    await expectNothingSaved(was, run.id);
  });

  it.each(CASES)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, c.right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 2,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });
});

/**
 * P1-A-004（8 回目）：契約の合成・絞り込みで、節ごとの明示の決まりを落とさない（実際のジョブと PostgreSQL。推論は
 * 決まった応答）。監査 8 回目の 3 件：
 *
 * 1. 別のページの 2 つの節（トップの見出し・製品ページの小見出し）を、対象の推論がトップだけを指すとき、両方をトップに
 *    当てる出力を通していた（ページと節の結び付けが落ちる）。
 * 2. 「よくある質問を足して、部品を足して」で、種類の決まりが合成で落ち、本文の部品 2 つを通していた。
 * 3. 「回転だけ半分に」で、回転の速さ 3 と一緒に自動回転を止める出力を通していた。
 *
 * あわせて、合成した依頼の一部の節だけを当てた出力（頼まれた追加をしない）と、決まりを弱めずに確かめる合成、正しい編集の
 * 対照を確かめる。開発用の固定のサイトと、この試験のために作った文だけを使う
 */
describe('P1-A-004（8 回目）：契約の合成・絞り込み（実際のジョブと PostgreSQL）', () => {
  const PROD_HERO = 'sec_phero00001';
  const FEAT = 'sec_feat000001';
  async function prepare(prep?: (doc: SiteDocument) => void) {
    await clearLeftoverJobs();
    const doc = editFixtureDoc();
    for (const id of [HOME, PROD]) {
      const m = doc.pages.find((p) => p.id === id)!.scene!.motion;
      m.rotateSpeed = 6;
      m.autoRotate = true;
    }
    prep?.(doc);
    await seed(owner.ctx, siteId, koreanSite(doc));
  }
  const locate = (targets: string[]) => ({ status: 'ok', targets });
  const out = (ops: { op: string; pageId?: string; [k: string]: unknown }[]) => ({
    status: 'ok',
    summary: '変更しました',
    targets: [...new Set(ops.map((o) => `page:${o.pageId}`))],
    ops,
  });
  const upd = (pageId: string, sectionId: string, props: Record<string, unknown>) => ({
    op: 'update_section',
    pageId,
    sectionId,
    changes: { props },
  });
  const faq = (id = 'sec_faqs000001') => ({
    op: 'add_section',
    pageId: HOME,
    section: {
      id,
      type: 'faq',
      props: {
        heading: 'よくある質問',
        items: [{ id: `itm_${id.slice(-8)}q1`, question: 'Q', answer: 'A' }],
      },
    },
  });
  const text = (id = 'sec_newt000001') => ({
    op: 'add_section',
    pageId: HOME,
    section: { id, type: 'text', props: { heading: '新しい見出し', body: '本文' } },
  });
  const scene = (motion: Record<string, unknown>) => ({
    status: 'ok',
    summary: '変更しました',
    targets: [`scene:${PROD}`],
    ops: [{ op: 'update_scene', pageId: PROD, changes: { motion } }],
  });

  type Case = {
    name: string;
    body: EditBody;
    lead?: unknown[];
    wrong: unknown;
    right: { ops: unknown[] };
  };
  const CROSS_EN =
    'Change the homepage hero heading to "New Light" and change the product page hero subheading to "New Description"';
  const CROSS_JA =
    'トップのメインビジュアルの見出しを「新しい光」に変えて、製品ページのメインビジュアルの小見出しを「新しい説明」に変えて';
  const crossRight = (h: string, s: string) =>
    out([upd(HOME, HERO, { heading: h }), upd(PROD, PROD_HERO, { subheading: s })]);
  const REPAIR: Case[] = [
    {
      name: '指摘 1：別のページの 2 つの節を、推論がトップだけを指すとき両方トップに当てる',
      body: { instruction: CROSS_EN, responseLocale: 'en', scope: null },
      lead: [locate([`page:${HOME}`])],
      wrong: out([upd(HOME, HERO, { heading: 'New Light', subheading: 'New Description' })]),
      right: crossRight('New Light', 'New Description'),
    },
    {
      name: '指摘 1：同じ依頼で、推論が製品ページだけを指すとき、2 つの文言をページ違いに当てる',
      body: { instruction: CROSS_EN, responseLocale: 'en', scope: null },
      lead: [locate([`page:${PROD}`])],
      wrong: out([
        upd(PROD, PROD_HERO, { heading: 'New Light' }),
        upd(HOME, HERO, { subheading: 'New Description' }),
      ]),
      right: crossRight('New Light', 'New Description'),
    },
    {
      name: '指摘 1：日本語（提案。画面で 2 つのページを選ぶ）',
      body: { instruction: CROSS_JA, scope: [`page:${HOME}`, `page:${PROD}`], mode: 'propose' },
      wrong: out([upd(HOME, HERO, { heading: '新しい光', subheading: '新しい説明' })]),
      right: crossRight('新しい光', '新しい説明'),
    },
    {
      name: '指摘 2：よくある質問と部品を 1 つずつ足す依頼で、本文の部品を 2 つ足す',
      body: { instruction: 'Add a FAQ section and add a section', responseLocale: 'en' },
      wrong: out([text(), text('sec_newt000002')]),
      right: out([faq(), text()]),
    },
    {
      name: '指摘 2：日本語（提案）で、よくある質問だけを 1 つ足す（数が足りない）',
      body: { instruction: 'よくある質問の部品を追加して、部品を1つ追加して', mode: 'propose' },
      wrong: out([faq()]),
      right: out([faq(), faq('sec_faqs000002')]),
    },
    {
      name: '指摘 3：回転だけ半分に（3D を選んだ範囲）で、自動回転も止める',
      body: { instruction: '回転だけ半分に', scope: [`scene:${PROD}`] },
      wrong: scene({ rotateSpeed: 3, autoRotate: false }),
      right: scene({ rotateSpeed: 3 }),
    },
    {
      name: '指摘 3：回転を 3 に（提案）で、自動回転も止める',
      body: { instruction: '回転を3にして', scope: [`scene:${PROD}`], mode: 'propose' },
      wrong: scene({ rotateSpeed: 3, autoRotate: false }),
      right: scene({ rotateSpeed: 3 }),
    },
    {
      name: '一部の節だけ：よくある質問を足して見出しを変える依頼で、見出しだけを変える',
      body: {
        instruction: 'Add one FAQ section and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      wrong: heroOut({ heading: 'New Light' }),
      right: out([faq(), upd(HOME, HERO, { heading: 'New Light' })]),
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({
      status: run.status,
      code: run.error?.code,
      saved: await savedDelta(was),
      calls: requests.length,
    }).toEqual({
      status: 'failed',
      code: 'ai_out_of_scope',
      saved: [],
      calls: (c.lead?.length ?? 0) + 2,
    });
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, c.right.ops as never).document,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: (c.lead?.length ?? 0) + 2,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /** 正しい編集の対照：1 回目の出力をそのまま保存・提案する（契約が正しい編集を止めない） */
  const RIGHT: Omit<Case, 'wrong'>[] = [
    {
      name: '対照：別のページの 2 つの節（推論はトップだけ）',
      body: { instruction: CROSS_EN, responseLocale: 'en', scope: null },
      lead: [locate([`page:${HOME}`])],
      right: crossRight('New Light', 'New Description'),
    },
    {
      name: '対照：名指しのない節は直前の節の対象を引き継ぐ（トップのメインビジュアルの見出しと小見出し）',
      body: {
        instruction:
          'Change the homepage hero heading to "New Light" and the subheading to "New Description"',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`page:${HOME}`])],
      right: heroOut({ heading: 'New Light', subheading: 'New Description' }),
    },
    {
      name: '対照：同じページの 2 つの部品の見出し',
      body: {
        instruction:
          'Change the hero heading to "New Light" and change the features heading to "Why us"',
        responseLocale: 'en',
      },
      right: out([
        upd(HOME, HERO, { heading: 'New Light' }),
        upd(HOME, FEAT, { heading: 'Why us' }),
      ]),
    },
    {
      name: '対照：よくある質問と部品を 1 つずつ（よくある質問を 2 つでもよい）',
      body: { instruction: 'Add a FAQ section and add a section', responseLocale: 'en' },
      right: out([faq(), faq('sec_faqs000002')]),
    },
    {
      name: '対照：回転を止めて（自動回転を変える依頼は自動回転を許す）',
      body: { instruction: '回転を止めて', scope: [`scene:${PROD}`] },
      right: scene({ autoRotate: false }),
    },
    {
      name: '対照：回転だけ半分に（提案）',
      body: { instruction: '回転だけ半分に', scope: [`scene:${PROD}`], mode: 'propose' },
      right: scene({ rotateSpeed: 3 }),
    },
  ];

  it.each(RIGHT)('$name', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, c.right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: (c.lead?.length ?? 0) + 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /** 決まりを弱めずに確かめる合成：推論しない（対象の特定の推論だけ）・版も提案も作らない */
  const ASK: (Omit<Case, 'right'> & { question: RegExp })[] = [
    {
      name: '同じ回転の速さへの倍率と数値',
      body: {
        instruction:
          'Halve the 3D rotation speed on the product page and set the 3D rotation speed on the product page to 2',
        responseLocale: 'en',
        scope: [`page:${PROD}`],
      },
      wrong: scene({ rotateSpeed: 3 }),
      question: /value|values/i,
    },
    {
      name: '位置を決めた追加と、ほかの追加',
      body: {
        instruction: 'Add a FAQ section below the features and add a section',
        responseLocale: 'en',
      },
      wrong: out([faq(), text()]),
      question: /addition/i,
    },
    {
      name: '2 つ目の節が引き継いだページ（製品ページ）に特長がない',
      body: {
        instruction:
          'Change the product page hero heading to "New Light" and change the features heading to "Why us"',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`page:${HOME}`])],
      wrong: out([
        upd(PROD, PROD_HERO, { heading: 'New Light' }),
        upd(HOME, FEAT, { heading: 'Why us' }),
      ]),
      question: /feature|page/i,
    },
    {
      name: '画面で選んだページ（トップ）と、2 つ目の節のページ（製品ページ）が食い違う',
      body: { instruction: CROSS_EN, responseLocale: 'en' },
      wrong: out([upd(HOME, HERO, { heading: 'New Light', subheading: 'New Description' })]),
      question: /page/i,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong, c.wrong];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was), calls: requests.length }).toEqual({
      status: 'needs_input',
      saved: [],
      calls: c.lead?.length ?? 0,
    });
    expect(run.questions![0]).toMatch(c.question);
    await expectNothingSaved(was, run.id);
  });
});

describe('P1-A-004（9 回目）：追加の結び付けと、別々の操作の実行の義務（実際のジョブと PostgreSQL）', () => {
  const PROD_HERO = 'sec_phero00001';
  const FEAT = 'sec_feat000001';
  const TEXT = 'sec_text000001';
  let assets: Assets;
  async function prepare(prep?: (doc: SiteDocument, a: Assets) => void) {
    await clearLeftoverJobs();
    assets = {
      a: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-a.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
      b: (
        await uploadAsset(
          owner.ctx,
          { bytes: PNG_1x1, filename: 'hero-b.png' },
          { siteId, rights: 'owned' },
        )
      ).asset.id,
    };
    const doc = withCtaSection();
    for (const id of [HOME, PROD]) {
      const m = doc.pages.find((p) => p.id === id)!.scene!.motion;
      m.rotateSpeed = 6;
      m.autoRotate = true;
    }
    prep?.(doc, assets);
    await seed(owner.ctx, siteId, koreanSite(doc));
  }
  const locate = (targets: string[]) => ({ status: 'ok', targets });
  type Op = { op: string; pageId?: string; [k: string]: unknown };
  const out = (ops: Op[]) => ({
    status: 'ok',
    summary: '変更しました',
    targets: [
      ...new Set(
        ops.map((o) =>
          o.op === 'set_navigation'
            ? 'navigation'
            : o.op === 'update_scene'
              ? `scene:${o.pageId}`
              : `page:${o.pageId}`,
        ),
      ),
    ],
    ops,
  });
  const upd = (pageId: string, sectionId: string, props: Record<string, unknown>): Op => ({
    op: 'update_section',
    pageId,
    sectionId,
    changes: { props },
  });
  const unset = (pageId: string, sectionId: string, paths: string[]): Op => ({
    op: 'update_section',
    pageId,
    sectionId,
    changes: {},
    unset: paths,
  });
  const faq = (heading: string, id = 'sec_faqs000001'): Op => ({
    op: 'add_section',
    pageId: HOME,
    section: {
      id,
      type: 'faq',
      props: { heading, items: [{ id: `itm_${id.slice(-8)}q1`, question: 'Q', answer: 'A' }] },
    },
  });
  const features = (heading: string, id = 'sec_feats00001'): Op => ({
    op: 'add_section',
    pageId: HOME,
    section: {
      id,
      type: 'features',
      props: { heading, items: [{ id: `itm_${id.slice(-8)}f1`, title: 'T', body: 'B' }] },
    },
  });
  const remove = (sectionId: string): Op => ({ op: 'remove_section', pageId: HOME, sectionId });
  const NAV = [
    { id: 'nav_home000001', label: 'トップ', pageId: HOME },
    { id: 'nav_prod000001', label: 'リングライト R1', pageId: PROD },
    { id: 'nav_cont000001', label: '資料請求', pageId: CONTACT },
  ];
  const nav = (...added: { id: string; label: string; pageId: string }[]): Op => ({
    op: 'set_navigation',
    items: [...NAV, ...added],
  });
  const motion = (m: Record<string, unknown>, lighting?: Record<string, unknown>): Op => ({
    op: 'update_scene',
    pageId: PROD,
    changes: { motion: m, ...(lighting ? { lighting } : {}) },
  });
  const heading = (h: string) => upd(HOME, HERO, { heading: h });
  const withHeroMedia = (doc: SiteDocument, a: Assets) => {
    heroProps(doc).media = { assetId: a.a };
  };
  const noMedia = (doc: SiteDocument) => {
    delete heroProps(doc).media;
  };

  type Case = {
    name: string;
    body: EditBody;
    lead?: unknown[];
    prep?: (doc: SiteDocument, a: Assets) => void;
    wrong: (a: Assets) => unknown;
    right: (a: Assets) => { ops: unknown[] };
  };
  const B1_EN =
    'Make the product page 3D rotation faster and make the product page 3D lighting brighter';
  const REPAIR: Case[] = [
    {
      name: 'A3：トップへの項目と製品ページへの項目を足す依頼で、2 つともトップへの項目にする',
      body: {
        instruction:
          'Add a navigation item linking to the homepage and add a navigation item linking to the product page',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`page:${HOME}`])],
      wrong: () =>
        out([
          nav(
            { id: 'nav_new0000001', label: 'Home', pageId: HOME },
            { id: 'nav_new0000002', label: 'Home 2', pageId: HOME },
          ),
        ]),
      right: () =>
        out([
          nav(
            { id: 'nav_new0000001', label: 'Home', pageId: HOME },
            { id: 'nav_new0000002', label: 'Product', pageId: PROD },
          ),
        ]),
    },
    {
      name: 'B1：回転を速く・照明を明るくする依頼で、回転だけを速くする',
      body: { instruction: B1_EN, responseLocale: 'en', scope: null },
      lead: [locate([`page:${HOME}`])],
      wrong: () => out([motion({ rotateSpeed: 9 })]),
      right: () => out([motion({ rotateSpeed: 9 }, { intensity: 1.6 })]),
    },
    {
      name: 'B1：日本語（提案）で、照明だけを明るくする',
      body: {
        instruction: '製品ページの3Dの回転を速くして、製品ページの3Dの照明を明るくして',
        scope: [`scene:${PROD}`],
        mode: 'propose',
      },
      wrong: () =>
        out([{ op: 'update_scene', pageId: PROD, changes: { lighting: { intensity: 1.6 } } }]),
      right: () => out([motion({ rotateSpeed: 9 }, { intensity: 1.6 })]),
    },
    {
      name: 'B2：メインビジュアルを本文の下へ動かし見出しを変える依頼で、見出しだけを変える',
      body: {
        instruction:
          'Move the hero below the text section and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      wrong: () => out([heading('New Light')]),
      right: () => out([moveOp(HERO, 2) as Op, heading('New Light')]),
    },
    {
      name: 'B3：画像を消して見出しを変える依頼で、見出しだけを変える',
      body: {
        instruction: 'Remove the hero image and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      prep: withHeroMedia,
      wrong: () => out([heading('New Light')]),
      right: () => out([unset(HOME, HERO, ['props.media']), heading('New Light')]),
    },
    {
      name: 'B3：画像を消す依頼で、消さずに別の画像に差し替える（見出しも変える）',
      body: {
        instruction: 'Remove the hero image and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      prep: withHeroMedia,
      wrong: (a) => out([upd(HOME, HERO, { heading: 'New Light', media: { assetId: a.b } })]),
      right: () => out([unset(HOME, HERO, ['props.media']), heading('New Light')]),
    },
    {
      name: 'B3：画像を足して見出しを変える依頼で、見出しだけを変える',
      body: {
        instruction: 'Add a hero image and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      prep: noMedia,
      wrong: () => out([heading('New Light')]),
      right: (a) => out([upd(HOME, HERO, { heading: 'New Light', media: { assetId: a.a } })]),
    },
    {
      name: 'B4：本文の部品を消して見出しを変える依頼で、見出しだけを変える',
      body: {
        instruction: 'Remove the text section and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      wrong: () => out([heading('New Light')]),
      right: () => out([remove(TEXT), heading('New Light')]),
    },
    {
      name: 'B4：本文と CTA の部品を消す依頼（提案）で、本文だけを消す',
      body: {
        instruction: 'Remove the homepage text section and remove the homepage CTA section',
        responseLocale: 'en',
        mode: 'propose',
      },
      wrong: () => out([remove(TEXT)]),
      right: () => out([remove(TEXT), remove(CTA_SEC)]),
    },
    {
      name: 'A：「Alpha」という FAQ を足す依頼で、違う名前の FAQ を足す',
      body: { instruction: 'Add a FAQ section named "Alpha"', responseLocale: 'en' },
      wrong: () => out([faq('Beta')]),
      right: () => out([faq('Alpha')]),
    },
    {
      name: 'A：「Alpha」という FAQ と FAQ をもう 1 つ足す依頼で、名前を FAQ でない部品に付ける',
      body: {
        instruction: 'Add a FAQ section named "Alpha" and add a FAQ section',
        responseLocale: 'en',
      },
      wrong: () => out([faq('FAQ'), faq('FAQ 2', 'sec_faqs000002'), features('Alpha')]),
      right: () => out([faq('Alpha'), faq('FAQ', 'sec_faqs000002')]),
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong(assets), c.wrong(assets)];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({
      status: run.status,
      code: run.error?.code,
      saved: await savedDelta(was),
      calls: requests.length,
    }).toEqual({
      status: 'failed',
      code: 'ai_out_of_scope',
      saved: [],
      calls: (c.lead?.length ?? 0) + 2,
    });
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const right = c.right(assets);
    scripted = [...(c.lead ?? []), c.wrong(assets), right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, right.ops as never).document,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: (c.lead?.length ?? 0) + 2,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /** 正しい編集の対照：1 回目の出力をそのまま保存・提案する */
  const RIGHT: Omit<Case, 'wrong'>[] = [
    {
      name: '対照：「Alpha」という FAQ を 1 つ（英語）',
      body: { instruction: 'Add a FAQ section named "Alpha"', responseLocale: 'en' },
      right: () => out([faq('Alpha')]),
    },
    {
      name: '対照：「アルファ」というよくある質問を 1 つ（日本語・提案）',
      body: {
        instruction: 'トップに「アルファ」というよくある質問の部品を追加して',
        mode: 'propose',
      },
      right: () => out([faq('アルファ')]),
    },
    {
      name: '対照：「알파」라는 FAQ（韓国語）',
      body: {
        instruction: '홈페이지에 "알파"라는 자주 묻는 질문 섹션을 추가해 주세요',
        responseLocale: 'ko',
      },
      right: () => out([faq('알파')]),
    },
    {
      name: '対照：文言のない型のある追加と、型のない追加（よくある質問と本文）',
      body: { instruction: 'Add a FAQ section and add a section', responseLocale: 'en' },
      right: () =>
        out([
          faq('FAQ'),
          {
            op: 'add_section',
            pageId: HOME,
            section: { id: 'sec_newt000001', type: 'text', props: { heading: 'T', body: 'B' } },
          },
        ]),
    },
    {
      name: '対照：もう本文の下にあるメインビジュアルの移動と見出し（動かさずに見出しだけ）',
      body: {
        instruction:
          'Move the hero below the text section and change the hero heading to "New Light"',
        responseLocale: 'en',
      },
      prep: (doc) => {
        const s = doc.pages.find((p) => p.id === HOME)!.sections;
        const [hero] = s.splice(0, 1);
        s.splice(s.findIndex((x) => x.id === TEXT) + 1, 0, hero!);
      },
      right: () => out([heading('New Light')]),
    },
  ];

  it.each(RIGHT)('$name', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    const right = c.right(assets);
    scripted = [...(c.lead ?? []), right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: (c.lead?.length ?? 0) + 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /** 保てない結び付け・食い違い・絞り込みで落ちる操作：推論せずに確かめる（版も提案も作らない） */
  const ASK: (Omit<Case, 'right'> & { question: RegExp })[] = [
    {
      name: '指摘：種類の違う 2 つの名前付きの追加（英語）',
      body: {
        instruction: 'Add a FAQ section named "Alpha" and add a features section named "Beta"',
        responseLocale: 'en',
      },
      wrong: () => out([faq('Beta'), features('Alpha')]),
      question: /addition/i,
    },
    {
      name: '指摘：日本語（提案）',
      body: {
        instruction:
          'トップに「アルファ」というよくある質問の部品を追加して。トップに「ベータ」という特長の部品を追加して。',
        mode: 'propose',
      },
      wrong: () => out([faq('ベータ'), features('アルファ')]),
      question: /追加/,
    },
    {
      name: '指摘：韓国語',
      body: {
        instruction:
          '홈페이지에 "알파"라는 자주 묻는 질문 섹션을 추가해 주세요. 홈페이지에 "베타"라는 특징 섹션을 추가해 주세요.',
        responseLocale: 'ko',
      },
      wrong: () => out([faq('베타'), features('알파')]),
      question: /추가/,
    },
    {
      name: 'A：名前付きの FAQ と、型のない追加',
      body: {
        instruction: 'Add a FAQ section named "Alpha" and add a section',
        responseLocale: 'en',
      },
      wrong: () => out([faq('FAQ'), features('Alpha')]),
      question: /addition/i,
    },
    {
      name: 'A：1 つの述語の、種類の違う 2 つの追加',
      body: { instruction: 'Add a FAQ section and a features section', responseLocale: 'en' },
      wrong: () => out([faq('FAQ')]),
      question: /addition|added/i,
    },
    {
      name: 'A3：名前と行き先の付いた 2 つのメニューの項目',
      body: {
        instruction:
          'Add a menu item named "Alpha" for the product page and add a menu item named "Beta" for the contact page',
        responseLocale: 'en',
        scope: null,
      },
      lead: [locate([`page:${HOME}`])],
      wrong: () =>
        out([
          nav(
            { id: 'nav_new0000001', label: 'Beta', pageId: PROD },
            { id: 'nav_new0000002', label: 'Alpha', pageId: CONTACT },
          ),
        ]),
      question: /addition/i,
    },
    {
      name: 'C：見出しだけの指定で、見出しと小見出しを頼む',
      body: {
        instruction:
          'Change the hero heading to "New Light" and change the hero subheading to "New Description"',
        responseLocale: 'en',
        scope: [`section:${HERO}`],
        allowedPaths: ['props.heading'],
      },
      wrong: () => out([heading('New Light')]),
      question: /subheading/i,
    },
    {
      name: '1 つの項目への言い換えの文言（「Alpha」か「Beta」）',
      body: { instruction: 'Change the hero heading to "Alpha" or "Beta"', responseLocale: 'en' },
      wrong: () => out([heading('Gamma')]),
      question: /wording/i,
    },
    {
      name: '頼まれた削除と、削除の禁止',
      body: {
        instruction: 'Remove the homepage text section and do not remove any sections',
        responseLocale: 'en',
      },
      wrong: () => out([remove(TEXT)]),
      question: /forbids/i,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    await prepare(c.prep);
    const was = await snapshot();
    scripted = [...(c.lead ?? []), c.wrong(assets), c.wrong(assets)];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({ status: run.status, saved: await savedDelta(was), calls: requests.length }).toEqual({
      status: 'needs_input',
      saved: [],
      calls: c.lead?.length ?? 0,
    });
    expect(run.questions![0]).toMatch(c.question);
    await expectNothingSaved(was, run.id);
  });

  it('使った決まった応答の部品は、開発用の固定のサイトにない新しい ID（既存の部品を書き換えない）', () => {
    const doc = editFixtureDoc();
    const ids = new Set(doc.pages.flatMap((p) => p.sections.map((s) => s.id)));
    for (const id of ['sec_faqs000001', 'sec_faqs000002', 'sec_feats00001', 'sec_newt000001'])
      expect(ids.has(id)).toBe(false);
    expect(PROD_HERO).toBe('sec_phero00001');
    expect(FEAT).toBe('sec_feat000001');
  });
});

describe('P1-A-004（10 回目）：足す要素の文言の義務（実際のジョブと PostgreSQL）', () => {
  async function prepare() {
    await clearLeftoverJobs();
    await seed(owner.ctx, siteId, koreanSite(withCtaSection()));
  }
  type Op = { op: string; pageId?: string; [k: string]: unknown };
  const out = (ops: Op[]) => ({
    status: 'ok',
    summary: '変更しました',
    targets: [...new Set(ops.map((o) => `page:${o.pageId}`))],
    ops,
  });
  /** 製品ページ（よくある質問・特長のない）に足す部品。question は 1 つ目の質問の文言 */
  const faq = (heading: string, id = 'sec_r10faq0001', question = 'Q', pageId = PROD): Op => ({
    op: 'add_section',
    pageId,
    section: {
      id,
      type: 'faq',
      props: {
        heading,
        items: [{ id: `itm_${id.slice(-8)}q1`, question, answer: 'A' }],
      },
    },
  });
  const features = (heading: string, id = 'sec_r10fea0001'): Op => ({
    op: 'add_section',
    pageId: PROD,
    section: {
      id,
      type: 'features',
      props: { heading, items: [{ id: `itm_${id.slice(-8)}f1`, title: 'T', body: 'B' }] },
    },
  });
  const ON_PROD = { scope: [`page:${PROD}`] };

  type Case = {
    name: string;
    body: EditBody;
    wrong: () => { ops: unknown[] };
    right: () => { ops: unknown[] };
  };
  /** 契約を作る依頼：外れた出力を直させ、直らなければ版も提案も作らない。直れば頼んだ変化だけ */
  const REPAIR: Case[] = [
    {
      name: '項目の文言（見出し）の 1 つの追加で、文言を質問に置く（英語）',
      body: {
        instruction: 'Add a FAQ section with heading "Alpha"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('FAQ', 'sec_r10faq0001', 'Alpha')]),
      right: () => out([faq('Alpha')]),
    },
    {
      name: '項目の文言（見出し）の 1 つの追加で、文言なし（日本語・提案）',
      body: {
        instruction: '見出しが「アルファ」のよくある質問の部品を追加して',
        mode: 'propose',
        ...ON_PROD,
      },
      wrong: () => out([faq('よくある質問')]),
      right: () => out([faq('アルファ')]),
    },
    {
      name: '名前の 1 つの追加で、違う文言（韓国語）',
      body: {
        instruction: '"알파"라는 자주 묻는 질문 섹션을 추가해 주세요',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      wrong: () => out([faq('베타')]),
      right: () => out([faq('알파')]),
    },
    {
      name: '見出しの文言の追加と、文言のない同じ種類の追加で、どちらの見出しにも文言がない（英語）',
      body: {
        instruction: 'Add a FAQ section with heading "Alpha" and add a FAQ section',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () =>
        out([faq('FAQ', 'sec_r10faq0001', 'Alpha'), faq('FAQ 2', 'sec_r10faq0002', 'Alpha')]),
      right: () => out([faq('Alpha'), faq('FAQ 2', 'sec_r10faq0002')]),
    },
  ];

  it.each(REPAIR)('$name：直しても外れたままなら、版も提案も作らない', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [c.wrong(), c.wrong()];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,wrong', run, was);
    expect({
      status: run.status,
      code: run.error?.code,
      saved: await savedDelta(was),
      calls: requests.length,
    }).toEqual({ status: 'failed', code: 'ai_out_of_scope', saved: [], calls: 2 });
    await expectNothingSaved(was, run.id);
  });

  it.each(REPAIR)('$name：直しの出力が契約に合えば、それだけを保存・提案する', async (c) => {
    await prepare();
    const was = await snapshot();
    const right = c.right();
    scripted = [c.wrong(), right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'wrong,right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, right.ops as never).document,
    );
    expect(expected.length).toBeGreaterThan(0);
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 2,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /** 正しい編集の対照（文言のない複数の追加・1 つの名前付きの追加）：1 回目の出力をそのまま保存・提案する */
  const RIGHT: Omit<Case, 'wrong'>[] = [
    {
      name: '対照：文言のない、同じ種類の 2 つの追加（1 つの述語・英語）',
      body: { instruction: 'Add two FAQ sections', responseLocale: 'en', ...ON_PROD },
      right: () => out([faq('FAQ 1'), faq('FAQ 2', 'sec_r10faq0002')]),
    },
    {
      name: '対照：文言のない、同じ種類の 2 つの追加（2 つの節・日本語・提案）',
      body: {
        instruction: 'よくある質問の部品を追加して。よくある質問の部品を追加して。',
        mode: 'propose',
        ...ON_PROD,
      },
      right: () => out([faq('質問 1'), faq('質問 2', 'sec_r10faq0002')]),
    },
    {
      name: '対照：文言のない、種類の違う 2 つの追加（2 つの節・韓国語）',
      body: {
        instruction: '자주 묻는 질문 섹션을 추가해 주세요. 특징 섹션을 추가해 주세요.',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      right: () => out([faq('질문'), features('특징')]),
    },
    {
      name: '対照：名前の 1 つの追加と、文言のない同じ種類の追加（英語）',
      body: {
        instruction: 'Add a FAQ section named "Alpha" and add a FAQ section',
        responseLocale: 'en',
        ...ON_PROD,
      },
      right: () => out([faq('Alpha'), faq('FAQ', 'sec_r10faq0002')]),
    },
    {
      name: '対照：見出しの文言の 1 つの追加（英語）',
      body: {
        instruction: 'Add a FAQ section with heading "Alpha"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      right: () => out([faq('Alpha')]),
    },
  ];

  it.each(RIGHT)('$name', async (c) => {
    await prepare();
    const was = await snapshot();
    const right = c.right();
    scripted = [right];
    const run = await edit(c.body);
    await record(c.name, c.body, 'right', run, was);
    const expected = changedLeafPaths(
      was.draft.document,
      applyOps(was.draft.document, right.ops as never).document,
    );
    expect({ status: run.status, calls: requests.length }).toEqual({
      status: 'succeeded',
      calls: 1,
    });
    if (c.body.mode === 'propose') {
      expect(await revisionIds()).toEqual(was.revisions);
      expect(await proposalDelta(run.id)).toEqual(expected);
      await applyProposal(owner.ctx, siteId, run.id);
    }
    expect(await savedDelta(was)).toEqual(expected);
    expect(await revisionIds()).toHaveLength(was.revisions.length + 1);
    await expectLiveUnchanged(was);
  });

  /**
   * 文言の義務を持つ要素が 2 つ以上・付けられない文言：推論せずに確かめる（版も提案も作らない）。wrong は、修正前の契約が
   * 通してしまう出力（修正後は推論しないので使われない）
   */
  const ASK: (Omit<Case, 'right'> & { question: RegExp })[] = [
    {
      name: '指摘 1：同じ文言の 2 つの名前付きの追加（英語）',
      body: {
        instruction: 'Add a FAQ section named "Alpha" and add a FAQ section named "Alpha"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('Alpha'), faq('Other', 'sec_r10faq0002')]),
      question: /wording/i,
    },
    {
      name: '指摘 1：日本語（提案）',
      body: {
        instruction:
          '「アルファ」というよくある質問の部品を追加して。「アルファ」というよくある質問の部品を追加して。',
        mode: 'propose',
        ...ON_PROD,
      },
      wrong: () => out([faq('アルファ'), faq('ほか', 'sec_r10faq0002')]),
      question: /文言/,
    },
    {
      name: '指摘 1：韓国語',
      body: {
        instruction:
          '"알파"라는 자주 묻는 질문 섹션을 추가해 주세요. "알파"라는 자주 묻는 질문 섹션을 추가해 주세요.',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      wrong: () => out([faq('알파'), faq('기타', 'sec_r10faq0002')]),
      question: /문구/,
    },
    {
      name: '指摘 2：2 つ足す述語の名前（英語）',
      body: { instruction: 'Add two FAQ sections named "Alpha"', responseLocale: 'en', ...ON_PROD },
      wrong: () => out([faq('Alpha'), faq('Other', 'sec_r10faq0002')]),
      question: /wording/i,
    },
    {
      name: '指摘 2：日本語（提案）',
      body: {
        instruction: '「アルファ」というよくある質問の部品を 2 つ追加して。',
        mode: 'propose',
        ...ON_PROD,
      },
      wrong: () => out([faq('アルファ'), faq('ほか', 'sec_r10faq0002')]),
      question: /文言/,
    },
    {
      name: '指摘 2：韓国語',
      body: {
        instruction: '"알파"라는 자주 묻는 질문 섹션을 2개 추가해 주세요.',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      wrong: () => out([faq('알파'), faq('기타', 'sec_r10faq0002')]),
      question: /문구/,
    },
    {
      name: '指摘 3：種類の違う 2 つの、見出しの文言の追加（英語）',
      body: {
        instruction:
          'Add a FAQ section with heading "Alpha" and add a features section with heading "Beta"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('Beta'), features('Alpha')]),
      question: /wording/i,
    },
    {
      name: '指摘 3：日本語（提案）',
      body: {
        instruction:
          '見出しが「アルファ」のよくある質問の部品を追加して。見出しが「ベータ」の特長の部品を追加して。',
        mode: 'propose',
        ...ON_PROD,
      },
      wrong: () => out([faq('ベータ'), features('アルファ')]),
      question: /文言/,
    },
    {
      name: '指摘 3：韓国語',
      body: {
        instruction:
          '제목이 "알파"인 자주 묻는 질문 섹션을 추가해 주세요. 제목이 "베타"인 특징 섹션을 추가해 주세요.',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      wrong: () => out([faq('베타'), features('알파')]),
      question: /문구/,
    },
    {
      name: '同じ見出しの文言の 2 つの追加（英語）',
      body: {
        instruction:
          'Add a FAQ section with heading "Alpha" and add a FAQ section with heading "Alpha"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('Alpha'), faq('Other', 'sec_r10faq0002')]),
      question: /wording/i,
    },
    {
      name: '2 つ足す述語の見出しの文言（英語）',
      body: {
        instruction: 'Add two FAQ sections with heading "Alpha"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('Alpha'), faq('Other', 'sec_r10faq0002')]),
      question: /wording/i,
    },
    {
      name: '名前と見出しの文言の混在（英語）',
      body: {
        instruction:
          'Add a FAQ section named "Alpha" and add a features section with heading "Beta"',
        responseLocale: 'en',
        ...ON_PROD,
      },
      wrong: () => out([faq('Beta'), features('Alpha')]),
      question: /wording/i,
    },
    {
      name: '韓国語の項目の文言の 1 つの追加（述語のない節：今ある見出しの変更にしない）',
      body: {
        instruction: '제목이 "알파"인 자주 묻는 질문 섹션을 추가해 주세요',
        responseLocale: 'ko',
        ...ON_PROD,
      },
      wrong: () =>
        out([
          faq('기타'),
          {
            op: 'update_section',
            pageId: PROD,
            sectionId: 'sec_phero00001',
            changes: { props: { heading: '알파' } },
          },
        ]),
      question: /문구/,
    },
    {
      name: '名前付きの 2 つの一覧の項目の追加（1 つの述語）',
      body: {
        instruction: 'Add two feature items called "Warranty"',
        responseLocale: 'en',
        scope: [`section:${R7_FEAT}`],
      },
      wrong: () =>
        out([
          {
            op: 'update_section',
            pageId: HOME,
            sectionId: R7_FEAT,
            changes: {
              props: {
                items: [
                  ...(
                    editFixtureDoc()
                      .pages.find((p) => p.id === HOME)!
                      .sections.find((s) => s.id === R7_FEAT)!.props as { items: unknown[] }
                  ).items,
                  { id: 'itm_r10w000001', title: 'Warranty', body: '5 years.' },
                  { id: 'itm_r10w000002', title: 'Support', body: 'Always.' },
                ],
              },
            },
          },
        ]),
      question: /wording/i,
    },
  ];

  it.each(ASK)('$name：推論せずに確かめる（版も提案も作らない）', async (c) => {
    await prepare();
    const was = await snapshot();
    scripted = [c.wrong(), c.wrong()];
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

  it('使った決まった応答の部品・項目は、開発用の固定のサイトにない新しい ID', () => {
    const doc = editFixtureDoc();
    const ids = new Set(
      doc.pages.flatMap((p) =>
        p.sections.flatMap((s) => [
          s.id,
          ...((s.props as { items?: { id: string }[] }).items ?? []).map((i) => i.id),
        ]),
      ),
    );
    for (const id of ['sec_r10faq0001', 'sec_r10faq0002', 'sec_r10fea0001', 'itm_r10w000001'])
      expect(ids.has(id)).toBe(false);
    expect(doc.pages.find((p) => p.id === PROD)!.sections.map((s) => s.type)).toEqual([
      'hero',
      'specs',
    ]);
  });
});
