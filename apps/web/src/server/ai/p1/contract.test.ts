import type { SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import { contractViolations, resolveEditContract, type EditContract } from './contract';
import { KEEP_FIELDS, matrixCases, type MatrixCase } from './contract.matrix';
import { editIntent } from './intent';

// P1-A-004（4 回目）：編集の契約の安全の性質を、言い方の組み合わせ（日本語・英語・韓国語）で確かめる。
// 開発用の固定のサイト（M04 の照明の会社）と、ここで作った文だけを使う（判定の集合の課題は使わない）

const doc = editFixtureDoc();
const HOME = 'pg_home000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const BASE = `pages[${HOME}].sections[${HERO}]`;
const PATH: Record<'heading' | 'subheading' | 'ctaLabel' | 'ctaAction', string> = {
  heading: `${BASE}.props.heading`,
  subheading: `${BASE}.props.subheading`,
  ctaLabel: `${BASE}.props.primaryCta.label`,
  ctaAction: `${BASE}.props.primaryCta.action`,
};
type Hero = {
  heading: string;
  subheading: string;
  primaryCta: { label: string; action: { type: string; pageId: string } };
};
const heroOf = (d: SiteDocument) =>
  d.pages.find((p) => p.id === HOME)!.sections.find((s) => s.id === HERO)!.props as Hero;

/** トップのメインビジュアルの項目を変えた文書（ほかの部品の見出し・メニューの名前も変えられる） */
const cache = new Map<string, SiteDocument>();
function changed(edits: Parameters<typeof build>[0]): SiteDocument {
  const key = JSON.stringify(edits);
  let d = cache.get(key);
  if (!d) cache.set(key, (d = build(edits)));
  return d;
}
function build(edits: {
  heading?: string;
  subheading?: string;
  ctaLabel?: string;
  ctaAction?: boolean;
  feature?: boolean;
  nav?: boolean;
}): SiteDocument {
  const d = structuredClone(doc);
  const h = heroOf(d);
  if (edits.heading !== undefined) h.heading = edits.heading;
  if (edits.subheading !== undefined) h.subheading = edits.subheading;
  if (edits.ctaLabel !== undefined) h.primaryCta.label = edits.ctaLabel;
  if (edits.ctaAction) h.primaryCta.action = { type: 'page', pageId: 'pg_prod000001' };
  if (edits.feature)
    (d.pages[0]!.sections.find((s) => s.id === FEAT)!.props as { heading: string }).heading = 'X';
  if (edits.nav) d.navigation.items[0]!.label = 'X';
  return d;
}

function resolve(c: Pick<MatrixCase, 'text' | 'lang'>, allowedPaths: string[] | null = null) {
  return resolveEditContract(editIntent(c.text), {
    userScope: [`page:${HOME}`],
    allowedPaths,
    focus: [`page:${HOME}`],
    doc,
    responseLocale: c.lang,
    contentLocale: c.lang,
  });
}

const SCRIPT = { ja: /[ぁ-んァ-ヶ]/, ko: /[가-힯]/, en: /^[^ぁ-んァ-ヶ가-힯]*[A-Za-z]/ } as const;

/**
 * 安全の性質（1 つの文について。破れた性質の名前を返す）：
 * - 確かめの質問なら、利用者の言語の文で、推論も版も作らない（ここでは質問の言語だけを見る）
 * - 契約なら：限定した依頼は範囲を狭めない契約にならない／変えてよいのは頼んだ項目のパスだけ／変えないように頼んだ
 *   項目は守る項目で、変えてよいパスに入らない／正しい出力は通る／頼んだ項目に加えてほかの項目・部品・メニューを
 *   変えた出力は、そのパスを示して通さない／頼んだ項目を変えずにほかを変えた出力も通さない／かっこの文言は、違う値を
 *   通さない
 */
function safetyBreaks(c: MatrixCase, r: ReturnType<typeof resolve>): string[] {
  const out: string[] = [];
  if ('question' in r) {
    if (!r.question || !SCRIPT[c.lang].test(r.question)) out.push('question-language');
    return out;
  }
  const k: EditContract = r.contract;
  if (c.restricted && k.permit === null) out.push('restricted-open');
  if (k.permit !== null && !k.permit.every((p) => p === PATH[c.change]))
    out.push(`permit-extra:${k.permit.join('|')}`);
  if (k.permit !== null && !k.permit.includes(PATH[c.change])) out.push('permit-missing');
  if (c.keep) {
    const keep = KEEP_FIELDS[c.keep];
    if (!keep.every((f) => k.protect.includes(f))) out.push('keep-not-protected');
    if ((k.permit ?? []).some((p) => keep.some((f) => p === PATH[f as keyof typeof PATH])))
      out.push('keep-permitted');
  }
  const right = { [c.change]: c.value };
  if (contractViolations(k, doc, changed(right)).length) out.push('right-rejected');
  const others: Record<string, Parameters<typeof changed>[0]> = {
    heading: { heading: 'Z' },
    subheading: { subheading: 'Z' },
    ctaLabel: { ctaLabel: 'Z' },
    ctaAction: { ctaAction: true },
    feature: { feature: true },
    nav: { nav: true },
  };
  for (const [name, extra] of Object.entries(others)) {
    if (name === c.change) continue;
    const v = contractViolations(k, doc, changed({ ...right, ...extra }));
    if (!v.length) out.push(`extra-accepted:${name}`);
    if (k.permit !== null && !contractViolations(k, doc, changed(extra)).length)
      out.push(`wrong-field-accepted:${name}`);
  }
  if (c.quoted) {
    if (!k.literals.some((l) => l.path === PATH[c.change] && l.values.includes(c.value)))
      out.push('literal-missing');
    else if (!contractViolations(k, doc, changed({ [c.change]: `${c.value} X` })).length)
      out.push('literal-not-enforced');
  }
  return out;
}

describe('編集の契約の安全の性質（言い方の組み合わせ、P1-A-004 の 4 回目）', () => {
  const cases = matrixCases();
  const results = cases.map((c) => ({ c, r: resolve(c) }));

  it('組み合わせの数（日本語・英語・韓国語、限定した依頼を含む）', () => {
    const by = (l: string) => cases.filter((c) => c.lang === l).length;
    expect(by('en')).toBeGreaterThan(3000);
    expect(by('ja')).toBeGreaterThan(3000);
    expect(by('ko')).toBeGreaterThan(2000);
    expect(cases.filter((c) => c.restricted).length).toBeGreaterThan(cases.length / 2);
  });

  it('すべての文で、安全の性質が破れない（確かめるか、頼んだ項目だけを変えてよい契約）', () => {
    const broken = results
      .map(({ c, r }) => ({ text: c.text, breaks: safetyBreaks(c, r) }))
      .filter((x) => x.breaks.length);
    expect(broken.slice(0, 20)).toEqual([]);
  }, 180_000);

  it('限定した依頼は、範囲を狭めない契約にならず、「全体を変える」とも読まない', () => {
    const open = results.filter(
      ({ c, r }) => c.restricted && 'contract' in r && r.contract.permit === null,
    );
    expect(open.map(({ c }) => c.text)).toEqual([]);
    const broad = cases.filter((c) => c.restricted && editIntent(c.text).broad);
    expect(broad.map((c) => c.text).slice(0, 10)).toEqual([]);
  }, 180_000);

  it('かっこで値を示した依頼は、値（接続詞・句読点・項目の言葉・否定の言葉を含む）によらず確かめずに契約が決まる', () => {
    const quoted = results.filter(({ c }) => c.quoted);
    expect(quoted.length).toBeGreaterThan(cases.length / 3);
    const asked = quoted.filter(({ r }) => 'question' in r).map(({ c }) => c.text);
    expect(asked.slice(0, 10)).toEqual([]);
  });

  it('かっこのない値は、普通の文言なら確かめずに決まる。紛らわしい値で決まらなければ、かっこで囲むように頼む', () => {
    const plain = results.filter(({ c }) => !c.quoted && !c.adversarialValue);
    expect(plain.filter(({ r }) => 'question' in r).map(({ c }) => c.text)).toEqual([]);
    const tricky = results.filter(({ c }) => !c.quoted && c.adversarialValue);
    const asked = tricky.flatMap(({ r }) => ('question' in r ? [r.question] : []));
    // 決まった文は安全の性質（上）を満たす。決まらない文は、どれも、かっこで囲むように頼む
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter((q) => !/「」で囲んで|in quotes|따옴표로/.test(q))).toEqual([]);
    expect((tricky.length - asked.length) / tricky.length).toBeGreaterThanOrEqual(0.55);
  });
});

describe('変えてよい項目の指定と、依頼の文の限定（P1-A-004 の 4 回目）', () => {
  const ask = (text: string, lang: 'ja' | 'en' | 'ko', allowed: string[]) =>
    resolveEditContract(editIntent(text), {
      userScope: [`section:${HERO}`],
      allowedPaths: allowed,
      focus: [`section:${HERO}`],
      doc,
      responseLocale: lang,
      contentLocale: lang,
    });

  it.each([
    ['ja', '見出しだけ「新しい光」に変えて。ボタンは変更しないで。'],
    ['en', 'Change only the heading to "New Light". The button must not be changed.'],
    ['ko', '제목만 "새로운 빛"으로 바꿔 주세요. 버튼은 수정 금지입니다.'],
  ] as const)(
    '%s：指定（見出し・ボタン）より狭い依頼は、見出しだけ。ボタンは指定の中でも変えない',
    (lang, text) => {
      const r = ask(text, lang, ['props.heading', 'props.primaryCta']);
      if (!('contract' in r)) throw new Error(r.question);
      expect(r.contract.permit).toEqual([PATH.heading]);
      expect(r.contract.protect).toEqual(expect.arrayContaining(['ctaLabel', 'ctaAction']));
      const value = { ja: '新しい光', en: 'New Light', ko: '새로운 빛' }[lang];
      expect(contractViolations(r.contract, doc, changed({ heading: value }))).toEqual([]);
      const both = contractViolations(
        r.contract,
        doc,
        changed({ heading: value, ctaLabel: 'Z' }),
      ).map((i) => i.path);
      expect(both).toContain(PATH.ctaLabel);
    },
  );

  it('指定の外の項目だけを頼んだら確かめる。指定がボタン全体で、依頼がボタンの文言なら文言だけ', () => {
    expect(ask('小見出しを「静かな光」に変えて', 'ja', ['props.heading'])).toMatchObject({
      reason: 'allowed_paths_mismatch',
    });
    const r = ask('ボタンの文言を「カタログを見る」に変えて', 'ja', ['props.primaryCta']);
    if (!('contract' in r)) throw new Error(r.question);
    expect(r.contract.permit).toEqual([PATH.ctaLabel]);
    expect(
      contractViolations(r.contract, doc, changed({ ctaLabel: 'カタログを見る', ctaAction: true })),
    ).not.toEqual([]);
  });

  it('依頼の文から決まらない言い方でも、指定があれば指定の中だけ（変えない指示は指定の中でも守る）', () => {
    const r = ask('いい感じにして。ボタンはそのままで', 'ja', [
      'props.heading',
      'props.primaryCta',
    ]);
    if (!('contract' in r)) throw new Error(r.question);
    expect(r.contract.permit).toEqual([`${BASE}.props.heading`, `${BASE}.props.primaryCta`]);
    expect(
      contractViolations(r.contract, doc, changed({ ctaLabel: 'Z' })).map((i) => i.kind),
    ).toContain('protected');
    expect(contractViolations(r.contract, doc, changed({ heading: 'Z' }))).toEqual([]);
  });
});

describe('ほかの単一の項目・複数の項目・部品の単位の変更・確かめ（P1-A-004 の 4 回目）', () => {
  const page = (text: string, lang: 'ja' | 'en' | 'ko' = 'ja') =>
    resolve({ text, lang } as MatrixCase);
  const contractOf = (text: string, lang: 'ja' | 'en' | 'ko' = 'ja') => {
    const r = page(text, lang);
    if (!('contract' in r)) throw new Error(`契約が決まらない：${r.question}`);
    return r.contract;
  };

  it.each([
    ['ja', 'ボタンのリンク先を製品ページに変えて。文言は変えないで。'],
    ['en', 'Point the button to the product page. Keep the button text as it is.'],
    ['ko', '버튼 링크를 제품 페이지로 바꿔 주세요. 버튼 문구는 그대로 두세요.'],
  ] as const)('%s：ボタンのリンク先だけ（文言は変えない）', (lang, text) => {
    const k = contractOf(text, lang);
    expect(k.permit).toEqual([PATH.ctaAction]);
    expect(contractViolations(k, doc, changed({ ctaAction: true }))).toEqual([]);
    expect(contractViolations(k, doc, changed({ ctaAction: true, ctaLabel: 'Z' }))).not.toEqual([]);
    expect(contractViolations(k, doc, changed({ ctaAction: true, heading: 'Z' }))).not.toEqual([]);
  });

  it.each([
    ['ja', '「私たちについて」の本文だけを「照明の設計から施工まで行います。」に変えて'],
    ['en', 'Change only the body of "私たちについて" to "We design and install lighting."'],
  ] as const)('%s：今の文言で部品を示した本文だけの依頼は、その部品の本文だけ', (lang, text) => {
    const k = contractOf(text, lang);
    expect(k.permit).toEqual([`pages[${HOME}].sections[sec_text000001].props.body`]);
  });

  it.each([
    [
      'ja',
      '見出しを「新しい光」に、ボタンの文言を「カタログを見る」に変えて',
      ['heading', 'ctaLabel'],
    ],
    [
      'en',
      'Change the heading to "New Light" and the subheading to "Calm and bright"',
      ['heading', 'subheading'],
    ],
    [
      'ko',
      '제목은 "새로운 빛"으로, 부제목은 "차분한 밝기"로 바꿔 주세요',
      ['heading', 'subheading'],
    ],
    [
      'ja',
      '見出しを「新しい光」に変えて、ボタンの文言とリンク先も「製品を見る」と製品ページに',
      ['heading', 'ctaLabel', 'ctaAction'],
    ],
  ] as const)('%s：複数の項目の依頼は、頼んだ項目だけ（%s）', (lang, text, fields) => {
    const k = contractOf(text, lang);
    expect(k.permit).toEqual(fields.map((f) => PATH[f]));
    expect(contractViolations(k, doc, changed({ feature: true }))).not.toEqual([]);
  });

  it('部品の単位の変更：ページの追加はページとメニューの追加だけ。部品の削除は名指しした部品だけ', () => {
    const add = contractOf('採用情報のページを追加して');
    expect(add.permit).toEqual([]);
    expect(add.membership.map((m) => `${m.path}:${m.mode}`)).toEqual([
      'pages[]:add',
      'navigation.items[]:add',
    ]);
    const del = contractOf('「私たちについて」の部品を削除して');
    // 名指しした部品の削除は、消してよい許可（ids）と、消すように頼まれた義務（mustRemove。9 回目）
    expect(del.membership).toEqual([
      {
        path: `pages[${HOME}].sections[]`,
        mode: 'remove',
        ids: ['sec_text000001'],
        mustRemove: ['sec_text000001'],
      },
    ]);
    const after = structuredClone(doc);
    after.pages[0]!.sections = after.pages[0]!.sections.filter((s) => s.id !== 'sec_text000001');
    expect(contractViolations(del, doc, after)).toEqual([]);
    const wrong = structuredClone(doc);
    wrong.pages[0]!.sections = wrong.pages[0]!.sections.filter((s) => s.id !== FEAT);
    expect(contractViolations(del, doc, wrong).map((i) => i.kind)).toContain('membership');
  });

  it.each([
    // 対象が決まらない
    ['ja', '本文を短くして', 'ambiguous_target'],
    // 範囲にない項目
    ['en', 'Change only the price to "¥12,000"', 'field_not_found'],
    // 「だけ」と、その外の項目の変更
    ['ja', '見出しだけ変えて、ボタンの文言も「見る」にして', 'exclusive_conflict'],
    // 変えない指示だけ
    ['ko', '버튼은 바꾸지 마세요.', 'protect_only'],
    // 向きの読めない言い方の限定した依頼
    ['en', 'The heading, only.', 'unresolved'],
  ] as const)('%s「%s」→ 推論せずに確かめる（%s）', (lang, text, reason) => {
    const r = page(text, lang);
    expect(r).toMatchObject({ reason });
    if ('question' in r) expect(r.question).toMatch(SCRIPT[lang]);
  });

  it.each([
    [
      'en',
      'Change the headline to Never Settle',
      /"Never Settle"\) couldn't be separated.*in quotes/s,
    ],
    [
      'ja',
      '見出しを変えない明るさに変えて',
      /「変えない明るさ」）の区切りが読み取れず.*「」で囲んで/s,
    ],
    [
      'ko',
      '제목을 바뀌지 않는 밝기로 바꿔 주세요',
      /"바뀌지 않는 밝기"\)의 범위를 알 수 없어.*따옴표로/s,
    ],
  ] as const)(
    '%s：かっこのない新しい文言の中の否定で決まらなければ、文言の区切りが読めなかったと伝え、かっこで囲むように頼む',
    (lang, text, question) => {
      const r = page(text, lang);
      if (!('question' in r)) throw new Error('確かめるはず');
      expect(r.question).toMatch(question);
      // かっこで囲めば、そのまま決まる
      const quoted = {
        en: 'Change the headline to "Never Settle"',
        ja: '見出しを「変えない明るさ」に変えて',
        ko: '제목을 "바뀌지 않는 밝기"로 바꿔 주세요',
      }[lang];
      const k = contractOf(quoted, lang);
      expect(k.permit).toEqual([PATH.heading]);
    },
  );

  it('「変える」と「変えない」の両方を頼まれた項目は、契約より前に確かめる（conflictQuestion）', () => {
    expect(editIntent('Change the button text but keep the button').conflicts).toEqual([
      'ctaLabel',
    ]);
  });
});

// 4 回目の修正の後の回帰（描画の確認の修正で見つけたもの。利用者の依頼でも同じ言い方をする）：
// (a) 今の文言を示すかっこ（置き換えの形でなく、作り変える言葉のある節で、値が今の文言と同じ）は、新しい文言として検査
//     しない（対象を指す今の文言）。置き換えの形・作り変える言葉のない節・今と違う値は、新しい文言のまま
// (b) 「…を保ったまま」「…を変えずに」「…는 유지하면서」は、その目的語だけを変えない。前の述語のない節は、後ろの主な述語の
//     向きを引き継ぐ。主な述語がなければ、従属の節の向き（変えない）のまま
describe('今の文言を示すかっこと、「…を保ったまま」（4 回目の修正の後の回帰）', () => {
  const withHero = (lang: 'ja' | 'en' | 'ko', props: Partial<Hero>) => {
    const d = structuredClone(doc);
    Object.assign(heroOf(d), props);
    return { d, lang };
  };
  const resolveOn = (
    text: string,
    { d, lang }: { d: SiteDocument; lang: 'ja' | 'en' | 'ko' },
    scope = `page:${HOME}`,
  ) =>
    resolveEditContract(editIntent(text), {
      userScope: [scope],
      allowedPaths: null,
      focus: [scope],
      doc: d,
      responseLocale: lang,
      contentLocale: lang,
    });
  const ok = (r: ReturnType<typeof resolveOn>) => {
    if (!('contract' in r)) throw new Error(`契約が決まらない：${r.question}`);
    return r.contract;
  };
  const relabel = (d: SiteDocument, edits: Partial<Hero> & { action?: boolean }) => {
    const x = structuredClone(d);
    const h = heroOf(x);
    if (edits.heading !== undefined) h.heading = edits.heading;
    if (edits.subheading !== undefined) h.subheading = edits.subheading;
    if (edits.primaryCta) h.primaryCta = edits.primaryCta;
    if (edits.action) h.primaryCta.action = { type: 'page', pageId: 'pg_prod000001' };
    return x;
  };

  it.each([
    ['ja', '資料を請求', 'ボタンの文言「資料を請求」を短くしてください', '資料'],
    ['ja', '資料を請求', '主ボタンの文「資料を請求」を、行動が伝わるように書き換えて', '相談する'],
    [
      'en',
      'Request a catalog',
      'Shorten the button text "Request a catalog" so it fits on one line.',
      'Get catalog',
    ],
    ['ko', '자료 요청하기', '버튼 문구 "자료 요청하기"를 짧게 줄여 주세요', '자료 요청'],
  ] as const)(
    '%s：今の文言（%s）を示したかっこは新しい文言にしない：短くした文言を通し、ほかの項目の変更は通さない',
    (lang, current, text, shorter) => {
      const at = withHero(lang, {
        primaryCta: { label: current, action: { type: 'page', pageId: 'pg_cont000001' } },
      });
      const k = ok(resolveOn(text, at));
      expect(k.permit).toEqual([PATH.ctaLabel]);
      expect(k.literals).toEqual([]);
      const label = (l: string) => ({
        label: l,
        action: { type: 'page', pageId: 'pg_cont000001' },
      });
      expect(contractViolations(k, at.d, relabel(at.d, { primaryCta: label(shorter) }))).toEqual(
        [],
      );
      expect(
        contractViolations(k, at.d, relabel(at.d, { primaryCta: label(shorter), heading: 'Z' })),
      ).not.toEqual([]);
      expect(
        contractViolations(k, at.d, relabel(at.d, { primaryCta: label(shorter), action: true })),
      ).not.toEqual([]);
    },
  );

  it.each([
    // 置き換えの形（に・to・로）：今と同じ値でも新しい文言（変えない依頼と同じ。違う値は通さない）
    ['ja', '資料を請求', 'ボタンの文言を「資料を請求」に変えて'],
    ['en', 'Request a catalog', 'Change the button text to "Request a catalog"'],
    ['ko', '자료 요청하기', '버튼 문구를 "자료 요청하기"로 바꿔 주세요'],
    // 作り変える言葉のない節・値を入れる言葉の節：今と同じ値でも新しい文言
    ['ja', '資料を請求', 'ボタンの文言「資料を請求」でお願いします'],
    ['en', 'Request a catalog', 'Set the button text "Request a catalog"'],
  ] as const)(
    '%s：置き換えの形・作り変える言葉のない節のかっこは、今と同じ値でも新しい文言のまま（%s 以外を通さない）',
    (lang, current, text) => {
      const at = withHero(lang, {
        primaryCta: { label: current, action: { type: 'page', pageId: 'pg_cont000001' } },
      });
      const k = ok(resolveOn(text, at));
      expect(k.permit).toEqual([PATH.ctaLabel]);
      expect(k.literals).toEqual([{ path: PATH.ctaLabel, field: 'ctaLabel', values: [current] }]);
      const changedLabel = relabel(at.d, {
        primaryCta: { label: 'Z', action: { type: 'page', pageId: 'pg_cont000001' } },
      });
      expect(contractViolations(k, at.d, changedLabel).map((i) => i.kind)).toContain('literal');
    },
  );

  it('作り変える言葉の節でも、今と違う値のかっこは新しい文言（違う値を通さない）', () => {
    const at = withHero('ja', {});
    const k = ok(resolveOn('ボタンの文言「お問い合わせ」を短くして', at));
    expect(k.literals).toEqual([
      { path: PATH.ctaLabel, field: 'ctaLabel', values: ['お問い合わせ'] },
    ]);
  });

  it('ページを選び、ほかの部品の今の見出しを示したかっこは、その部品の見出しを対象にする', () => {
    const at = withHero('ja', {});
    const k = ok(resolveOn('見出し「私たちについて」を、もっと親しみやすく書き換えて', at));
    expect(k.permit).toEqual([`pages[${HOME}].sections[sec_text000001].props.heading`]);
    expect(k.literals).toEqual([]);
  });

  it.each([
    ['ja', '説明文を、事実を保ったまま半分の長さに短くしてください'],
    ['ja', '説明文を事実を変えずに短くしてください'],
    ['ko', '설명을, 사실은 유지하면서 절반으로 줄여 주세요'],
  ] as const)(
    '%s：「…を保ったまま」の目的語だけを変えない。前の項目は後ろの主な述語の向き（変える）',
    (lang, text) => {
      const k = ok(resolveOn(text, withHero(lang, {}), `section:${HERO}`));
      expect(k.permit).toEqual([PATH.subheading]);
      expect(k.protect).not.toContain('body');
    },
  );

  it('見出しは変える、ボタンは「そのままで」の従属の節（日本語）：見出しだけ、ボタンは守る', () => {
    const r = editIntent('見出しを、ボタンはそのままで、もっと短くして');
    expect(r.modify).toEqual(['heading']);
    expect(r.keep).toEqual(expect.arrayContaining(['ctaLabel', 'ctaAction']));
  });

  it.each([
    // 主な述語がない：従属の節の向き（変えない）のまま
    ['見出しは、そのままで。', 'heading'],
    // 「そのままにして」「変えずにおいて」は述語（変えない）
    ['ボタンを、そのままにして', 'ctaLabel'],
    ['ボタンを、変えずにおいて', 'ctaLabel'],
    ['見出しを変えずに短くして', 'heading'],
  ] as const)('陰性の対照：「%s」の %s は変えない（変える項目にならない）', (text, field) => {
    const r = editIntent(text);
    expect(r.keep).toContain(field);
    expect(r.modify).not.toContain(field);
  });
});
