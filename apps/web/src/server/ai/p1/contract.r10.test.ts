import { type SiteDocument } from '@mirai/site-schema';
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import {
  contractViolations,
  createBindingLost,
  droppedWording,
  mergeContracts,
  resolveEditContract,
  resolvePageFocus,
  type CreateSpec,
  type EditContract,
} from './contract';
import { editIntent } from './intent';

/**
 * P1-A-004（10 回目）：足す要素の文言の義務の、有限の受け入れの表。
 *
 * 不変条件：依頼が読んだ新しい文言（名前・項目の文言）は、足す要素の契約から落とさない。足す要素が 2 つ以上ありうるときに、
 * 文言の義務を持つ要素が 2 つ以上なら（同じ文言でも）、文言の和では要素ごとの義務も数も表せないので、推論の前に確かめる。
 * 足す要素が 1 つ、または文言の義務を持つ要素が 1 つで種類が 1 つなら、契約を作り、足した後の文書で義務を確かめる。
 *
 * 次元（すべての組み合わせ。依頼の文を数え上げるのではなく、この有限の組を境界にする）：
 *
 * - 足す要素：1 つ（1 つの節）、2 つ（2 つの節。同じ種類・違う種類）、2 つ（1 つの述語で「2 つ」）
 * - 文言の義務：なし、1 つ（最初の要素だけ）、同じ文言の 2 つ、違う文言の 2 つ
 * - 文言の表し方：名前（named "…"・「…」という・"…"라는）、項目の文言（with heading "…"・見出しが「…」の・제목이 "…"인）、
 *   混在（1 つ目は名前、2 つ目は項目の文言）
 * - 言語：英語・日本語・韓国語
 * - 画面の範囲：製品ページを選んだとき・選ばずに対象の推定が製品ページを指したとき（製品ページには、よくある質問も特長も
 *   ない：足す部品は新しい種類）
 *
 * 期待（規則から決め、コードの結果から写さない）：
 *
 * - 文言なし：契約（ただし、1 つの述語で違う種類を 2 つ足す依頼は 9 回目のとおり確かめる。この表には入れない）
 * - 足す要素 1 つ・文言 1 つ：契約。正しい出力は通し、文言がない・違う文言は外れ。項目の文言なら、同じ文言をほかの項目に
 *   置いた出力も外れ（名前は足した要素のどこにあってもよい）
 * - 同じ種類の 2 つで、最初だけ文言：契約。どちらかの要素がその文言を持つ（2 つ目は自由）
 * - それ以外の、文言の義務を持つ要素が 2 つ以上・種類の違う要素への文言：確かめる（create_binding_unresolved）
 * - 韓国語の項目の文言（제목이 "…"인）：依頼の文が修飾の句で節に分かれ、述語のない文言の節になるので確かめる（限界。
 *   今ある部品の見出しの変更の許可にしない）
 *
 * 出力の候補（契約を作る行）：正しい・文言なし・ほかの項目に置いた文言・重ねた文言（2 つの要素・1 つの要素の 2 か所）・
 * 入れ替え（2 つの要素の文言を取り違える）。確かめる行は、推論しないので出力を当てない（ジョブと PostgreSQL の試験で、
 * 推論の回数 0・版 0・提案なしを確かめる）
 */

type Loc = 'ja' | 'en' | 'ko';
type Doc = SiteDocument;
type Kind = 'faq' | 'features';
type Rep = 'name' | 'field';
const PROD = 'pg_prod000001';
const LANGS: Loc[] = ['en', 'ja', 'ko'];
const W: Record<Loc, [string, string]> = {
  en: ['Alpha', 'Beta'],
  ja: ['アルファ', 'ベータ'],
  ko: ['알파', '베타'],
};
const NOUN: Record<Loc, Record<Kind, string>> = {
  en: { faq: 'FAQ', features: 'features' },
  ja: { faq: 'よくある質問', features: '特長' },
  ko: { faq: '자주 묻는 질문', features: '특징' },
};

/** 1 つの要素を足す節 */
function clause(l: Loc, k: Kind, rep: Rep | null, w: string): string {
  const n = NOUN[l][k];
  if (l === 'en')
    return rep === 'name'
      ? `Add a ${n} section named "${w}"`
      : rep === 'field'
        ? `Add a ${n} section with heading "${w}"`
        : `Add a ${n} section`;
  if (l === 'ja')
    return rep === 'name'
      ? `「${w}」という${n}の部品を追加して`
      : rep === 'field'
        ? `見出しが「${w}」の${n}の部品を追加して`
        : `${n}の部品を追加して`;
  return rep === 'name'
    ? `"${w}"라는 ${n} 섹션을 추가해 주세요`
    : rep === 'field'
      ? `제목이 "${w}"인 ${n} 섹션을 추가해 주세요`
      : `${n} 섹션을 추가해 주세요`;
}

/** 1 つの述語で 2 つ足す節 */
function twoOf(l: Loc, k: Kind, rep: Rep | null, w: string): string {
  const n = NOUN[l][k];
  if (l === 'en')
    return rep === 'name'
      ? `Add two ${n} sections named "${w}"`
      : rep === 'field'
        ? `Add two ${n} sections with heading "${w}"`
        : `Add two ${n} sections`;
  if (l === 'ja')
    return rep === 'name'
      ? `「${w}」という${n}の部品を 2 つ追加して`
      : rep === 'field'
        ? `見出しが「${w}」の${n}の部品を 2 つ追加して`
        : `${n}の部品を 2 つ追加して`;
  return rep === 'name'
    ? `"${w}"라는 ${n} 섹션을 2개 추가해 주세요`
    : rep === 'field'
      ? `제목이 "${w}"인 ${n} 섹션을 2개 추가해 주세요`
      : `${n} 섹션을 2개 추가해 주세요`;
}

/** 合成の文：日本語・韓国語は文を分け、英語は and でつなぐ（8 回目の表と同じ） */
function compose(texts: string[], l: Loc): string {
  if (l === 'en')
    return texts.map((t, i) => (i ? t.charAt(0).toLowerCase() + t.slice(1) : t)).join(' and ');
  if (l === 'ja') return texts.join('。') + '。';
  return texts.join('. ') + '.';
}

/** 足す要素の形（出力の候補を作る） */
interface Spec {
  kind: Kind;
  /** この要素の文言の義務（なければ null） */
  word: string | null;
  rep: Rep | null;
}

type Shape = 'one' | 'twoSame' | 'twoDiff' | 'twoPred';
type Words = 'none' | 'one' | 'identical' | 'different';
type RepMix = Rep | 'mixed';

interface Row {
  shape: Shape;
  words: Words;
  rep: RepMix | null;
  lang: Loc;
  text: string;
  specs: Spec[];
  expect: 'contract' | 'clarify';
  why: string;
}

/** 有限の組を、規則から期待を決めて並べる */
function rows(): Row[] {
  const out: Row[] = [];
  const shapes: Shape[] = ['one', 'twoSame', 'twoDiff', 'twoPred'];
  const wordsOf = (s: Shape): Words[] =>
    s === 'one' || s === 'twoPred' ? ['none', 'one'] : ['none', 'one', 'identical', 'different'];
  for (const l of LANGS)
    for (const shape of shapes)
      for (const words of wordsOf(shape)) {
        const reps: (RepMix | null)[] =
          words === 'none'
            ? [null]
            : words === 'one' || shape === 'one' || shape === 'twoPred'
              ? ['name', 'field']
              : ['name', 'field', 'mixed'];
        for (const rep of reps) {
          const [w1, w2] = W[l];
          const second: Kind = shape === 'twoDiff' ? 'features' : 'faq';
          const repOf = (i: number): Rep | null =>
            rep === null ? null : rep === 'mixed' ? (i === 0 ? 'name' : 'field') : rep;
          let specs: Spec[];
          let text: string;
          if (shape === 'one') {
            specs = [{ kind: 'faq', word: words === 'one' ? w1 : null, rep: repOf(0) }];
            text = clause(l, 'faq', repOf(0), w1);
          } else if (shape === 'twoPred') {
            const w = words === 'one' ? w1 : null;
            specs = [
              { kind: 'faq', word: w, rep: repOf(0) },
              { kind: 'faq', word: w, rep: repOf(0) },
            ];
            text = twoOf(l, 'faq', repOf(0), w1);
          } else {
            const ws: [string | null, string | null] =
              words === 'none'
                ? [null, null]
                : words === 'one'
                  ? [w1, null]
                  : words === 'identical'
                    ? [w1, w1]
                    : [w1, w2];
            specs = [
              { kind: 'faq', word: ws[0], rep: ws[0] ? repOf(0) : null },
              { kind: second, word: ws[1], rep: ws[1] ? repOf(1) : null },
            ];
            text = compose(
              specs.map((s) => clause(l, s.kind, s.rep, s.word ?? '')),
              l,
            );
          }
          // 期待（規則）
          const worded = specs.filter((s) => s.word).length;
          const usesKoField = l === 'ko' && specs.some((s) => s.rep === 'field' && s.word);
          let expect: Row['expect'];
          let why: string;
          if (usesKoField) {
            expect = 'clarify';
            why = '韓国語の項目の文言は述語のない節になる（限界）';
          } else if (words === 'none') {
            expect = 'contract';
            why = '文言の義務なし';
          } else if (specs.length === 1) {
            expect = 'contract';
            why = '足す要素 1 つ：義務はすべてその要素のもの';
          } else if (shape === 'twoPred') {
            expect = 'clarify';
            why = '2 つ足す述語の文言は、それぞれの要素のものか 1 つのものか読めない';
          } else if (worded >= 2) {
            expect = 'clarify';
            why = '文言の義務を持つ要素が 2 つ（同じ文言でも）';
          } else if (shape === 'twoDiff') {
            expect = 'clarify';
            why = '種類の違う要素の、どちらの文言か（9 回目の規則）';
          } else {
            expect = 'contract';
            why = '同じ種類の 2 つで、文言の義務は 1 つ';
          }
          out.push({ shape, words, rep, lang: l, text, specs, expect, why });
        }
      }
  return out;
}

const ROWS = rows();

// 出力の候補：足す部品（製品ページの末尾）
const SEC_IDS = ['sec_r10new00001', 'sec_r10new00002'];
function addSection(d: Doc, i: number, k: Kind, heading: string, inner: string) {
  const id = SEC_IDS[i]!;
  d.pages
    .find((p) => p.id === PROD)!
    .sections.push(
      (k === 'faq'
        ? {
            id,
            type: 'faq',
            props: { heading, items: [{ id: `itm_r10q${i}0001`, question: inner, answer: 'A' }] },
          }
        : {
            id,
            type: 'features',
            props: {
              heading,
              items: [{ id: `itm_r10f${i}0001`, title: inner, body: 'B' }],
            },
          }) as never,
    );
}

type Cand = { name: string; allowed: boolean; apply: (d: Doc) => void };

/** 契約を作る行の、出力の候補（規則から許すかを決める） */
function candidates(r: Row): Cand[] {
  const w2 = W[r.lang][1];
  const other = (i: number) => `Other ${i}`;
  const out: Cand[] = [];
  const build = (heads: string[], inners: string[]) => (d: Doc) =>
    r.specs.forEach((s, i) => addSection(d, i, s.kind, heads[i]!, inners[i]!));
  // 正しい：文言の義務のある要素はその文言を見出しに、ない要素は自由な見出し
  out.push({
    name: 'correct',
    allowed: true,
    apply: build(
      r.specs.map((s, i) => s.word ?? other(i)),
      r.specs.map(() => 'Q'),
    ),
  });
  const worded = r.specs.findIndex((s) => s.word);
  if (worded >= 0) {
    const spec = r.specs[worded]!;
    // 文言なし
    out.push({
      name: 'missing',
      allowed: false,
      apply: build(
        r.specs.map((_, i) => other(i)),
        r.specs.map(() => 'Q'),
      ),
    });
    // 違う文言（2 つ目の文言を使う）
    out.push({
      name: 'different-wording',
      allowed: false,
      apply: build(
        r.specs.map((s, i) => (s.word ? w2 : other(i))),
        r.specs.map(() => 'Q'),
      ),
    });
    // ほかの項目に置いた文言（見出しは別、質問・項目名に文言）：名前は足した要素のどこにあってもよい、項目の文言は外れ
    out.push({
      name: 'other-field',
      allowed: spec.rep === 'name',
      apply: build(
        r.specs.map((_, i) => other(i)),
        r.specs.map((s) => (s.word ? s.word : 'Q')),
      ),
    });
    // 1 つの要素の 2 か所に重ねた文言（見出しと質問）
    out.push({
      name: 'duplicated-in-one',
      allowed: true,
      apply: build(
        r.specs.map((s, i) => s.word ?? other(i)),
        r.specs.map((s) => s.word ?? 'Q'),
      ),
    });
    if (r.specs.length === 2) {
      // 2 つの要素に重ねた文言（2 つ目は自由なので許す）
      out.push({
        name: 'duplicated-in-both',
        allowed: true,
        apply: build(
          r.specs.map(() => spec.word!),
          r.specs.map(() => 'Q'),
        ),
      });
      // 入れ替え：文言を 2 つ目の要素に置き、1 つ目は文言なし（同じ種類なので、どちらかが持てば満たす）
      out.push({
        name: 'swapped',
        allowed: true,
        apply: build(
          r.specs.map((_, i) => (i === worded ? other(i) : spec.word!)),
          r.specs.map(() => 'Q'),
        ),
      });
    }
  }
  // 数・種類の外れ（文言の検査と別に、追加の決まりが残ること）
  out.push({
    name: 'extra-element',
    allowed: false,
    apply: (d) => {
      build(
        r.specs.map((s, i) => s.word ?? other(i)),
        r.specs.map(() => 'Q'),
      )(d);
      d.pages
        .find((p) => p.id === PROD)!
        .sections.push({
          id: 'sec_r10new00009',
          type: 'text',
          props: { heading: 'T', body: 'B' },
        } as never);
    },
  });
  return out;
}

/**
 * 確かめる行の、誤った出力（修正前の契約が通してしまうかを記録する。修正後は推論しないので当てない）：文言を 1 つの要素
 * だけに置く・入れ替える・1 つ目の文言を両方に置く・文言なし
 */
function risks(r: Row): Cand[] {
  const words = r.specs.map((s) => s.word);
  const build = (heads: (string | null)[]) => (d: Doc) =>
    r.specs.forEach((s, i) => addSection(d, i, s.kind, heads[i] ?? `Other ${i}`, 'Q'));
  const out: Cand[] = [{ name: 'correct', allowed: true, apply: build(words) }];
  out.push({ name: 'missing', allowed: false, apply: build(words.map(() => null)) });
  if (r.specs.length === 2 && words[0] && words[1]) {
    out.push({ name: 'one-of-two', allowed: false, apply: build([words[0], null]) });
    if (words[0] !== words[1] || r.specs[0]!.kind !== r.specs[1]!.kind)
      out.push({ name: 'swapped', allowed: false, apply: build([words[1], words[0]]) });
    if (words[0] !== words[1])
      out.push({ name: 'duplicated-first', allowed: false, apply: build([words[0], words[0]]) });
  }
  if (r.specs.length === 2 && words[0] && !words[1] && r.specs[0]!.kind !== r.specs[1]!.kind)
    out.push({ name: 'word-on-other-kind', allowed: false, apply: build([null, words[0]]) });
  return out;
}

const SCOPES: { name: string; userScope: string[] | null }[] = [
  { name: 'selected', userScope: [`page:${PROD}`] },
  { name: 'located', userScope: null },
];

function resolve(text: string, lang: Loc, userScope: string[] | null, doc: Doc) {
  const located = [`page:${PROD}`];
  const intent = editIntent(text);
  const pf = resolvePageFocus(intent, { userScope, focus: located, doc, responseLocale: lang });
  if ('question' in pf) return { pf };
  return {
    intent,
    r: resolveEditContract(intent, {
      userScope,
      allowedPaths: null,
      focus: pf.focus ?? located,
      located,
      doc,
      responseLocale: lang,
      contentLocale: lang,
    }),
  };
}

interface Out {
  shape: Shape;
  words: Words;
  rep: RepMix | null;
  lang: Loc;
  scope: string;
  text: string;
  expected: string;
  got: string;
  candidate: string;
}
const results: Out[] = [];
afterAll(() => {
  const out = process.env.P1_EVIDENCE_OUT;
  if (!out) return;
  for (const r of results) appendFileSync(out, `${JSON.stringify(r)}\n`);
});

describe('P1-A-004（10 回目）：足す要素の文言の義務の、有限の受け入れの表', () => {
  it('表の組：形 4 × 文言 × 表し方 × 言語 3（すべての組を並べる）', () => {
    // one・twoPred：なし 1 + 1 つ 2 = 3、twoSame・twoDiff：なし 1 + 1 つ 2 + 同じ 3 + 違う 3 = 9
    expect(ROWS.length).toBe((3 + 3 + 9 + 9) * 3);
    expect(ROWS.filter((r) => r.expect === 'contract').length).toBeGreaterThan(0);
    expect(ROWS.filter((r) => r.expect === 'clarify').length).toBeGreaterThan(0);
  });

  for (const row of ROWS)
    for (const sc of SCOPES)
      it(`${row.shape}・${row.words}・${row.rep ?? '-'}・${row.lang}・${sc.name}：${row.text}`, () => {
        const doc = editFixtureDoc();
        // 製品ページには、足す種類の部品がない（足す部品は新しい種類）
        expect(
          doc.pages
            .find((p) => p.id === PROD)!
            .sections.some((s) => ['faq', 'features'].includes(s.type)),
        ).toBe(false);
        const { pf, r, intent } = resolve(row.text, row.lang, sc.userScope, doc);
        const base = {
          shape: row.shape,
          words: row.words,
          rep: row.rep,
          lang: row.lang,
          scope: sc.name,
          text: row.text,
        };
        if (pf) {
          results.push({ ...base, expected: row.expect, got: `ask:${pf.reason}`, candidate: '-' });
          expect(`ask(focus):${pf.reason}`).toBe(row.expect);
          return;
        }
        if ('question' in r!) {
          results.push({ ...base, expected: row.expect, got: `ask:${r.reason}`, candidate: '-' });
          expect({ got: 'clarify', reason: r.reason }).toEqual({
            got: row.expect,
            reason: 'create_binding_unresolved',
          });
          return;
        }
        if (row.expect === 'clarify') {
          // 確かめるはずの行で契約ができた（修正前の再現）：誤った出力のうち、契約が通すものを記録して失敗にする
          const accepted: string[] = [];
          for (const c of risks(row)) {
            const after = structuredClone(doc);
            c.apply(after);
            const v = contractViolations(r!.contract, doc, after);
            const ok = v.length === 0;
            results.push({
              ...base,
              expected: c.allowed ? 'pass' : 'violation',
              got: ok ? 'pass' : `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
              candidate: c.name,
            });
            if (ok && !c.allowed) accepted.push(c.name);
          }
          expect.fail(
            `確かめるはずが契約を作った（誤った出力のうち通るもの：${accepted.join('、') || 'なし'}）`,
          );
        }
        // 依頼の新しい文言は、契約から落ちていない（10 回目の構造の確かめ）
        expect(droppedWording(intent!, r!.contract, doc)).toEqual([]);
        const misses: string[] = [];
        for (const c of candidates(row)) {
          const after = structuredClone(doc);
          c.apply(after);
          const v = contractViolations(r!.contract, doc, after);
          const ok = v.length === 0;
          results.push({
            ...base,
            expected: c.allowed ? 'pass' : 'violation',
            got: ok ? 'pass' : `violation:${v.map((x) => `${x.kind}@${x.path}`).join(',')}`,
            candidate: c.name,
          });
          if (ok !== c.allowed)
            misses.push(
              `${c.name}：${c.allowed ? '許されるはず' : '違反のはず'}が ${ok ? '違反なし' : 'violation'}`,
            );
        }
        expect(misses).toEqual([]);
      });
});

describe('P1-A-004（10 回目）：追加の決まりの文言の義務（合成した契約の状態）', () => {
  const create = (over: Partial<CreateSpec>): EditContract => ({
    kind: 'paths',
    restricted: false,
    permit: [],
    membership: [{ path: `pages[${PROD}].sections[]`, mode: 'add', create: over as CreateSpec }],
    presence: [],
    devices: [],
    protect: [],
    protectSections: [],
    guards: [],
    orderGuards: [],
    translationGuards: [],
    visible: [],
    literals: [],
    target: null,
    fields: [],
    current: {},
    values: [],
    positions: [],
    membershipGuards: [],
    prohibitNew: [],
    prohibitRemoved: [],
  });
  const faq1 = { byType: { faq: { min: 1, max: 1 } }, count: { min: 1, max: 1 } };
  const merged = (a: Partial<CreateSpec>, b: Partial<CreateSpec>) => {
    const r = mergeContracts([create(a), create(b)], 'en');
    if ('question' in r) throw new Error(r.reason);
    return r.contract.membership[0]!.create!;
  };

  it('同じ文言の 2 つの義務は、合成で 1 つに重ねない（義務を持つ要素 2・確かめる）', () => {
    const c = merged(
      { ...faq1, texts: ['Alpha'], named: 1 },
      { ...faq1, texts: ['Alpha'], named: 1 },
    );
    expect(c.texts).toEqual(['Alpha', 'Alpha']);
    expect(c.named).toBe(2);
    expect(createBindingLost(c)).toBe(true);
  });

  it('項目の文言の 2 つの義務（入れ替えを表せない）も確かめる', () => {
    const c = merged(
      { ...faq1, fields: [{ field: 'heading', value: 'Alpha' }], named: 1 },
      {
        byType: { features: { min: 1, max: 1 } },
        count: { min: 1, max: 1 },
        fields: [{ field: 'heading', value: 'Beta' }],
        named: 1,
      },
    );
    expect(c.fields).toHaveLength(2);
    expect(createBindingLost(c)).toBe(true);
  });

  it('文言の義務 1 つと、文言のない同じ種類：和で表せる（契約）', () => {
    const c = merged({ ...faq1, texts: ['Alpha'], named: 1 }, { ...faq1 });
    expect(c.named).toBe(1);
    expect(createBindingLost(c)).toBe(false);
  });

  it('義務を持つ要素の数のない、2 つ以上ありうる追加の文言は、確かめる側に倒す', () => {
    expect(createBindingLost({ byType: { faq: { min: 2, max: 2 } }, texts: ['Alpha'] })).toBe(true);
    expect(createBindingLost({ count: { min: 1, max: null }, texts: ['Alpha'] })).toBe(true);
    expect(createBindingLost({ ...faq1, texts: ['Alpha', 'Beta'] })).toBe(false);
  });

  it('要素を足す契約で、依頼の新しい文言が契約のどこにも残らなければ、落とした文言として返す', () => {
    const doc = editFixtureDoc();
    const intent = editIntent('Add a FAQ section with heading "Zeta"');
    expect(droppedWording(intent, create({ ...faq1 }), doc)).toEqual(['Zeta']);
    expect(
      droppedWording(
        intent,
        create({ ...faq1, fields: [{ field: 'heading', value: 'Zeta' }] }),
        doc,
      ),
    ).toEqual([]);
    // 文書にある文言（今ある部品の名指し）は新しい文言ではない
    const heading = doc.pages.find((p) => p.id === PROD)!.sections[0]!.props as { heading: string };
    expect(
      droppedWording(editIntent(`Add a FAQ section below "${heading.heading}"`), create(faq1), doc),
    ).toEqual([]);
    // 要素を足さない契約は対象にしない
    expect(droppedWording(intent, { ...create(faq1), membership: [] }, doc)).toEqual([]);
  });
});
