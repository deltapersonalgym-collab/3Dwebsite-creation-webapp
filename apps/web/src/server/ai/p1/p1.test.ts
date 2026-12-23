import { createStarterDocument, validateDocument, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { flattenTexts } from '../fact-guard';
import { editFixtureDoc, lightingFacts } from '../fixtures';
import { AiError, type CompletionRequest, type InferenceProvider } from '../provider';
import { SimulatedProvider } from '../simulated';
import { factShown, groundPlan, type BriefPlanOk } from './brief-plan';
import { conformPage, runDraftP1 } from './draft';
import { contrastWithWhite, readablePrimary } from './guidance';
import {
  addedIds,
  allowedOps,
  editContext,
  normalizeEditOutput,
  normalizeRef,
  opProblems,
  runEditP1,
} from './edit';

const base = { maxTokens: 4000, temperature: 0.2 };
const sim = () => new SimulatedProvider({ latencyMs: 0, timeoutMs: 50 });

/** 決まった応答を順に返す推論（試験用） */
function scripted(...texts: string[]): InferenceProvider & { requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  return {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    requests,
    async complete(req) {
      requests.push(req);
      const text = texts[Math.min(requests.length - 1, texts.length - 1)]!;
      return {
        text,
        usage: { inputTokens: 100, outputTokens: 50 },
        usageConfirmed: true,
        latencyMs: 5,
        finishReason: 'stop',
      };
    },
  };
}

const allText = (doc: SiteDocument) => [...flattenTexts(doc).values()].join('\n');

const plan = (over: Partial<BriefPlanOk> = {}): BriefPlanOk => ({
  status: 'ok',
  siteName: 'ヒカリ照明',
  goal: 'リングライト R1 の資料請求を増やす',
  audience: '店舗の設備担当者',
  primaryAction: 'document_request',
  family: 'product_turntable',
  scene: { subject: 'リングライト R1' },
  messages: ['調光・調色に対応した 45cm のリング型照明'],
  pages: [{ key: 'home', kind: 'home', sections: ['hero', 'features'], facts: ['pricing.r1'] }],
  cta: { label: '資料を請求する' },
  ...over,
});

describe('P1：計画を事業情報・素材・設計の知見に合わせる（決定的）', () => {
  it('フォームのページ・3 ページ以上を補い、確認済みの価格・所在地・連絡先を割り当て、未確認の事実は載せない', () => {
    const g = groundPlan(
      plan({
        pages: [
          {
            key: 'home',
            kind: 'home',
            sections: ['features'],
            facts: ['pricing.r1', 'proof.customers'],
          },
        ],
      }),
      lightingFacts(),
      [],
      'ja',
    );
    expect(g.pages.length).toBeGreaterThanOrEqual(3);
    expect(g.pages[0]!.sections[0]).toBe('hero');
    const form = g.pages.find((p) => p.key === g.formKey)!;
    expect(form.sections).toContain('contact_form');
    const shown = g.pages.flatMap((p) => p.facts.map((f) => f.key));
    expect(shown).toContain('pricing.r1');
    expect(shown).toContain('location.hq');
    expect(shown).toContain('contact.email');
    expect(shown).not.toContain('proof.customers');
    expect(form.facts.map((f) => f.key)).toEqual(
      expect.arrayContaining(['location.hq', 'contact.email']),
    );
    expect(g.pages[0]!.scene).toEqual({
      preset: 'product_turntable',
      subject: 'リングライト R1',
      lighting: 'studio',
    });
    // 素材がない・ロゴがない・未確認の事実を除いた、を利用者に示す
    expect(g.notes.join('\n')).toMatch(/3D モデル（GLB）/);
    expect(g.notes.join('\n')).toMatch(/ロゴ/);
    expect(g.notes.join('\n')).toMatch(/未確認の事業情報（導入実績）/);
  });

  it('計画に問い合わせのページ（フォームなし）があれば、そこにフォームを置き、同じ名前のページを足さない', () => {
    const g = groundPlan(
      plan({
        pages: [
          { key: 'home', kind: 'home', sections: ['hero', 'features', 'cta'] },
          { key: 'product', kind: 'product', sections: ['hero', 'features', 'cta'] },
          { key: 'contact', kind: 'contact', title: '資料請求', sections: ['cta'] },
        ],
      }),
      lightingFacts(),
      [],
      'ja',
    );
    expect(g.pages.map((p) => p.key)).toEqual(['home', 'product', 'contact']);
    expect(g.formKey).toBe('contact');
    const form = g.pages.find((p) => p.key === 'contact')!;
    expect(form.title).toBe('資料請求');
    expect(form.sections).toEqual(['contact_form']);
    expect(g.pages.filter((p) => p.kind === 'contact')).toHaveLength(1);
    // 3D の演出はトップと製品のページ（P0 と同じ。ページごとに回転を変えられる）
    expect(g.pages.map((p) => p.scene?.preset ?? null)).toEqual([
      'product_turntable',
      'product_turntable',
      null,
    ]);
  });

  it('計画の文（要点・目的・ページの名前と目的）から、未確認の実績・価格を除いてからページの推論に渡す', () => {
    const g = groundPlan(
      plan({
        goal: 'リングライト R1 の資料請求を増やす。導入実績120社を伝える',
        messages: ['導入実績120社の信頼', '調光・調色に対応した 45cm のリング型照明'],
        pages: [
          {
            key: 'home',
            kind: 'home',
            sections: ['hero', 'features'],
            purpose: '120社の実績を見せる',
          },
          {
            key: 'product',
            kind: 'product',
            title: 'リングライト R1',
            sections: ['hero', 'specs'],
          },
        ],
      }),
      lightingFacts(),
      [],
      'ja',
    );
    const text = JSON.stringify({ goal: g.plan.goal, messages: g.plan.messages, pages: g.pages });
    expect(text).not.toMatch(/120社/);
    expect(g.plan.messages).toEqual(['調光・調色に対応した 45cm のリング型照明']);
    expect(g.plan.goal).toBe('リングライト R1 の資料請求を増やす。');
    expect(g.pages.find((p) => p.key === 'product')!.title).toBe('リングライト R1');
    expect(g.adjustments.join('\n')).toMatch(/裏付けのない主張を除いた/);
  });

  it('注記は依頼した人の言語で書き、権利が未確認の素材を示す', () => {
    const g = groundPlan(
      plan(),
      lightingFacts(),
      [
        { kind: 'glb', name: 'r1.glb', rightsConfirmed: false },
        { kind: 'logo', name: 'logo.png', rightsConfirmed: true },
      ],
      'ko',
    );
    const n = g.notes.join('\n');
    expect(n).toContain('r1.glb');
    expect(n).toMatch(/이용 권리/);
    expect(n).not.toMatch(/GLB\)을 소재에 추가/);
  });

  it('事実の値は、そのままか、値の中の語がすべて現れれば載っているとみなす', () => {
    expect(factShown('39,800円（税込）', '価格は 39,800円（税込） です')).toBe(true);
    expect(factShown('서울특별시 종로구', '위치: 서울특별시 종로구 북촌로')).toBe(true);
    expect(factShown('39,800円（税込）', '価格はお問い合わせください')).toBe(false);
  });
});

describe('P1：ページの文章を骨組みに合わせる', () => {
  const g = groundPlan(plan(), lightingFacts(), [], 'ja');
  const home = g.pages[0]!;

  it('主ボタンの行き先・フォームの目的・3D の系統はサーバーが決め、部品の並びの違いは再依頼の問題にする', () => {
    const ok = conformPage(
      {
        title: 'トップ',
        scene: { preset: 'spatial_exhibit', subject: 'R1' },
        sections: home.sections.map((t) =>
          t === 'hero'
            ? {
                type: t,
                props: {
                  heading: '調光できる照明',
                  subheading: home.facts.map((f) => f.value).join(' '),
                  primaryCta: { label: '資料を請求する', to: 'page:nowhere' },
                },
              }
            : { type: t, props: { items: [{ title: '調光', body: '明るさを変えられます' }] } },
        ),
      },
      home,
      g,
      'ja',
    );
    expect(ok.problems).toEqual([]);
    const hero = ok.page!.sections[0]!;
    expect(hero.type === 'hero' && hero.props.primaryCta?.to).toBe(`page:${g.formKey}`);
    expect(ok.page!.scene?.preset).toBe('product_turntable');
    expect(ok.page!.slug).toBe('');

    const wrongOrder = conformPage(
      { title: 'x', sections: [{ type: 'features', props: {} }] },
      home,
      g,
      'ja',
    );
    expect(wrongOrder.problems[0]).toMatch(/sections の type/);
  });

  it('載せるべき確認済みの事実・言語・長さの問題を返す', () => {
    const r = conformPage(
      {
        title: 'Top',
        sections: home.sections.map((t) =>
          t === 'hero'
            ? {
                type: t,
                props: {
                  heading: 'Lighting that adapts to every room you have ever imagined',
                  primaryCta: { label: 'Request', to: 'page:contact' },
                },
              }
            : { type: t, props: { items: [{ title: 'Dimming', body: 'Adjust brightness' }] } },
        ),
      },
      home,
      g,
      'ja',
    );
    expect(r.problems.join('\n')).toMatch(/日本語で書いてください/);
    expect(r.problems.join('\n')).toMatch(/heading を 40 文字以内/);
    expect(r.missingFacts.map((f) => f.key)).toContain('pricing.r1');
  });
});

describe('P1 の初稿', () => {
  it('模擬：計画 → ページごとの文章 → 検証。確認済みの価格・所在地を載せ、未確認の実績は載せず、素材の不足を示す', async () => {
    const doc = createStarterDocument({ name: 'New site', lang: 'ja' });
    const r = await runDraftP1({
      ...base,
      provider: sim(),
      facts: lightingFacts(),
      doc,
      brief:
        '店舗やオフィス向けのリング型LED照明「リングライト R1」を紹介し、資料請求につなげたい。',
      currentSiteName: 'New site',
      contentLocale: 'ja',
      responseLocale: 'ja',
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(validateDocument(r.document).ok).toBe(true);
    expect(r.document.pages.length).toBeGreaterThanOrEqual(3);
    const text = allText(r.document);
    expect(text).toContain('39,800円');
    expect(text).toContain('東京都品川区');
    expect(text).not.toContain('120社');
    expect(r.notes.join('\n')).toMatch(/3D モデル/);
    // 計画 1 回 + ページの数
    expect(r.totals.calls).toBe(1 + r.document.pages.length);
    // 入力の文書は変えない
    expect(doc.pages.length).toBe(1);
  });

  it('計画の主色が淡く主ボタンの白い文字が読めなければ、同じ色味で 4.5:1 以上に暗くする', async () => {
    expect(readablePrimary('#c2410c')).toBe('#c2410c');
    expect(contrastWithWhite('#facc15')).toBeLessThan(2);
    const fixed = readablePrimary('#facc15');
    expect(contrastWithWhite(fixed)).toBeGreaterThanOrEqual(4.5);
    // 色味（赤・緑・青の比）は保つ
    const ch = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [red, green] = ch(fixed);
    expect(red! / green!).toBeCloseTo(0xfa / 0xcc, 1);

    // 計画（【P1:計画】）の応答に淡い主色を足す模擬
    const inner = sim();
    const provider: InferenceProvider = {
      ...inner,
      driver: inner.driver,
      model: inner.model,
      revision: inner.revision,
      simulated: true,
      async complete(req) {
        const res = await inner.complete(req);
        if (!req.messages[0]!.content.startsWith('【P1:計画】')) return res;
        const plan = JSON.parse(res.text) as Record<string, unknown>;
        return { ...res, text: JSON.stringify({ ...plan, theme: { primary: '#facc15' } }) };
      },
    };
    const r = await runDraftP1({
      ...base,
      provider,
      facts: lightingFacts(),
      doc: createStarterDocument({ name: 'New site', lang: 'ja' }),
      brief: '店舗やオフィス向けのリング型LED照明を紹介し、資料請求につなげたい。',
      currentSiteName: 'New site',
      contentLocale: 'ja',
      responseLocale: 'ja',
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(r.document.theme.colors.primary.toLowerCase()).toBe(fixed);
  });

  it('計画が確認の質問なら、ページの推論をせずに質問を返す', async () => {
    const p = scripted(
      JSON.stringify({ status: 'needs_input', questions: ['どんな事業ですか？'] }),
    );
    const r = await runDraftP1({
      ...base,
      provider: p,
      facts: [],
      doc: createStarterDocument({ name: 'x', lang: 'ja' }),
      brief: 'サイト',
      currentSiteName: 'x',
      contentLocale: 'ja',
      responseLocale: 'ja',
    });
    expect(r.status).toBe('needs_input');
    expect(p.requests.length).toBe(1);
  });

  it('計画が 2 回とも不正なら、文書を変えずに形式の誤りで失敗し、使った推論を数える', async () => {
    const p = scripted('not json', '{"status":"ok"}');
    const err = await runDraftP1({
      ...base,
      provider: p,
      facts: [],
      doc: createStarterDocument({ name: 'x', lang: 'ja' }),
      brief: '照明の会社のサイト',
      currentSiteName: 'x',
      contentLocale: 'ja',
      responseLocale: 'ja',
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('ai_invalid_output');
    expect((err as AiError).usage?.calls).toBe(2);
  });
});

describe('P1 の部分修正', () => {
  const doc = editFixtureDoc();

  it('部品を選んだ依頼の文脈は、その部品（省略なし）と同じページのほかの部品の ID・種類だけ', () => {
    const ctx = editContext(doc, ['section:sec_hero000001']) as {
      pages: { id: string; sections: { id: string }[]; otherSections: { id: string }[] }[];
      theme?: unknown;
    };
    expect(ctx.pages.map((p) => p.id)).toEqual(['pg_home000001']);
    expect(ctx.pages[0]!.sections.map((s) => s.id)).toEqual(['sec_hero000001']);
    expect(ctx.pages[0]!.otherSections.map((s) => s.id)).toEqual([
      'sec_feat000001',
      'sec_text000001',
    ]);
    expect(ctx.theme).toBeUndefined();
    expect(JSON.stringify(ctx)).not.toContain('sec_spec000001');
  });

  it('使える操作：部品なら、その部品の変更・並び・削除と同じページへの追加だけ。項目の指定があれば項目の変更だけ', () => {
    const rules = allowedOps(['section:sec_hero000001'], doc, null)!;
    expect(
      opProblems(
        [
          {
            op: 'update_section',
            pageId: 'pg_home000001',
            sectionId: 'sec_hero000001',
            changes: {},
          },
        ],
        rules,
      ),
    ).toEqual([]);
    expect(opProblems([{ op: 'update_theme', changes: {} }], rules)[0]).toMatch(/使えません/);
    expect(
      opProblems(
        [
          {
            op: 'update_section',
            pageId: 'pg_prod000001',
            sectionId: 'sec_phero00001',
            changes: {},
          },
        ],
        rules,
      )[0],
    ).toMatch(/使えません/);
    const parts = allowedOps(['section:sec_hero000001'], doc, ['props.heading'])!;
    expect([...new Set(parts.map((r) => r.op))].sort()).toEqual([
      'set_section_layout',
      'update_section',
    ]);
    expect(allowedOps(null, doc, null)).toBeNull();
  });

  it('使えない操作を返したら再依頼し、直らなければ範囲外として保存しない', async () => {
    const bad = JSON.stringify({
      status: 'ok',
      targets: ['section:sec_hero000001'],
      ops: [{ op: 'remove_page', pageId: 'pg_prod000001' }],
    });
    const p = scripted(bad, bad);
    const err = await runEditP1({
      ...base,
      provider: p,
      facts: lightingFacts(),
      doc,
      instruction: '見出しを短くして',
      scope: ['section:sec_hero000001'],
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect((err as AiError).code).toBe('ai_out_of_scope');
    expect(p.requests.length).toBe(2);
    expect(p.requests[1]!.messages.at(-1)!.content).toMatch(/使えません/);
  });

  it('部品を選ばない依頼：短い概要で対象を決めてから、その対象だけの文脈で修正する', async () => {
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['scene:pg_prod000001'] }),
      JSON.stringify({
        status: 'ok',
        summary: '回転を遅くしました',
        targets: ['scene:pg_prod000001'],
        ops: [
          { op: 'update_scene', pageId: 'pg_prod000001', changes: { motion: { rotateSpeed: 3 } } },
        ],
      }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: lightingFacts(),
      doc,
      instruction: '製品ページの回転を半分の速さにして',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(r.document.pages.find((x) => x.id === 'pg_prod000001')!.scene!.motion.rotateSpeed).toBe(
      3,
    );
    expect(r.document.pages.find((x) => x.id === 'pg_home000001')).toEqual(
      doc.pages.find((x) => x.id === 'pg_home000001'),
    );
    // 2 回目の推論の文脈は対象のページの演出だけ（ほかのページの部品の中身を送らない）
    const ctx = p.requests[1]!.messages[1]!.content;
    expect(ctx).not.toContain('sec_feat000001');
    expect(p.requests[0]!.messages[0]!.content.startsWith('【P1:対象】')).toBe(true);
  });

  it('対象の特定で、サイトに 1 つだけの対象に付いた余計な id（theme:studio など）は落として使う', async () => {
    expect(normalizeRef('theme:studio')).toBe('theme');
    expect(normalizeRef(' navigation:pg_home000001 ')).toBe('navigation');
    expect(normalizeRef('scene:pg_prod000001')).toBe('scene:pg_prod000001');
    expect(normalizeRef('section:sec_feat000001')).toBe('section:sec_feat000001');
    expect(normalizeRef('page:<pg_cont000001>')).toBe('page:pg_cont000001');
    expect(normalizeRef('section:"sec_feat000001"')).toBe('section:sec_feat000001');
    // 推測で別の対象に当てない（id でないものはそのまま返し、検証で再依頼になる）
    expect(normalizeRef('scene:presets/lighting/studio')).toBe('scene:presets/lighting/studio');
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['theme:pg_prod000001'] }),
      JSON.stringify({
        status: 'ok',
        summary: '主色を深い緑にしました',
        targets: ['theme:studio'],
        ops: [{ op: 'update_theme', changes: { colors: { primary: '#14532d' } } }],
      }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: [],
      doc,
      instruction: 'ブランドの色を深い緑にして',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(r.document.theme.colors.primary).toBe('#14532d');
    expect(r.document.pages).toEqual(doc.pages);
    // 対象の特定の再依頼をせず、2 回の推論で終わる
    expect(p.requests).toHaveLength(2);
  });

  it('対象の特定でサイトにない ID を返したら再依頼する', async () => {
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['section:sec_nothing0001'] }),
      JSON.stringify({ status: 'needs_input', questions: ['どの部品ですか？'] }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: [],
      doc,
      instruction: 'これを直して',
      scope: null,
    });
    expect(r.status).toBe('needs_input');
    const lastUser = p.requests[1]!.messages.filter((m) => m.role === 'user').at(-1)!;
    expect(lastUser.content).toMatch(/サイトにありません/);
  });

  it('対象の特定でサイトにない対象と、ある対象が混ざっていたら、あるものだけを使う（E07）', async () => {
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['cta', 'sec_hero000001'] }),
      JSON.stringify({
        status: 'ok',
        summary: 'ボタンの文言を変えました',
        targets: ['section:sec_hero000001'],
        ops: [
          {
            op: 'update_section',
            pageId: 'pg_home000001',
            sectionId: 'sec_hero000001',
            changes: {
              props: {
                primaryCta: {
                  label: 'カタログを請求する',
                  action: { type: 'page', pageId: 'pg_cont000001' },
                },
              },
            },
          },
        ],
      }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: [],
      doc,
      instruction: 'トップのボタンの文言を「カタログを請求する」に変えて',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    // 再依頼なし。修正の文脈はメインビジュアル（と同じページの部品の ID・種類）だけで、ほかのページの部品を送らない
    expect(p.requests).toHaveLength(2);
    expect(p.requests[1]!.messages[1]!.content).not.toContain('sec_spec000001');
    const hero = r.document.pages[0]!.sections[0]!.props as { primaryCta: { label: string } };
    expect(hero.primaryCta.label).toBe('カタログを請求する');
    expect(r.document.pages.slice(1)).toEqual(doc.pages.slice(1));
  });

  describe('何も変わらない出力（F20・E01・E12）', () => {
    const hero = doc.pages[0]!.sections[0]!;
    // 今と同じ値の書き直し（手元の実モデルの E12「いい感じにして」の出力の形）
    const rewrite = JSON.stringify({
      status: 'ok',
      summary: 'すべての対象を修正しました',
      targets: ['sec_hero000001'],
      ops: [
        {
          op: 'update_section',
          pageId: 'pg_home000001',
          sectionId: 'sec_hero000001',
          changes: { props: { heading: (hero.props as { heading: string }).heading } },
        },
      ],
    });
    const run = (p: InferenceProvider, instruction: string) =>
      runEditP1({
        ...base,
        provider: p,
        facts: [],
        doc,
        instruction,
        scope: ['section:sec_hero000001'],
      });

    it('一度だけ依頼に合う変更か質問を求め、直した変更を使う', async () => {
      const p = scripted(
        rewrite,
        JSON.stringify({
          status: 'ok',
          summary: '見出しを変えました',
          targets: ['section:sec_hero000001'],
          ops: [
            {
              op: 'update_section',
              pageId: 'pg_home000001',
              sectionId: 'sec_hero000001',
              changes: { props: { heading: '光を、もっと自由に' } },
            },
          ],
        }),
      );
      const r = await run(p, '見出しをもっと印象的にして');
      expect(r.status).toBe('applied');
      if (r.status !== 'applied') return;
      expect(p.requests).toHaveLength(2);
      const repair = p.requests[1]!.messages.filter((m) => m.role === 'user').at(-1)!.content;
      expect(repair).toMatch(/何も変わりません/);
      expect(r.summary).toBe('見出しを変えました');
      expect((r.document.pages[0]!.sections[0]!.props as { heading: string }).heading).toBe(
        '光を、もっと自由に',
      );
    });

    it('直しで質問を返したら、その質問を返す（E12）', async () => {
      const p = scripted(
        rewrite,
        JSON.stringify({ status: 'needs_input', questions: ['どこを、どう変えますか？'] }),
      );
      const r = await run(p, 'いい感じにして');
      expect(r).toMatchObject({ status: 'needs_input', questions: ['どこを、どう変えますか？'] });
    });

    it('直しても変わらなければ、要約を「変更なし」にして返す（文書は同じ。成功の要約を付けない）', async () => {
      for (const second of [rewrite, '{"status":"ok"']) {
        const p = scripted(rewrite, second);
        const r = await run(p, 'いい感じにして');
        expect(r.status).toBe('applied');
        if (r.status !== 'applied') return;
        expect(p.requests).toHaveLength(2);
        expect(r.summary).toBe('変更なし');
        expect(r.changes).toEqual([]);
        expect(r.document).toEqual(doc);
      }
    });
  });

  describe('修正の出力の書き方の揺れ（F21・E02・E13・DE14）', () => {
    it('書き方の正しい対象が残るときだけ、正しくない対象を落とす。ページの id の取り違えは一意に決まるときだけ直す', () => {
      const out = normalizeEditOutput(
        {
          status: 'ok',
          targets: ['sec_phero00001', 'scene', 'navigation'],
          ops: [
            // DE14：部品の id を pageId に書いた
            {
              op: 'update_section',
              pageId: 'sec_hero000001',
              sectionId: 'sec_hero000001',
              changes: {},
            },
            // E02：3D の id を pageId に書いた
            { op: 'set_scene', pageId: 'scn_prod000001', scene: null },
            // サイトにあるページの id は、部品と合わなくても直さない（検証で再依頼）
            { op: 'remove_section', pageId: 'pg_cont000001', sectionId: 'sec_hero000001' },
            // 何からも決まらない id はそのまま
            { op: 'remove_section', pageId: 'pg_nothing0001', sectionId: 'sec_nothing0001' },
          ],
        },
        doc,
      ) as { targets: string[]; ops: { pageId: string }[] };
      expect(out.targets).toEqual(['section:sec_phero00001', 'navigation']);
      expect(out.ops.map((o) => o.pageId)).toEqual([
        'pg_home000001',
        'pg_prod000001',
        'pg_cont000001',
        'pg_nothing0001',
      ]);
      // 正しい対象が 1 つもなければそのまま（検証で再依頼）
      expect(
        (
          normalizeEditOutput({ status: 'ok', targets: ['scene'], ops: [] }, doc) as {
            targets: string[];
          }
        ).targets,
      ).toEqual(['scene']);
      expect(normalizeEditOutput('not json object', doc)).toBe('not json object');
    });

    it('E13：見出しの依頼でページのタイトルを書き、対象に「scene」を混ぜても、意図の直しの依頼に進み、見出しだけを変える', async () => {
      const p = scripted(
        JSON.stringify({
          status: 'ok',
          summary: '見出しを「R1 のある空間」に変更しました',
          targets: ['sec_phero00001', 'sec_spec000001', 'scene', 'navigation', 'meta', 'pages'],
          ops: [
            { op: 'update_page', pageId: 'pg_prod000001', changes: { title: 'リングライト R1' } },
          ],
        }),
        JSON.stringify({
          status: 'ok',
          summary: '見出しを「R1 のある空間」に変更しました',
          targets: ['sec_phero00001'],
          ops: [
            {
              op: 'update_section',
              pageId: 'pg_prod000001',
              sectionId: 'sec_phero00001',
              changes: { props: { heading: 'R1 のある空間' } },
            },
          ],
        }),
      );
      const r = await runEditP1({
        ...base,
        provider: p,
        facts: [],
        doc,
        instruction: '見出しを「R1 のある空間」に変えて',
        scope: ['page:pg_prod000001'],
      });
      expect(r.status).toBe('applied');
      if (r.status !== 'applied') return;
      const repair = p.requests[1]!.messages.filter((m) => m.role === 'user').at(-1)!.content;
      expect(repair).toMatch(/section:sec_phero00001 の props.heading/);
      expect(repair).not.toMatch(/targets の書き方が不正/);
      const prod = r.document.pages.find((x) => x.id === 'pg_prod000001')!;
      expect((prod.sections[0]!.props as { heading: string }).heading).toBe('R1 のある空間');
      expect(prod.title).toBe('リングライト R1');
    });

    it('DE14：pageId に部品の id を書いても、再依頼せずにその部品だけを変える', async () => {
      const p = scripted(
        JSON.stringify({
          status: 'ok',
          summary: '説明文を短くしました',
          targets: ['sec_hero000001'],
          ops: [
            {
              op: 'update_section',
              pageId: 'sec_hero000001',
              sectionId: 'sec_hero000001',
              changes: { props: { subheading: 'LED照明をつくっています。' } },
            },
          ],
        }),
      );
      const r = await runEditP1({
        ...base,
        provider: p,
        facts: [],
        doc,
        instruction: 'メインビジュアルの説明文を短くして',
        scope: ['section:sec_hero000001'],
        allowedPaths: ['props.subheading'],
      });
      expect(r.status).toBe('applied');
      if (r.status !== 'applied') return;
      expect(p.requests).toHaveLength(1);
      expect((r.document.pages[0]!.sections[0]!.props as { subheading: string }).subheading).toBe(
        'LED照明をつくっています。',
      );
      expect(r.document.pages.slice(1)).toEqual(doc.pages.slice(1));
    });
  });

  it('種類のない部品・ページの id は、サイトにあるときだけ種類を補う（F19）', () => {
    expect(normalizeRef('sec_feat000001', doc)).toBe('section:sec_feat000001');
    expect(normalizeRef(' pg_prod000001 ', doc)).toBe('page:pg_prod000001');
    // サイトにない文字・1 つだけの対象・文書のない呼び出しは変えない
    expect(normalizeRef('sec_nothing0001', doc)).toBe('sec_nothing0001');
    expect(normalizeRef('theme', doc)).toBe('theme');
    expect(normalizeRef('sec_feat000001')).toBe('sec_feat000001');
  });

  it('対象の特定と修正の出力で種類のない部品の id を返しても、再依頼せずにその部品だけを変える（F19・E06）', async () => {
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['sec_hero000001'] }),
      JSON.stringify({
        status: 'ok',
        summary: '見出しを変えました',
        targets: ['sec_hero000001'],
        ops: [
          {
            op: 'update_section',
            pageId: 'pg_home000001',
            sectionId: 'sec_hero000001',
            changes: { props: { heading: '光で、空間を整える。' } },
          },
        ],
      }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: [],
      doc,
      instruction: 'トップの見出しを「光で、空間を整える。」にして',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(p.requests).toHaveLength(2);
    const home = r.document.pages.find((x) => x.id === 'pg_home000001')!;
    const before = doc.pages.find((x) => x.id === 'pg_home000001')!;
    expect((home.sections[0]!.props as { heading: string }).heading).toBe('光で、空間を整える。');
    expect(home.title).toBe(before.title);
    expect(home.sections.slice(1)).toEqual(before.sections.slice(1));
    expect(r.document.pages.filter((x) => x.id !== 'pg_home000001')).toEqual(
      doc.pages.filter((x) => x.id !== 'pg_home000001'),
    );
    expect(r.document.navigation).toEqual(doc.navigation);
  });

  it('同じ出力で追加する部品の id を種類なしで返しても、その部品だけを足す（F19・E08）', async () => {
    expect(
      normalizeRef(
        'sec_faq000001',
        doc,
        addedIds([
          { op: 'add_section', pageId: 'pg_prod000001', section: { id: 'sec_faq000001' } },
        ]),
      ),
    ).toBe('section:sec_faq000001');
    expect(normalizeRef('sec_faq000001', doc, addedIds('not ops'))).toBe('sec_faq000001');
    const p = scripted(
      JSON.stringify({ status: 'ok', targets: ['page:pg_prod000001'] }),
      JSON.stringify({
        status: 'ok',
        summary: 'よくある質問を追加しました',
        targets: ['sec_faq000001'],
        ops: [
          {
            op: 'add_section',
            pageId: 'pg_prod000001',
            index: 1,
            section: {
              id: 'sec_faq000001',
              type: 'faq',
              props: {
                heading: 'よくある質問',
                items: [
                  {
                    id: 'itm_faq000001',
                    question: '調光できますか？',
                    answer: '調光に対応しています。',
                  },
                ],
              },
            },
          },
        ],
      }),
    );
    const r = await runEditP1({
      ...base,
      provider: p,
      facts: [],
      doc,
      instruction: '製品ページによくある質問を追加して',
      scope: null,
    });
    expect(r.status).toBe('applied');
    if (r.status !== 'applied') return;
    expect(p.requests).toHaveLength(2);
    const prod = r.document.pages.find((x) => x.id === 'pg_prod000001')!;
    const before = doc.pages.find((x) => x.id === 'pg_prod000001')!;
    expect(prod.sections.map((x) => x.type)).toEqual(['hero', 'faq', 'specs']);
    expect(prod.sections.filter((x) => x.type !== 'faq')).toEqual(before.sections);
    expect(r.document.pages.filter((x) => x.id !== 'pg_prod000001')).toEqual(
      doc.pages.filter((x) => x.id !== 'pg_prod000001'),
    );
  });
});
