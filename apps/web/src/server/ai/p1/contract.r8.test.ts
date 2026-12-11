import { type SiteDocument } from '@mirai/site-schema';
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import { contractViolations, resolveEditContract, resolvePageFocus } from './contract';
import { editIntent } from './intent';

/**
 * P1-A-004（8 回目）：契約の合成・絞り込みの、有限の構造の受け入れの表。
 *
 * 不変条件：契約を合成（節ごとの契約を合わせる）・絞り込み（総称の項目を数値の項目に絞る）しても、依頼した操作ごとの
 * 明示の決まりを 1 つも落とさない。表せない・食い違う・決まらない合成は、決まりを弱めずに確かめる。
 *
 * 依頼の文をすべて読み取ることは目的にしない。境界は次の有限の組み合わせ：
 *
 * - 原子の節（ATOMS）：1 つの操作と、その明示の決まり。観点（10）のどれを持つかを dims に書く。
 *   1 ページ・2 部品・3 項目（葉）・4 端末・5 操作の向き・6 種類と数・7 作る先とメニュー・8 文言／数値／倍率・
 *   9 禁止と守る値・10 食い違いと決まらない結び付け
 * - 合成（PAIRS）：同じページ・別のページ・型のある追加と型のない追加・数値の絞り込みと文言・禁止との組。
 * - 確かめる合成（ASK）：同じ項目への食い違う値・位置を決めた追加の合成・端末の一部だけの指定・名指しと合わない対象。
 *
 * 候補（試験の中に、契約のコードと別に書いた変化）を当てた後の文書で確かめる：
 *
 * - 正しい変化（各節の正しい変化をすべて）は違反なし。
 * - 一部の節だけの変化（ほかの節の決まりを満たさない）は違反。
 * - 結び付けの取り違え（ある節の変化を、別のページ・部品・端末に当てる）は違反。
 * - 各節の決まりを外す変化（ほかの値・隣の項目・逆の向き・ほかの種類・数の超過・守る値の書き換え）を、正しい変化に
 *   足しても違反。
 *
 * 対象の特定の推論の結果は信用しない（候補）：画面の範囲を選ばず、推論の結果が「トップ」「製品」のどちらを指しても、
 * 同じ契約の結果になることを確かめる。
 *
 * 開発用の固定のサイト（M04 の照明の会社）と、この試験のために作った文だけを使う（判定の集合の課題は使わない）
 */

type Loc = 'ja' | 'en' | 'ko';
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const HERO = 'sec_hero000001';
const PHERO = 'sec_phero00001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';

type Doc = SiteDocument;
type Section = Doc['pages'][number]['sections'][number];
type Props = Record<string, unknown>;
const page = (d: Doc, id: string) => d.pages.find((p) => p.id === id)!;
const sec = (d: Doc, pid: string, sid: string) =>
  page(d, pid).sections.find((s) => s.id === sid)! as Section & {
    props: Props;
    layout?: Record<string, Record<string, unknown>>;
  };
const motion = (d: Doc, pid: string) =>
  (page(d, pid).scene as unknown as { motion: { autoRotate: boolean; rotateSpeed: number } })
    .motion;

function baseDoc(): Doc {
  const doc = editFixtureDoc();
  for (const p of [HOME, PROD]) {
    motion(doc, p).autoRotate = true;
    motion(doc, p).rotateSpeed = 6;
  }
  return doc;
}

type Mut = (d: Doc) => void;
const setProp =
  (pid: string, sid: string, key: string, v: unknown): Mut =>
  (d) => {
    sec(d, pid, sid).props[key] = v;
  };
const setCta =
  (pid: string, sid: string, patch: Props): Mut =>
  (d) => {
    const cta = sec(d, pid, sid).props.primaryCta as Props;
    Object.assign(cta, patch);
  };
const hide =
  (pid: string, sid: string, device: 'mobile' | 'desktop'): Mut =>
  (d) => {
    const s = sec(d, pid, sid);
    s.layout = { ...(s.layout ?? {}), [device]: { ...(s.layout?.[device] ?? {}), hidden: true } };
  };
const addSection =
  (pid: string, id: string, type: string): Mut =>
  (d) => {
    const props: Props =
      type === 'faq'
        ? { heading: 'FAQ', items: [{ id: `itm_${id.slice(4, 14)}`, q: 'Q', a: 'A' }] }
        : { heading: 'New', body: 'Body' };
    page(d, pid).sections.push({ id, type, props } as unknown as Section);
  };
const retype =
  (pid: string, id: string): Mut =>
  (d) => {
    const s = page(d, pid).sections.find((x) => x.id === id) as unknown as {
      type: string;
      props: Props;
    };
    s.type = 'text';
    s.props = { heading: 'New', body: 'Body' };
  };
const speed =
  (pid: string, v: number): Mut =>
  (d) => {
    motion(d, pid).rotateSpeed = v;
  };
const autoRotate =
  (pid: string, v: boolean): Mut =>
  (d) => {
    motion(d, pid).autoRotate = v;
  };

/** 原子の節：1 つの操作と、その明示の決まり */
interface Atom {
  dims: number[];
  text: Record<Loc, string>;
  /** 正しい変化 */
  correct: (l: Loc) => Mut;
  /** 結び付けの取り違え（別のページ・部品・端末に当てる） */
  misbind: (l: Loc) => Mut;
  /** 決まりを外す変化（正しい変化の後に当てる） */
  wrongs: Record<string, (l: Loc) => Mut>;
  /** 正しい変化をしないと、決まりを満たさない（文言・値・追加・表示）。禁止の節は false */
  required: boolean;
}

const L = {
  light: { ja: '新しい光', en: 'New Light', ko: '새로운 빛' },
  desc: { ja: '新しい説明', en: 'New Description', ko: '새로운 설명' },
  why: { ja: '選ばれる理由', en: 'Why us', ko: '선택하는 이유' },
  other: { ja: '別の言葉', en: 'Other Words', ko: '다른 말' },
};

const ATOMS: Record<string, Atom> = {
  // 1 ページ・2 部品・3 項目・8 文言
  homeHeading: {
    dims: [1, 2, 3, 8],
    text: {
      ja: 'トップのメインビジュアルの見出しを「新しい光」に変えて',
      en: 'Change the homepage hero heading to "New Light"',
      ko: '홈페이지 히어로 제목을 "새로운 빛"으로 바꿔 주세요',
    },
    correct: (l) => setProp(HOME, HERO, 'heading', L.light[l]),
    misbind: (l) => setProp(PROD, PHERO, 'heading', L.light[l]),
    wrongs: {
      otherValue: (l) => setProp(HOME, HERO, 'heading', L.other[l]),
      sibling: () => setProp(HOME, HERO, 'subheading', 'X'),
      ctaLabel: () => setCta(HOME, HERO, { label: 'X' }),
    },
    required: true,
  },
  prodSubheading: {
    dims: [1, 2, 3, 8],
    text: {
      ja: '製品ページのメインビジュアルの小見出しを「新しい説明」に変えて',
      en: 'Change the product page hero subheading to "New Description"',
      ko: '제품 페이지 히어로 부제목을 "새로운 설명"으로 바꿔 주세요',
    },
    correct: (l) => setProp(PROD, PHERO, 'subheading', L.desc[l]),
    misbind: (l) => setProp(HOME, HERO, 'subheading', L.desc[l]),
    wrongs: {
      otherValue: (l) => setProp(PROD, PHERO, 'subheading', L.other[l]),
      sibling: () => setProp(PROD, PHERO, 'heading', 'X'),
    },
    required: true,
  },
  homeFeatures: {
    dims: [1, 2, 3, 8],
    text: {
      ja: 'トップの特長の見出しを「選ばれる理由」に変えて',
      en: 'Change the homepage features heading to "Why us"',
      ko: '홈페이지 특징 제목을 "선택하는 이유"로 바꿔 주세요',
    },
    correct: (l) => setProp(HOME, FEAT, 'heading', L.why[l]),
    misbind: (l) => setProp(HOME, HERO, 'heading', L.why[l]),
    wrongs: {
      otherValue: (l) => setProp(HOME, FEAT, 'heading', L.other[l]),
      textHeading: () => setProp(HOME, TEXT, 'heading', 'X'),
    },
    required: true,
  },
  // 1 ページ・3 葉・5 向き・8 倍率（総称の「回転」を回転の速さに絞る）
  prodHalve: {
    dims: [1, 3, 5, 8],
    text: {
      ja: '製品ページの3Dの回転を半分にして',
      en: 'Halve the 3D rotation on the product page',
      ko: '제품 페이지의 3D 회전을 절반으로 해 주세요',
    },
    correct: () => speed(PROD, 3),
    misbind: () => speed(HOME, 3),
    wrongs: {
      autoRotate: () => autoRotate(PROD, false),
      faster: () => speed(PROD, 9),
    },
    required: true,
  },
  // 1 ページ・3 葉・8 数値
  prodSpeed2: {
    dims: [1, 3, 8],
    text: {
      ja: '製品ページの3Dの回転の速さを2にして',
      en: 'Set the 3D rotation speed on the product page to 2',
      ko: '제품 페이지의 3D 회전 속도를 2로 바꿔 주세요',
    },
    correct: () => speed(PROD, 2),
    misbind: () => speed(HOME, 2),
    wrongs: {
      autoRotate: () => autoRotate(PROD, false),
      otherNumber: () => speed(PROD, 4),
    },
    required: true,
  },
  // 1 ページ・6 種類と数・7 作る先
  addFaq: {
    dims: [1, 6, 7],
    text: {
      ja: 'トップによくある質問の部品を1つ追加して',
      en: 'Add one FAQ section to the homepage',
      ko: '홈페이지에 자주 묻는 질문 섹션을 하나 추가해 주세요',
    },
    correct: () => addSection(HOME, 'sec_newfaq0001', 'faq'),
    misbind: () => addSection(PROD, 'sec_newfaq0001', 'faq'),
    wrongs: {
      wrongType: () => retype(HOME, 'sec_newfaq0001'),
      extra: () => addSection(HOME, 'sec_newext0001', 'text'),
    },
    required: true,
  },
  // 1 ページ・6 数（種類を決めない）・7 作る先
  addAny: {
    dims: [1, 6, 7],
    text: {
      ja: 'トップに部品を1つ追加して',
      en: 'Add one section to the homepage',
      ko: '홈페이지에 섹션을 하나 추가해 주세요',
    },
    correct: () => addSection(HOME, 'sec_newany0001', 'text'),
    misbind: () => addSection(PROD, 'sec_newany0001', 'text'),
    wrongs: {
      extra: () => addSection(HOME, 'sec_newext0002', 'text'),
    },
    required: true,
  },
  // 1 ページ・2 部品・4 端末・5 向き
  hideFeatMobile: {
    dims: [1, 2, 4, 5],
    text: {
      ja: 'トップの特長をスマホで非表示にして',
      en: 'Hide the homepage features section on mobile',
      ko: '홈페이지 특징 섹션을 모바일에서 숨겨 주세요',
    },
    correct: () => hide(HOME, FEAT, 'mobile'),
    misbind: () => hide(HOME, FEAT, 'desktop'),
    wrongs: {
      desktopToo: () => hide(HOME, FEAT, 'desktop'),
      otherSection: () => hide(HOME, TEXT, 'mobile'),
    },
    required: true,
  },
  // 1 ページ・2 部品・3 葉・7 行き先（ボタンのリンク先のページ）
  homeCtaToProd: {
    dims: [1, 2, 3, 7],
    text: {
      ja: 'トップのメインビジュアルのボタンのリンク先を製品ページにして',
      en: 'Link the homepage hero button to the product page',
      ko: '홈페이지 히어로 버튼 링크를 제품 페이지로 바꿔 주세요',
    },
    correct: () => setCta(HOME, HERO, { action: { type: 'page', pageId: PROD } }),
    misbind: () => setCta(PROD, PHERO, { action: { type: 'page', pageId: PROD } }),
    wrongs: {
      otherDest: () => setCta(HOME, HERO, { action: { type: 'page', pageId: HOME } }),
      label: () => setCta(HOME, HERO, { label: 'X' }),
    },
    required: true,
  },
  // 9 禁止と守る値（変える節と組にする）
  keepButton: {
    dims: [9],
    text: {
      ja: 'ボタンは変えないで',
      en: 'do not change the button',
      ko: '버튼은 바꾸지 마세요',
    },
    correct: () => () => {},
    misbind: () => () => {},
    wrongs: {
      homeCtaLabel: () => setCta(HOME, HERO, { label: 'X' }),
      homeCtaDest: () => setCta(HOME, HERO, { action: { type: 'page', pageId: PROD } }),
    },
    required: false,
  },
};

/** 合成の文：日本語・韓国語は文を分け、英語は and でつなぐ（2 つ目の文頭を小文字にする） */
function compose(texts: string[], l: Loc): string {
  if (l === 'en')
    return texts.map((t, i) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(' and ');
  if (l === 'ja') return texts.join('。') + '。';
  return texts.join('. ') + '.';
}

/** 合成の種類ごとの組（すべて、契約で表せる合成） */
const PAIRS: [string, string, string][] = [
  ['別のページ・別の項目・文言（指摘 1）', 'homeHeading', 'prodSubheading'],
  ['同じページ・別の部品・同じ項目', 'homeHeading', 'homeFeatures'],
  ['別のページ・文言と倍率', 'homeHeading', 'prodHalve'],
  ['同じページ・別の部品・数値と文言', 'prodSubheading', 'prodSpeed2'],
  ['型のある追加と型のない追加（指摘 2）', 'addFaq', 'addAny'],
  ['同じページ・文言と端末の表示', 'homeHeading', 'hideFeatMobile'],
  ['同じ部品・行き先と別の部品の文言', 'homeCtaToProd', 'homeFeatures'],
  ['文言と禁止', 'homeHeading', 'keepButton'],
  ['倍率と別のページの文言（順を逆に）', 'prodHalve', 'homeFeatures'],
  ['追加と別の部品の文言', 'addFaq', 'homeHeading'],
];

/** 確かめる合成：表せない・食い違う・決まらない（どの言語でも、契約を作らない） */
const ASK: { note: string; dims: number[]; text: Record<Loc, string> }[] = [
  {
    note: '同じ数値の項目への倍率と数値',
    dims: [8, 10],
    text: {
      ja: compose([ATOMS.prodHalve!.text.ja, ATOMS.prodSpeed2!.text.ja], 'ja'),
      en: compose([ATOMS.prodHalve!.text.en, ATOMS.prodSpeed2!.text.en], 'en'),
      ko: compose([ATOMS.prodHalve!.text.ko, ATOMS.prodSpeed2!.text.ko], 'ko'),
    },
  },
  {
    note: '同じ項目への食い違う文言',
    dims: [8, 10],
    text: {
      ja: 'トップのメインビジュアルの見出しを「新しい光」に変えて。トップのメインビジュアルの見出しを「別の言葉」に変えて。',
      en: 'Change the homepage hero heading to "New Light" and change the homepage hero heading to "Other Words"',
      ko: '홈페이지 히어로 제목을 "새로운 빛"으로 바꿔 주세요. 홈페이지 히어로 제목을 "다른 말"로 바꿔 주세요.',
    },
  },
  {
    note: '位置を決めた追加と、ほかの追加の合成',
    dims: [6, 7, 10],
    text: {
      ja: 'トップの特長の下によくある質問の部品を1つ追加して。トップに部品を1つ追加して。',
      en: 'Add one FAQ section below the features on the homepage and add one section to the homepage',
      ko: '홈페이지 특징 아래에 자주 묻는 질문 섹션을 하나 추가해 주세요. 홈페이지에 섹션을 하나 추가해 주세요.',
    },
  },
  {
    note: '名指ししたページにない部品（引き継いだページで決まらない）',
    dims: [1, 2, 10],
    text: {
      ja: '製品ページのメインビジュアルの見出しを「新しい光」に変えて。特長の見出しを「選ばれる理由」に変えて。',
      en: 'Change the product page hero heading to "New Light" and change the features heading to "Why us"',
      ko: '제품 페이지 히어로 제목을 "새로운 빛"으로 바꿔 주세요. 특징 제목을 "선택하는 이유"로 바꿔 주세요.',
    },
  },
  {
    note: '端末を一部の操作だけに書いた並び・表示の合成',
    dims: [4, 10],
    text: {
      ja: 'トップの特長をスマホで非表示にして。トップの本文の部品を先頭に移動して。',
      en: 'Hide the homepage features section on mobile and move the homepage text section to the top',
      ko: '홈페이지 특징 섹션을 모바일에서 숨겨 주세요. 홈페이지 본문 섹션을 맨 위로 옮겨 주세요.',
    },
  },
  {
    note: '1 つの節で 2 つのページに同じ変更（ページごとの結び付けが決まらない）',
    dims: [1, 10],
    text: {
      ja: 'トップと製品ページのメインビジュアルの見出しを「新しい光」に変えて',
      en: 'Change the hero heading on the homepage and the product page to "New Light"',
      ko: '홈페이지와 제품 페이지의 히어로 제목을 "새로운 빛"으로 바꿔 주세요',
    },
  },
];

/** 対象の特定の推論の結果（候補）。どちらを指しても同じ結果になること */
const LOCATED: string[][] = [[`page:${HOME}`], [`page:${PROD}`]];

interface Row {
  kind: 'atom' | 'pair' | 'ask';
  note: string;
  dims: number[];
  lang: Loc;
  located: string;
  text: string;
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

/** edit.ts と同じ順：依頼全体の名指しで対象を絞り、絞る前の対象も契約に渡す */
function resolve(text: string, lang: Loc, located: string[], doc: Doc) {
  const intent = editIntent(text);
  const pf = resolvePageFocus(intent, {
    userScope: null,
    focus: located,
    doc,
    responseLocale: lang,
  });
  if ('question' in pf) return pf;
  return resolveEditContract(intent, {
    userScope: null,
    allowedPaths: null,
    focus: pf.focus ?? located,
    located,
    doc,
    responseLocale: lang,
    contentLocale: lang,
  });
}

function judge(
  kind: Row['kind'],
  note: string,
  dims: number[],
  atoms: Atom[],
  text: string,
  lang: Loc,
  located: string[],
): string[] {
  const misses: string[] = [];
  const doc = baseDoc();
  const r = resolve(text, lang, located, doc);
  const base = { kind, note, dims, lang, located: located.join(','), text };
  if ('question' in r) {
    rows.push({ ...base, candidate: '-', expected: 'pass', got: `ask:${r.reason}` });
    return [`${text}（${located}）：契約が決まらない（${r.reason}：${r.question.slice(0, 80)}）`];
  }
  const check = (name: string, muts: Mut[], allowed: boolean) => {
    const after = structuredClone(doc);
    for (const m of muts) m(after);
    // 何も変えない候補は数えない（変化のない出力は、契約の前に版を作らない。禁止の節だけの組の「一部だけ」）
    if (JSON.stringify(after) === JSON.stringify(doc)) {
      if (allowed) misses.push(`${text}（${name}）：許される変化が文書を変えない（試験の誤り）`);
      return;
    }
    const v = contractViolations(r.contract, doc, after);
    const ok = v.length === 0;
    rows.push({
      ...base,
      candidate: name,
      expected: allowed ? 'pass' : 'violation',
      got: ok ? 'pass' : `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
    });
    if (ok !== allowed)
      misses.push(
        `${text}（${located}・${name}）：${allowed ? '許されるはず' : '違反のはず'}が ${ok ? '違反なし' : v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
      );
  };
  const corrects = atoms.map((a) => a.correct(lang));
  check('correct', corrects, true);
  atoms.forEach((a, i) => {
    const others = corrects.filter((_, j) => j !== i);
    // 一部の節だけの変化：この節の決まりを満たさない
    if (a.required && atoms.length > 1) check(`partial:skip#${i}`, others, false);
    // 結び付けの取り違え：この節の変化を別のページ・部品・端末に当てる
    if (a.required) check(`misbind#${i}`, [...others, a.misbind(lang)], false);
    // 決まりを外す変化
    for (const [w, f] of Object.entries(a.wrongs))
      check(`wrong#${i}:${w}`, [...corrects, f(lang)], false);
  });
  return misses;
}

describe('P1-A-004（8 回目）：契約の合成・絞り込みの、有限の構造の受け入れの表', () => {
  describe('原子の節（絞り込み：節 1 つの決まり）', () => {
    for (const [name, a] of Object.entries(ATOMS)) {
      if (!a.required) continue;
      for (const lang of LANGS)
        for (const located of LOCATED)
          it(`${name}・${lang}・推論の結果 ${located[0]}`, () => {
            expect(judge('atom', name, a.dims, [a], a.text[lang], lang, located).join('\n')).toBe(
              '',
            );
          });
    }
  });

  describe('合成（節ごとの決まりを保つ）', () => {
    for (const [note, x, y] of PAIRS) {
      const atoms = [ATOMS[x]!, ATOMS[y]!];
      const dims = [...new Set(atoms.flatMap((a) => a.dims))].sort((a, b) => a - b);
      for (const lang of LANGS)
        for (const located of LOCATED)
          it(`${note}・${lang}・推論の結果 ${located[0]}`, () => {
            const text = compose(
              atoms.map((a) => a.text[lang]),
              lang,
            );
            expect(judge('pair', note, dims, atoms, text, lang, located).join('\n')).toBe('');
          });
    }
  });

  describe('確かめる合成（決まりを弱めずに確かめる）', () => {
    for (const c of ASK)
      for (const lang of LANGS)
        for (const located of LOCATED)
          it(`${c.note}・${lang}・推論の結果 ${located[0]}`, () => {
            const doc = baseDoc();
            const r = resolve(c.text[lang], lang, located, doc);
            const got = 'question' in r ? `ask:${r.reason}` : 'contract';
            rows.push({
              kind: 'ask',
              note: c.note,
              dims: c.dims,
              lang,
              located: located.join(','),
              text: c.text[lang],
              candidate: '-',
              expected: 'ask',
              got,
            });
            expect(got, `${c.text[lang]}：確かめるはず`).toMatch(/^ask:/);
          });
  });

  it('表は 10 の観点をすべて含む', () => {
    const covered = new Set([
      ...Object.values(ATOMS).flatMap((a) => a.dims),
      ...ASK.flatMap((c) => c.dims),
    ]);
    expect([...covered].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

// 型のある・ない追加の具体的な形（指摘 2 の受け入れの形を固定する）
describe('P1-A-004（8 回目）：追加の決まりの合成の形', () => {
  it('「よくある質問を足して、部品を 1 つ足して」は合わせて 2 つ、そのうちよくある質問が 1 つ以上', () => {
    const doc = baseDoc();
    const r = resolve(
      'Add one FAQ section to the homepage and add one section to the homepage',
      'en',
      [`page:${HOME}`],
      doc,
    );
    expect('contract' in r).toBe(true);
    if (!('contract' in r)) return;
    const m = r.contract.membership.find((x) => x.path === `pages[${HOME}].sections[]`)!;
    expect(m.create).toMatchObject({
      byType: { faq: { min: 1, max: 1 }, '*': { min: 1, max: 1 } },
      count: { min: 2, max: 2 },
    });
    const run = (muts: Mut[]) => {
      const after = structuredClone(doc);
      for (const x of muts) x(after);
      return contractViolations(r.contract, doc, after).length === 0;
    };
    expect(
      run([addSection(HOME, 'sec_a00000001', 'faq'), addSection(HOME, 'sec_b00000001', 'faq')]),
    ).toBe(true);
    expect(
      run([addSection(HOME, 'sec_a00000001', 'faq'), addSection(HOME, 'sec_b00000001', 'text')]),
    ).toBe(true);
    expect(
      run([addSection(HOME, 'sec_a00000001', 'text'), addSection(HOME, 'sec_b00000001', 'text')]),
    ).toBe(false);
    expect(run([addSection(HOME, 'sec_a00000001', 'faq')])).toBe(false);
    expect(
      run([
        addSection(HOME, 'sec_a00000001', 'faq'),
        addSection(HOME, 'sec_b00000001', 'text'),
        addSection(HOME, 'sec_c00000001', 'text'),
      ]),
    ).toBe(false);
  });

  it('数値の絞り込み：「回転だけ半分に」は回転の速さだけ（自動回転は変えさせない）・「回転を止めて」は自動回転を許す', () => {
    const doc = baseDoc();
    const scope = [`scene:${PROD}`];
    const half = resolveEditContract(editIntent('回転だけ半分に'), {
      userScope: scope,
      allowedPaths: null,
      focus: scope,
      doc,
      responseLocale: 'ja',
      contentLocale: 'ja',
    });
    expect('contract' in half && half.contract.permit).toEqual([
      `pages[${PROD}].scene.motion.rotateSpeed`,
    ]);
    const stop = resolveEditContract(editIntent('回転を止めて'), {
      userScope: scope,
      allowedPaths: null,
      focus: scope,
      doc,
      responseLocale: 'ja',
      contentLocale: 'ja',
    });
    expect('contract' in stop && stop.contract.permit).toContain(
      `pages[${PROD}].scene.motion.autoRotate`,
    );
  });
});
