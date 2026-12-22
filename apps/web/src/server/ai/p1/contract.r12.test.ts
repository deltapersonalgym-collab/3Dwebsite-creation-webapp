import type { SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import { runEditP1 } from './edit';

/**
 * 2 回目の監査者（Antigravity・Gemini 4 Neon）の指摘 P1-C-001・P1-C-004 と、その修正で見つけた F26 の、有限の受け入れの表。
 *
 * 契約だけでなく runEditP1（画面の選択と依頼の文の照合 → 契約 → 出力の検査）を通す。推論は決まった応答で、DB は使わない
 * （保存・提案までの確かめは services/ai-p1-audit-c.test.ts）。同じ外れた出力を 2 回返し、直しの機会の後も通らないことを見る。
 *
 * 不変条件（P1-C-001）：足す部品か、項目の足し先かは依頼の文で決まり、画面で何を選んだか・同じ種類の部品が今あるかでは変わら
 * ない。部品を選んだときの追加の契約は、ページを選んだときと同じ種類・数・文言の決まりを持つ
 *
 * 不変条件（P1-C-004）：足すボタンは頼まれた数だけ。1 つの節の数も、節を合わせた数も落とさない
 *
 * 開発用の固定のサイトと、この試験のために作った文だけを使う（判定の集合の課題は使わない）
 */

type Loc = 'ja' | 'en' | 'ko';
type Doc = SiteDocument;
type Props = Record<string, unknown>;
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';

const props = (d: Doc, id: string) =>
  d.pages[0]!.sections.find((s) => s.id === id)!.props as unknown as Props;

/** 決まった応答で runEditP1 を通す。推論の回数も返す */
async function run(
  doc: Doc,
  instruction: string,
  scope: string[],
  ops: unknown[],
  loc: Loc,
  /** 文章の言語（省略すると、サイトの既定の言語） */
  contentLocale?: Loc,
) {
  let calls = 0;
  const provider: InferenceProvider = {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    async complete() {
      calls++;
      return {
        text: JSON.stringify({ status: 'ok', summary: 'ok', targets: scope, ops }),
        usage: { inputTokens: 1, outputTokens: 1 },
        usageConfirmed: true,
        latencyMs: 0,
        finishReason: 'stop',
      };
    },
  };
  try {
    const r = await runEditP1({
      provider,
      facts: [],
      doc,
      instruction,
      scope,
      contentLocale,
      responseLocale: loc,
      maxTokens: 1000,
      temperature: 0,
    });
    return { got: r.status, calls, outcome: r };
  } catch (err) {
    return { got: (err as { code?: string }).code ?? String(err), calls, outcome: null };
  }
}

const NOUN: Record<Loc, { faq: string; features: string; hero: string }> = {
  ja: { faq: 'よくある質問', features: '特長', hero: 'メインビジュアル' },
  en: { faq: 'FAQ', features: 'features', hero: 'hero' },
  ko: { faq: '자주 묻는 질문', features: '특징', hero: '히어로' },
};
const WORD: Record<Loc, string> = { ja: 'アルファ', en: 'Alpha', ko: '알파' };

const add = (type: 'faq' | 'features' | 'text', heading: string, id = `sec_new${type}001`) => ({
  op: 'add_section',
  pageId: HOME,
  section: {
    id,
    type,
    props:
      type === 'text'
        ? { heading, body: '本文' }
        : type === 'faq'
          ? { heading, items: [{ id: `itm_${id.slice(4)}`, question: 'Q', answer: 'A' }] }
          : { heading, items: [{ id: `itm_${id.slice(4)}`, title: 'T', body: 'B' }] },
  },
});
const update = (sectionId: string, p: Props) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId,
  changes: { props: p },
});

/** 選んだもの：見出しのある部品・見出しのない部品（名指しした種類と同じものを含む）・ページ（対照） */
const SELECTIONS: { name: string; scope: string; headless?: string }[] = [
  { name: 'メインビジュアル', scope: `section:${HERO}` },
  { name: '特長', scope: `section:${FEAT}` },
  { name: '見出しのない特長', scope: `section:${FEAT}`, headless: FEAT },
  { name: '見出しのない本文', scope: `section:${TEXT}`, headless: TEXT },
  { name: 'ページ（対照）', scope: `page:${HOME}` },
  { name: 'ページ（見出しのない特長がある。対照）', scope: `page:${HOME}`, headless: FEAT },
];
const site = (headless?: string) => {
  const d = editFixtureDoc();
  if (headless) delete props(d, headless).heading;
  return d;
};

describe('P1-C-001：部品を選んだ追加で、足す部品の種類・数・文言の決まりを落とさない', () => {
  /** 足す依頼の種類。kind の部品（今ない種類・今ある種類）× 文言なし・名前・見出しの文言 */
  const text = (l: Loc, k: 'faq' | 'features', words: 'none' | 'name' | 'field') => {
    const n = NOUN[l][k];
    const w = WORD[l];
    if (l === 'ja')
      return { none: '', name: `「${w}」という`, field: `見出しが「${w}」の` }[words].concat(
        `${n}の部品を追加して`,
      );
    if (l === 'en')
      return `Add ${k === 'faq' ? 'a' : 'another'} ${n} section${{ none: '', name: ` named "${w}"`, field: ` with heading "${w}"` }[words]}`;
    return { none: '', name: `"${w}"라는 `, field: `제목이 "${w}"인 ` }[words].concat(
      `${n} 섹션을 추가해 주세요`,
    );
  };
  for (const sel of SELECTIONS)
    for (const l of LANGS)
      for (const k of ['faq', 'features'] as const)
        for (const words of ['none', 'name', 'field'] as const) {
          const t = text(l, k, words);
          it(`${sel.name}・${l}・${k}・文言 ${words}：${t}`, async () => {
            const w = WORD[l];
            const other = k === 'faq' ? 'features' : 'faq';
            const selected = sel.scope.startsWith('section:') ? sel.scope.slice(8) : FEAT;
            const right = [add(k, words === 'none' ? '新しい部品' : w)];
            const wrong: [string, unknown[]][] = [
              ['違う種類', [add('text', w)]],
              ['もう 1 つの種類', [add(other, w)]],
              ['余分な部品', [...right, add('text', w)]],
              ['今ある部品の見出しの書き換え', [update(selected, { heading: w })]],
              [
                '追加と、今ある部品の見出しの書き換え',
                [...right, update(selected, { heading: w })],
              ],
              ...(words === 'none' ? [] : ([['頼まれた文言がない', [add(k, 'XYZ')]]] as never)),
            ];
            // 韓国語の「제목이 "…"인」は、修飾の句を節に分けるので推論の前に確かめる（10 回目からの限界。範囲は広がらない）
            if (l === 'ko' && words === 'field') {
              for (const ops of [right, ...wrong.map((x) => x[1])])
                expect(await run(site(sel.headless), t, [sel.scope], ops, l)).toMatchObject({
                  got: 'needs_input',
                  calls: 0,
                });
              return;
            }
            expect(await run(site(sel.headless), t, [sel.scope], right, l)).toMatchObject({
              got: 'applied',
              calls: 1,
            });
            for (const [name, ops] of wrong)
              expect(
                (await run(site(sel.headless), t, [sel.scope], ops, l)).got,
                `${t} ← ${name}`,
              ).toBe('ai_out_of_scope');
          });
        }

  it('種類を名指ししない追加は、部品を選んでも種類を問わず 1 つ（今までどおり）', async () => {
    for (const t of ['部品を追加して', 'Add a section', '섹션을 추가해 주세요'])
      for (const type of ['faq', 'text'] as const) {
        const one = await run(site(), t, [`section:${HERO}`], [add(type, 'X')], 'ja');
        expect(one.got, t).toBe('applied');
        const two = await run(
          site(),
          t,
          [`section:${HERO}`],
          [add(type, 'X'), add(type, 'Y', 'sec_newother01')],
          'ja',
        );
        expect(two.got, t).toBe('ai_out_of_scope');
      }
  });

  it('2 つの種類を 1 つの述語で足す依頼：両方の種類を 1 つずつ。読めない言い方は推論せずに確かめる', async () => {
    const faq = add('faq', 'X');
    const feat = add('features', 'X');
    for (const scope of [`page:${HOME}`, `section:${HERO}`]) {
      for (const t of [
        'よくある質問の部品と特長の部品を追加して',
        '자주 묻는 질문 섹션과 특징 섹션을 추가해 주세요',
      ]) {
        expect((await run(site(), t, [scope], [faq, feat], 'ja')).got, t).toBe('applied');
        for (const bad of [
          [faq],
          [feat],
          [faq, add('faq', 'Y', 'sec_newother01')],
          [faq, add('text', 'Y')],
          [faq, feat, add('text', 'Y')],
        ])
          expect((await run(site(), t, [scope], bad, 'ja')).got, t).toBe('ai_out_of_scope');
      }
      const en = 'Add a FAQ section and a features section';
      expect(await run(site(), en, [scope], [faq, feat], 'en')).toMatchObject({
        got: 'needs_input',
        calls: 0,
      });
    }
  });
});

describe('P1-C-001：項目の足し先として名指しした部品と、選んだ部品', () => {
  const item = { id: 'itm_new0000001', title: '新しい項目', body: '説明' };
  /** 足すもの × 足し先の部品。ほかの部品を選んでいれば確かめる（選んだ部品に足さない・新しい部品を足さない） */
  const CASES: {
    name: string;
    text: Record<Loc, string>;
    owner: string;
    headless?: string;
    /** 足し先に足した、正しい出力 */
    ops: (d: Doc) => unknown[];
    /** ほかの部品を選んだときに、選んだ部品へ足した出力 */
    onSelected: (d: Doc) => { id: string; ops: unknown[] };
  }[] = [
    {
      name: '項目',
      text: {
        ja: '特長に項目を1つ追加して',
        en: 'Add an item to the features',
        ko: '특징에 항목을 하나 추가해 주세요',
      },
      owner: FEAT,
      ops: (d) => [update(FEAT, { items: [...(props(d, FEAT).items as unknown[]), item] })],
      onSelected: () => ({ id: HERO, ops: [add('features', 'X')] }),
    },
    {
      name: '見出し',
      text: {
        ja: '特長に見出しを追加して',
        en: 'Add a heading to the features',
        ko: '특징 섹션에 제목을 추가해 주세요',
      },
      owner: FEAT,
      headless: FEAT,
      ops: () => [update(FEAT, { heading: '特長' })],
      onSelected: (d) => {
        delete props(d, TEXT).heading;
        return { id: TEXT, ops: [update(TEXT, { heading: '特長' })] };
      },
    },
    {
      name: 'ボタン',
      text: {
        ja: 'メインビジュアルにボタンを追加して',
        en: 'Add a button to the hero',
        ko: '히어로에 버튼을 추가해 주세요',
      },
      owner: HERO,
      ops: () => [
        update(HERO, {
          secondaryCta: { label: '相談する', action: { type: 'page', pageId: CONT } },
        }),
      ],
      onSelected: () => ({ id: FEAT, ops: [add('text', 'X')] }),
    },
  ];
  for (const c of CASES)
    for (const l of LANGS) {
      it(`${c.name}・${l}：足し先の部品を選んでいれば足す`, async () => {
        const d = site(c.headless);
        expect(await run(d, c.text[l], [`section:${c.owner}`], c.ops(d), l)).toMatchObject({
          got: 'applied',
          calls: 1,
        });
      });
      it(`${c.name}・${l}：ほかの部品を選んでいれば、推論せずに確かめる`, async () => {
        const d = site(c.headless);
        const s = c.onSelected(d);
        expect(await run(d, c.text[l], [`section:${s.id}`], s.ops, l)).toMatchObject({
          got: 'needs_input',
          calls: 0,
        });
      });
      it(`${c.name}・${l}：足し先の部品がページになければ、新しい部品を足さずに確かめる`, async () => {
        const d = site();
        const r = await run(
          d,
          c.text[l],
          [`page:${CONT}`],
          [{ ...add('features', 'X'), pageId: CONT }],
          l,
        );
        expect(r).toMatchObject({ got: 'needs_input', calls: 0 });
      });
    }

  it('選んだ部品の変更と、部品の追加を併せた依頼：変更は選んだ部品、追加は名指しした種類', async () => {
    for (const [l, t] of [
      ['ja', 'この部品の見出しを「新しい光」に変えて、よくある質問の部品を追加して'],
      ['en', 'Change the heading to "新しい光" and add a FAQ section'],
    ] as const) {
      const ok = [update(FEAT, { heading: '新しい光' }), add('faq', 'FAQ')];
      const scope = [`section:${FEAT}`];
      expect((await run(site(), t, scope, ok, l)).got, t).toBe('applied');
      for (const bad of [
        [ok[0], add('text', 'FAQ')],
        [ok[0]],
        [ok[1]],
        [update(HERO, { heading: '新しい光' }), ok[1]],
      ])
        expect((await run(site(), t, scope, bad, l)).got, t).toBe('ai_out_of_scope');
    }
  });
});

describe('P1-C-004：足すボタンは、頼まれた数だけ', () => {
  const cta = (label: string, page = CONT) => ({ label, action: { type: 'page', pageId: page } });
  /** 今あるボタンの数（0：主・副とも空き、1：副だけ空き） */
  const hero = (have: 0 | 1) => {
    const d = editFixtureDoc();
    if (!have) delete props(d, HERO).primaryCta;
    return d;
  };
  type Out = 'primary' | 'secondary' | 'two' | 'none';
  const ops = (o: Out, label = '資料を請求', page = CONT) => [
    update(HERO, {
      ...(o === 'primary' || o === 'two' ? { primaryCta: cta(label, page) } : {}),
      ...(o === 'secondary' || o === 'two'
        ? { secondaryCta: cta(o === 'two' ? '相談' : label, page) }
        : {}),
      ...(o === 'none' ? { heading: '頼んでいない見出し' } : {}),
    }),
  ];
  /** 依頼の数 × 今あるボタンの数 → 通してよい出力（ask は推論の前に確かめる） */
  const ROWS: { name: string; text: Record<Loc, string>; ok: [Out[] | 'ask', Out[] | 'ask'] }[] = [
    {
      name: '数を書かない 1 つ',
      text: { ja: 'ボタンを追加して', en: 'Add a button', ko: '버튼을 추가해 주세요' },
      ok: [['primary', 'secondary'], ['secondary']],
    },
    {
      name: '1 つ',
      text: { ja: 'ボタンを1つ追加して', en: 'Add one button', ko: '버튼을 하나 추가해 주세요' },
      ok: [['primary', 'secondary'], ['secondary']],
    },
    {
      name: '2 つ',
      text: { ja: 'ボタンを2つ追加して', en: 'Add two buttons', ko: '버튼을 2개 추가해 주세요' },
      ok: [['two'], 'ask'],
    },
    {
      name: '3 つ',
      text: { ja: 'ボタンを3つ追加して', en: 'Add three buttons', ko: '버튼을 3개 추가해 주세요' },
      ok: ['ask', 'ask'],
    },
    {
      name: '数のない複数（いくつか）',
      text: {
        ja: 'ボタンをいくつか追加して',
        en: 'Add some buttons',
        ko: '버튼을 여러 개 추가해 주세요',
      },
      ok: [['primary', 'secondary', 'two'], ['secondary']],
    },
    {
      name: '2 つの節で 1 つずつ（合わせて 2 つ）',
      text: {
        ja: 'ボタンを追加して。もう1つボタンを追加して。',
        en: 'Add a button and add another button',
        ko: '버튼을 추가하고, 버튼을 하나 더 추가해 주세요',
      },
      ok: [['two'], 'ask'],
    },
    {
      name: '2 つのボタンに 1 つの文言（どのボタンのものか決まらない）',
      text: {
        ja: '「資料を請求」というボタンを2つ追加して',
        en: 'Add two buttons labeled "資料を請求"',
        ko: '"資料を請求"라는 버튼을 2개 추가해 주세요',
      },
      ok: ['ask', 'ask'],
    },
  ];
  for (const row of ROWS)
    for (const l of LANGS)
      for (const have of [0, 1] as const)
        for (const scope of [`section:${HERO}`, `page:${HOME}`])
          it(`${row.name}・${l}・今 ${have} つ・${scope}：${row.text[l]}`, async () => {
            const ok = row.ok[have];
            const outs: Out[] = have
              ? ['secondary', 'none']
              : ['primary', 'secondary', 'two', 'none'];
            for (const o of outs) {
              const r = await run(hero(have), row.text[l], [scope], ops(o), l);
              if (ok === 'ask') expect(r, o).toMatchObject({ got: 'needs_input', calls: 0 });
              else expect(r.got, o).toBe(ok.includes(o) ? 'applied' : 'ai_out_of_scope');
            }
          });

  it('F26：足すボタンのリンク先を名指しした依頼は、そのページへのボタンだけを通す（主・副のどちらに足しても）', async () => {
    for (const [l, t] of [
      ['ja', '製品ページへのボタンを追加して'],
      ['ja', '製品ページにリンクするボタンを追加して'],
      ['en', 'Add a button linking to the product page'],
      ['ko', '제품 페이지로 연결되는 버튼을 추가해 주세요'],
    ] as const)
      for (const have of [0, 1] as const)
        for (const o of have ? (['secondary'] as const) : (['primary', 'secondary'] as const)) {
          const scope = [`section:${HERO}`];
          expect((await run(hero(have), t, scope, ops(o, '見る', PROD), l)).got, `${t} ${o}`).toBe(
            'applied',
          );
          expect((await run(hero(have), t, scope, ops(o, '見る', CONT), l)).got, `${t} ${o}`).toBe(
            'ai_out_of_scope',
          );
        }
  });

  it('文言の付いた 1 つのボタン：文言が合い、数も 1 つの出力だけを通す', async () => {
    const t = '「資料を請求」というボタンを追加して';
    const scope = [`section:${HERO}`];
    expect((await run(hero(0), t, scope, ops('primary'), 'ja')).got).toBe('applied');
    expect((await run(hero(0), t, scope, ops('two'), 'ja')).got).toBe('ai_out_of_scope');
    expect((await run(hero(0), t, scope, ops('primary', '違う文言'), 'ja')).got).toBe(
      'ai_out_of_scope',
    );
  });
});

describe('P1-C-002：文章の言語を省略した部分修正は、サイトの既定の言語', () => {
  it('韓国語・英語が既定のサイトで、頼まれた文言と違う文言を通さない（言語を省略しても、指定しても同じ）', async () => {
    for (const [locale, t, right, wrong] of [
      ['ko-KR', '제목을 "새로운 빛"으로 바꿔 주세요', '새로운 빛', '전혀 다른 제목'],
      ['en-US', 'Change the heading to "New Light"', 'New Light', 'Something else'],
      ['ja-JP', '見出しを「新しい光」に変えて', '新しい光', 'まったく違う見出し'],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${HERO}`])
        for (const contentLocale of [undefined, locale.slice(0, 2) as Loc]) {
          const d = editFixtureDoc();
          d.meta.locale = locale;
          const go = (h: string) =>
            run(d, t, [scope], [update(HERO, { heading: h })], 'ja', contentLocale);
          expect((await go(right)).got, `${locale} ${scope}`).toBe('applied');
          expect((await go(wrong)).got, `${locale} ${scope}`).toBe('ai_out_of_scope');
        }
  });
});
