import type { EditOp } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { DEV_EDITS } from '../eval/set-dev';
import { editFixtureDoc } from '../fixtures';
import { contractProblems, resolveEditContract } from './contract';
import {
  clarifyQuestion,
  conflictQuestion,
  editIntent,
  headingCandidates,
  intentProblems,
} from './intent';

const doc = editFixtureDoc();

describe('依頼の意図（P1-A-004）', () => {
  it.each([
    ['施工事例のページを追加して', { addPage: true, heading: false }],
    ['新しいページで採用情報を作って', { addPage: true, heading: false }],
    ['Add a case studies page', { addPage: true, heading: false }],
    ['Create a new page for careers', { addPage: true, heading: false }],
    ['시공 사례 페이지를 추가해 주세요', { addPage: true, heading: false }],
    // 既存のページへの部品の追加はページの追加ではない
    ['製品ページによくある質問を追加して', { addPage: false, heading: false }],
    ['Add an FAQ to the product page', { addPage: false, heading: false }],
    ['제품 페이지에 FAQ를 추가해 주세요', { addPage: false, heading: false }],
    ['見出しを「R1 のある空間」に変えて', { addPage: false, heading: true }],
    ['Change the heading to "Light, freely"', { addPage: false, heading: true }],
    ['제목을 바꿔 주세요', { addPage: false, heading: true }],
    // ページのタイトル（メニュー・タブの名前）を明示したら見出しではない
    ['ページのタイトルを「R1」に変えて', { addPage: false, heading: false, pageTitle: true }],
    ['Rename the page title to R1', { addPage: false, heading: false, pageTitle: true }],
    ['페이지 제목을 바꿔 주세요', { addPage: false, heading: false, pageTitle: true }],
    ['トップのボタンの文言を変えて', { addPage: false, heading: false }],
    // 英語の「make/add … page」は、冠詞か new があり、page が項目の名前の修飾語でないときだけページの追加
    // （P1-A-004 の再評価で見つけた誤検出。保留の課題の文ではなく、同じ形の別の文で試す）
    ['Build an events page', { addPage: true, heading: false }],
    ['Make a new page for our team', { addPage: true, heading: false }],
    ['Add new page called Pricing', { addPage: true, heading: false }],
    ['Make the services page headline punchier', { addPage: false, heading: true }],
    ['Make the home page text larger', { addPage: false }],
    ['Create the about page title in bold', { addPage: false }],
    ['Add a page heading to the hero', { addPage: false, heading: true }],
    ['Shorten the heading on the new page', { addPage: false, heading: true }],
    // 小見出し・副題は見出しではない
    ['小見出しを短くして', { addPage: false, heading: false }],
    ['Shorten the subheading', { addPage: false, heading: false }],
    ['부제목을 짧게 해 주세요', { addPage: false, heading: false }],
  ])('%s', (text, want) => {
    expect(editIntent(text)).toMatchObject(want);
  });

  it('開発用の課題で意図を読むのは E04（ページの追加）と、見出しの E06・E13 だけ', () => {
    const read = DEV_EDITS.map((c) => [c.id, editIntent(c.instruction)] as const).filter(
      ([, i]) => i.addPage || i.heading || i.pageTitle,
    );
    expect(read.map(([id, i]) => `${id}:${i.addPage ? 'addPage' : 'heading'}`)).toEqual([
      'E04:addPage',
      'E06:heading',
      'E13:heading',
    ]);
  });
});

describe('意図に合わない操作（P1-A-004）', () => {
  const addPage = editIntent('施工事例のページを追加して');
  const heading = editIntent('見出しを「R1 のある空間」に変えて');

  it('E04 の誤り：既存のページ（資料請求）に部品を足すと、ページの追加がないことと既存のページの変更を返す', () => {
    const wrong: EditOp[] = [
      {
        op: 'add_section',
        pageId: 'pg_cont000001',
        section: { id: 'sec_case000001', type: 'text', props: { heading: '施工事例', body: '…' } },
      } as EditOp,
    ];
    const p = intentProblems(addPage, wrong, doc);
    expect(p.join('\n')).toMatch(/add_page/);
    expect(p.join('\n')).toMatch(/pg_cont000001/);
  });

  it('ページを追加し、メニューの末尾に加えるだけなら問題なし。既存の項目を変えたら問題', () => {
    const page = {
      id: 'pg_case000001',
      slug: 'cases',
      title: '施工事例',
      kind: 'case',
      sections: [],
    };
    const nav = doc.navigation.items;
    const ok: EditOp[] = [
      { op: 'add_page', page } as EditOp,
      {
        op: 'set_navigation',
        items: [...nav, { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' }],
      },
    ];
    expect(intentProblems(addPage, ok, doc)).toEqual([]);
    const renamed: EditOp[] = [
      ok[0]!,
      {
        op: 'set_navigation',
        items: [
          { ...nav[0]!, label: 'ホーム' },
          ...nav.slice(1),
          { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' },
        ],
      },
    ];
    expect(intentProblems(addPage, renamed, doc).join('\n')).toMatch(/既存の項目/);
    const reordered: EditOp[] = [
      ok[0]!,
      {
        op: 'set_navigation',
        items: [
          { id: 'nav_case000001', label: '施工事例', pageId: 'pg_case000001' },
          nav[1]!,
          nav[0]!,
          nav[2]!,
        ],
      },
    ];
    expect(intentProblems(addPage, reordered, doc).join('\n')).toMatch(/並び/);
  });

  it('E13 の誤り：見出しの依頼でページのタイトルを変えると、見出しの部品を示して問題にする', () => {
    const wrong: EditOp[] = [
      { op: 'update_page', pageId: 'pg_prod000001', changes: { title: 'R1 のある空間' } },
    ];
    const p = intentProblems(heading, wrong, doc);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/section:sec_phero00001 の props.heading「リングライト R1」/);
    const right: EditOp[] = [
      {
        op: 'update_section',
        pageId: 'pg_prod000001',
        sectionId: 'sec_phero00001',
        changes: { props: { heading: 'R1 のある空間' } },
      },
    ];
    expect(intentProblems(heading, right, doc)).toEqual([]);
    // ページのタイトルを明示した依頼では、タイトルの変更を止めない
    expect(intentProblems(editIntent('ページのタイトルを「R1」に変えて'), wrong, doc)).toEqual([]);
  });
});

describe('確認の質問（P1-A-004）', () => {
  const base = { doc, responseLocale: 'ja' as const, allowedPaths: null };

  it('部品を選んでページの追加を頼まれたら、推論せずに確かめる', () => {
    const q = clarifyQuestion(editIntent('施工事例のページを追加して'), {
      ...base,
      userScope: ['section:sec_phero00001'],
      allowedPaths: ['props.heading'],
      focus: ['section:sec_phero00001'],
    });
    expect(q).toMatch(/新しいページとして追加しますか/);
    expect(q).toMatch(/リングライト R1/);
    // 範囲を選ばない・ページの一覧（pages）を選んだときは確かめない
    for (const userScope of [null, ['site'], ['pages']])
      expect(
        clarifyQuestion(editIntent('施工事例のページを追加して'), {
          ...base,
          userScope,
          focus: ['pages'],
        }),
      ).toBeNull();
  });

  it('見出しの候補が複数なら、候補を挙げて確かめる。ページ・部品が 1 つなら確かめない', () => {
    const i = editIntent('見出しを「新しい光」に変えて');
    const two = clarifyQuestion(i, {
      ...base,
      userScope: null,
      focus: ['page:pg_home000001', 'page:pg_prod000001'],
    });
    expect(two).toMatch(/どの見出しを変えますか/);
    expect(two).toMatch(/「トップ」の「空間を照らす、静かな光」/);
    expect(two).toMatch(/「リングライト R1」の「リングライト R1」/);
    // 範囲にページ・部品がない（theme など）ときは、すべてのページの先頭の見出しが候補
    expect(headingCandidates(['theme'], doc)).toHaveLength(3);
    for (const focus of [['page:pg_prod000001'], ['section:sec_hero000001']])
      expect(clarifyQuestion(i, { ...base, userScope: null, focus })).toBeNull();
    expect(
      clarifyQuestion(i, {
        ...base,
        userScope: null,
        focus: ['page:pg_home000001'],
        responseLocale: 'ko',
      }),
    ).toBeNull();
    expect(
      clarifyQuestion(i, {
        ...base,
        userScope: null,
        focus: ['page:pg_home000001', 'page:pg_prod000001'],
        responseLocale: 'en',
      }),
    ).toMatch(/^Which heading/);
  });
});

describe('部品の種類の意図（P1-A-004 の再評価・E05）', () => {
  const e05 = editIntent('スマホではトップの特長を一番上に表示して');

  it.each([
    ['スマホではトップの特長を一番上に表示して', ['features']],
    ['製品ページによくある質問を追加して', ['faq']],
    ['英語版のメインビジュアルの説明文を短くして', ['hero']],
    // 位置の基準（above the hero）の部品は、動かす部品ではない（P1-A-004 の 7 回目）
    ['Move the features above the hero', ['features']],
    ['Update the specs table', ['specs']],
    ['사양 표를 바꿔 주세요', ['specs']],
    ['갤러리 사진을 줄여 주세요', ['gallery']],
    // かぎかっこ・引用符の中（新しい文言）は読まない
    ['見出しを「よくある質問」に変えて', []],
    ['Change the button text to "See the gallery"', []],
    // ボタン・問い合わせ・本文は部品の種類を決めない
    ['トップのボタンの文言を「カタログを請求する」に変えて', []],
    ['トップの「私たちについて」の本文を削除して', []],
  ])('%s', (text, want) => {
    expect(editIntent(text).sectionTypes).toEqual(want);
  });

  it('かぎかっこの中の言葉で見出し・ページの追加を読まない', () => {
    expect(editIntent('本文を「見出しのない構成」に変えて')).toMatchObject({ heading: false });
    expect(editIntent('ボタンの文言を「新しいページを見る」に')).toMatchObject({ addPage: false });
    expect(editIntent('見出しを「R1 のある空間」に変えて')).toMatchObject({ heading: true });
  });

  it('開発用の課題で部品の種類を読むのは E04（ページの追加で検査しない）・E05・E08・DE14・DE17 だけ', () => {
    const read = DEV_EDITS.map((c) => [c.id, editIntent(c.instruction).sectionTypes] as const)
      .filter(([, t]) => t.length)
      .map(([id, t]) => `${id}:${t.join('+')}`);
    expect(read).toEqual(['E04:cases', 'E05:features', 'E08:faq', 'DE14:hero', 'DE17:features']);
  });

  it('E05 の誤り：「特長」の依頼でメインビジュアルの並びを変えると、特長の部品を示して問題にする', () => {
    const wrong: EditOp[] = [
      {
        op: 'set_section_layout',
        pageId: 'pg_home000001',
        sectionId: 'sec_hero000001',
        device: 'mobile',
        layout: { order: 1 },
      },
    ];
    const p = intentProblems(e05, wrong, doc);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/「特長」（features）/);
    expect(p[0]).toMatch(/section:sec_hero000001（hero）/);
    expect(p[0]).toMatch(/section:sec_feat000001（トップ）/);
    const right: EditOp[] = [
      {
        op: 'set_section_layout',
        pageId: 'pg_home000001',
        sectionId: 'sec_feat000001',
        device: 'mobile',
        layout: { order: -1 },
      },
    ];
    expect(intentProblems(e05, right, doc)).toEqual([]);
    // ほかの部品を消すのも問題
    expect(
      intentProblems(
        e05,
        [...right, { op: 'remove_section', pageId: 'pg_home000001', sectionId: 'sec_text000001' }],
        doc,
      ).join('\n'),
    ).toMatch(/section:sec_text000001（text）/);
  });

  it('値の変わらない書き直し・並びの変化は問題にしない。種類が 2 つ以上・ページの追加は検査しない', () => {
    const hero = doc.pages[0]!.sections[0]!;
    const noop: EditOp[] = [
      {
        op: 'update_section',
        pageId: 'pg_home000001',
        sectionId: 'sec_hero000001',
        changes: { props: { heading: (hero.props as { heading: string }).heading } },
      },
      { op: 'move_section', pageId: 'pg_home000001', sectionId: 'sec_feat000001', toIndex: 0 },
    ];
    expect(intentProblems(e05, noop, doc)).toEqual([]);
    const heroChange: EditOp[] = [
      {
        op: 'update_section',
        pageId: 'pg_home000001',
        sectionId: 'sec_hero000001',
        changes: { props: { heading: '別の見出し' } },
      },
    ];
    expect(intentProblems(e05, heroChange, doc)).toHaveLength(1);
    // 位置の基準（メインビジュアルの上）は変える部品ではない：メインビジュアルの見出しの変更は依頼の外（P1-A-004 の 7 回目）
    expect(
      intentProblems(editIntent('特長をメインビジュアルの上に'), heroChange, doc),
    ).toHaveLength(1);
    // 当てられない操作はここでは見ない（後の検証で再依頼）
    expect(
      intentProblems(
        e05,
        [{ op: 'remove_section', pageId: 'pg_home000001', sectionId: 'sec_nothing0001' }],
        doc,
      ),
    ).toEqual([]);
  });

  it('「特長の見出し」の候補は範囲の中の特長の部品の見出し（メインビジュアルではない）', () => {
    const i = editIntent('特長の見出しを「選ばれる理由」に変えて');
    expect(headingCandidates(['page:pg_home000001'], doc, 'features')).toEqual([
      {
        pageId: 'pg_home000001',
        pageTitle: 'トップ',
        sectionId: 'sec_feat000001',
        heading: '特長',
      },
    ]);
    // 範囲を決めない（theme）ときも、サイトに特長が 1 つなら確かめない
    expect(
      clarifyQuestion(i, {
        doc,
        responseLocale: 'ja',
        allowedPaths: null,
        userScope: null,
        focus: ['theme'],
      }),
    ).toBeNull();
  });
});

// P1-A-004（2 回目）：見出しだけの依頼で、決まった見出しの文言（props.heading）のほかを変えない。
// 開発用の固定のサイト（M04 の照明の会社）と、保留の課題ではない文で試す
describe('見出しだけの依頼の対象と項目（P1-A-004 の 2 回目）', () => {
  const HOME = 'pg_home000001';
  const HERO = 'sec_hero000001';
  const FEAT = 'sec_feat000001';
  const upd = (sectionId: string, props: Record<string, unknown>): EditOp =>
    ({ op: 'update_section', pageId: HOME, sectionId, changes: { props } }) as EditOp;
  const cta = (label: string) => ({
    label,
    action: { type: 'page', pageId: 'pg_cont000001' },
  });

  it.each([
    ['見出しを「やわらかな光の店」に変えて', true],
    ['見出しを短くして', true],
    ['Change the heading to "Calm light"', true],
    ['Change the heading text to "Calm light"', true],
    ['제목을 "부드러운 빛"으로 바꿔 주세요', true],
    ['特長の見出しを「選ばれる理由」に', true],
    // 複数の項目・ほかの言葉を名指しした依頼は見出しだけではない（両方を変えてよい）
    ['見出しを「やわらかな光の店」に、ボタンの文言を「カタログを見る」に変えて', false],
    ['見出しと小見出しを短くして', false],
    ['Change the heading and the button label', false],
    ['Shorten the heading and the description', false],
    ['제목과 버튼 문구를 바꿔 주세요', false],
    ['見出しを変えて、背景の色も明るく', false],
    ['ボタンの文言を変えて', false],
    ['ページのタイトルを「R1」に変えて', false],
  ])('%s → 見出しだけ=%s', (text, want) => {
    expect(editIntent(text).headingOnly).toBe(want);
  });

  // 4 回目から：範囲（編集の契約）は contract.ts で決める。パスは文書全体の表記。変えてよい項目の指定は、決めた範囲との
  // 重なりにする（3 回目までは指定があれば範囲を決めなかった）
  const B = (sectionId: string) => `pages[${HOME}].sections[${sectionId}]`;
  const contractOf = (
    text: string,
    scope: string[] = [`page:${HOME}`],
    allowed: string[] | null = null,
  ) =>
    resolveEditContract(editIntent(text), {
      userScope: scope,
      allowedPaths: allowed,
      focus: scope,
      doc,
      responseLocale: 'ja',
      contentLocale: 'ja',
    });
  const contract = (...a: Parameters<typeof contractOf>) => {
    const r = contractOf(...a);
    if (!('contract' in r)) throw new Error(`契約が決まらない：${r.question}`);
    return r.contract;
  };

  it('ページを選んだ見出しだけの依頼は、そのページの先頭の見出しに決まる。候補が複数なら確かめる', () => {
    expect(contract('見出しを「やわらかな光の店」に変えて')).toMatchObject({
      kind: 'fields',
      target: { pageId: HOME, sectionId: HERO },
      permit: [`${B(HERO)}.props.heading`],
      current: { [`${B(HERO)}.props.heading`]: '空間を照らす、静かな光' },
      fields: ['heading'],
      protect: [],
      literals: [{ path: `${B(HERO)}.props.heading`, values: ['やわらかな光の店'] }],
    });
    // 部品の種類を名指ししたら、その種類の部品の見出し
    expect(contract('特長の見出しを「選ばれる理由」に').target?.sectionId).toBe(FEAT);
    // 変えてよい項目を利用者が指定したら、決めた範囲との重なり
    expect(
      contract('見出しを「やわらかな光の店」に変えて', [`section:${HERO}`], ['props.heading'])
        .permit,
    ).toEqual([`${B(HERO)}.props.heading`]);
    // 候補が複数（ページを 2 つ選んだ）なら確かめる
    const two = contractOf('見出しを「やわらかな光の店」に変えて', [
      `page:${HOME}`,
      'page:pg_prod000001',
    ]);
    expect(two).toMatchObject({ reason: 'ambiguous_target' });
    // 見出しとボタンの文言を名指しした依頼は、その 2 つの項目
    expect(contract('見出しを「A」に、ボタンの文言を「B」に変えて').permit).toEqual([
      `${B(HERO)}.props.heading`,
      `${B(HERO)}.props.primaryCta.label`,
    ]);
  });

  it('見出しの文言だけの変更は問題なし。小見出しだけ・ほかの部品・見出しとボタンの変更は、決まった見出しを示して問題にする', () => {
    const target = contract('見出しを「やわらかな光の店」に変えて');
    expect(contractProblems(target, [upd(HERO, { heading: 'やわらかな光の店' })], doc)).toEqual([]);
    const sub = contractProblems(target, [upd(HERO, { subheading: 'やわらかな光の店' })], doc);
    expect(sub.join()).toMatch(
      /依頼は見出しだけの変更です。変えてよいのは section:sec_hero000001\.props\.heading（今は「空間を照らす、静かな光」）だけ/,
    );
    expect(sub.join()).toContain(`section:${HERO}.props.subheading`);
    const other = contractProblems(target, [upd(FEAT, { heading: 'やわらかな光の店' })], doc);
    expect(other.join()).toContain(`section:${FEAT}.props.heading`);
    const both = contractProblems(
      target,
      [upd(HERO, { heading: 'やわらかな光の店', primaryCta: cta('カタログを見る') })],
      doc,
    );
    expect(both.join()).toContain(`section:${HERO}.props.primaryCta.label`);
    // 新しい文言と違う見出しは、文言を示して直させる
    expect(
      contractProblems(target, [upd(HERO, { heading: 'やさしい光の店' })], doc).join(),
    ).toMatch(/依頼の新しい文言は「やわらかな光の店」です/);
    // 当てられない操作はここでは見ない（後の検証で再依頼）
    expect(contractProblems(target, [upd('sec_none', { heading: 'x' })], doc)).toEqual([]);
  });

  it('見出しだけの依頼で、選んだ範囲に見出しがなければ、サイトの見出しを候補に挙げて確かめる', () => {
    const noHeading = structuredClone(doc);
    const hero = noHeading.pages[0]!.sections[0]!.props as Record<string, unknown>;
    delete hero.heading;
    const q = clarifyQuestion(editIntent('見出しを「やわらかな光の店」に変えて'), {
      userScope: [`section:${HERO}`],
      allowedPaths: null,
      focus: [`section:${HERO}`],
      doc: noHeading,
      responseLocale: 'ja',
    });
    expect(q).toMatch(/見出しが見つかりません/);
    expect(q).toMatch(/「トップ」の「特長」/);
    // 変えてよい項目を利用者が指定したときは確かめない（その指定で検証する）
    expect(
      clarifyQuestion(editIntent('見出しを「やわらかな光の店」に変えて'), {
        userScope: [`section:${HERO}`],
        allowedPaths: ['props.heading'],
        focus: [`section:${HERO}`],
        doc: noHeading,
        responseLocale: 'ja',
      }),
    ).toBeNull();
  });
});

// P1-A-004（3 回目）：変えない項目・新しい文言の中の言葉は、変えてよい項目にしない。範囲は依頼が変えるように頼んだ
// 項目だけ。開発用の固定のサイト（M04 の照明の会社）と、ここで作った文で試す（判定の集合の課題は使わない）
describe('依頼の文から決める編集の範囲（P1-A-004 の 3 回目）', () => {
  const HOME = 'pg_home000001';
  const HERO = 'sec_hero000001';
  const upd = (sectionId: string, props: Record<string, unknown>): EditOp =>
    ({ op: 'update_section', pageId: HOME, sectionId, changes: { props } }) as EditOp;
  const cta = (label: string, pageId = 'pg_cont000001') => ({
    label,
    action: { type: 'page', pageId },
  });

  const B = (sectionId: string) => `pages[${HOME}].sections[${sectionId}]`;
  const contract = (text: string, contentLocale: 'ja' | 'en' | 'ko' = 'ja') => {
    const r = resolveEditContract(editIntent(text), {
      userScope: [`page:${HOME}`],
      allowedPaths: null,
      focus: [`page:${HOME}`],
      doc,
      responseLocale: 'ja',
      contentLocale,
    });
    if (!('contract' in r)) throw new Error(`契約が決まらない：${r.question}`);
    return r.contract;
  };

  it.each([
    ['Change the heading to New Light', 'New Light', 'en'],
    ['見出しを「新しい光」に変えて。ボタンは変更しないで。', '新しい光', 'ja'],
    ['Change the heading to "New Light" and leave the CTA unchanged.', 'New Light', 'en'],
    ['見出しを新しい光に変えて、ボタンはそのままにして', '新しい光', 'ja'],
    ['제목을 새로운 빛으로 바꾸고 버튼은 그대로 두세요', '새로운 빛', 'ko'],
  ] as const)(
    '%s → ページを選んだ直接保存の範囲は、メインビジュアルの見出しだけ',
    (text, value, loc) => {
      const scope = contract(text, loc);
      expect(scope).toMatchObject({
        kind: 'fields',
        target: { pageId: HOME, sectionId: HERO },
        permit: [`${B(HERO)}.props.heading`],
      });
      // 見出しとボタンを変えた出力は、範囲の外（ボタンの文言）として直させる
      const both = contractProblems(
        scope,
        [upd(HERO, { heading: value, primaryCta: cta('カタログを見る') })],
        doc,
      );
      expect(both.join()).toContain(`section:${HERO}.props.primaryCta.label`);
      expect(contractProblems(scope, [upd(HERO, { heading: value })], doc)).toEqual([]);
    },
  );

  it('変えないように頼まれた項目は、直しの依頼に示す', () => {
    const scope = contract('見出しを「新しい光」に変えて。ボタンは変更しないで。');
    expect(scope.protect).toEqual(['ctaLabel', 'ctaAction']);
    const p = contractProblems(scope, [upd(HERO, { subheading: '新しい光' })], doc).join();
    expect(p).toMatch(/依頼は見出しだけの変更です/);
    expect(p).toMatch(/ボタンの文言・ボタンのリンク先は変えないように頼まれています/);
  });

  it('見出しとボタンの文言の依頼は、その 2 つの項目。リンク先・小見出しは範囲の外', () => {
    for (const [text, h, l, loc] of [
      ['Change the heading to New Light and the button to Shop now', 'New Light', 'Shop now', 'en'],
      [
        '見出しを新しい光に、ボタンの文言をカタログを見るに変えて',
        '新しい光',
        'カタログを見る',
        'ja',
      ],
      [
        '제목은 새로운 빛으로, 버튼은 카탈로그 보기로 바꿔 주세요',
        '새로운 빛',
        '카탈로그 보기',
        'ko',
      ],
    ] as const) {
      const scope = contract(text, loc);
      expect(scope.permit).toEqual([
        `${B(HERO)}.props.heading`,
        `${B(HERO)}.props.primaryCta.label`,
      ]);
      expect(contractProblems(scope, [upd(HERO, { heading: h, primaryCta: cta(l) })], doc)).toEqual(
        [],
      );
      const moved = contractProblems(
        scope,
        [upd(HERO, { heading: h, primaryCta: cta(l, 'pg_prod000001') })],
        doc,
      ).join();
      expect(moved).toContain(`section:${HERO}.props.primaryCta.action.pageId`);
      expect(moved).toMatch(/依頼で変える項目は見出し・ボタンの文言です/);
      const sub = contractProblems(
        scope,
        [upd(HERO, { heading: h, primaryCta: cta(l), subheading: 'C' })],
        doc,
      );
      expect(sub.join()).toContain(`section:${HERO}.props.subheading`);
    }
    // リンク先を名指ししたら、リンク先も範囲に入る
    expect(contract('見出しを「新しい光」に、ボタンのリンク先を製品ページに変えて').permit).toEqual(
      [`${B(HERO)}.props.heading`, `${B(HERO)}.props.primaryCta.action`],
    );
  });

  it('3 回目まで範囲を狭めなかった依頼：範囲の外・見つからない項目は推論せずに確かめ、部品の単位の変更は部品の中に決める', () => {
    const ask = (text: string) =>
      resolveEditContract(editIntent(text), {
        userScope: [`page:${HOME}`],
        allowedPaths: null,
        focus: [`page:${HOME}`],
        doc,
        responseLocale: 'ja',
        contentLocale: 'ja',
      });
    // ページを選んで色（テーマ）も頼んだ：選んだ範囲の外
    expect(ask('見出しを変えて、背景の色も明るく')).toMatchObject({ reason: 'outside_user_scope' });
    // 範囲に画像・特長のボタンがない
    expect(ask('Change the heading and swap the image')).toMatchObject({
      reason: 'field_not_found',
    });
    expect(ask('特長の見出しを「選ばれる理由」に、ボタンの文言を「見る」に変えて')).toMatchObject({
      reason: 'field_not_found',
    });
    // ボタンを消す依頼：メインビジュアルの見出しの書き換えと、ボタンの削除だけ（6 回目：ボタンの物を書き換えの許可に
    // しない。消すことだけを許す）
    const both = contract('ボタンを消して、見出しを変えて');
    expect(both.permit).toEqual([`${B(HERO)}.props.heading`]);
    expect(both.presence).toEqual([{ path: `${B(HERO)}.props.primaryCta`, mode: 'remove' }]);
    // 「見出し以外を変えて」：広い依頼（範囲を狭めない）。見出しは変えない
    expect(contract('見出し以外を変えて')).toMatchObject({
      kind: 'open',
      permit: null,
      protect: ['heading'],
    });
  });

  it('範囲を狭めない広い依頼でも、変えないように頼まれた項目の変更は直させる', () => {
    const scope = contract('全体的にもっと明るい雰囲気にして。ボタンはそのままで');
    expect(scope).toMatchObject({ kind: 'open', permit: null, protect: ['ctaLabel', 'ctaAction'] });
    const p = contractProblems(
      scope,
      [upd(HERO, { heading: 'A', primaryCta: cta('B', 'pg_prod000001') })],
      doc,
    ).join();
    expect(p).toMatch(/ボタンの文言・ボタンのリンク先は変えないように頼まれています/);
    expect(p).toContain(`section:${HERO}.props.primaryCta.label`);
    expect(contractProblems(scope, [upd(HERO, { heading: 'A' })], doc)).toEqual([]);
  });

  it('「変える」と「変えない」の両方を頼まれた項目は、今の値を示して確かめる（日本語・英語・韓国語）', () => {
    const ja = conflictQuestion(editIntent('ボタンの文言を変えて。ボタンは変えないで'), {
      focus: [`page:${HOME}`],
      doc,
      responseLocale: 'ja',
    });
    expect(ja).toMatch(
      /ボタンの文言（今は「資料を請求」）を「変える」指示と「変えない」指示の両方/,
    );
    expect(ja).toMatch(/変える場合は新しい内容を/);
    const en = conflictQuestion(editIntent('Change the button text but keep the button'), {
      focus: [`page:${HOME}`],
      doc,
      responseLocale: 'en',
    });
    expect(en).toMatch(/both asks to change and to keep the button label \(now "資料を請求"\)/);
    const ko = conflictQuestion(editIntent('버튼 문구를 바꾸되 버튼은 그대로 두세요'), {
      focus: [],
      doc,
      responseLocale: 'ko',
    });
    expect(ko).toMatch(/버튼 문구을\(를\) 바꾸라는 지시와 바꾸지 말라는 지시/);
    expect(
      conflictQuestion(editIntent('見出しを変えて'), { focus: [], doc, responseLocale: 'ja' }),
    ).toBeNull();
  });
});
