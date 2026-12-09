import type { EditOp } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { DEV_EDITS } from '../eval/set-dev';
import { editFixtureDoc } from '../fixtures';
import { clarifyQuestion, editIntent, headingCandidates, intentProblems } from './intent';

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
