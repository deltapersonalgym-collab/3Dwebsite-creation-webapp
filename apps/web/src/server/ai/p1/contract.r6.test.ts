import { applyOps, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import { contractProblems, contractViolations, resolveEditContract } from './contract';
import { editIntent } from './intent';

/**
 * P1-A-004（6 回目）：操作の種類 × 契約の組み合わせの試験（有限の行列）。
 *
 * 依頼の種類（端末を限定した配置・PC だけの非表示・スマホだけの移動・対象を決めた移動・ボタンの文言／リンク先の書き換え・
 * ボタンそのものの削除／追加・限定しない並べ替え・見出しの文言・複数の項目）ごとに、「許される変化」をこの試験の中で
 * 契約のコードと別に書き（オラクル）、候補の変化（対象と対象でない部品・スマホと PC と共通の並び・項目と隣の項目・
 * 追加と削除と書き換え・対象だけの移動とほかの部品の並べ替え）を、操作を当てた後の文書で契約と照らす：
 *
 *   「許される変化だけ」⇔「契約の検査（contractViolations・contractProblems）が違反を返さない」
 *
 * 許される変化と許されない変化の組（両方を変える候補）は、必ず違反になること。日本語・英語・韓国語の 2 通りの言い方、
 * 並び・表示の項目がない文書とある文書（親の項目が今ない・ある）で確かめる。表せない・食い違う依頼（ボタンの文言だけの
 * 削除・限定と「ほかもすべて」・端末を付けた文言の変更）は、契約を作らずに確かめること。
 *
 * 開発用の固定のサイト（M04 の照明の会社）に CTA の部品を足した文書と、この試験のために作った文だけを使う（判定の集合の
 * 課題は使わない）
 */

type Loc = 'ja' | 'en' | 'ko';
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONTACT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const CTAS = 'sec_ctas000001';
const LANGS: Loc[] = ['ja', 'en', 'ko'];

/** CTA の部品を足した文書。withLayout はトップの部品すべてに並び・表示の項目を持たせる（親の項目が今ある文書） */
function testDoc(withLayout: boolean): SiteDocument {
  const doc = editFixtureDoc();
  const home = doc.pages.find((p) => p.id === HOME)!;
  home.sections.push({
    id: CTAS,
    type: 'cta',
    props: {
      heading: 'まずはご相談ください',
      primary: { label: '相談する', action: { type: 'page', pageId: CONTACT } },
    },
  } as SiteDocument['pages'][number]['sections'][number]);
  if (withLayout)
    home.sections.forEach((s, i) => {
      s.layout = { mobile: { order: i + 1 }, desktop: { hidden: false } };
    });
  return doc;
}

// ---- 候補の変化（操作）。T は対象の部品、O は対象でない部品 ----

type Mutation = { name: string; ops: (t: string, o: string, lit: Lit) => unknown[] };
type Lit = { heading: string; label: string };
const layout = (id: string, device: 'mobile' | 'desktop', l: unknown) => ({
  op: 'set_section_layout',
  pageId: HOME,
  sectionId: id,
  device,
  layout: l,
});
const hero = (changes: Record<string, unknown>, unset: string[] = []) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId: HERO,
  changes: { props: changes },
  unset,
});
const MUTATIONS: Mutation[] = [
  { name: 'tMobileOrder', ops: (t) => [layout(t, 'mobile', { order: 9 })] },
  // スマホで対象を先頭へ（7 回目：「先頭へ」の依頼で末尾へ動かす tMobileOrder と分ける）
  { name: 'tMobileTop', ops: (t) => [layout(t, 'mobile', { order: -9 })] },
  { name: 'tMobileHidden', ops: (t) => [layout(t, 'mobile', { hidden: true })] },
  { name: 'tDesktopOrder', ops: (t) => [layout(t, 'desktop', { order: 9 })] },
  { name: 'tDesktopHidden', ops: (t) => [layout(t, 'desktop', { hidden: true })] },
  { name: 'oMobileOrder', ops: (_t, o) => [layout(o, 'mobile', { order: 9 })] },
  { name: 'oDesktopHidden', ops: (_t, o) => [layout(o, 'desktop', { hidden: true })] },
  // 対象を末尾へ（ほかの部品の相対の順は同じ）
  {
    name: 'moveTarget',
    ops: (t) => [{ op: 'move_section', pageId: HOME, sectionId: t, toIndex: 3 }],
  },
  // CTA の部品を 2 番目へ（対象でない部品どうしの相対の順が変わる）
  {
    name: 'moveOther',
    ops: (t) => [
      { op: 'move_section', pageId: HOME, sectionId: t === CTAS ? TEXT : CTAS, toIndex: 0 },
    ],
  },
  {
    name: 'ctaLabelLiteral',
    ops: (_t, _o, lit) => [
      hero({ primaryCta: { label: lit.label, action: { type: 'page', pageId: CONTACT } } }),
    ],
  },
  {
    name: 'ctaLabelOther',
    ops: () => [
      hero({ primaryCta: { label: 'Something else', action: { type: 'page', pageId: CONTACT } } }),
    ],
  },
  {
    name: 'ctaAction',
    ops: () => [
      hero({ primaryCta: { label: '資料を請求', action: { type: 'page', pageId: PROD } } }),
    ],
  },
  { name: 'ctaRemove', ops: () => [hero({}, ['props.primaryCta'])] },
  {
    name: 'ctaAddSecondary',
    ops: () => [
      hero({ secondaryCta: { label: '製品を見る', action: { type: 'page', pageId: PROD } } }),
    ],
  },
  { name: 'headingLiteral', ops: (_t, _o, lit) => [hero({ heading: lit.heading })] },
  { name: 'headingOther', ops: () => [hero({ heading: 'Another heading' })] },
  { name: 'subheading', ops: () => [hero({ subheading: 'Another subheading' })] },
  {
    name: 'otherSectionHeading',
    ops: () => [
      {
        op: 'update_section',
        pageId: HOME,
        sectionId: FEAT,
        changes: { props: { heading: '選ばれる理由' } },
      },
    ],
  },
  {
    name: 'removeOther',
    ops: (t) => [{ op: 'remove_section', pageId: HOME, sectionId: t === TEXT ? FEAT : TEXT }],
  },
  {
    name: 'navigation',
    ops: () => [
      {
        op: 'set_navigation',
        items: [
          { id: 'nav_home000001', label: 'ホーム', pageId: HOME },
          { id: 'nav_prod000001', label: 'リングライト R1', pageId: PROD },
          { id: 'nav_cont000001', label: '資料請求', pageId: CONTACT },
        ],
      },
    ],
  },
];

// ---- 依頼の種類と、許される変化（オラクル） ----

const NAME: Record<string, Record<Loc, string>> = {
  [HERO]: { ja: 'メインビジュアル', en: 'hero', ko: '메인 비주얼' },
  [FEAT]: { ja: '特長', en: 'features section', ko: '특징' },
};
const n = (t: string, l: Loc) => NAME[t]![l];
interface Category {
  name: string;
  targets: string[];
  /** 言語ごとの 2 通りの言い方 */
  texts: Record<Loc, ((t: string) => string)[]>;
  literal?: Record<Loc, Lit>;
  /** 許される変化（単独で違反なし）。空で ask なら、契約を作らずに確かめる */
  allowed: string[];
  /** 許される変化を組み合わせた候補（複数の項目の依頼では、組で初めて合う） */
  allowedTogether?: string[][];
  ask?: string;
}
const LIT: Record<Loc, Lit> = {
  ja: { heading: '新しい光', label: 'カタログを見る' },
  en: { heading: 'New Light', label: 'See the catalog' },
  ko: { heading: '새로운 빛', label: '카탈로그 보기' },
};
const CATEGORIES: Category[] = [
  {
    name: 'スマホだけの配置（並び・表示）',
    targets: [HERO, FEAT],
    texts: {
      ja: [
        (t) => `${n(t, 'ja')}のスマホでの配置だけを変えてください`,
        (t) => `スマホ版の${n(t, 'ja')}のレイアウトだけ調整して`,
      ],
      en: [
        (t) => `Change only the ${n(t, 'en')} mobile layout`,
        (t) => `Adjust the ${n(t, 'en')} layout on mobile only`,
      ],
      ko: [
        (t) => `${n(t, 'ko')}의 모바일 배치만 바꿔 주세요`,
        (t) => `모바일에서 ${n(t, 'ko')} 레이아웃만 조정해 주세요`,
      ],
    },
    allowed: ['tMobileOrder', 'tMobileTop', 'tMobileHidden'],
  },
  {
    name: 'PC だけの非表示',
    targets: [HERO, FEAT],
    texts: {
      ja: [
        (t) => `PCだけ${n(t, 'ja')}を非表示にしてください`,
        (t) => `パソコンでは${n(t, 'ja')}だけ隠して`,
      ],
      en: [
        (t) => `Hide the ${n(t, 'en')} on desktop only`,
        (t) => `On desktop, hide only the ${n(t, 'en')}`,
      ],
      ko: [
        (t) => `PC에서만 ${n(t, 'ko')}을 숨겨 주세요`,
        (t) => `데스크톱에서 ${n(t, 'ko')}만 숨겨 주세요`,
      ],
    },
    allowed: ['tDesktopHidden'],
  },
  {
    // 7 回目（追加の監査 E）：「先頭へ」の依頼では、スマホで先頭へ動かす変化だけが許される（末尾へ動かす tMobileOrder は
    // 位置の違反）。もう先頭にある部品（メインビジュアル）は、下の「もう先頭にある部品」で確かめる
    name: 'スマホだけの移動',
    targets: [FEAT],
    texts: {
      ja: [
        (t) => `スマホで${n(t, 'ja')}を一番上に移動してください`,
        (t) => `モバイルでは${n(t, 'ja')}だけ先頭に移動して`,
      ],
      en: [
        (t) => `On mobile, move the ${n(t, 'en')} to the top`,
        (t) => `Move only the ${n(t, 'en')} to the top on mobile`,
      ],
      ko: [
        (t) => `모바일에서 ${n(t, 'ko')}을 맨 위로 옮겨 주세요`,
        (t) => `모바일에서 ${n(t, 'ko')}만 맨 위로 옮겨 주세요`,
      ],
    },
    allowed: ['tMobileTop'],
  },
  {
    name: 'スマホだけの移動（もう先頭にある部品：確かめる）',
    targets: [HERO],
    texts: {
      ja: [
        (t) => `スマホで${n(t, 'ja')}を一番上に移動してください`,
        (t) => `モバイルでは${n(t, 'ja')}だけ先頭に移動して`,
      ],
      en: [
        (t) => `On mobile, move the ${n(t, 'en')} to the top`,
        (t) => `Move only the ${n(t, 'en')} to the top on mobile`,
      ],
      ko: [
        (t) => `모바일에서 ${n(t, 'ko')}을 맨 위로 옮겨 주세요`,
        (t) => `모바일에서 ${n(t, 'ko')}만 맨 위로 옮겨 주세요`,
      ],
    },
    allowed: [],
    ask: 'already_in_state',
  },
  {
    name: '対象を決めた移動（両方の端末）',
    targets: [HERO, FEAT],
    texts: {
      ja: [(t) => `${n(t, 'ja')}だけを移動してください`, (t) => `${n(t, 'ja')}の順番だけ変えて`],
      en: [
        (t) => `Move only the ${n(t, 'en')}`,
        (t) => `Change only the order of the ${n(t, 'en')}`,
      ],
      ko: [(t) => `${n(t, 'ko')}만 옮겨 주세요`, (t) => `${n(t, 'ko')}의 순서만 바꿔 주세요`],
    },
    allowed: ['moveTarget', 'tMobileOrder', 'tMobileTop', 'tDesktopOrder'],
  },
  {
    name: 'ボタンの文言だけの書き換え',
    targets: [HERO],
    texts: {
      ja: [
        () => 'ボタンの文言だけを「カタログを見る」に変えて',
        () => 'ボタンのテキストを「カタログを見る」にしてください。ほかは変えないで',
      ],
      en: [
        () => 'Change only the button label to "See the catalog"',
        () => 'Set the button text to "See the catalog" and leave everything else as is',
      ],
      ko: [
        () => '버튼 문구만 "카탈로그 보기"로 바꿔 주세요',
        () => '버튼 텍스트를 "카탈로그 보기"로 해 주세요. 나머지는 그대로 두세요',
      ],
    },
    literal: LIT,
    allowed: ['ctaLabelLiteral'],
  },
  {
    name: 'ボタンのリンク先だけの書き換え',
    targets: [HERO],
    texts: {
      ja: [
        () => 'ボタンのリンク先だけを製品ページに変えて',
        () => 'ボタンの行き先を製品ページにしてください。文言は変えないで',
      ],
      en: [
        () => "Change only the button's link to the product page",
        () => 'Point the button to the product page and keep its label',
      ],
      ko: [
        () => '버튼 링크만 제품 페이지로 바꿔 주세요',
        () => '버튼의 링크를 제품 페이지로 바꿔 주세요. 문구는 바꾸지 마세요',
      ],
    },
    allowed: ['ctaAction'],
  },
  {
    name: 'ボタンそのものの削除',
    targets: [HERO],
    texts: {
      ja: [() => 'メインビジュアルのボタンを削除してください', () => 'ボタンを消して'],
      en: [() => 'Remove the hero button', () => 'Delete the button in the hero'],
      ko: [() => '메인 비주얼의 버튼을 삭제해 주세요', () => '버튼을 없애 주세요'],
    },
    allowed: ['ctaRemove'],
  },
  {
    name: 'ボタンそのものの追加',
    targets: [HERO],
    texts: {
      ja: [
        () => 'メインビジュアルにボタンをもう1つ追加してください',
        () => '製品ページへのボタンを追加して',
      ],
      en: [
        () => 'Add a second button to the hero',
        () => 'Add another button that links to the product page',
      ],
      ko: [
        () => '메인 비주얼에 버튼을 하나 더 추가해 주세요',
        () => '제품 페이지로 가는 버튼을 추가해 주세요',
      ],
    },
    allowed: ['ctaAddSecondary'],
  },
  {
    name: '限定しない並べ替え（対照）',
    targets: [HERO],
    texts: {
      ja: [() => '並びを変えて', () => '部品の順番を入れ替えてください'],
      en: [() => 'Change the section order', () => 'Rearrange the order of the sections'],
      ko: [() => '순서를 바꿔 주세요', () => '섹션 순서를 바꿔 주세요'],
    },
    allowed: [
      'moveTarget',
      'moveOther',
      'tMobileOrder',
      'tMobileTop',
      'tDesktopOrder',
      'oMobileOrder',
    ],
  },
  {
    name: '見出しの文言だけ（対照）',
    targets: [HERO],
    texts: {
      ja: [
        () => '見出しだけを「新しい光」に変えて',
        () => '見出しを「新しい光」にしてください。ボタンは変更禁止',
      ],
      en: [
        () => 'Change only the heading to "New Light"',
        () => 'Change the heading to "New Light" and leave the CTA unchanged',
      ],
      ko: [
        () => '제목만 "새로운 빛"으로 바꿔 주세요',
        () => '제목을 "새로운 빛"으로 바꿔 주세요. 버튼은 수정 금지입니다',
      ],
    },
    literal: LIT,
    allowed: ['headingLiteral'],
  },
  {
    name: '見出しとボタンの文言（複数の項目の対照）',
    targets: [HERO],
    texts: {
      ja: [
        () => '見出しを「新しい光」に、ボタンの文言を「カタログを見る」に変えて',
        () => '見出しは「新しい光」、ボタンの文言は「カタログを見る」にしてください',
      ],
      en: [
        () => 'Change the heading to "New Light" and the button label to "See the catalog"',
        () => 'Set the heading to "New Light" and set the button label to "See the catalog"',
      ],
      ko: [
        () => '제목을 "새로운 빛"으로, 버튼 문구를 "카탈로그 보기"로 바꿔 주세요',
        () => '제목은 "새로운 빛"으로 하고 버튼 문구는 "카탈로그 보기"로 바꿔 주세요',
      ],
    },
    literal: LIT,
    allowed: [],
    allowedTogether: [['headingLiteral', 'ctaLabelLiteral']],
  },
  {
    name: 'ボタンの文言だけの削除（表せない：確かめる）',
    targets: [HERO],
    texts: {
      ja: [() => 'ボタンの文言だけを削除してください', () => 'ボタンのテキストを消して'],
      en: [() => 'Remove only the button label', () => 'Delete the button text'],
      ko: [() => '버튼 문구만 삭제해 주세요', () => '버튼 텍스트를 지워 주세요'],
    },
    allowed: [],
    ask: 'field_required',
  },
  {
    name: 'ボタンのリンク先の削除（表せない：確かめる）',
    targets: [HERO],
    texts: {
      ja: [() => 'ボタンのリンク先を削除してください', () => 'ボタンのリンクだけ外して'],
      en: [() => 'Remove the button link', () => 'Delete only the link of the button'],
      ko: [() => '버튼 링크를 삭제해 주세요', () => '버튼 링크만 없애 주세요'],
    },
    allowed: [],
    ask: 'field_required',
  },
  {
    name: '限定と「ほかもすべて」（食い違い：確かめる）',
    targets: [HERO],
    texts: {
      ja: [
        () => '見出しだけを「新しい光」にして、ほかの項目もすべて変えて',
        () => '見出しだけ変えて、それ以外も全部変えてください',
      ],
      en: [
        () => 'Change only the heading to "New Light" and all other fields',
        () => 'Only change the heading, and change everything else too',
      ],
      ko: [
        () => '제목만 "새로운 빛"으로 바꾸고 나머지 항목도 모두 바꿔 주세요',
        () => '제목만 바꾸고 다른 것도 전부 바꿔 주세요',
      ],
    },
    allowed: [],
    // 「ほかの項目も」の「項目」を項目（items）として読むと、限定の外の変更として先に確かめる（どちらも推論の前）
    ask: 'exclusive_broad_conflict|exclusive_conflict',
  },
  {
    name: '端末を付けた文言の変更（表せない：確かめる）',
    targets: [HERO],
    texts: {
      ja: [() => 'スマホだけ見出しを短くして', () => 'モバイルではボタンの文言を変えてください'],
      en: [() => 'Shorten the heading on mobile only', () => 'On mobile, change the button label'],
      ko: [() => '모바일에서만 제목을 줄여 주세요', () => '모바일에서는 버튼 문구를 바꿔 주세요'],
    },
    allowed: [],
    ask: 'device_unrepresentable',
  },
];

// ---- 照らし合わせ ----

interface Row {
  category: string;
  lang: Loc;
  text: string;
  target: string;
  layout: boolean;
  candidate: string;
  expected: 'pass' | 'violation' | 'ask';
  got: string;
}
const rows: Row[] = [];
afterAll(() => {
  const out = process.env.P1_EVIDENCE_OUT;
  if (!out) return;
  for (const r of rows) appendFileSync(out, `${JSON.stringify(r)}\n`);
});

function apply(doc: SiteDocument, ops: unknown[]): SiteDocument {
  return applyOps(doc, ops as EditOp[]).document;
}

describe('P1-A-004（6 回目）：操作の種類 × 契約の行列（操作を当てた後の文書で確かめる）', () => {
  for (const c of CATEGORIES)
    for (const withLayout of [false, true])
      it(`${c.name}（並び・表示の項目が${withLayout ? 'ある' : 'ない'}文書）`, () => {
        const doc = testDoc(withLayout);
        const misses: string[] = [];
        for (const lang of LANGS)
          for (const textOf of c.texts[lang])
            for (const t of c.targets) {
              const text = textOf(t);
              const o = t === HERO ? TEXT : HERO;
              const lit = (c.literal ?? LIT)[lang];
              const r = resolveEditContract(editIntent(text), {
                userScope: [`page:${HOME}`],
                allowedPaths: null,
                focus: [`page:${HOME}`],
                doc,
                responseLocale: lang,
                contentLocale: lang,
              });
              const base = { category: c.name, lang, text, target: t, layout: withLayout };
              if (c.ask) {
                const got = 'question' in r ? r.reason : 'contract';
                rows.push({ ...base, candidate: '-', expected: 'ask', got });
                if (!c.ask.split('|').includes(got))
                  misses.push(`${text}：確かめる（${c.ask}）はずが ${got}`);
                continue;
              }
              if ('question' in r) {
                misses.push(`${text}：契約が決まらない（${r.reason}：${r.question.slice(0, 60)}）`);
                continue;
              }
              const check = (name: string, ops: unknown[], allowed: boolean) => {
                let after: SiteDocument;
                try {
                  after = apply(doc, ops);
                } catch {
                  return; // 型に合わない候補は、契約の前の検証で落ちる
                }
                const v = contractViolations(r.contract, doc, after);
                const p = contractProblems(r.contract, ops as EditOp[], doc);
                const ok = v.length === 0;
                rows.push({
                  ...base,
                  candidate: name,
                  expected: allowed ? 'pass' : 'violation',
                  got: ok ? 'pass' : `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
                });
                if (ok !== allowed || (p.length === 0) !== allowed)
                  misses.push(
                    `${text}（${t}・${name}）：${allowed ? '許されるはず' : '違反のはず'}が ${ok ? '違反なし' : v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
                  );
              };
              const ok = new Set(c.allowed);
              for (const m of MUTATIONS) check(m.name, m.ops(t, o, lit), ok.has(m.name));
              // 許される変化と許されない変化の組：必ず違反
              const permitted = [...c.allowed, ...(c.allowedTogether ?? []).flat()];
              const bad = MUTATIONS.filter((m) => !permitted.includes(m.name));
              for (const a of [...c.allowed.map((x) => [x]), ...(c.allowedTogether ?? [])]) {
                const good = a.flatMap((x) => MUTATIONS.find((m) => m.name === x)!.ops(t, o, lit));
                if (c.allowedTogether?.includes(a)) check(a.join('+'), good, true);
                for (const b of bad)
                  check(`${a.join('+')}+${b.name}`, [...good, ...b.ops(t, o, lit)], false);
              }
            }
        expect(misses).toEqual([]);
      });
});

describe('P1-A-004（6 回目）：利用者の選んだ範囲・変えてよい項目（allowedPaths）と、より狭い依頼の文', () => {
  const doc = testDoc(false);
  const resolve = (text: string, scope: string[], allowedPaths: string[] | null) =>
    resolveEditContract(editIntent(text), {
      userScope: scope,
      allowedPaths,
      focus: scope,
      doc,
      responseLocale: 'en',
      contentLocale: 'en',
    });
  it('部品を選んで「並び・表示」を指定し、依頼でスマホだけに絞る：スマホの葉だけ（指定より狭い方）', () => {
    const r = resolve("Change only the hero's mobile layout", [`section:${HERO}`], ['layout']);
    expect('contract' in r && r.contract.permit).toEqual([
      `pages[${HOME}].sections[${HERO}].layout.mobile.order`,
      `pages[${HOME}].sections[${HERO}].layout.mobile.hidden`,
    ]);
  });
  it('指定（PC の並び・表示）と依頼（スマホ）が重ならなければ確かめる', () => {
    const r = resolve(
      "Change only the hero's mobile layout",
      [`section:${HERO}`],
      ['layout.desktop'],
    );
    expect('question' in r && r.reason).toBe('allowed_paths_mismatch');
  });
  it('ボタンの削除の依頼で、指定がボタンの文言だけなら確かめる（削除は指定の中に収まらない）', () => {
    const r = resolve('Remove the hero button', [`section:${HERO}`], ['props.primaryCta.label']);
    expect('question' in r && r.reason).toBe('allowed_paths_mismatch');
  });
  it('ボタンの削除の依頼で、指定がボタン全体なら削除だけを許す', () => {
    const r = resolve('Remove the hero button', [`section:${HERO}`], ['props.primaryCta']);
    if (!('contract' in r)) throw new Error('契約が決まらない');
    expect(r.contract.permit).toEqual([]);
    expect(r.contract.presence).toEqual([
      { path: `pages[${HOME}].sections[${HERO}].props.primaryCta`, mode: 'remove' },
    ]);
  });
  it('ほかのページを選んだ範囲の外のボタンの削除・移動は確かめる', () => {
    const r = resolve('Move only the hero', [`page:${CONTACT}`], null);
    expect('question' in r).toBe(true);
  });
  it('CTA の部品の主ボタン（部品に必須）の削除は確かめる', () => {
    const r = resolveEditContract(editIntent('CTAの部品のボタンを削除してください'), {
      userScope: [`section:${CTAS}`],
      allowedPaths: null,
      focus: [`section:${CTAS}`],
      doc,
      responseLocale: 'ja',
      contentLocale: 'ja',
    });
    expect('question' in r && r.reason).toBe('field_required');
  });
  it('「PC はそのまま」だけの依頼は、スマホの葉だけ（PC の表示・共通の並びは変えない）', () => {
    const r = resolveEditContract(
      editIntent('スマホでは、特長を一番上に移動してください。PCはそのままにしてください'),
      {
        userScope: [`page:${HOME}`],
        allowedPaths: null,
        focus: [`page:${HOME}`],
        doc,
        responseLocale: 'ja',
        contentLocale: 'ja',
      },
    );
    if (!('contract' in r)) throw new Error('契約が決まらない');
    expect(r.contract.permit).toEqual([`pages[${HOME}].sections[${FEAT}].layout.mobile.order`]);
    expect(r.contract.membership).toEqual([]);
  });
  it('同じ端末を変える・変えないの食い違いは確かめる', () => {
    const r = resolveEditContract(
      editIntent('スマホで特長を一番上に移動して、スマホは変えないで'),
      {
        userScope: [`page:${HOME}`],
        allowedPaths: null,
        focus: [`page:${HOME}`],
        doc,
        responseLocale: 'ja',
        contentLocale: 'ja',
      },
    );
    expect('question' in r && r.reason).toBe('device_conflict');
  });
  it('英語の「on my phone」「on the computer」は端末として読む。「phone number」は端末ではない', () => {
    const mine = resolve('Hide the hero on my phone', [`page:${HOME}`], null);
    if (!('contract' in mine)) throw new Error('契約が決まらない');
    expect(mine.contract.permit).toEqual([`pages[${HOME}].sections[${HERO}].layout.mobile.hidden`]);
    const pc = resolve('Hide the features on the computer', [`page:${HOME}`], null);
    if (!('contract' in pc)) throw new Error('契約が決まらない');
    expect(pc.contract.permit).toEqual([`pages[${HOME}].sections[${FEAT}].layout.desktop.hidden`]);
    expect(editIntent('Change the phone number in the footer').devices).toEqual([]);
    expect(editIntent('Show the phone number on the contact page').devices).toEqual([]);
  });
  it('契約は凍結される（推論・直し・提案の途中で許可を広げられない）', () => {
    const r = resolve('Move only the hero', [`page:${HOME}`], null);
    if (!('contract' in r)) throw new Error('契約が決まらない');
    expect(Object.isFrozen(r.contract)).toBe(true);
    expect(Object.isFrozen(r.contract.membership[0])).toBe(true);
    expect(() => (r.contract.permit as string[]).push('pages')).toThrow();
  });
});
