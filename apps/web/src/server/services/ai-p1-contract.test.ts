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

/** 開発用の固定のサイトに、韓国語の訳（確認済み）を付ける */
function koreanSite(): SiteDocument {
  const doc = editFixtureDoc();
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
