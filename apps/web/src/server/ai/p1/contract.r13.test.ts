import vm from 'node:vm';
import { applyOps, Section, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import {
  contractViolations,
  mergeContracts,
  resolveEditContract,
  typesUnderSelection,
  type EditContract,
  type Membership,
} from './contract';
import { runEditP1 } from './edit';
import { PART_SECTIONS, parseEditRequest } from './edit-request';
import { editIntent } from './intent';

/**
 * Finite acceptance tables for round 13 of the independent audit: P1-C-001 (returned), P1-C-006 (new) and the auditor's
 * feedback on compound requests, added buttons and membership rules.
 *
 * Every case goes through runEditP1 (selection check -> contract -> output check) with scripted inference and no database.
 * A wrong output is returned twice, so it must still fail after the one repair attempt. The save and propose paths are in
 * services/ai-p1-audit-c.test.ts.
 *
 * Invariants
 * - P1-C-001: a section named in an "add" request is either the thing to create or the owner of what is added. The grammar
 *   decides which, never the selection or what is on the page. An owner never permits a new section, and has to exist.
 * - P1-C-006: a place ("at the top") given to a section that is added is the place of the new section. It never permits
 *   moving an existing one. All membership rules on one path hold together, and an "add" duty is always checked.
 *
 * Only the development fixture and sentences written for this file are used.
 */

type Loc = 'ja' | 'en' | 'ko';
type Doc = SiteDocument;
type Props = Record<string, unknown>;
type Output = [name: string, ops: unknown[]];
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const PROD = 'pg_prod000001';
const CONT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const FORM = 'sec_form000001';

const props = (d: Doc, id: string) =>
  d.pages.flatMap((p) => p.sections).find((s) => s.id === id)!.props as unknown as Props;

/** What the user selected on screen, and the fields the caller allows (if any) */
interface Selection {
  scope: string;
  allowedPaths?: string[];
}

async function run(
  doc: Doc,
  instruction: string,
  sel: Selection,
  ops: unknown[],
  loc: Loc,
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
        text: JSON.stringify({ status: 'ok', summary: 'ok', targets: [sel.scope], ops }),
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
      scope: [sel.scope],
      allowedPaths: sel.allowedPaths,
      contentLocale,
      responseLocale: loc,
      maxTokens: 1000,
      temperature: 0,
    });
    return { got: r.status as string, calls, outcome: r };
  } catch (err) {
    return { got: (err as { code?: string }).code ?? String(err), calls, outcome: null };
  }
}

/** The right output is saved after one inference */
async function accepts(doc: () => Doc, t: string, sel: Selection, right: unknown[], l: Loc) {
  expect(await run(doc(), t, sel, right, l, l), t).toMatchObject({ got: 'applied', calls: 1 });
}
/** Every wrong output is refused, also after the repair attempt */
async function rejects(doc: () => Doc, t: string, sel: Selection, wrong: Output[], l: Loc) {
  for (const [name, ops] of wrong)
    expect((await run(doc(), t, sel, ops, l, l)).got, `${t} <- ${name}`).toBe('ai_out_of_scope');
}
/** The request is not clear: a question comes back before any inference, whatever the model would have said */
async function asks(doc: () => Doc, t: string, sel: Selection, outputs: unknown[][], l: Loc) {
  for (const ops of outputs)
    expect(await run(doc(), t, sel, ops, l, l), t).toMatchObject({ got: 'needs_input', calls: 0 });
}

const update = (sectionId: string, p: Props, pageId = HOME) => ({
  op: 'update_section',
  pageId,
  sectionId,
  changes: { props: p },
});
type NewType = 'faq' | 'features' | 'text' | 'hero';
const add = (
  type: NewType,
  o: { pageId?: string; index?: number; heading?: string; id?: string } = {},
) => {
  const id = o.id ?? `sec_new${type}001`;
  const heading = o.heading ?? 'NEW';
  const itm = `itm_${id.slice(4)}`;
  return {
    op: 'add_section',
    pageId: o.pageId ?? HOME,
    ...(o.index === undefined ? {} : { index: o.index }),
    section: {
      id,
      type,
      props: {
        faq: { heading, items: [{ id: itm, question: 'Q', answer: 'A' }] },
        features: { heading, items: [{ id: itm, title: 'T', body: 'B' }] },
        text: { heading, body: 'B' },
        hero: { heading },
      }[type],
    },
  };
};
const move = (sectionId: string, toIndex: number) => ({
  op: 'move_section',
  pageId: HOME,
  sectionId,
  toIndex,
});
const item = (title = 'NEW', n = 1) => ({ id: `itm_new000000${n}`, title, body: 'B' });
const withItems = (d: Doc, ...items: unknown[]) =>
  update(FEAT, { items: [...(props(d, FEAT).items as unknown[]), ...items] });
const cta = (label: string, pageId = CONT) => ({ label, action: { type: 'page', pageId } });

const fixture = () => editFixtureDoc();
const headless = () => {
  const d = editFixtureDoc();
  delete props(d, FEAT).heading;
  return d;
};

/** The contract (or the question) that a request gets, without inference */
const resolve = (t: string, scope: string, l: Loc = 'ja', read = editIntent(t, fixture())) => {
  const doc = fixture();
  const selected = scope === 'site' ? null : [scope];
  return resolveEditContract(
    scope.startsWith('section:') ? { ...read, sectionTypes: typesUnderSelection(read) } : read,
    {
      userScope: selected,
      allowedPaths: null,
      focus: selected,
      doc,
      responseLocale: l,
      contentLocale: 'ja',
    },
  );
};

/** Sentences of all tables, for the invariant over resolved contracts */
const ALL_TEXTS = new Set<string>();
const seen = <T extends string>(t: T) => (ALL_TEXTS.add(t), t);

describe('P1-C-001 A: a named section that owns what is added', () => {
  interface Owned {
    what: string;
    doc: () => Doc;
    owner: string;
    /** Another section on the same page */
    other: string;
    texts: Record<Loc, string[]>;
    right: unknown[];
    wrong: Output[];
    /** Field of the owner that changes, and whether a caller's allowedPaths can name it (list membership cannot) */
    field: string;
    fieldAllowed: 'edit' | 'ask';
  }
  const OWNED: Owned[] = [
    {
      what: 'item',
      doc: fixture,
      owner: FEAT,
      other: HERO,
      texts: {
        ja: [
          '特長の部品の項目を追加して',
          '特長の項目を追加して',
          '特長セクションの項目を1つ追加して',
          '特長の部品に項目を追加して',
          '特長の部品の中に項目を追加して',
          '特長の部品で項目を追加して',
        ],
        en: [
          'Add a features section item',
          'Add another features section item',
          "Add the features section's next item",
          'Add an item to the features section',
          'Add an item for the features section',
          'Add an item inside the features section',
          'Features section: add an item',
        ],
        ko: [
          '특징 섹션의 항목을 추가해 주세요',
          '특징의 항목을 추가해 주세요',
          '특징 블록의 항목을 하나 추가해 주세요',
          '특징 섹션에 항목을 추가해 주세요',
          '특징 섹션 안에 항목을 추가해 주세요',
        ],
      },
      right: [withItems(fixture(), item())],
      wrong: [
        ['a new features section', [add('features')]],
        ['a new section of another type', [add('text')]],
        ['the item and a new features section', [withItems(fixture(), item()), add('features')]],
        ['a rewritten heading', [update(FEAT, { heading: 'NEW' })]],
        ['two items', [withItems(fixture(), item(), item('OTHER', 2))]],
      ],
      field: 'props.items',
      fieldAllowed: 'ask',
    },
    {
      what: 'heading',
      doc: headless,
      owner: FEAT,
      other: HERO,
      texts: {
        ja: ['特長の部品の見出しを追加して', '特長セクションの見出しを追加して'],
        en: [
          "Add the features section's heading",
          'Add a features section heading',
          'Add a heading to the features section',
        ],
        ko: ['특징 섹션의 제목을 추가해 주세요', '특징 섹션에 제목을 추가해 주세요'],
      },
      right: [update(FEAT, { heading: 'NEW' })],
      wrong: [
        ['a new features section', [add('features')]],
        ['a new section of another type', [add('text')]],
        [
          'the heading and a new features section',
          [update(FEAT, { heading: 'NEW' }), add('features')],
        ],
        ['the heading of another section', [update(TEXT, { heading: 'NEW' })]],
        ['an item', [withItems(headless(), item())]],
      ],
      field: 'props.heading',
      fieldAllowed: 'edit',
    },
    {
      what: 'button',
      doc: fixture,
      owner: HERO,
      other: FEAT,
      texts: {
        ja: [
          'メインビジュアルの部品のボタンを追加して',
          'メインビジュアルのボタンを追加して',
          'メインビジュアルの部品にボタンを追加して',
        ],
        en: [
          'Add a hero section button',
          "Add the hero section's button",
          'Add a button to the hero section',
        ],
        ko: ['히어로 섹션의 버튼을 추가해 주세요', '히어로 섹션에 버튼을 추가해 주세요'],
      },
      right: [update(HERO, { secondaryCta: cta('NEW') })],
      wrong: [
        ['a new hero section', [add('hero')]],
        ['a new section of another type', [add('text')]],
        [
          'the button and a new hero section',
          [update(HERO, { secondaryCta: cta('NEW') }), add('hero')],
        ],
        ['a rewritten existing button', [update(HERO, { primaryCta: cta('NEW') })]],
        ['a rewritten heading', [update(HERO, { heading: 'NEW' })]],
      ],
      field: 'props.secondaryCta',
      fieldAllowed: 'edit',
    },
  ];
  for (const c of OWNED)
    for (const l of LANGS)
      for (const t of c.texts[l].map(seen)) {
        for (const scope of [`page:${HOME}`, `section:${c.owner}`]) {
          it(`${c.what} ${l} ${scope}: "${t}" accepts the edit of the existing section`, () =>
            accepts(c.doc, t, { scope }, c.right, l));
          it(`${c.what} ${l} ${scope}: "${t}" rejects a new section and unrelated edits`, () =>
            rejects(c.doc, t, { scope }, c.wrong, l));
        }
        it(`${c.what} ${l} section:${c.other}: "${t}" asks (another section is selected)`, () =>
          asks(c.doc, t, { scope: `section:${c.other}` }, [c.right, c.wrong[0]![1]], l));
        it(`${c.what} ${l} page:${CONT}: "${t}" asks (the page has no such section)`, () =>
          asks(
            c.doc,
            t,
            { scope: `page:${CONT}` },
            [[{ ...(c.wrong[0]![1][0] as object), pageId: CONT }]],
            l,
          ));
        it(`${c.what} ${l} allowedPaths: "${t}" stays inside the allowed fields`, async () => {
          const at = (path: string) => ({ scope: `section:${c.owner}`, allowedPaths: [path] });
          if (c.fieldAllowed === 'edit') {
            await accepts(c.doc, t, at(c.field), c.right, l);
            await rejects(c.doc, t, at(c.field), c.wrong, l);
          } else await asks(c.doc, t, at(c.field), [c.right, c.wrong[0]![1]], l);
          await asks(c.doc, t, at('props.subheading'), [c.right, c.wrong[0]![1]], l);
        });
      }

  describe('with the wording of what is added', () => {
    const WORDED: Record<Loc, string[]> = {
      ja: [
        '特長の部品の「保証あり」という項目を追加して',
        '特長の部品に「保証あり」という項目を追加して',
      ],
      en: [
        'Add a features section item named "Warranty"',
        'Add an item "Warranty" to the features section',
      ],
      ko: [
        '특징 섹션에 "보증 포함" 항목을 추가해 주세요',
        '특징 섹션에 "보증 포함"이라는 항목을 추가해 주세요',
      ],
    };
    const WORD: Record<Loc, string> = { ja: '保証あり', en: 'Warranty', ko: '보증 포함' };
    for (const l of LANGS)
      for (const t of WORDED[l].map(seen)) {
        const w = WORD[l];
        for (const scope of [`page:${HOME}`, `section:${FEAT}`])
          it(`${l} ${scope}: "${t}" needs that wording in the new item`, async () => {
            await accepts(fixture, t, { scope }, [withItems(fixture(), item(w))], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['an item with other wording', [withItems(fixture(), item('OTHER'))]],
                ['a new features section with the wording', [add('features', { heading: w })]],
                ['the heading rewritten to the wording', [update(FEAT, { heading: w })]],
              ],
              l,
            );
          });
        for (const scope of [`section:${HERO}`, `page:${CONT}`])
          it(`${l} ${scope}: "${t}" asks`, () =>
            asks(fixture, t, { scope }, [[add('features', { heading: w })]], l));
      }
  });

  describe('controls: the named section is what is created', () => {
    const CREATED: Record<Loc, string[]> = {
      ja: [
        'よくある質問の部品を追加して',
        'よくある質問を追加して',
        'よくある質問に答える部品を追加して',
        'よくある質問についての部品を追加して',
      ],
      en: ['Add a FAQ section', 'Add a FAQ', 'Add a section for FAQs', 'Add a section with FAQs'],
      ko: [
        '자주 묻는 질문 섹션을 추가해 주세요',
        '자주 묻는 질문을 추가해 주세요',
        '자주 묻는 질문에 답하는 섹션을 추가해 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of CREATED[l].map(seen))
        for (const scope of [`page:${HOME}`, `section:${HERO}`, `section:${FEAT}`])
          it(`${l} ${scope}: "${t}" adds one FAQ section`, async () => {
            await accepts(fixture, t, { scope }, [add('faq')], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['another type', [add('text')]],
                ['two sections', [add('faq'), add('text')]],
                ['an edit of an existing section', [update(HERO, { heading: 'NEW' })]],
              ],
              l,
            );
          });

    it('an owner and a new section in one sentence are not guessed', async () => {
      for (const [l, t] of [
        ['ja', '特長によくある質問の部品を追加して'],
        ['en', 'Add a FAQ section to the features section'],
        ['ko', '특징 섹션에 자주 묻는 질문 섹션을 추가해 주세요'],
      ] as const)
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`])
          await asks(fixture, seen(t), { scope }, [[add('faq')], [add('faq'), add('features')]], l);
    });
  });
});

describe('P1-C-001 B: wording added to a section, without saying which part', () => {
  const UNPLACED: Record<Loc, string[]> = {
    ja: [
      '特長に「保証あり」を追加して',
      '特長の部品に「保証あり」を追加して',
      '「保証あり」を特長に追加して',
      '特長の部品の「保証あり」を追加して',
      'この部品に「保証あり」を追加して',
    ],
    en: [
      'Add "Warranty" to the features section',
      'Add "Warranty" to the features',
      'Add "Warranty" in the features section',
      'Add the features section\'s "Warranty"',
      'Add "Warranty" to this section',
    ],
    ko: [
      '특징 섹션에 "보증 포함"을 추가해 주세요',
      '"보증 포함"을 특징 섹션에 추가해 주세요',
      '특징에 "보증 포함"을 추가해 주세요',
      '이 섹션에 "보증 포함"을 추가해 주세요',
    ],
  };
  const WORD: Record<Loc, string> = { ja: '保証あり', en: 'Warranty', ko: '보증 포함' };
  const SELECTIONS: Selection[] = [
    { scope: `page:${HOME}` },
    { scope: `section:${FEAT}` },
    { scope: `section:${HERO}` },
    { scope: `page:${CONT}` },
    { scope: `section:${FEAT}`, allowedPaths: ['props.heading'] },
  ];
  for (const l of LANGS)
    for (const t of UNPLACED[l].map(seen))
      for (const sel of SELECTIONS)
        it(`${l} ${sel.scope}${sel.allowedPaths ? ` ${sel.allowedPaths.join()}` : ''}: "${t}" asks where it goes`, () => {
          const w = WORD[l];
          const pageId = sel.scope === `page:${CONT}` ? CONT : HOME;
          return asks(
            fixture,
            t,
            sel,
            [
              [add('features', { heading: w, pageId })],
              [withItems(fixture(), item(w))],
              [update(FEAT, { heading: w })],
            ],
            l,
          );
        });

  it('the question gives an example that works', async () => {
    const EXAMPLE: Record<Loc, string> = {
      ja: '特長に「保証あり」という項目を追加して',
      en: 'Add an item "Warranty" to the features section',
      ko: '특징 섹션에 "보증 포함" 항목을 추가해 주세요',
    };
    for (const l of LANGS) {
      const r = await run(fixture(), UNPLACED[l][0]!, { scope: `section:${FEAT}` }, [], l, l);
      expect(r).toMatchObject({ got: 'needs_input', calls: 0 });
      expect(JSON.stringify(r.outcome)).toContain(JSON.stringify(EXAMPLE[l]).slice(1, -1));
      const w = WORD[l];
      for (const scope of [`page:${HOME}`, `section:${FEAT}`])
        await accepts(fixture, EXAMPLE[l], { scope }, [withItems(fixture(), item(w))], l);
    }
  });
});

describe('P1-C-006: the place of a section that is added', () => {
  type Place = 'top' | 'bottom';
  type Kind = 'features' | 'faq' | 'any';
  const TEXTS: Record<Place, Record<Kind, Record<Loc, string[]>>> = {
    top: {
      features: {
        ja: [
          '特長の部品を一番上に追加して',
          '特長の部品を先頭に追加して',
          '一番上に特長の部品を追加して',
          '特長の部品をページの一番上に追加して',
        ],
        en: [
          'Add another features section at the top',
          'Add a features section at the top',
          'Add a features section to the top of the page',
          'At the top, add a features section',
        ],
        ko: ['특징 섹션을 맨 위에 추가해 주세요', '맨 위에 특징 섹션을 추가해 주세요'],
      },
      faq: {
        ja: ['よくある質問の部品を一番上に追加して', '一番上に、よくある質問の部品を追加して'],
        en: ['Add a FAQ section at the top', 'Add a FAQ section at the very top of the page'],
        ko: [
          '자주 묻는 질문 섹션을 맨 위에 추가해 주세요',
          '맨 위에 자주 묻는 질문 섹션을 추가해 주세요',
        ],
      },
      any: {
        ja: ['部品を一番上に追加して'],
        en: ['Add a section at the top'],
        ko: ['섹션을 맨 위에 추가해 주세요'],
      },
    },
    bottom: {
      features: {
        ja: ['特長の部品を一番下に追加して', '特長の部品を末尾に追加して'],
        en: ['Add another features section at the bottom', 'Add a features section at the end'],
        ko: ['특징 섹션을 맨 아래에 추가해 주세요', '특징 섹션을 맨 끝에 추가해 주세요'],
      },
      faq: {
        ja: ['よくある質問の部品を一番下に追加して', 'よくある質問の部品を末尾に追加して'],
        en: ['Add a FAQ section at the bottom', 'Add a FAQ section at the end of the page'],
        ko: [
          '자주 묻는 질문 섹션을 맨 아래에 추가해 주세요',
          '자주 묻는 질문 섹션을 맨 뒤에 추가해 주세요',
        ],
      },
      any: {
        ja: ['部品を一番下に追加して'],
        en: ['Add a section at the bottom'],
        ko: ['섹션을 맨 아래에 추가해 주세요'],
      },
    },
  };
  const SCOPES: [name: string, scope: string, pageId: string][] = [
    ['page', `page:${HOME}`, HOME],
    ['features selected', `section:${FEAT}`, HOME],
    ['hero selected', `section:${HERO}`, HOME],
    ['page without that section', `page:${CONT}`, CONT],
  ];
  for (const place of ['top', 'bottom'] as const)
    for (const kind of ['features', 'faq', 'any'] as const)
      for (const l of LANGS)
        for (const t of TEXTS[place][kind][l].map(seen)) {
          const type: NewType = kind === 'any' ? 'faq' : kind;
          const at = place === 'top' ? { index: 0 } : {};
          const elsewhere = place === 'top' ? {} : { index: 0 };
          for (const [name, scope, pageId] of SCOPES) {
            const right = [add(type, { ...at, pageId })];
            const second = add('text', { ...at, pageId, id: 'sec_newother01' });
            const wrong: Output[] = [
              ['the new section at the other end', [add(type, { ...elsewhere, pageId })]],
              ['two new sections', [...right, second]],
              ...(kind === 'any' ? [] : ([['a section of another type', [second]]] as Output[])),
              ...(pageId === HOME
                ? ([
                    ['only a move', [move(FEAT, place === 'top' ? 0 : 2)]],
                    [
                      'only a move of another section',
                      [move(place === 'top' ? TEXT : HERO, place === 'top' ? 0 : 2)],
                    ],
                    ['the new section in the middle', [add(type, { index: 1 })]],
                    ['the new section and a move', [...right, move(FEAT, place === 'top' ? 3 : 0)]],
                    ['a rewritten existing section', [update(FEAT, { heading: 'NEW' })]],
                  ] as Output[])
                : ([
                    ['a rewritten existing section', [update(FORM, { heading: 'NEW' }, CONT)]],
                  ] as Output[])),
            ];
            it(`${place} ${kind} ${l} ${name}: "${t}" accepts the new section at that place`, () =>
              accepts(fixture, t, { scope }, right, l));
            it(`${place} ${kind} ${l} ${name}: "${t}" rejects a move, another place, type or number`, () =>
              rejects(fixture, t, { scope }, wrong, l));
          }
          it(`${place} ${kind} ${l} allowedPaths: "${t}" asks (a section cannot be added)`, () =>
            asks(
              fixture,
              t,
              { scope: `section:${FEAT}`, allowedPaths: ['props.heading'] },
              [[add(type, at)], [move(FEAT, 0)]],
              l,
            ));
        }

  // The report's sample has the item id "itm_1". The site schema refuses that format in any request, so this uses the form
  // that the model is told to use for new ids
  it("the auditor's exact outputs", async () => {
    const wrong = [
      { op: 'move_section', pageId: 'pg_home000001', sectionId: 'sec_feat000001', toIndex: 0 },
    ];
    const right = [
      {
        op: 'add_section',
        pageId: 'pg_home000001',
        index: 0,
        section: {
          id: 'new:feat2',
          type: 'features',
          props: {
            heading: '新しい特長',
            items: [{ id: 'new:feat2a', title: '省電力', body: '消費電力を抑えます' }],
          },
        },
      },
    ];
    for (const t of [
      '特長の部品を一番上に追加して',
      'Add another features section at the top',
      'Add a features section at the top',
      '특징 섹션을 맨 위에 추가해 주세요',
    ])
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        expect((await run(fixture(), t, { scope }, wrong, 'ja')).got, t).toBe('ai_out_of_scope');
        expect((await run(fixture(), t, { scope }, right, 'ja')).got, t).toBe('applied');
      }
  });

  it('controls: a request to move an existing section still moves it and adds nothing', async () => {
    for (const [l, t] of [
      ['ja', '特長の部品を一番上に移動して'],
      ['en', 'Move the features section to the top'],
      ['ko', '특징 섹션을 맨 위로 옮겨 주세요'],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        await accepts(fixture, seen(t), { scope }, [move(FEAT, 0)], l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['a new section instead', [add('features', { index: 0 })]],
            ['the move and a new section', [move(FEAT, 0), add('features', { index: 0 })]],
            ['a move to another place', [move(FEAT, 2)]],
          ],
          l,
        );
      }
  });

  it('a place for an added item, or two places at once, is not guessed', async () => {
    for (const [l, t] of [
      ['ja', '特長の一番上に項目を追加して'],
      ['en', 'Add an item at the top of the features section'],
      ['ko', '특징 섹션 맨 위에 항목을 추가해 주세요'],
      ['ja', '特長の部品を一番上と一番下に追加して'],
      ['en', 'Add a features section at the top and at the bottom'],
    ] as const)
      await asks(
        fixture,
        seen(t),
        { scope: `page:${HOME}` },
        [[withItems(fixture(), item())], [add('features', { index: 0 })], [move(FEAT, 0)]],
        l,
      );
  });
});

describe('P1-C-006: a place that is counted from the top', () => {
  // The home page has three sections (main visual, features, text), the contact page has one
  const SECOND: Record<'features' | 'faq' | 'any', Record<Loc, string[]>> = {
    features: {
      ja: ['特長の部品を2番目に追加して', '上から2番目に特長の部品を追加して'],
      en: ['Add another features section as the second section'],
      ko: ['특징 섹션을 두 번째에 추가해 주세요'],
    },
    faq: {
      ja: [
        'よくある質問の部品を2番目に追加して',
        'よくある質問の部品を2つ目に追加して',
        '二番目に、よくある質問の部品を追加して',
        'よくある質問の部品を2番目のセクションとして追加して',
        '2番目の位置によくある質問の部品を追加して',
      ],
      en: [
        'Add a FAQ section as the second section',
        'Add a FAQ section in second place',
        'Add a FAQ section at position 2',
        'As the 2nd section, add a FAQ section',
      ],
      ko: [
        '자주 묻는 질문 섹션을 두 번째로 추가해 주세요',
        '자주 묻는 질문 섹션을 두 번째 섹션으로 추가해 주세요',
        '2번째 위치에 자주 묻는 질문 섹션을 추가해 주세요',
      ],
    },
    any: {
      ja: ['部品を2番目に追加して'],
      en: ['Add a section in the second position'],
      ko: ['섹션을 두 번째에 추가해 주세요'],
    },
  };
  for (const kind of ['features', 'faq', 'any'] as const)
    for (const l of LANGS)
      for (const t of SECOND[kind][l].map(seen)) {
        const type: NewType = kind === 'any' ? 'faq' : kind;
        const second = add('text', { index: 1, id: 'sec_newother01' });
        const right = [add(type, { index: 1 })];
        for (const [name, scope] of [
          ['page', `page:${HOME}`],
          ['features selected', `section:${FEAT}`],
          ['hero selected', `section:${HERO}`],
        ] as const) {
          it(`${kind} ${l} ${name}: "${t}" accepts the new section at that place`, () =>
            accepts(fixture, t, { scope }, right, l));
          it(`${kind} ${l} ${name}: "${t}" rejects another place, a move, another type or number`, () =>
            rejects(
              fixture,
              t,
              { scope },
              [
                ['at the top', [add(type, { index: 0 })]],
                ['one place too far', [add(type, { index: 2 })]],
                ['at the end', [add(type)]],
                ['only a move to that place', [move(TEXT, 1)]],
                ['the new section and a move', [...right, move(TEXT, 0)]],
                ['two new sections', [...right, second]],
                ['a rewritten existing section', [update(FEAT, { heading: 'NEW' })]],
                ...(kind === 'any' ? [] : ([['a section of another type', [second]]] as Output[])),
              ],
              l,
            ));
        }
        it(`${kind} ${l} page without that section: "${t}" is after its only section`, async () => {
          const sel = { scope: `page:${CONT}` };
          await accepts(fixture, t, sel, [add(type, { pageId: CONT, index: 1 })], l);
          await rejects(
            fixture,
            t,
            sel,
            [['at the top', [add(type, { pageId: CONT, index: 0 })]]],
            l,
          );
        });
        it(`${kind} ${l} allowedPaths: "${t}" asks (a section cannot be added)`, () =>
          asks(
            fixture,
            t,
            { scope: `section:${FEAT}`, allowedPaths: ['props.heading'] },
            [right, [move(TEXT, 1)]],
            l,
          ));
      }

  it('the first, the third and the fourth place', async () => {
    for (const [l, t, index, wrong] of [
      ['ja', 'よくある質問の部品を1番目に追加して', 0, 1],
      ['en', 'Add a FAQ section in first place', 0, 1],
      ['ko', '자주 묻는 질문 섹션을 첫 번째로 추가해 주세요', 0, 1],
      ['ja', 'よくある質問の部品を3番目に追加して', 2, 1],
      ['en', 'Add a FAQ section as the third section', 2, 3],
      ['ko', '자주 묻는 질문 섹션을 세 번째에 추가해 주세요', 2, 1],
      ['ja', 'よくある質問の部品を4番目に追加して', 3, 2],
      ['en', 'Add a FAQ section as the fourth section', 3, 2],
      ['ko', '자주 묻는 질문 섹션을 네 번째로 추가해 주세요', 3, 2],
    ] as const) {
      const sel = { scope: `page:${HOME}` };
      await accepts(fixture, seen(t), sel, [add('faq', { index })], l);
      await rejects(fixture, t, sel, [['next to it', [add('faq', { index: wrong })]]], l);
    }
  });

  it('a place that the page does not have, or that is counted from the bottom, is asked about', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を9番目に追加して'],
      ['en', 'Add a FAQ section in the ninth position'],
      ['ko', '자주 묻는 질문 섹션을 아홉 번째에 추가해 주세요'],
      ['ja', 'よくある質問の部品を下から2番目に追加して'],
      ['en', 'Add a FAQ section second from the bottom'],
      ['ko', '자주 묻는 질문 섹션을 아래에서 두 번째에 추가해 주세요'],
      ['ja', 'よくある質問の部品を2番目と3番目に追加して'],
      ['en', 'Add a FAQ section at the top and in third place'],
      ['en', 'Add a FAQ section in second or third place'],
      ['ko', '자주 묻는 질문 섹션을 두 번째와 세 번째에 추가해 주세요'],
    ] as const) {
      const r = resolve(seen(t), `page:${HOME}`, l);
      expect('question' in r && r.reason, t).toBe('place_unclear');
      await asks(
        fixture,
        t,
        { scope: `page:${HOME}` },
        [[add('faq')], [add('faq', { index: 1 })], [add('faq', { index: 0 })]],
        l,
      );
    }
  });

  it('a counted place for an item or a button cannot be kept, so it is asked about', async () => {
    for (const [l, t, scope] of [
      ['ja', '項目を2番目に追加して', FEAT],
      ['ja', '3つ目に項目を追加して', FEAT],
      ['ja', '項目を最初の項目として追加して', FEAT],
      ['en', 'Add an item as the second item', FEAT],
      ['en', 'Add "Warranty" as the first item', FEAT],
      ['en', 'Add an item in the second position', FEAT],
      ['ko', '항목을 두 번째에 추가해 주세요', FEAT],
      ['ko', '항목을 첫 번째 항목으로 추가해 주세요', FEAT],
      ['en', 'Add a button in first place', HERO],
    ] as const) {
      const r = resolve(seen(t), `section:${scope}`, l);
      expect('question' in r && r.reason, t).toBe('place_unsupported');
      await asks(
        fixture,
        t,
        { scope: `section:${scope}` },
        [
          [withItems(fixture(), item())],
          [withItems(fixture(), item('A'), item('B', 2), item('C', 3))],
          [update(HERO, { secondaryCta: cta('NEW') })],
        ],
        l,
      );
    }
  });

  it('the last item is added behind the others', async () => {
    const first = () => {
      const d = fixture();
      return update(FEAT, { items: [item('保証'), ...(props(d, FEAT).items as unknown[])] });
    };
    for (const [l, t] of [
      ['ja', '「保証」を最後の項目として追加して'],
      ['en', 'Add "保証" as the last item'],
      ['ko', '"保証"을 마지막 항목으로 추가해 주세요'],
    ] as const) {
      const sel = { scope: `section:${FEAT}` };
      await accepts(fixture, seen(t), sel, [withItems(fixture(), item('保証'))], l);
      await rejects(
        fixture,
        t,
        sel,
        [
          ['before the others', [first()]],
          ['other wording', [withItems(fixture(), item('NEW'))]],
        ],
        l,
      );
    }
  });

  it('a counted noun is the next one of its kind, not a number of them', async () => {
    for (const [l, t] of [
      ['ja', '3つ目の項目を追加して'],
      ['en', 'Add a third item'],
      ['ko', '세 번째 항목을 추가해 주세요'],
    ] as const) {
      const sel = { scope: `section:${FEAT}` };
      const three = [item('A'), item('B', 2), item('C', 3)];
      await accepts(fixture, seen(t), sel, [withItems(fixture(), item())], l);
      await rejects(fixture, t, sel, [['three items', [withItems(fixture(), ...three)]]], l);
    }
    for (const [l, t] of [
      ['ja', '2つ目のボタンを追加して'],
      ['en', 'Add a second button'],
      ['ko', '두 번째 버튼을 추가해 주세요'],
    ] as const) {
      const sel = { scope: `section:${HERO}` };
      await accepts(fixture, seen(t), sel, [update(HERO, { secondaryCta: cta('NEW') })], l);
      await rejects(
        fixture,
        t,
        sel,
        [['the first button changed', [update(HERO, { primaryCta: cta('NEW') })]]],
        l,
      );
    }
    // Controls: a number of sections
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を2つ追加して'],
      ['en', 'Add two FAQ sections'],
    ] as const) {
      const sel = { scope: `page:${HOME}` };
      const two = [add('faq'), add('faq', { id: 'sec_newfaq0002' })];
      await accepts(fixture, seen(t), sel, two, l);
      await rejects(fixture, t, sel, [['one section', [add('faq', { index: 1 })]]], l);
    }
  });

  it('an existing section is moved to a counted place', async () => {
    for (const [l, t, there] of [
      ['ja', '特長の部品を3番目に移動して', '特長の部品を2番目に移動して'],
      ['ja', '特長の部品を3番目の位置に移動して', '特長の部品を2番目の位置に移動して'],
      ['en', 'Move the features section to third place', 'Move the features section to position 2'],
      ['ko', '특징 섹션을 세 번째로 옮겨 주세요', '특징 섹션을 두 번째로 옮겨 주세요'],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        await accepts(fixture, seen(t), { scope }, [move(FEAT, 2)], l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['to the top', [move(FEAT, 0)]],
            ['another section', [move(HERO, 2)]],
            ['a new section', [add('features', { index: 2 })]],
          ],
          l,
        );
        // It is there already
        const r = resolve(seen(there), scope, l);
        expect('question' in r && r.reason, there).toBe('already_in_state');
        await asks(fixture, there, { scope }, [[move(FEAT, 0)], [move(FEAT, 1)]], l);
      }
  });

  it('numbers that count the steps of the request are no places', async () => {
    for (const [l, t] of [
      ['ja', '1つ目に見出しを「光」に変えて、2つ目によくある質問の部品を追加して'],
      ['ja', '1つ目に見出しを「光」に変えて。2つ目によくある質問の部品を追加して。'],
      ['en', 'First, change the heading to "光". Second, add a FAQ section'],
      ['ko', '첫 번째로 제목을 "光"으로 바꾸고, 두 번째로 자주 묻는 질문 섹션을 추가해 주세요'],
    ] as const) {
      const sel = { scope: `page:${HOME}` };
      const change = update(HERO, { heading: '光' });
      for (const o of [{}, { index: 0 }, { index: 1 }])
        await accepts(fixture, seen(t), sel, [change, add('faq', o)], l);
      await rejects(fixture, t, sel, [['only the heading', [change]]], l);
    }
  });
});

describe('Membership rules on one path hold together', () => {
  const PATH = `pages[${HOME}].sections[]`;
  const RULES: Record<Membership['mode'], Membership> = {
    add: { path: PATH, mode: 'add', create: { count: { min: 1, max: 1 } } },
    remove: { path: PATH, mode: 'remove', ids: [FEAT], mustRemove: [FEAT] },
    reorder: { path: PATH, mode: 'reorder', ids: [FEAT] },
  };
  const MODES = Object.keys(RULES) as Membership['mode'][];
  const OUTPUTS: Output[] = [
    ['no change', []],
    ['an unrelated permitted edit', [update(HERO, { heading: 'NEW' })]],
    ['add one', [add('faq')]],
    ['add two', [add('faq'), add('text')]],
    ['remove the named one', [{ op: 'remove_section', pageId: HOME, sectionId: FEAT }]],
    ['remove another', [{ op: 'remove_section', pageId: HOME, sectionId: TEXT }]],
    ['move the named one', [move(FEAT, 0)]],
    ['reverse the others', [move(TEXT, 0)]],
    ['add and move', [add('faq'), move(FEAT, 0)]],
    ['add and remove', [add('faq'), { op: 'remove_section', pageId: HOME, sectionId: FEAT }]],
  ];
  const contractWith = (membership: Membership[]): EditContract => {
    const doc = fixture();
    const r = resolveEditContract(editIntent('Add a section'), {
      userScope: [`page:${HOME}`],
      allowedPaths: null,
      focus: [`page:${HOME}`],
      doc,
      responseLocale: 'en',
      contentLocale: 'ja',
    });
    if ('question' in r) throw new Error(r.reason);
    return {
      ...r.contract,
      permit: [`pages[${HOME}].sections[${HERO}].props.heading`],
      positions: [],
      membership,
    };
  };
  const broken = (rules: Membership[], ops: unknown[]) => {
    const before = fixture();
    const after = ops.length ? applyOps(before, ops as EditOp[]).document : before;
    return contractViolations(contractWith(rules), before, after).length > 0;
  };

  for (const a of MODES)
    for (const b of MODES)
      it(`${a} + ${b}: an output breaks the pair exactly when it breaks one of the two`, () => {
        for (const [name, ops] of OUTPUTS)
          expect(broken([RULES[a], RULES[b]], ops), `${a} + ${b} <- ${name}`).toBe(
            broken([RULES[a]], ops) || broken([RULES[b]], ops),
          );
      });

  it('merging clauses: one rule per path, and different modes on one path ask', () => {
    for (const a of MODES)
      for (const b of MODES) {
        const r = mergeContracts([contractWith([RULES[a]]), contractWith([RULES[b]])], 'en');
        if (a === b) {
          if ('question' in r) continue;
          expect(
            r.contract.membership.filter((m) => m.path === PATH),
            `${a} + ${b}`,
          ).toHaveLength(1);
        } else expect('question' in r && r.reason, `${a} + ${b}`).toBe('membership_conflict');
      }
  });

  it('an add duty is checked although the list changed in another way', () => {
    for (const rules of [
      [RULES.reorder, RULES.add],
      [RULES.add, RULES.reorder],
    ])
      expect(broken(rules, [move(FEAT, 0)])).toBe(true);
  });

  it('a place for the new section fails when nothing was added', () => {
    const before = fixture();
    const c: EditContract = {
      ...contractWith([]),
      positions: [{ page: HOME, ids: null, ref: null, relation: 'first', device: null }],
    };
    const after = applyOps(before, [update(HERO, { heading: 'NEW' })] as EditOp[]).document;
    expect(contractViolations(c, before, after).map((i) => i.kind)).toContain('position');
  });
});

describe('Feedback 2: change something and add a section, with a page selected', () => {
  const TEXTS: Record<Loc, [text: string, heading: string][]> = {
    ja: [
      ['見出しを「新しい光」に変えて、よくある質問の部品を追加して', '新しい光'],
      ['見出しを「新しい光」に変えて、よくある質問の部品を一番下に追加して', '新しい光'],
    ],
    en: [
      ['Change the heading to "New Light" and add a FAQ section', 'New Light'],
      ['Add a FAQ section and change the heading to "New Light"', 'New Light'],
    ],
    ko: [
      ['제목을 "새로운 빛"으로 바꾸고, 자주 묻는 질문 섹션을 추가해 주세요', '새로운 빛'],
      ['제목을 "새로운 빛"으로 바꿔 주세요. 자주 묻는 질문 섹션을 추가해 주세요', '새로운 빛'],
    ],
  };
  for (const l of LANGS)
    for (const [t, heading] of TEXTS[l]) {
      seen(t);
      const change = update(HERO, { heading });
      it(`${l}: "${t}" accepts both changes`, () =>
        accepts(fixture, t, { scope: `page:${HOME}` }, [change, add('faq')], l));
      it(`${l}: "${t}" rejects half of it, other wording and another type`, () =>
        rejects(
          fixture,
          t,
          { scope: `page:${HOME}` },
          [
            ['only the heading', [change]],
            ['only the new section', [add('faq')]],
            ['other wording', [update(HERO, { heading: 'OTHER' }), add('faq')]],
            ['another type', [change, add('text')]],
            ['the heading of another section', [update(TEXT, { heading }), add('faq')]],
          ],
          l,
        ));
    }

  it('control: a section named in the change still has to be the one that changes', async () => {
    const t = seen('Change the features heading to "New Light" and add a FAQ section');
    await accepts(
      fixture,
      t,
      { scope: `page:${HOME}` },
      [update(FEAT, { heading: 'New Light' }), add('faq')],
      'en',
    );
    await rejects(
      fixture,
      t,
      { scope: `page:${HOME}` },
      [['the hero heading', [update(HERO, { heading: 'New Light' }), add('faq')]]],
      'en',
    );
  });
});

describe('Feedback 3: an added button with a label and a destination', () => {
  const BOTH: Record<Loc, string[]> = {
    ja: [
      '「製品を見る」という製品ページにリンクするボタンを追加して',
      '製品ページにリンクする「製品を見る」というボタンを追加して',
      '製品ページへの「製品を見る」というボタンを追加して',
    ],
    en: [
      'Add a button "See Products" linking to the product page',
      'Add a button labeled "See Products" that links to the product page',
      'Add a "See Products" button linking to the product page',
    ],
    ko: [
      '"제품 보기"라는 제품 페이지로 연결되는 버튼을 추가해 주세요',
      '제품 페이지로 연결되는 "제품 보기"라는 버튼을 추가해 주세요',
    ],
  };
  const LABEL: Record<Loc, string> = { ja: '製品を見る', en: 'See Products', ko: '제품 보기' };
  const button = (label: string, pageId: string) => [
    update(HERO, { secondaryCta: cta(label, pageId) }),
  ];
  for (const l of LANGS)
    for (const t of BOTH[l].map(seen))
      for (const scope of [`page:${HOME}`, `section:${HERO}`]) {
        const w = LABEL[l];
        it(`${l} ${scope}: "${t}" accepts that label and destination`, () =>
          accepts(fixture, t, { scope }, button(w, PROD), l));
        it(`${l} ${scope}: "${t}" rejects another label or destination`, () =>
          rejects(
            fixture,
            t,
            { scope },
            [
              ['another label', button('OTHER', PROD)],
              ['another destination', button(w, CONT)],
              ['both wrong', button('OTHER', CONT)],
            ],
            l,
          ));
      }

  const UNKNOWN: Record<Loc, string[]> = {
    ja: [
      '「採用情報」という採用ページにリンクするボタンを追加して',
      '採用ページにリンクするボタンを追加して',
      '採用ページへのボタンを追加して',
    ],
    en: [
      'Add a button "Careers" linking to the careers page',
      'Add a button linking to the careers page',
    ],
    ko: [
      '"채용"이라는 채용 페이지로 연결되는 버튼을 추가해 주세요',
      '채용 페이지로 연결되는 버튼을 추가해 주세요',
    ],
  };
  for (const l of LANGS)
    for (const t of UNKNOWN[l].map(seen))
      for (const scope of [`page:${HOME}`, `section:${HERO}`])
        it(`${l} ${scope}: "${t}" asks (there is no such page)`, () =>
          asks(fixture, t, { scope }, [button('Careers', PROD), button('採用情報', CONT)], l));

  it('controls: only a label, or only a destination, is still checked alone', async () => {
    const scope = `section:${HERO}`;
    for (const [l, t, right, wrong] of [
      ['en', 'Add a button "See Products"', button('See Products', CONT), button('OTHER', CONT)],
      ['en', 'Add a button linking to the product page', button('ANY', PROD), button('ANY', CONT)],
      [
        'ja',
        '「製品を見る」というボタンを追加して',
        button('製品を見る', CONT),
        button('違う', CONT),
      ],
      ['ja', '製品ページへのボタンを追加して', button('見る', PROD), button('見る', CONT)],
    ] as const) {
      await accepts(fixture, seen(t), { scope }, right, l);
      await rejects(fixture, t, { scope }, [['the other value', wrong]], l);
    }
  });
});

describe('Round 13, other wordings of the same requests', () => {
  const ANYWHERE = [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`];
  const OWNER = [`page:${HOME}`, `section:${FEAT}`];

  describe('an item for the existing features section', () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        '特長に項目を入れて',
        '特長に項目を1つ入れて',
        '特長に新しい項目を加えて',
        '追加したいのは特長の項目です',
        '特長の部品の項目として1つ追加して',
      ],
      en: [
        'Add a features card',
        'Put an item in the features section',
        'Include another item in the features section',
        "I'd like to add an item to the features section",
        'I would like to add another item to the features',
        'The features section needs an item added',
      ],
      ko: ['특징 섹션에 항목을 넣어 주세요', '특징 섹션에 새 항목을 추가하고 싶어요'],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l].map(seen))
        it(`${l}: "${t}"`, async () => {
          for (const scope of OWNER) {
            await accepts(fixture, t, { scope }, [withItems(fixture(), item())], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['a new features section', [add('features')]],
                ['a rewritten heading', [update(FEAT, { heading: 'NEW' })]],
              ],
              l,
            );
          }
          await asks(fixture, t, { scope: `section:${HERO}` }, [[add('features')]], l);
        });
  });

  describe('a section that is created, wanted or named after the verb', () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        'よくある質問の部品を作って',
        'よくある質問の部品を設置してください',
        'よくある質問の部品がほしいです',
        'よくある質問の部品が必要です',
        '追加してほしいのは、よくある質問の部品です',
        '追加：よくある質問の部品',
        '部品を追加：よくある質問',
        '特長の部品に加えて、よくある質問の部品も追加して',
      ],
      en: [
        'Create a FAQ section',
        'Include a new FAQ section',
        'We need a FAQ section',
        'Could we have a FAQ section?',
        'There should be a FAQ section on the page',
        "I'd like a FAQ section",
        'I would like to add a FAQ section',
        'What I want to add is a FAQ section',
        'In addition to the features section, add a FAQ section',
      ],
      ko: [
        '자주 묻는 질문 섹션을 만들어 주세요',
        '자주 묻는 질문 섹션이 필요해요',
        '추가하고 싶은 것은 자주 묻는 질문 섹션입니다',
        '특징 섹션에 더해 자주 묻는 질문 섹션도 추가해 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l].map(seen))
        it(`${l}: "${t}"`, async () => {
          for (const scope of ANYWHERE) {
            await accepts(fixture, t, { scope }, [add('faq')], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['another type', [add('features')]],
                ['an edit of an existing section', [withItems(fixture(), item())]],
                ['a move', [move(FEAT, 0)]],
              ],
              l,
            );
          }
        });
  });

  describe('a new section put at a place, and an existing one moved there', () => {
    const NEW: Record<Loc, string[]> = {
      ja: [
        '特長の部品を一番上に入れて',
        '特長の部品をもう1つ一番上に置いて',
        '新しい特長の部品を一番上に置いて',
        '一番上に特長の部品を作って',
      ],
      en: [
        'Put a features section at the top',
        'Create a features section at the top',
        'Put another features section at the top of the page',
        'We need another features section at the top',
      ],
      ko: ['특징 섹션을 맨 위에 넣어 주세요', '새 특징 섹션을 맨 위에 놓아 주세요'],
    };
    for (const l of LANGS)
      for (const t of NEW[l].map(seen))
        it(`${l}: "${t}" adds one`, async () => {
          for (const scope of ANYWHERE) {
            await accepts(fixture, t, { scope }, [add('features', { index: 0 })], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['only a move', [move(FEAT, 0)]],
                ['the new section at the other end', [add('features')]],
              ],
              l,
            );
          }
        });
    const EXISTING: Record<Loc, string[]> = {
      ja: ['特長の部品を一番上に置いて', '先ほど追加した特長の部品を一番上に移動して'],
      en: [
        'Put the features section at the top',
        'Move the features section I just added to the top',
        'Move the newly added features section to the top',
      ],
      ko: ['특징 섹션을 맨 위에 놓아 주세요', '방금 추가한 특징 섹션을 맨 위로 옮겨 주세요'],
    };
    for (const l of LANGS)
      for (const t of EXISTING[l].map(seen))
        it(`${l}: "${t}" moves the existing one`, async () => {
          for (const scope of OWNER) {
            await accepts(fixture, t, { scope }, [move(FEAT, 0)], l);
            await rejects(
              fixture,
              t,
              { scope },
              [
                ['a new section', [add('features', { index: 0 })]],
                ['the move and a new section', [move(FEAT, 0), add('text')]],
              ],
              l,
            );
          }
        });
  });

  it('wording put or written into a section, without saying which part, asks', async () => {
    for (const [l, t] of [
      ['ja', '特長に「保証あり」を入れて'],
      ['ja', '特長に「保証あり」と書いて'],
      ['ja', '特長に「保証あり」を載せて'],
      ['ja', 'この部品に「保証あり」を入れてください'],
      ['en', 'Put "Warranty" in the features section'],
      ['en', 'Please write "Warranty" in the features section'],
      ['en', 'Mention "Warranty" in this section'],
      ['ko', '특징 섹션에 "보증 포함"을 넣어 주세요'],
      ['ko', '특징 섹션에 "보증 포함"이라고 적어 주세요'],
    ] as const)
      for (const scope of OWNER)
        await asks(
          fixture,
          seen(t),
          { scope },
          [[add('features', { heading: '保証あり' })], [withItems(fixture(), item('保証あり'))]],
          l,
        );
  });

  it('a kind of element that the features section does not have, or an unknown name, asks', async () => {
    for (const [l, t] of [
      ['en', 'Add a FAQ question'],
      ['en', 'Add three features'],
      ['ja', '特長カードを追加して'],
      ['ja', '特長を3つ追加して'],
      ['ja', '特長に追加して'],
      ['ko', '특징 카드를 추가해 주세요'],
    ] as const)
      for (const scope of OWNER)
        await asks(fixture, seen(t), { scope }, [[add('features')], [add('faq')]], l);
  });

  it('a page that does not exist is not replaced by the current page', async () => {
    for (const [l, t] of [
      ['ja', '事例のページに特長を追加して'],
      ['en', 'Add a features section to the cases page'],
      ['ko', '사례 페이지에 특징 섹션을 추가해 주세요'],
    ] as const)
      await asks(fixture, seen(t), { scope: `page:${HOME}` }, [[add('features')]], l);
  });

  it('an item and a section in one list are both needed', async () => {
    const t = seen('Add an item to the features section and a FAQ section');
    const both = [withItems(fixture(), item()), add('faq')];
    await accepts(fixture, t, { scope: `page:${HOME}` }, both, 'en');
    await rejects(
      fixture,
      t,
      { scope: `page:${HOME}` },
      [
        ['only the item', both.slice(0, 1)],
        ['only the section', both.slice(1)],
      ],
      'en',
    );
  });

  // The same words as above in a request that changes something. A new section is never required, so the right edit isn't refused
  describe('controls: the words of an addition in a request that adds nothing', () => {
    const TEXTS: [text: string, scope: string][] = [
      ['もっと明るいメインビジュアルがほしい', HERO],
      ['短い特長の部品がほしい', FEAT],
      ['メインビジュアルが必要以上に大きいので小さくして', HERO],
      ['特長に「軽さ」と書いてあるところを「軽量」に変えて', FEAT],
      ['特長に「軽さ」と書いてありますが、見出しを短くして', FEAT],
      ['特長に「軽さ」と表示されている項目を削除して', FEAT],
      ['昨日、特長の部品を作ったので、見出しを短くして', FEAT],
      ['新しく追加した特長の部品の見出しを短くして', FEAT],
      ['さっき追加した特長の項目を消して', FEAT],
      ['この前追加した部品を消して', FEAT],
      ['We need a better hero section', HERO],
      ['We want a hero section that stands out', HERO],
      ['I want a simpler features section', FEAT],
      ['Remove the items that mention "Light" in the features section', FEAT],
      ['Change the heading to include "Warranty"', FEAT],
      ['Remove the section we added', FEAT],
      ['Shorten the heading of the features section that was just added', FEAT],
      ["Don't create a FAQ section", FEAT],
      ['더 밝은 메인 비주얼이 필요해요', HERO],
      ['특징 섹션에 "경량"이라고 적혀 있는 항목을 지워 주세요', FEAT],
      ['어제 추가한 섹션을 삭제해 주세요', FEAT],
    ];
    for (const [t, id] of TEXTS)
      it(`"${t}"`, () => {
        for (const scope of [`page:${HOME}`, `section:${id}`]) {
          const r = resolve(seen(t), scope);
          if ('question' in r) continue;
          expect(
            r.contract.membership.filter((m) => m.mode === 'add'),
            scope,
          ).toEqual([]);
          expect(
            r.contract.presence.filter((x) => x.mode === 'add'),
            scope,
          ).toEqual([]);
        }
      });

    it('wording put into a heading is the new heading', async () => {
      for (const [l, t] of [
        ['ja', '特長の見出しに「保証」を入れて'],
        ['ja', '特長の部品の見出しに「保証」と書いて'],
        ['en', 'Put "Warranty" in the features section heading'],
        ['en', 'Write "Warranty" in the heading of the features section'],
      ] as const) {
        const heading = l === 'ja' ? '保証' : 'Warranty';
        await accepts(fixture, seen(t), { scope: `page:${HOME}` }, [update(FEAT, { heading })], l);
        await rejects(
          fixture,
          t,
          { scope: `page:${HOME}` },
          [['a new section', [add('features', { heading })]]],
          l,
        );
      }
    });

    it('a section that was added before is removed, not added again', async () => {
      for (const [l, t] of [
        ['ja', '追加した部品を消して'],
        ['en', 'Remove the section we added'],
        ['ko', '어제 추가한 섹션을 삭제해 주세요'],
      ] as const) {
        const remove = { op: 'remove_section', pageId: HOME, sectionId: FEAT };
        await accepts(fixture, seen(t), { scope: `section:${FEAT}` }, [remove], l);
        await rejects(
          fixture,
          t,
          { scope: `section:${FEAT}` },
          [['the removal and a new section', [remove, add('text')]]],
          l,
        );
        await asks(fixture, t, { scope: `page:${HOME}` }, [[remove]], l);
      }
    });
  });
});

describe('Round 13, other places for what is added', () => {
  it('below, above or after an existing section', async () => {
    // Sections of the page: hero, features, text
    for (const [l, t, scopes, index] of [
      ['ja', '特長の部品の下によくある質問の部品を追加して', 'any', 2],
      ['ja', 'よくある質問の部品を特長の上に追加して', 'any', 1],
      ['ja', '「特長」の下によくある質問の部品を追加して', 'any', 2],
      ['ja', 'この部品の下によくある質問の部品を追加して', 'features', 2],
      ['en', 'Add a FAQ section after the features section', 'any', 2],
      ['en', 'Insert a FAQ section above the features section', 'any', 1],
      ['en', 'Add a FAQ section below this one', 'features', 2],
      ['ko', '특징 섹션 아래에 자주 묻는 질문 섹션을 추가해 주세요', 'any', 2],
      ['ko', '이 섹션 아래에 자주 묻는 질문 섹션을 추가해 주세요', 'features', 2],
    ] as const)
      for (const scope of scopes === 'any'
        ? [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`]
        : [`section:${FEAT}`]) {
        await accepts(fixture, seen(t), { scope }, [add('faq', { index })], l);
        await rejects(
          fixture,
          t,
          { scope },
          [0, 1, 2, 3]
            .filter((i) => i !== index)
            .map((i) => [`position ${i}`, [add('faq', { index: i })]] as Output),
          l,
        );
        await rejects(fixture, t, { scope }, [['only a move', [move(FEAT, 0)]]], l);
      }
  });

  it('"this section" needs a selected section', async () => {
    for (const [l, t] of [
      ['ja', 'この部品の下によくある質問の部品を追加して'],
      ['en', 'Add a FAQ section below this one'],
      ['ko', '이 섹션 아래에 자주 묻는 질문 섹션을 추가해 주세요'],
    ] as const)
      await asks(fixture, t, { scope: `page:${HOME}` }, [[add('faq')]], l);
  });

  it('an item at the end of its list is appended', async () => {
    const first = () => {
      const d = fixture();
      return update(FEAT, { items: [item(), ...(props(d, FEAT).items as unknown[])] });
    };
    for (const [l, t] of [
      ['ja', '特長の一番下に項目を追加して'],
      ['ja', '特長の最後に項目を追加して'],
      ['en', 'Add an item to the end of the features section'],
      ['en', 'Add an item at the bottom of the features list'],
      ['ko', '특징 섹션 맨 아래에 항목을 추가해 주세요'],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        await accepts(fixture, seen(t), { scope }, [withItems(fixture(), item())], l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['the item at the start', [first()]],
            ['a new section', [add('features')]],
          ],
          l,
        );
      }
  });

  it('"first" and "finally" at the start of a request are the order of the work, not a place', async () => {
    for (const [l, t] of [
      ['ja', 'まず最初に、よくある質問の部品を追加して'],
      ['en', 'First, add a FAQ section'],
      ['en', 'Finally, add a FAQ section'],
    ] as const)
      for (const index of [0, 1, 3])
        await accepts(fixture, seen(t), { scope: `page:${HOME}` }, [add('faq', { index })], l);
  });

  it('a place that is not one place, or that cannot be kept, asks', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を真ん中あたりに追加して'],
      ['ja', '最初に、よくある質問の部品を追加して'],
      ['ja', '「軽さ」の下に項目を追加して'],
      ['ja', 'メインビジュアルの一番下にボタンを追加して'],
      ['en', 'Add a FAQ section in the middle of the page'],
      ['en', 'Add a FAQ section near the top'],
      ['en', 'Add an item after "Light"'],
      ['en', 'Add a button at the top right'],
      ['en', 'Add a cases page at the top of the menu'],
      ['ko', '아래에 자주 묻는 질문 섹션을 추가해 주세요'],
    ] as const)
      await asks(
        fixture,
        seen(t),
        { scope: `page:${HOME}` },
        [
          [add('faq')],
          [withItems(fixture(), item())],
          [update(HERO, { secondaryCta: cta('NEW') })],
        ],
        l,
      );
  });
});

describe('Round 13, other forms of an added button, and of several additions', () => {
  const button = (label: string, action: unknown) => [
    update(HERO, { secondaryCta: { label, action } }),
  ];
  const page = (pageId: string) => ({ type: 'page', pageId });
  const HERO_SCOPES = [`page:${HOME}`, `section:${HERO}`];

  it('the label and the destination, in other sentence forms', async () => {
    for (const [l, t, label, action] of [
      [
        'ja',
        '「製品を見る」というボタンを追加して、製品ページにリンクして',
        '製品を見る',
        page(PROD),
      ],
      [
        'ja',
        '製品ページにつながる、「製品を見る」と書いたボタンを追加して',
        '製品を見る',
        page(PROD),
      ],
      [
        'ja',
        '「R1」というボタンを「リングライト R1」のページへのリンクで追加して',
        'R1',
        page(PROD),
      ],
      [
        'ja',
        '「公式」というボタンを追加して、https://example.com/a にリンクして',
        '公式',
        { type: 'url', href: 'https://example.com/a' },
      ],
      [
        'ja',
        '「特長を見る」という、特長の部品にリンクするボタンを追加して',
        '特長を見る',
        { type: 'section', sectionId: FEAT },
      ],
      ['en', 'Add a button that says "See R1" and links to the product page', 'See R1', page(PROD)],
      [
        'en',
        'Add a button with the text "See R1" that takes visitors to the product page',
        'See R1',
        page(PROD),
      ],
      [
        'en',
        'Add a "See R1" button to the hero that goes to the product page',
        'See R1',
        page(PROD),
      ],
      [
        'en',
        'Add a button "Mail us" linking to hello@example.com',
        'Mail us',
        { type: 'email', address: 'hello@example.com' },
      ],
      [
        'en',
        'Add a button "See features" linking to the features section',
        'See features',
        { type: 'section', sectionId: FEAT },
      ],
      ['ko', '"R1 보기" 버튼을 추가하고 제품 페이지로 연결해 주세요', 'R1 보기', page(PROD)],
    ] as const)
      for (const scope of HERO_SCOPES) {
        await accepts(fixture, seen(t), { scope }, button(label, action), l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['another label', button('OTHER', action)],
            ['another destination', button(label, page(CONT))],
            [
              'the existing button changed instead',
              [update(HERO, { primaryCta: { label, action } })],
            ],
          ],
          l,
        );
      }
  });

  it('a changed button: the label and the destination are both checked, and an unknown page asks', async () => {
    const changed = (label: string, pageId: string) => [
      update(HERO, { primaryCta: cta(label, pageId) }),
    ];
    for (const [l, t, label] of [
      ['ja', 'ボタンの文言を「製品を見る」に変えて、製品ページにリンクして', '製品を見る'],
      ['en', 'Change the button to "See R1" and link it to the product page', 'See R1'],
    ] as const) {
      await accepts(fixture, seen(t), { scope: `section:${HERO}` }, changed(label, PROD), l);
      await rejects(
        fixture,
        t,
        { scope: `section:${HERO}` },
        [
          ['another label', changed('OTHER', PROD)],
          ['another destination', changed(label, CONT)],
        ],
        l,
      );
    }
    for (const [l, t] of [
      ['ja', 'ボタンのリンク先を採用ページに変えて'],
      ['en', 'Change the button link to the careers page'],
      ['ko', '버튼 링크를 채용 페이지로 바꿔 주세요'],
    ] as const)
      await asks(fixture, seen(t), { scope: `section:${HERO}` }, [changed('X', PROD)], l);
  });

  it('a new section described with a button gets the button, with its label and destination', async () => {
    const hero = (label: string, pageId: string) => ({
      ...add('hero'),
      section: {
        id: 'sec_newhero0001',
        type: 'hero',
        props: { heading: 'NEW', primaryCta: cta(label, pageId) },
      },
    });
    for (const [l, t, label] of [
      ['ja', '製品ページにリンクするボタン付きのメインビジュアルを追加して', null],
      [
        'ja',
        '「製品を見る」という製品ページにリンクするボタン付きのメインビジュアルを追加して',
        '製品を見る',
      ],
      [
        'en',
        'Add a hero section with a button that says "See R1" and links to the product page',
        'See R1',
      ],
      ['ja', '「製品を見る」というボタン付きのメインビジュアルを追加して', '製品を見る'],
      ['ja', 'メインビジュアルを、「製品を見る」というボタン付きで追加して', '製品を見る'],
      ['en', 'Add a hero section with a button "See R1" linking to the product page', 'See R1'],
      ['ko', '제품 페이지로 연결되는 "R1 보기" 버튼이 있는 히어로 섹션을 추가해 주세요', 'R1 보기'],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        const linked = /製品ページ|product page|제품 페이지/.test(t);
        await accepts(fixture, seen(t), { scope }, [hero(label ?? 'ANY', PROD)], l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['no button', [add('hero')]],
            ['a button on the existing hero', button(label ?? 'ANY', page(PROD))],
            ...(label ? ([['another label', [hero('OTHER', PROD)]]] as Output[]) : []),
            ...(linked
              ? ([['another destination', [hero(label ?? 'ANY', CONT)]]] as Output[])
              : []),
          ],
          l,
        );
      }
  });

  it('a place before the description of the new section is kept', async () => {
    const hero = (o: { index?: number }) => ({
      ...add('hero', o),
      section: {
        id: 'sec_newhero0001',
        type: 'hero',
        props: { heading: 'NEW', primaryCta: cta('見る') },
      },
    });
    for (const [l, t] of [
      ['ja', '一番上に「見る」というボタン付きのメインビジュアルを追加して'],
      ['ko', '맨 위에 "見る" 버튼이 있는 히어로 섹션을 추가해 주세요'],
    ] as const) {
      await accepts(fixture, seen(t), { scope: `page:${HOME}` }, [hero({ index: 0 })], l);
      await rejects(fixture, t, { scope: `page:${HOME}` }, [['at the end', [hero({})]]], l);
    }
  });

  it('a part that the new section cannot have, asks', async () => {
    for (const [l, t] of [
      ['ja', 'ボタン付きのよくある質問の部品を追加して'],
      ['en', 'Add a features section with a link to the product page'],
      ['en', 'Add a FAQ section with an image'],
      ['ko', '이미지가 있는 자주 묻는 질문 섹션을 추가해 주세요'],
    ] as const)
      await asks(fixture, seen(t), { scope: `page:${HOME}` }, [[add('faq')], [add('features')]], l);
  });

  it('the parts a section can have match the site schema', () => {
    type Shape = Record<
      string,
      { element?: { shape: Shape }; unwrap?: () => { element?: { shape: Shape } } }
    >;
    const BUTTONS = ['primaryCta', 'secondaryCta', 'primary', 'secondary'];
    const KEYS: Record<string, string[]> = {
      subheading: ['subheading'],
      body: ['body'],
      image: ['media', 'asset', 'image'],
      ctaLabel: [...BUTTONS, 'submitLabel'],
      ctaAction: BUTTONS,
    };
    const types = Section.options
      .map((o) => o.shape.type.value)
      .filter((x) => x !== 'extension_block');
    expect(Object.keys(PART_SECTIONS).sort()).toEqual(Object.keys(KEYS).sort());
    for (const [part, keys] of Object.entries(KEYS)) {
      const having = types.filter((type) => {
        const shape = Section.options.find((o) => o.shape.type.value === type)!.shape.props
          .shape as unknown as Shape;
        // An image can also be in a list ("gallery"). A text in a list item isn't the text of the section
        const inLists = Object.values(shape).flatMap((x) => Object.keys(x.element?.shape ?? {}));
        return [...Object.keys(shape), ...(part === 'image' ? inLists : [])].some((k) =>
          keys.includes(k),
        );
      });
      expect([...PART_SECTIONS[part as 'body']!].sort(), part).toEqual([...having].sort());
    }
  });

  it('every addition of a list is needed, or the request asks', async () => {
    const both = [add('faq'), ...button('NEW', page(CONT))];
    for (const [l, t] of [
      ['en', 'Add a FAQ section and a button'],
      ['ja', 'よくある質問の部品を追加して、ボタンも追加して'],
    ] as const) {
      await accepts(fixture, seen(t), { scope: `page:${HOME}` }, both, l);
      await rejects(
        fixture,
        t,
        { scope: `page:${HOME}` },
        [
          ['only the section', both.slice(0, 1)],
          ['only the button', both.slice(1)],
        ],
        l,
      );
    }
    for (const [l, t] of [
      ['ja', 'よくある質問の部品と画像を追加して'],
      ['ja', '特長に項目とボタンを追加して'],
      ['en', 'Add a button and a FAQ section'],
      ['en', 'Add a FAQ section and a page'],
      ['ko', '자주 묻는 질문 섹션과 버튼을 추가해 주세요'],
    ] as const)
      await asks(fixture, seen(t), { scope: `page:${HOME}` }, [both, both.slice(0, 1)], l);
  });

  it('a value right after a new section: of the new one or an existing one? It asks', async () => {
    for (const [l, t] of [
      ['ja', '特長の部品を追加して。見出しは「保証」にして'],
      ['en', 'Add a features section. The heading should be "Warranty"'],
      ['en', 'Add a features section and set the heading to "Warranty"'],
      ['ko', '특징 섹션을 추가해 주세요. 제목은 "보증"으로 해 주세요'],
    ] as const) {
      const heading = { ja: '保証', en: 'Warranty', ko: '보증' }[l];
      for (const scope of [`page:${HOME}`, `section:${FEAT}`])
        await asks(
          fixture,
          seen(t),
          { scope },
          [[add('features', { heading })], [add('features'), update(HERO, { heading })]],
          l,
        );
    }
  });
});

describe('Round 13, where a button leads', () => {
  const page = (pageId: string) => ({ type: 'page', pageId });
  const section = (sectionId: string) => ({ type: 'section', sectionId });
  const url = (href: string) => ({ type: 'url', href });
  const added = (action: unknown, label = 'ANY') => [
    update(HERO, { secondaryCta: { label, action } }),
  ];
  const changed = (o: { action?: unknown; label?: string }) => [
    update(HERO, { primaryCta: { ...(props(fixture(), HERO).primaryCta as Props), ...o } }),
  ];
  const SCOPES = [`page:${HOME}`, `section:${HERO}`];
  const ELSEWHERE = url('https://example.org');

  it('a new button leads to what is named, also without the word "page"', async () => {
    for (const [l, t, action] of [
      ['ja', 'お問い合わせへのボタンを追加して', page(CONT)],
      ['ja', 'お問い合わせページに移動するボタンを追加して', page(CONT)],
      ['ja', '「製品」へのボタンを追加して', page(PROD)],
      ['ja', 'メインビジュアルに、特長へのボタンを追加して', section(FEAT)],
      ['en', 'Add a button linking to contact', page(CONT)],
      ['en', 'Add a button linking to 03-1234-5678', { type: 'tel', number: '03-1234-5678' }],
      ['ko', '문의로 연결되는 버튼을 추가해 주세요', page(CONT)],
      ['ko', '특징 섹션으로 연결되는 버튼을 추가해 주세요', section(FEAT)],
    ] as const)
      for (const scope of SCOPES) {
        await accepts(fixture, seen(t), { scope }, added(action), l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['another page', added(page(HOME))],
            ['an invented address', added(ELSEWHERE)],
          ],
          l,
        );
      }
  });

  it('the label and the link of a new button, each in a clause of its own', async () => {
    for (const [l, t, label, action] of [
      [
        'ja',
        'ボタンを追加して。文言は「相談する」、リンク先はお問い合わせ',
        '相談する',
        page(CONT),
      ],
      ['ja', 'ボタンを追加して。リンク先は「製品」、文言は「相談する」', '相談する', page(PROD)],
      [
        'ja',
        'ボタンを追加して。文言を「相談する」にして、リンク先を製品ページにして',
        '相談する',
        page(PROD),
      ],
      [
        'ja',
        '文言が「相談する」で、リンク先が製品ページのボタンを追加して',
        '相談する',
        page(PROD),
      ],
      [
        'ja',
        'メインビジュアルに「相談する」ボタンを追加して、製品ページに飛ぶようにして',
        '相談する',
        page(PROD),
      ],
      [
        'ja',
        'メインビジュアルに「相談する」ボタンを追加して、押したらお問い合わせページに移動するようにして',
        '相談する',
        page(CONT),
      ],
      [
        'ja',
        'メインビジュアルに「特長を見る」という特長に移動するボタンを追加して',
        '特長を見る',
        section(FEAT),
      ],
      [
        'en',
        'Add a button. The label is "Contact" and it links to the product page',
        'Contact',
        page(PROD),
      ],
      [
        'en',
        'Add a button. It links to the product page. The label is "Contact"',
        'Contact',
        page(PROD),
      ],
      ['en', 'Add a button. Label: "Contact", link: product page', 'Contact', page(PROD)],
      ['en', 'Add a "Contact" button. Link it to the product page', 'Contact', page(PROD)],
      [
        'en',
        'Add a "See Products" button with a link to the product page',
        'See Products',
        page(PROD),
      ],
      ['ko', '버튼을 추가해 주세요. 문구는 "문의하기", 링크는 제품 페이지', '문의하기', page(PROD)],
      [
        'ko',
        '버튼을 추가해 주세요. 문구는 "문의하기"이고 문의 페이지로 연결해 주세요',
        '문의하기',
        page(CONT),
      ],
      ['ko', '링크가 제품 페이지인 "제품 보기" 버튼을 추가해 주세요', '제품 보기', page(PROD)],
    ] as const)
      for (const scope of SCOPES) {
        await accepts(fixture, seen(t), { scope }, added(action, label), l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['another label', added(action, 'OTHER')],
            ['another destination', added(ELSEWHERE, label)],
            ['the button that is there', changed({ action, label })],
            ['only the label of the button that is there', changed({ label })],
          ],
          l,
        );
      }
  });

  it('an existing button gets that link, and keeps its label', async () => {
    for (const [l, t, action, label] of [
      ['ja', 'ボタンのリンク先を製品に変えて', page(PROD)],
      ['ja', 'ボタンのリンク先を特長の部品に変えて', section(FEAT)],
      ['ja', 'ボタンを押したら製品ページに飛ぶようにして', page(PROD)],
      ['ja', 'ボタンを押すと製品ページに移動するようにして', page(PROD)],
      ['en', 'Change the hero button to go to the product page', page(PROD)],
      ['en', 'Link the button to the features section', section(FEAT)],
      ['en', 'Change the button link to the features section', section(FEAT)],
      ['en', 'Update the button to point to https://example.com', url('https://example.com')],
      [
        'en',
        'Change the button label to "See R1" and the button link to the product page',
        page(PROD),
        'See R1',
      ],
      [
        'en',
        'Change the button. The label is "See R1" and it links to the product page',
        page(PROD),
        'See R1',
      ],
      ['ko', '버튼 링크를 제품으로 바꿔 주세요', page(PROD)],
      ['ko', '버튼 링크를 특징 섹션으로 바꿔 주세요', section(FEAT)],
      ['ko', '버튼을 클릭하면 제품 페이지가 열리게 해 주세요', page(PROD)],
    ] as [Loc, string, unknown, string?][])
      for (const scope of SCOPES) {
        const right = changed({ action, ...(label ? { label } : {}) });
        await accepts(fixture, seen(t), { scope }, right, l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['only another label', changed({ label: label ?? 'OTHER' })],
            ['another destination', changed({ action: ELSEWHERE, ...(label ? { label } : {}) })],
          ],
          l,
        );
      }
  });

  it('a new section gets a button with that link', async () => {
    const made = (action: unknown) => [
      {
        op: 'add_section',
        pageId: HOME,
        section: {
          id: 'sec_newcta00001',
          type: 'cta',
          props: { heading: 'NEW', primary: { label: 'ANY', action } },
        },
      },
    ];
    for (const [l, t, action] of [
      ['ja', 'CTAの部品を、特長へのボタン付きで追加して', section(FEAT)],
      ['ja', 'CTAの部品を製品ページへのボタン付きで追加して', page(PROD)],
      ['ja', '製品ページへのボタンのあるCTAの部品を追加して', page(PROD)],
      ['ja', 'https://example.comへのボタン付きのCTAの部品を追加して', url('https://example.com')],
      [
        'en',
        'Add a CTA section with a button linking to https://example.com',
        url('https://example.com'),
      ],
      ['en', 'Add a CTA section with a button linking to "Products"', page(PROD)],
      ['ko', '제품 페이지로 가는 버튼이 있는 CTA 섹션을 추가해 주세요', page(PROD)],
      ['ko', '특징 섹션으로 연결되는 버튼이 있는 CTA 섹션을 추가해 주세요', section(FEAT)],
    ] as const)
      for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
        await accepts(fixture, seen(t), { scope }, made(action), l);
        await rejects(
          fixture,
          t,
          { scope },
          [
            ['another destination', made(ELSEWHERE)],
            ['a button on the existing hero', added(action)],
          ],
          l,
        );
      }
  });

  // The site can't tell where these lead, and the model would make an address up
  const UNKNOWN: Record<Loc, string[]> = {
    ja: [
      'Instagramへのボタンを追加して',
      '「フォローする」というInstagramにリンクするボタンを追加して',
      'メインビジュアルの部品にInstagramへの「フォローする」ボタンを追加して',
      'Instagramにリンクするボタン付きのCTAの部品を追加して',
      'ボタンのリンク先をInstagramに変えて',
      'ボタンの文言を「フォローする」に変えて、Instagramにリンクして',
      'ボタンの文言とリンク先を「フォローする」とInstagramに変えて',
      'ボタンを押したらInstagramに飛ぶようにして',
      '料金表へのボタンを追加して',
      '動画へのボタンを追加して',
      'フォームへのボタンを追加して',
      'おすすめページへのボタンを追加して',
      'リンク先がInstagramのボタンを追加して',
      'ボタンを追加して。文言は「フォローする」、リンク先はInstagram',
    ],
    en: [
      'Add a button linking to Instagram',
      'Add a button "Follow us" linking to our Instagram',
      'Add a button that takes visitors to our online shop',
      'Add a CTA section with a button linking to Instagram',
      'Change the button link to Instagram',
      'Link the button to our Instagram',
      'Change the button to link to Instagram',
      'Change the button label to "Follow us" and link it to Instagram',
      'Change the button text and link to "Follow us" and Instagram',
      'Add a button linking to the price list',
      'Add a button linking to our video',
      'Add a button linking to the contact form',
      'Add a "Follow us" button with a link to Instagram',
      'Add a "Follow us" button. Link it to our Instagram page',
      'Add a button. The label is "Follow us" and the link is Instagram',
    ],
    ko: [
      '인스타그램으로 연결되는 버튼을 추가해 주세요',
      '"팔로우"라는 인스타그램으로 연결되는 버튼을 추가해 주세요',
      '인스타그램으로 연결되는 버튼이 있는 CTA 섹션을 추가해 주세요',
      '버튼 링크를 인스타그램으로 바꿔 주세요',
      '버튼 문구를 "팔로우"로 바꾸고 인스타그램으로 연결해 주세요',
      '가격표로 연결되는 버튼을 추가해 주세요',
      '링크가 인스타그램인 버튼을 추가해 주세요',
      '버튼을 추가해 주세요. 문구는 "팔로우", 링크는 인스타그램',
    ],
  };
  for (const l of LANGS)
    for (const t of UNKNOWN[l].map(seen))
      it(`${l}: "${t}" asks where the button should lead`, async () => {
        const outputs = [
          added(url('https://www.instagram.com/example')),
          changed({ action: url('https://www.instagram.com/example') }),
          changed({ label: 'フォローする' }),
        ];
        for (const scope of SCOPES) await asks(fixture, t, { scope }, outputs, l);
      });

  it('the question names the destination, and asks for a title or an address', () => {
    for (const l of LANGS) {
      const r = resolve(UNKNOWN[l][0]!, `page:${HOME}`, l);
      expect('question' in r && r.question).toMatch(
        l === 'ko' ? /"인스타그램".*https:\/\// : /Instagram.*https:\/\//,
      );
    }
  });

  it('controls: a destination that is left open, and words that only describe the button', async () => {
    for (const [l, t, right] of [
      ['ja', 'ボタンのリンク先を別のページに変えて', changed({ action: page(PROD) })],
      ['en', 'Change the button link to another page', changed({ action: page(PROD) })],
      ['ko', '버튼 링크를 다른 페이지로 바꿔 주세요', changed({ action: page(PROD) })],
      ['en', 'Add a button that opens in a new tab', added(ELSEWHERE)],
      // The button that is there leads to the contact page
      [
        'ja',
        'お問い合わせページにリンクしているボタンの文言を「見る」に変えて',
        changed({ label: '見る' }),
      ],
      ['ja', 'Instagramにリンクしているボタンの文言を「見る」に変えて', changed({ label: '見る' })],
      ['en', 'Change the button to Go to the shop', changed({ label: 'Go to the shop' })],
    ] as const)
      for (const scope of SCOPES) await accepts(fixture, seen(t), { scope }, right, l);
    await rejects(
      fixture,
      'Change the button to Go to the shop',
      { scope: `section:${HERO}` },
      [['the link', changed({ action: page(PROD) })]],
      'en',
    );
    // No button on this page leads to the product page
    await asks(
      fixture,
      seen('製品ページにリンクしているボタンの文言を「見る」に変えて'),
      { scope: `section:${HERO}` },
      [changed({ label: '見る' })],
      'ja',
    );
  });

  it('after a new section, a label and a link without an owner ask', async () => {
    const t = seen('Add a CTA section. The label is "Contact" and it links to the contact page');
    await asks(fixture, t, { scope: `page:${HOME}` }, [changed({ label: 'Contact' })], 'en');
  });

  it('the button of a form has no link: a request for one asks', async () => {
    for (const [l, t, label] of [
      ['en', 'Change the button label to "See R1" and make it go to the product page', 'See R1'],
      ['ja', 'ボタンの文言を「見る」にして製品ページへ飛ばして', '見る'],
      ['ko', '버튼 문구를 "보기"로 바꾸고 제품 페이지로 이동하게 해 주세요', '보기'],
    ] as const)
      for (const scope of [`page:${CONT}`, `section:${FORM}`])
        await asks(fixture, seen(t), { scope }, [[update(FORM, { submitLabel: label }, CONT)]], l);
  });
});

describe('Round 13, pages named in Japanese with kana, or by their title', () => {
  const heading = (sectionId: string, pageId: string) => [
    update(sectionId, { heading: 'ご相談' }, pageId),
  ];

  it('a change on that page is never made on the selected page', async () => {
    for (const t of [
      'お問い合わせページの見出しを「ご相談」に変えて',
      'お問い合わせのページの見出しを「ご相談」に変えて',
      'お問合せページの見出しを「ご相談」に変えて',
    ]) {
      await asks(fixture, seen(t), { scope: `page:${HOME}` }, [heading(HERO, HOME)], 'ja');
      await accepts(fixture, t, { scope: `page:${CONT}` }, heading(FORM, CONT), 'ja');
    }
    for (const t of [
      '私たちについてページの見出しを「ご相談」に変えて',
      'お知らせページの見出しを「ご相談」に変えて',
    ])
      await asks(fixture, seen(t), { scope: `page:${HOME}` }, [heading(HERO, HOME)], 'ja');
  });

  it('a page that must stay as it is, or that should be deleted', async () => {
    const keep = seen('お問い合わせページは変えないで、見出しを「ご相談」に変えて');
    await asks(fixture, keep, { scope: `page:${CONT}` }, [heading(FORM, CONT)], 'ja');
    await accepts(fixture, keep, { scope: `page:${HOME}` }, heading(HERO, HOME), 'ja');
    const remove = { op: 'remove_section', pageId: CONT, sectionId: FORM };
    await asks(
      fixture,
      seen('お問い合わせページを消して'),
      { scope: `page:${CONT}` },
      [[remove]],
      'ja',
    );
  });

  it('any title of the site names its page, for a change and for a link', async () => {
    const titled = (title: string) => () => {
      const d = fixture();
      d.pages.find((p) => p.id === CONT)!.title = title;
      return d;
    };
    const first = titled('はじめての方へ');
    const change = 'はじめての方へのページの見出しを「ご相談」に変えて';
    await asks(first, change, { scope: `page:${HOME}` }, [heading(HERO, HOME)], 'ja');
    await accepts(first, change, { scope: `page:${CONT}` }, heading(FORM, CONT), 'ja');
    for (const [l, t, title] of [
      ['ja', 'はじめての方へのページにリンクするボタンを追加して', 'はじめての方へ'],
      ['ja', '「はじめての方へ」へのボタンを追加して', 'はじめての方へ'],
      ['en', 'Add a button linking to About our team', 'About our team'],
      ['ko', '팀 소개로 연결되는 버튼을 추가해 주세요', '팀 소개'],
    ] as const) {
      const button = (pageId: string) => [update(HERO, { secondaryCta: cta('ANY', pageId) })];
      await accepts(titled(title), t, { scope: `page:${HOME}` }, button(CONT), l);
      await rejects(titled(title), t, { scope: `page:${HOME}` }, [['another', button(PROD)]], l);
    }
  });

  it('creating a page: the page does not have to exist', async () => {
    for (const [l, t] of [
      ['ja', 'お知らせページを作って'],
      ['ja', 'お問い合わせページを作って'],
      ['ja', '製品ページを作成して'],
      ['en', 'Create a contact page'],
      ['ko', '문의 페이지를 만들어 주세요'],
    ] as const) {
      const r = resolve(seen(t), 'site', l);
      expect('contract' in r && r.contract.membership.map((m) => [m.mode, m.path]), t).toEqual([
        ['add', 'pages[]'],
        ['add', 'navigation.items[]'],
      ]);
      // One page is selected: the whole site has to be selected first
      await asks(fixture, t, { scope: `page:${HOME}` }, [[add('text')]], l);
    }
  });

  it('control: words that describe a page are no name', () => {
    for (const t of ['もっと見やすいページにして', 'お問い合わせしやすいページにして']) {
      const r = resolve(seen(t), `page:${HOME}`);
      expect('contract' in r && r.contract.permit, t).toBeNull();
    }
  });
});

describe('P1-C-001: an owner named by another word than a section type', () => {
  // The name was ignored, and the part went to another section of the page. The sections of the site decide: the one with
  // this name receives the part, and without one the request asks
  const VOICE = 'sec_voic000001';
  const SERVICE = 'sec_serv000001';
  const HEADINGS: Record<Loc, Record<'feat' | 'voice' | 'service' | 'about', string>> = {
    ja: { feat: '特長', voice: 'お客様の声', service: 'サービス内容', about: '私たちについて' },
    en: { feat: 'Features', voice: 'Testimonials', service: 'Our services', about: 'About us' },
    ko: { feat: '특징', voice: '고객 후기', service: '서비스 안내', about: '회사 소개' },
  };
  /** Three lists of cards on one page: a section type alone doesn't say which one is meant */
  const rich = (l: Loc) => () => {
    const d = fixture();
    const home = d.pages.find((p) => p.id === HOME)!;
    const like = home.sections.find((s) => s.id === FEAT)!;
    props(d, FEAT).heading = HEADINGS[l].feat;
    props(d, TEXT).heading = HEADINGS[l].about;
    for (const [id, heading] of [
      [VOICE, HEADINGS[l].voice],
      [SERVICE, HEADINGS[l].service],
    ] as const)
      home.sections.push(
        Section.parse({
          ...structuredClone(like),
          id,
          props: {
            ...structuredClone(like.props),
            heading,
            items: [{ id: `itm_${id.slice(4)}`, title: 'OLD', body: 'OLD' }],
          },
        }),
      );
    return d;
  };
  const into = (d: Doc, id: string, ...items: unknown[]) =>
    update(id, { items: [...(props(d, id).items as unknown[]), ...items] });
  const button = update(HERO, { secondaryCta: cta('NEW') });
  /** The question of a request on this site, or null for a contract */
  const reasonOn = (doc: Doc, t: string, scope: string, l: Loc) => {
    const read = editIntent(t, doc);
    const r = resolveEditContract(
      scope.startsWith('section:') ? { ...read, sectionTypes: typesUnderSelection(read) } : read,
      {
        userScope: [scope],
        allowedPaths: null,
        focus: [scope],
        doc,
        responseLocale: l,
        contentLocale: l,
      },
    );
    return 'question' in r ? r : null;
  };

  describe('no section has the name', () => {
    const MISSING: Record<
      'item' | 'button or image',
      Record<Loc, [text: string, name: string][]>
    > = {
      item: {
        ja: [
          ['お客様の声に項目を追加して', 'お客様の声'],
          ['お客様の声の部品に項目を追加して', 'お客様の声'],
          ['お客様の声の部品の項目を追加して', 'お客様の声'],
          ['「お客様の声」に項目を追加して', 'お客様の声'],
          ['「お客様の声」の部品に項目を追加して', 'お客様の声'],
          ['お客様の声の一覧に項目を1つ追加して', 'お客様の声'],
          ['お客様の声の最後に項目を追加して', 'お客様の声'],
          ['お客様の声に「山田様」という項目を追加して', 'お客様の声'],
          ['お客様の声の部品に「山田様」を追加して', 'お客様の声'],
          ['項目を1つお客様の声に追加して', 'お客様の声'],
          ['サービスに設置工事の項目を追加して', 'サービス'],
          ['料金に項目を追加して', '料金'],
          ['料金の部品に項目を追加して', '料金'],
          ['料金の部品の項目を追加して', '料金'],
          ['特長とサービスに項目を追加して', 'サービス'],
        ],
        en: [
          ['Add an item to the testimonials', 'testimonials'],
          ['Add an item to the testimonials section', 'testimonials'],
          ['Add a testimonials section item', 'testimonials'],
          ["Add the testimonials section's item", 'testimonials'],
          ['Add an item to "Testimonials"', 'Testimonials'],
          ['Add an item to the "Testimonials" section', 'Testimonials'],
          ['Add another item to testimonials', 'testimonials'],
          ['Add an item to the list of testimonials', 'testimonials'],
          ['Add an item to the end of the testimonials', 'testimonials'],
          ['Add an item called "Ms. Lee" to the testimonials', 'testimonials'],
          ['Add "Ms. Lee" to the testimonials section', 'testimonials'],
          ['Add an item about delivery to the testimonials section', 'testimonials'],
          ['In the testimonials, add an item', 'testimonials'],
          ['Testimonials section: add an item', 'Testimonials'],
          ['Add an item to our services', 'services'],
          ['Add an item to the pricing section', 'pricing'],
          ["Add the pricing section's item", 'pricing'],
          ['Add an item to the features and the testimonials', 'testimonials'],
        ],
        ko: [
          ['고객 후기에 항목을 추가해 주세요', '고객 후기'],
          ['고객 후기 섹션에 항목을 추가해 주세요', '고객 후기'],
          ['고객 후기 섹션의 항목을 추가해 주세요', '고객 후기'],
          ['"고객 후기"에 항목을 추가해 주세요', '고객 후기'],
          ['"고객 후기" 섹션에 항목을 추가해 주세요', '고객 후기'],
          ['후기 목록에 항목을 하나 추가해 주세요', '후기'],
          ['고객 후기의 마지막에 항목을 추가해 주세요', '고객 후기'],
          ['고객 후기에 "김 씨"라는 항목을 추가해 주세요', '고객 후기'],
          ['고객 후기 섹션에 "김 씨"를 추가해 주세요', '고객 후기'],
          ['항목을 하나 후기에 추가해 주세요', '후기'],
          ['서비스에 설치 공사 항목을 추가해 주세요', '서비스'],
          ['가격에 항목을 추가해 주세요', '가격'],
          ['가격 섹션의 항목을 추가해 주세요', '가격'],
          ['특징과 서비스에 항목을 추가해 주세요', '서비스'],
        ],
      },
      'button or image': {
        ja: [
          ['フッターにボタンを追加して', 'フッター'],
          ['チームの部品にボタンを追加して', 'チーム'],
          ['チームの部品のボタンを追加して', 'チーム'],
          ['サービスに画像を追加して', 'サービス'],
        ],
        en: [
          ['Add a button to the footer', 'footer'],
          ['In the footer, add a button', 'footer'],
          ['Add a button to the team section', 'team'],
          ["Add the team section's button", 'team'],
          ['Add an image to our services', 'services'],
        ],
        ko: [
          ['푸터에 버튼을 추가해 주세요', '푸터'],
          ['팀 섹션에 버튼을 추가해 주세요', '팀'],
          ['팀 섹션의 버튼을 추가해 주세요', '팀'],
          ['서비스에 이미지를 추가해 주세요', '서비스'],
        ],
      },
    };
    const old: Record<keyof typeof MISSING, unknown[][]> = {
      item: [[withItems(fixture(), item())], [add('features')]],
      'button or image': [[button], [add('hero')]],
    };
    for (const part of ['item', 'button or image'] as const)
      for (const l of LANGS)
        for (const [text, name] of MISSING[part][l])
          for (const scope of [
            `page:${HOME}`,
            `section:${FEAT}`,
            `section:${HERO}`,
            `page:${CONT}`,
          ]) {
            const t = seen(text);
            // "特長とサービスに…": with the main visual selected, the section type conflicts with the selection first
            const typed = editIntent(t).sectionTypes.length > 0 && scope === `section:${HERO}`;
            it(`${part} ${l} ${scope}: "${t}" asks for the section, and no other one gets it`, async () => {
              await asks(fixture, t, { scope }, old[part], l);
              if (typed) return;
              const q = reasonOn(fixture(), t, scope, l);
              expect(q?.reason, t).toBe('section_not_found');
              expect(q?.question, t).toContain(name);
            });
          }
  });

  describe('a section has the name as its heading', () => {
    const NAMED: Record<Loc, string[]> = {
      ja: [
        'お客様の声に項目を追加して',
        'お客様の声の部品に項目を追加して',
        'お客様の声の部品の項目を追加して',
        '「お客様の声」に項目を追加して',
        '「お客様の声」の部品に項目を追加して',
        'お客様の声の一覧に項目を1つ追加して',
        'お客様の声の最後に項目を追加して',
        '項目を1つお客様の声に追加して',
        'お客様の声に山田様の項目を追加して',
        '声の部品に項目を追加して',
      ],
      en: [
        'Add an item to the testimonials',
        'Add an item to the testimonials section',
        'Add a testimonials section item',
        "Add the testimonials section's item",
        'Add an item to "Testimonials"',
        'Add an item to the "Testimonials" section',
        'Add another item to testimonials',
        'Add an item to the list of testimonials',
        'Add an item at the end of the testimonials',
        'Add an item for the testimonials',
        'Add an item about delivery to the testimonials',
        'Add to the testimonials an item about delivery',
        'In the testimonials, add an item',
        'Add an item to the testimonials on the home page',
      ],
      ko: [
        '고객 후기에 항목을 추가해 주세요',
        '고객 후기 섹션에 항목을 추가해 주세요',
        '고객 후기 섹션의 항목을 추가해 주세요',
        '"고객 후기"에 항목을 추가해 주세요',
        '"고객 후기" 섹션에 항목을 추가해 주세요',
        '고객 후기 목록에 항목을 하나 추가해 주세요',
        '고객 후기의 마지막에 항목을 추가해 주세요',
        '항목을 하나 고객 후기에 추가해 주세요',
        '후기에 항목을 추가해 주세요',
        '고객 후기에 배송 항목을 추가해 주세요',
      ],
    };
    for (const l of LANGS) {
      const doc = rich(l);
      const right = [into(doc(), VOICE, item())];
      const wrong: Output[] = [
        ['an item in another list', [into(doc(), FEAT, item())]],
        ['an item in the third list', [into(doc(), SERVICE, item())]],
        ['an item in two lists', [into(doc(), VOICE, item()), into(doc(), FEAT, item('NEW', 2))]],
        ['two items', [into(doc(), VOICE, item(), item('OTHER', 2))]],
        ['a new section', [add('features')]],
        ['a rewritten heading', [update(VOICE, { heading: 'NEW' })]],
      ];
      for (const t of NAMED[l].map(seen)) {
        for (const scope of [`page:${HOME}`, `section:${VOICE}`])
          it(`${l} ${scope}: "${t}" adds the item to that section only`, async () => {
            await accepts(doc, t, { scope }, right, l);
            await rejects(doc, t, { scope }, wrong, l);
          });
        for (const scope of [`section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
          it(`${l} ${scope}: "${t}" asks (the section is not in the selection)`, () =>
            asks(doc, t, { scope }, [right, wrong[0]![1]], l));
      }
    }

    it('nothing is selected: the section is found although the search returned another one', async () => {
      for (const l of LANGS) {
        const t = NAMED[l][0]!;
        const d = rich(l)();
        // The search returns a section that the request doesn't name. Then the edit declares what it changes
        const site = (scope: string[] | null, id: string, ops: unknown[]) => {
          const answers = [
            { status: 'ok', targets: [`section:${FEAT}`] },
            { status: 'ok', summary: 'ok', targets: [`section:${id}`], ops },
          ];
          let calls = 0;
          return runEditP1({
            provider: {
              driver: 'scripted' as const,
              model: 'scripted',
              revision: null,
              simulated: true,
              complete: async () => ({
                text: JSON.stringify(answers[Math.min(calls++, 1)]),
                usage: { inputTokens: 1, outputTokens: 1 },
                usageConfirmed: true,
                latencyMs: 0,
                finishReason: 'stop',
              }),
            } as unknown as InferenceProvider,
            facts: [],
            doc: d,
            instruction: t,
            scope,
            contentLocale: l,
            responseLocale: l,
            maxTokens: 1000,
            temperature: 0,
          });
        };
        for (const scope of [null, ['site']]) {
          expect(await site(scope, VOICE, [into(d, VOICE, item())]), t).toMatchObject({
            status: 'applied',
          });
          await expect(site(scope, FEAT, [into(d, FEAT, item())]), t).rejects.toMatchObject({
            code: 'ai_out_of_scope',
          });
        }
      }
    });

    it('the wording of the new item is checked in that section', async () => {
      for (const [l, t, title] of [
        ['ja', 'お客様の声に「山田様」という項目を追加して', '山田様'],
        ['en', 'Add an item called "Ms. Lee" to the testimonials', 'Ms. Lee'],
        ['ko', '고객 후기에 "김 씨"라는 항목을 추가해 주세요', '김 씨'],
      ] as const) {
        const doc = rich(l);
        const at = { scope: `page:${HOME}` };
        await accepts(doc, seen(t), at, [into(doc(), VOICE, item(title))], l);
        await rejects(
          doc,
          t,
          at,
          [
            ['no such wording', [into(doc(), VOICE, item())]],
            ['the wording in another section', [into(doc(), FEAT, item(title))]],
            ['the wording as the heading', [update(VOICE, { heading: title })]],
          ],
          l,
        );
      }
    });

    it('a section that cannot hold the part asks: no other section gets it', async () => {
      for (const [l, texts] of [
        [
          'ja',
          [
            '私たちについてにボタンを追加して',
            '私たちについての部品にボタンを追加して',
            '「私たちについて」にボタンを追加して',
            'お客様の声にボタンを追加して',
          ],
        ],
        [
          'en',
          [
            'Add a button to About us',
            'Add a button to the about us section',
            'Add a button to the "About us" section',
            'Add a button to the testimonials',
          ],
        ],
        [
          'ko',
          [
            '회사 소개에 버튼을 추가해 주세요',
            '회사 소개 섹션에 버튼을 추가해 주세요',
            '"회사 소개" 섹션에 버튼을 추가해 주세요',
            '고객 후기에 버튼을 추가해 주세요',
          ],
        ],
      ] as const)
        for (const t of texts.map(seen)) {
          for (const scope of [`page:${HOME}`, `section:${HERO}`])
            await asks(rich(l), t, { scope }, [[button], [add('text')]], l);
          expect(reasonOn(rich(l)(), t, `page:${HOME}`, l)?.reason, t).toBe('field_not_found');
          expect(reasonOn(rich(l)(), t, `section:${HERO}`, l)?.reason, t).toBe('section_not_found');
        }
    });

    it('one of two sections with the name: it asks which', async () => {
      const doc = () => {
        const d = rich('en')();
        props(d, SERVICE).heading = 'Customer testimonials';
        return d;
      };
      const t = seen('Add an item to the customers section');
      // The complete heading wins over a part of another one
      await accepts(
        doc,
        'Add an item to the testimonials',
        { scope: `page:${HOME}` },
        [into(doc(), VOICE, item())],
        'en',
      );
      const twice = () => {
        const d = doc();
        props(d, VOICE).heading = 'Testimonials of our customers';
        return d;
      };
      await asks(twice, t, { scope: `page:${HOME}` }, [[into(twice(), VOICE, item())]], 'en');
      expect(reasonOn(twice(), t, `page:${HOME}`, 'en')?.reason).toBe('ambiguous_target');
    });

    it('a word that is only a part of another word is not the name', () => {
      const d = rich('ja')();
      props(d, SERVICE).heading = '新サービス';
      expect(reasonOn(d, seen('新製品に項目を追加して'), `page:${HOME}`, 'ja')?.reason).toBe(
        'section_not_found',
      );
      const en = rich('en')();
      props(en, SERVICE).heading = 'Restart plans';
      expect(
        reasonOn(en, seen('Add an item to the start section'), `page:${HOME}`, 'en'),
      ).not.toBeNull();
      expect(
        reasonOn(en, seen('Add an item to the art section'), `page:${HOME}`, 'en')?.reason,
      ).toBe('section_not_found');
    });
  });

  describe('the other clauses of the request', () => {
    /** One request with two changes: the right output has both, each in the section that its clause names */
    interface Both {
      texts: Record<Loc, string[]>;
      right: (d: Doc) => unknown[];
      wrong: (d: Doc) => Output[];
      /** Selections that have both sections */
      scopes?: string[];
    }
    const add1 = (d: Doc) => into(d, SERVICE, item());
    const headed = (id: string) => update(id, { heading: 'A' });
    const BOTH: [what: string, Both][] = [
      [
        'the heading of another section with a name',
        {
          texts: {
            ja: [
              'サービスに項目を追加して、お客様の声の見出しを「A」に変えて',
              'サービスに項目を追加し、お客様の声の部品の見出しを「A」に変更して',
              'お客様の声の見出しを「A」に変えて、サービスに項目を追加して',
              'お客様の声の見出しを「A」に変えてサービスに項目を追加して',
            ],
            en: [
              'Add an item to our services and change the heading of the testimonials to "A"',
              'Add an item to our services and change the testimonials heading to "A"',
              'Change the heading of the testimonials section to "A" and add an item to our services',
            ],
            ko: [
              '서비스에 항목을 추가하고 고객 후기의 제목을 "A"로 바꿔 주세요',
              '서비스에 항목을 추가하고 고객 후기 제목을 "A"로 바꿔 주세요',
              '고객 후기의 제목을 "A"로 바꾸고 서비스에 항목을 추가해 주세요',
            ],
          },
          right: (d) => [add1(d), headed(VOICE)],
          wrong: (d) => [
            ['the heading of the section with the new item', [add1(d), headed(SERVICE)]],
            ['the main heading', [add1(d), headed(HERO)]],
            ['the item in the other section', [into(d, VOICE, item()), headed(VOICE)]],
            ['only the item', [add1(d)]],
            ['only the heading', [headed(VOICE)]],
          ],
        },
      ],
      [
        'the heading, without a name: of the same section',
        {
          texts: {
            ja: [
              'サービスに項目を追加して、見出しを「A」に変えて',
              'サービスに項目を追加して、その見出しを「A」に変えて',
              'サービスに項目を追加して、同じ部品の見出しを「A」に変えて',
            ],
            en: [
              'Add an item to our services and change the heading to "A"',
              'Add an item to our services and change its heading to "A"',
            ],
            ko: [
              '서비스에 항목을 추가하고 제목을 "A"로 바꿔 주세요',
              '서비스에 항목을 추가하고 이 섹션의 제목을 "A"로 바꿔 주세요',
            ],
          },
          right: (d) => [add1(d), headed(SERVICE)],
          wrong: (d) => [
            ['the main heading', [add1(d), headed(HERO)]],
            ['the heading of another list', [add1(d), headed(VOICE)]],
          ],
          scopes: [`page:${HOME}`, `section:${SERVICE}`],
        },
      ],
      [
        'the main heading of the page',
        {
          texts: {
            ja: ['サービスに項目を追加して、メインの見出しを「A」に変えて'],
            en: ['Add an item to our services and change the main heading to "A"'],
            ko: ['서비스에 항목을 추가하고 메인 제목을 "A"로 바꿔 주세요'],
          },
          right: (d) => [add1(d), headed(HERO)],
          wrong: (d) => [['the heading of the section', [add1(d), headed(SERVICE)]]],
        },
      ],
      [
        'another section is removed',
        {
          texts: {
            ja: [
              'サービスに項目を追加して、お客様の声の部品を削除して',
              'サービスに項目を追加して、お客様の声を削除して',
            ],
            en: [
              'Add an item to our services and delete the testimonials section',
              'Add an item to our services and delete the testimonials',
            ],
            ko: ['서비스에 항목을 추가하고, 고객 후기 섹션을 삭제해 주세요'],
          },
          right: (d) => [add1(d), { op: 'remove_section', pageId: HOME, sectionId: VOICE }],
          wrong: (d) => [
            [
              'the section with the new item is removed',
              [{ op: 'remove_section', pageId: HOME, sectionId: SERVICE }],
            ],
            [
              'a third section is removed',
              [add1(d), { op: 'remove_section', pageId: HOME, sectionId: FEAT }],
            ],
            ['nothing is removed', [add1(d)]],
          ],
        },
      ],
      [
        'one more item for another section',
        {
          texts: {
            ja: ['サービスに項目を追加して、お客様の声にも項目を追加して'],
            en: [],
            ko: [],
          },
          right: (d) => [add1(d), into(d, VOICE, item('NEW', 2))],
          wrong: (d) => [
            ['only one of them', [add1(d)]],
            ['one in a third section', [add1(d), into(d, FEAT, item('NEW', 2))]],
          ],
        },
      ],
      [
        'a change of a section named by its type',
        {
          texts: {
            ja: [
              'メインビジュアルの見出しを「A」に変えて、サービスに項目を追加して',
              'サービスに項目を追加して、メインビジュアルの見出しを「A」に変えて',
            ],
            en: ['Change the hero heading to "A" and add an item to our services'],
            ko: ['서비스에 항목을 추가하고 메인 비주얼의 제목을 "A"로 바꿔 주세요'],
          },
          right: (d) => [add1(d), headed(HERO)],
          wrong: (d) => [
            ['the item in another list', [into(d, FEAT, item()), headed(HERO)]],
            ['the heading of the section with the item', [add1(d), headed(SERVICE)]],
          ],
        },
      ],
    ];
    for (const [what, c] of BOTH)
      for (const l of LANGS)
        for (const t of c.texts[l].map(seen))
          it(`${what} ${l}: "${t}"`, async () => {
            const doc = rich(l);
            for (const scope of c.scopes ?? [`page:${HOME}`]) {
              await accepts(doc, t, { scope }, c.right(doc()), l);
              await rejects(doc, t, { scope }, c.wrong(doc()), l);
            }
            await asks(doc, t, { scope: `section:${FEAT}` }, [c.right(doc())], l);
          });

    it('a clause that names no section of the site, or none at all for a move, asks', async () => {
      for (const [l, texts] of [
        [
          'ja',
          [
            'サービスに項目を追加して、チームの見出しを「A」に変えて',
            'サービスに項目を追加して、チームの部品を削除して',
            'サービスに項目を追加して、2番目の部品の見出しを「A」に変えて',
            'サービスに項目を追加して、2番目の部品を削除して',
            'サービスに項目を追加して、一番下に移動して',
            'サービスとお客様の声に項目を追加して',
          ],
        ],
        [
          'en',
          [
            'Add an item to our services and change the heading of the team to "A"',
            'Add an item to our services and delete the team section',
            'Add an item to our services and change the heading of the second section to "A"',
            'Add an item to our services and delete the second section',
            'Add an item to our services and move it to the bottom',
            'Add an item to our services and remove one from the testimonials',
            'Add an item to the testimonials and services',
          ],
        ],
        [
          'ko',
          [
            '서비스에 항목을 추가하고 팀의 제목을 "A"로 바꿔 주세요',
            '서비스에 항목을 추가하고, 팀 섹션을 삭제해 주세요',
            '서비스에 항목을 추가하고 두 번째 섹션의 제목을 "A"로 바꿔 주세요',
            '서비스와 고객 후기에 항목을 추가해 주세요',
          ],
        ],
      ] as const)
        for (const t of texts.map(seen)) {
          const d = rich(l)();
          await asks(
            rich(l),
            t,
            { scope: `page:${HOME}` },
            [
              [add1(d)],
              [add1(d), headed(SERVICE)],
              [add1(d), { op: 'remove_section', pageId: HOME, sectionId: FEAT }],
            ],
            l,
          );
        }
    });
  });

  it('another usual word for the type of a section on the page', async () => {
    for (const [l, texts] of [
      ['ja', ['ファーストビューにボタンを追加して', 'メインバナーにボタンを追加して']],
      ['en', ['Add a button to the banner', 'Add a button to the main visual']],
      ['ko', ['배너에 버튼을 추가해 주세요', '메인 배너에 버튼을 추가해 주세요']],
    ] as const)
      for (const t of texts.map(seen)) {
        for (const scope of [`page:${HOME}`, `section:${HERO}`]) {
          await accepts(fixture, t, { scope }, [button], l);
          await rejects(
            fixture,
            t,
            { scope },
            [
              ['a new section', [add('hero')]],
              ['the existing button', [update(HERO, { primaryCta: cta('NEW') })]],
            ],
            l,
          );
        }
        await asks(fixture, t, { scope: `section:${FEAT}` }, [[button]], l);
        await asks(fixture, t, { scope: `page:${CONT}` }, [[button]], l);
      }
    for (const [l, t] of [
      ['ja', '強みに項目を追加して'],
      ['en', 'Add an item to the benefits'],
      ['ko', '장점에 항목을 추가해 주세요'],
    ] as const)
      await accepts(fixture, seen(t), { scope: `page:${HOME}` }, [withItems(fixture(), item())], l);
  });

  describe('something is added to an item that is already there', () => {
    const IN_ITEM: Record<Loc, string[]> = {
      ja: [
        '各項目に説明を追加して',
        '項目に説明を追加して',
        '特長の項目に説明を追加して',
        '特長の各項目に画像を追加して',
        '「調光」の項目に説明を追加して',
        '「調光」の項目に「2年保証」を追加して',
        '1つ目の項目にボタンを追加して',
      ],
      en: [
        'Add a description to each item',
        'Add a description to the items',
        'Add an image to each item in the features section',
        'Add a description to the features items',
        'Add a description to the "調光" item',
        'Add "2-year warranty" to the "調光" item',
        'Add a button to the first item',
      ],
      ko: [
        '각 항목에 설명을 추가해 주세요',
        '항목에 설명을 추가해 주세요',
        '항목마다 설명을 추가해 주세요',
        '특징의 항목에 설명을 추가해 주세요',
        '특징의 각 항목에 이미지를 추가해 주세요',
        '"調光" 항목에 "2년 보증"을 추가해 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of IN_ITEM[l].map(seen))
        it(`${l}: "${t}" is no new item, and asks`, async () => {
          const items = props(fixture(), FEAT).items as Props[];
          const longer = update(FEAT, {
            items: items.map((x) => ({ ...x, body: `${String(x.body)} NEW` })),
          });
          for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
            await asks(fixture, t, { scope }, [[withItems(fixture(), item())], [longer]], l);
            expect(reasonOn(fixture(), t, scope, l)?.reason, t).toBe('part_in_item');
          }
          await asks(fixture, t, { scope: `section:${HERO}` }, [[button]], l);
        });

    it('controls: new items that are described, and items added to a list', async () => {
      for (const [l, texts] of [
        ['ja', ['リストに項目を追加して', '説明のある項目を追加して', '項目を1つ追加して']],
        ['en', ['Add an item to the list', 'Add an item with a description', 'Add one item']],
        ['ko', ['목록에 항목을 추가해 주세요', '설명이 있는 항목을 추가해 주세요']],
      ] as const)
        for (const t of texts.map(seen))
          await accepts(fixture, t, { scope: `page:${HOME}` }, [withItems(fixture(), item())], l);
      const three = seen('Add three items with a description for each item');
      await accepts(
        fixture,
        three,
        { scope: `page:${HOME}` },
        [withItems(fixture(), item(), item('B', 2), item('C', 3))],
        'en',
      );
      await rejects(
        fixture,
        three,
        { scope: `page:${HOME}` },
        [['one item', [withItems(fixture(), item())]]],
        'en',
      );
    });
  });

  it('a new section is not made in a section with a name, and not anywhere else', async () => {
    for (const [l, texts] of [
      [
        'ja',
        [
          'フッターに部品を1つ追加して',
          'お客様の声の部品によくある質問の部品を追加して',
          '「お客様の声」によくある質問を追加して',
          'チームの部品によくある質問を追加して',
        ],
      ],
      [
        'en',
        [
          'Add a FAQ section to the footer',
          'Add a FAQ section to our services',
          'Add a FAQ section to the team section',
          'Add a FAQ to "Testimonials"',
          'In the footer, add a FAQ section',
          'Add a section to the footer',
        ],
      ],
      [
        'ko',
        [
          '푸터에 자주 묻는 질문 섹션을 추가해 주세요',
          '팀 섹션에 자주 묻는 질문 섹션을 추가해 주세요',
          '후기에 자주 묻는 질문을 추가해 주세요',
        ],
      ],
    ] as const)
      for (const t of texts.map(seen))
        for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
          await asks(fixture, t, { scope }, [[add('faq')], [add('text')]], l);
          expect(reasonOn(fixture(), t, scope, l)?.reason, t).toBe('section_in_section');
        }
  });

  describe('controls: words before "に", "to" and "에" that name no section', () => {
    // Places, times, manners, readers, pages, lists: the part goes where it goes without these words
    const PLAIN: Record<'item' | 'button', Record<Loc, string[]>> = {
      item: {
        ja: [
          '最後に項目を追加して',
          '新たに項目を追加して',
          '同時に項目も追加して',
          '適当に項目を追加して',
          'いい感じに項目を追加して',
          'ここに項目を1つ追加して',
          'このページに項目を追加して',
          'このサイトに項目を追加して',
          '一覧に項目を追加して',
          'リストに項目を追加して',
          '項目一覧に項目を追加して',
          '特長一覧に項目を追加して',
          'お客様にわかりやすい項目を追加して',
          'お客様向けに項目を追加して',
          '法人向けに項目を追加して',
          '項目を最後に追加して',
          '項目を1つ最後に追加して',
          '項目をリストに追加して',
          '項目をページに追加して',
          '保証の項目を追加して',
          'サービスの項目を追加して',
          'トップページの特長に項目を追加して',
          '空いているところに項目を追加して',
          '見やすくして最後に項目を追加して',
          'お客様に説明しやすい項目を追加して',
          '初心者にもわかるように項目を追加して',
          'お客様に選ばれる理由の項目を追加して',
          '環境に配慮した項目を追加して',
          '新商品の発売に合わせて項目を追加して',
          '資料に書いてある項目を追加して',
          'すぐに使えるという項目を追加して',
        ],
        en: [
          'Add an item to the page',
          'Add an item to the site',
          'Add an item to the list',
          'Add an item to the end',
          'Add an item to the end of the list',
          'Add an item to the features list',
          'Add an item to the product features',
          'Add an item to the key features',
          'Add an item to the left column',
          'Add an item to this section',
          'Add an item to the current section',
          'Add an item to explain our services',
          'Add an item about our team',
          'Add an item about safety in the workplace',
          'Add an item for beginners',
          'In addition, add an item',
          'In the meantime, add an item',
          'Add one more item to the features, thanks',
          'Add an item to the features on the home page',
          'Add an item on the environment',
          'Add an item on the topic of safety',
          'Add an item at your discretion',
          'Add an item as soon as possible',
          'Add an item to help customers choose',
          'Add an item to match our branding',
          'Add an item in line with the brand',
          'Add an item with a focus on the environment',
        ],
        ko: [
          '마지막에 항목을 추가해 주세요',
          '꼭 마지막에 항목을 추가해 주세요',
          '항목을 하나 맨 끝에 추가해 주세요',
          '나중에 항목을 추가해 주세요',
          '여기에 항목을 추가해 주세요',
          '이 페이지에 항목을 추가해 주세요',
          '사이트에 항목을 추가해 주세요',
          '목록에 항목을 추가해 주세요',
          '특징 목록에 항목을 추가해 주세요',
          '생활에 필요한 항목을 추가해 주세요',
          '고객을 위해 항목을 추가해 주세요',
          '항목을 새로 추가해 주세요',
          '보증에 관해 설명하는 항목을 추가해 주세요',
          '신제품 출시에 맞춰 항목을 추가해 주세요',
          '안내서에 나온 항목을 추가해 주세요',
          '사실에 근거해 항목을 추가해 주세요',
          '환경에 좋은 항목을 추가해 주세요',
          '상황에 따라 항목을 추가해 주세요',
          '고객에게 설명하는 항목을 추가해 주세요',
        ],
      },
      button: {
        ja: [
          '新たにボタンを追加して',
          '目立つようにボタンを追加して',
          'いい感じにボタンを追加して',
          'トップページにボタンを追加して',
          'ホームページにボタンを追加して',
          'LPにボタンを追加して',
          '見出しの下にボタンを追加して',
          '法人のお客様向けにボタンを追加して',
          '空いているところにボタンを追加して',
          'わかりやすい場所にボタンを追加して',
          'すぐに問い合わせできるようにボタンを追加して',
        ],
        en: [
          'Add a button to the page',
          'Add a button to the home page',
          'Add a button to the right',
          'Add a button to book a demo',
          'Add a button to contact us',
          'Add a button to see products',
          'Add a button to view all products',
          'Add a button to learn more',
          'Add a button to make it easier to contact us',
          'Add a button for more information',
          'Add a button on the left',
        ],
        ko: [
          '홈페이지에 버튼을 추가해 주세요',
          '사이트에 버튼을 추가해 주세요',
          '이 페이지에 버튼을 추가해 주세요',
          '눈에 띄게 버튼을 추가해 주세요',
          '눈에 잘 띄는 버튼을 추가해 주세요',
          '잘 보이는 곳에 버튼을 추가해 주세요',
        ],
      },
    };
    for (const l of LANGS) {
      for (const t of PLAIN.item[l].map(seen))
        it(`item ${l}: "${t}"`, async () => {
          for (const scope of [`page:${HOME}`, `section:${FEAT}`]) {
            await accepts(fixture, t, { scope }, [withItems(fixture(), item())], l);
            await rejects(fixture, t, { scope }, [['a new section', [add('features')]]], l);
          }
        });
      for (const t of PLAIN.button[l].map(seen))
        it(`button ${l}: "${t}"`, async () => {
          for (const scope of [`page:${HOME}`, `section:${HERO}`])
            await accepts(fixture, t, { scope }, [button], l);
        });
    }
  });

  it('the questions: every example works', async () => {
    const inQuotes = (q: string, l: Loc) =>
      [...q.matchAll(l === 'ja' ? /「([^」]+)」のように|「([^」]+)」、/g : /"([^"…]+)"/g)].map(
        (m) => m[1] ?? m[2]!,
      );
    for (const [l, t] of [
      ['ja', '各項目に説明を追加して'],
      ['en', 'Add a description to each item'],
      ['ko', '각 항목에 설명을 추가해 주세요'],
    ] as const) {
      const again = inQuotes(reasonOn(fixture(), t, `page:${HOME}`, l)!.question, l);
      expect(again.length, l).toBe(2);
      for (const x of again)
        expect(reasonOn(fixture(), seen(x), `page:${HOME}`, l)?.question ?? 'a contract', x).toBe(
          'a contract',
        );
    }
    // The heading in the example is one of a section that can receive the part
    for (const [l, t, heading, again] of [
      ['ja', 'お客様の声に項目を追加して', '特長', '「特長」に項目を追加して'],
      ['en', 'Add an item to the testimonials', '特長', 'Add an item to "特長"'],
      ['ko', '후기에 항목을 추가해 주세요', '特長', '"特長"에 항목을 추가해 주세요'],
      [
        'en',
        'Add a button to the footer',
        '空間を照らす、静かな光',
        'Add a button to "空間を照らす、静かな光"',
      ],
    ] as const) {
      expect(reasonOn(fixture(), t, `page:${HOME}`, l)?.question, t).toContain(heading);
      expect(reasonOn(fixture(), seen(again), `page:${HOME}`, l), again).toBeNull();
    }
  });

  describe('a change, a move, a hide or a removal names the section', () => {
    // Only additions looked the name up. Every other change fell back to the selected section, or to the main heading or button
    // of the page: "Delete the testimonials section" removed the features when they were selected
    const CALL = 'sec_call000001';
    const SHOP = 'sec_shop000001';
    const IMAGE = '11111111-1111-4111-8111-111111111111';
    const NEW_IMAGE = '22222222-2222-4222-8222-222222222222';
    const MORE: Record<Loc, Record<'call' | 'shop', string>> = {
      ja: { call: '無料相談', shop: '店舗紹介' },
      en: { call: 'Free consultation', shop: 'Our shop' },
      ko: { call: '무료 상담', shop: '매장 소개' },
    };
    /** The same page, also with a button and an image in sections that have a name */
    const full = (l: Loc) => () => {
      const d = rich(l)();
      props(d, HERO).media = { assetId: IMAGE };
      (props(d, VOICE).items as Props[]).push({
        id: 'itm_voic000002',
        title: 'LAST',
        body: 'LAST',
      });
      d.pages
        .find((p) => p.id === HOME)!
        .sections.push(
          Section.parse({
            id: CALL,
            type: 'cta',
            props: { heading: MORE[l].call, primary: cta('CALL') },
          }),
          Section.parse({
            id: SHOP,
            type: 'hero',
            props: { heading: MORE[l].shop, media: { assetId: IMAGE } },
          }),
        );
      return d;
    };
    /** The same page with one list of features and one main visual, so that the words for these types are clear */
    const mixed = (l: Loc) => () => {
      const d = full(l)();
      const home = d.pages.find((p) => p.id === HOME)!;
      home.sections = home.sections
        .filter((s) => s.id !== SHOP)
        .map((s) =>
          s.id === VOICE || s.id === SERVICE
            ? Section.parse({
                ...s,
                type: 'cases',
                props: {
                  heading: props(d, s.id).heading,
                  items: items(d, s.id).map(({ id, title, body }) => ({
                    id,
                    title,
                    summary: body,
                  })),
                },
              })
            : s,
        );
      return d;
    };
    const items = (d: Doc, id: string) => props(d, id).items as Props[];
    const drop = (sectionId: string) => ({ op: 'remove_section', pageId: HOME, sectionId });
    const headed = (id: string, heading = 'A') => update(id, { heading });
    const hide = (sectionId: string, device: 'mobile' | 'desktop' = 'mobile') => ({
      op: 'set_section_layout',
      pageId: HOME,
      sectionId,
      device,
      layout: { hidden: true },
    });
    const reversed = (d: Doc, id: string) => update(id, { items: [...items(d, id)].reverse() });
    const shorterItems = (d: Doc, id: string) => items(d, id).map((x) => ({ ...x, body: 'S' }));
    const shorter = (d: Doc, id: string) => update(id, { items: shorterItems(d, id) });
    const without = (d: Doc, id: string, title: string) =>
      update(id, { items: items(d, id).filter((x) => x.title !== title) });

    /** A run in which nothing is selected: the search returns the features, then the edit is asked for (twice if it is refused) */
    async function searched(doc: Doc, t: string, scope: string[] | null, ops: unknown[], l: Loc) {
      const calls: string[] = [];
      const targets = [
        ...new Set(ops.map((o) => `section:${(o as { sectionId: string }).sectionId}`)),
      ];
      const provider: InferenceProvider = {
        driver: 'scripted',
        model: 'scripted',
        revision: null,
        simulated: true,
        async complete(req) {
          calls.push(req.schemaName!);
          return {
            text: JSON.stringify(
              req.schemaName === 'site_locate'
                ? { status: 'ok', targets: [`section:${FEAT}`] }
                : { status: 'ok', summary: 'ok', targets, ops },
            ),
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
          instruction: t,
          scope,
          contentLocale: l,
          responseLocale: l,
          maxTokens: 1000,
          temperature: 0,
        });
        return { got: r.status as string, calls };
      } catch (err) {
        return { got: (err as { code?: string }).code ?? String(err), calls };
      }
    }

    interface Change {
      /** The section that the request names */
      id: string;
      texts: Record<Loc, string[]>;
      right: (d: Doc) => unknown[];
      wrong: (d: Doc) => Output[];
      /** What another section got on the site without this section */
      old: (d: Doc) => unknown[][];
    }
    const CHANGES: [what: string, Change][] = [
      [
        'removal',
        {
          id: VOICE,
          texts: {
            ja: [
              'お客様の声の部品を削除して',
              'お客様の声を削除して',
              'お客様の声セクションを消して',
              'お客様の声は削除して',
            ],
            en: [
              'Delete the testimonials section',
              'Delete the testimonials',
              'Remove our testimonials from the page',
              'Please remove the testimonials section, thanks',
            ],
            ko: [
              '고객 후기 섹션을 삭제해 주세요',
              '고객 후기를 삭제해 주세요',
              '고객 후기는 삭제해 주세요',
            ],
          },
          right: () => [drop(VOICE)],
          wrong: () => [
            ['the features are removed', [drop(FEAT)]],
            ['another section with a name is removed', [drop(SERVICE)]],
            ['two sections are removed', [drop(VOICE), drop(FEAT)]],
            ['another section is changed too', [drop(VOICE), headed(HERO)]],
            ['only its heading changes', [headed(VOICE)]],
          ],
          old: () => [[drop(FEAT)], [drop(HERO)], [drop(TEXT)]],
        },
      ],
      [
        'heading',
        {
          id: VOICE,
          texts: {
            ja: [
              'お客様の声の部品の見出しを「A」に変えて',
              'お客様の声の見出しを「A」に変えて',
              'お客様の声の部品は見出しを「A」に変えて',
            ],
            en: [
              'Change the heading of the testimonials section to "A"',
              'Change the testimonials heading to "A"',
              'Change the testimonials section\'s heading to "A"',
              'In the testimonials section, change the heading to "A"',
            ],
            ko: [
              '고객 후기 섹션의 제목을 "A"로 바꿔 주세요',
              '고객 후기의 제목을 "A"로 바꿔 주세요',
              '고객 후기 제목을 "A"로 바꿔 주세요',
              '고객 후기 섹션에서 제목을 "A"로 바꿔 주세요',
            ],
          },
          right: () => [headed(VOICE)],
          wrong: () => [
            ['the main heading', [headed(HERO)]],
            ['the heading of the features', [headed(FEAT)]],
            ['two headings', [headed(VOICE), headed(HERO)]],
            ['another wording', [headed(VOICE, 'B')]],
          ],
          old: () => [[headed(HERO)], [headed(FEAT)], [headed(TEXT)]],
        },
      ],
      [
        'move to the top',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声を一番上に移動して', 'お客様の声の部品を一番上に移動して'],
            en: ['Move the testimonials to the top', 'Move the testimonials section to the top'],
            ko: ['고객 후기를 맨 위로 옮겨 주세요', '고객 후기 섹션을 맨 위로 옮겨 주세요'],
          },
          right: () => [move(VOICE, 0)],
          wrong: () => [
            ['the features move', [move(FEAT, 0)]],
            ['another section with a name moves', [move(SERVICE, 0)]],
            ['another place', [move(VOICE, 1)]],
            ['two sections move', [move(FEAT, 0), move(VOICE, 0)]],
          ],
          old: () => [[move(FEAT, 0)], [move(TEXT, 0)]],
        },
      ],
      [
        'move next to a section named by its type',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声を本文の部品の上に移動して'],
            en: ['Move the testimonials above the text section'],
            ko: ['고객 후기를 본문 섹션 위로 옮겨 주세요'],
          },
          right: () => [move(VOICE, 2)],
          wrong: () => [
            ['the text moves', [move(TEXT, 0)]],
            ['another section moves', [move(SERVICE, 2)]],
            ['another place', [move(VOICE, 0)]],
          ],
          old: () => [[move(FEAT, 2)], [move(HERO, 1)], [move(TEXT, 0)]],
        },
      ],
      [
        'hiding on mobile',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声をスマホで非表示にして', 'スマホではお客様の声の部品を隠して'],
            en: ['Hide the testimonials on mobile', 'Hide the testimonials section on mobile'],
            ko: ['모바일에서 고객 후기를 숨겨 주세요', '고객 후기 섹션을 모바일에서 숨겨 주세요'],
          },
          right: () => [hide(VOICE)],
          wrong: () => [
            ['the features are hidden', [hide(FEAT)]],
            ['the main visual is hidden', [hide(HERO)]],
            ['two sections are hidden', [hide(VOICE), hide(FEAT)]],
            ['the other device', [hide(VOICE, 'desktop')]],
          ],
          old: () => [[hide(FEAT)], [hide(HERO)], [hide(TEXT)]],
        },
      ],
      [
        'removal of an item',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声の「LAST」の項目を削除して'],
            en: ['Delete the "LAST" item from the testimonials'],
            ko: ['고객 후기의 "LAST" 항목을 삭제해 주세요'],
          },
          right: (d) => [without(d, VOICE, 'LAST')],
          wrong: (d) => [
            ['another item', [without(d, VOICE, 'OLD')]],
            ['an item of the features', [without(d, FEAT, '調光')]],
            ['the section', [drop(VOICE)]],
          ],
          old: (d) => [[without(d, FEAT, '調光')], [drop(FEAT)]],
        },
      ],
      [
        'order of the items',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声の項目の順番を入れ替えて', 'お客様の声の部品の項目の順番を入れ替えて'],
            en: ['Reorder the items in the testimonials'],
            ko: ['고객 후기의 항목 순서를 바꿔 주세요'],
          },
          right: (d) => [reversed(d, VOICE)],
          wrong: (d) => [
            ['the items of the features', [reversed(d, FEAT)]],
            ['both lists', [reversed(d, VOICE), reversed(d, FEAT)]],
          ],
          old: (d) => [[reversed(d, FEAT)]],
        },
      ],
      [
        'label of a button',
        {
          id: CALL,
          texts: {
            ja: [
              '無料相談のボタンの文言を「A」に変えて',
              '無料相談の部品のボタンの文言を「A」に変えて',
            ],
            en: [
              'Change the button label in the free consultation section to "A"',
              'Change the button label of the free consultation section to "A"',
            ],
            ko: [
              '무료 상담의 버튼 문구를 "A"로 바꿔 주세요',
              '무료 상담 섹션의 버튼 문구를 "A"로 바꿔 주세요',
            ],
          },
          right: () => [update(CALL, { primary: cta('A') })],
          wrong: () => [
            ['the main button', [update(HERO, { primaryCta: cta('A') })]],
            ['the heading', [headed(CALL)]],
            ['another link', [update(CALL, { primary: cta('A', PROD) })]],
          ],
          old: () => [[update(HERO, { primaryCta: cta('A') })]],
        },
      ],
      [
        'image',
        {
          id: SHOP,
          texts: {
            ja: ['店舗紹介の画像を差し替えて', '店舗紹介の部品の画像を差し替えて'],
            en: [
              'Replace the image of the "Our shop" section',
              'Replace the image in the "Our shop" section',
            ],
            ko: ['매장 소개의 이미지를 교체해 주세요', '매장 소개 섹션의 이미지를 교체해 주세요'],
          },
          right: () => [update(SHOP, { media: { assetId: NEW_IMAGE } })],
          wrong: () => [
            ['the main image', [update(HERO, { media: { assetId: NEW_IMAGE } })]],
            [
              'both images',
              [HERO, SHOP].map((id) => update(id, { media: { assetId: NEW_IMAGE } })),
            ],
          ],
          old: () => [[update(HERO, { media: { assetId: NEW_IMAGE } })]],
        },
      ],
      [
        'the whole section',
        {
          id: VOICE,
          texts: {
            ja: ['お客様の声の部品をもっと短くして'],
            en: ['Make the testimonials section shorter'],
            ko: ['고객 후기 섹션을 더 짧게 해 주세요'],
          },
          right: (d) => [shorter(d, VOICE)],
          wrong: (d) => [
            ['the features', [shorter(d, FEAT)]],
            ['the features too', [shorter(d, VOICE), shorter(d, FEAT)]],
            ['the features are removed', [shorter(d, VOICE), drop(FEAT)]],
          ],
          old: (d) => [[shorter(d, FEAT)], [update(HERO, { subheading: 'S' })]],
        },
      ],
    ];
    /** The site without these sections, with an image that a wrong output could change */
    const bare = () => {
      const d = fixture();
      props(d, HERO).media = { assetId: IMAGE };
      return d;
    };
    for (const [what, c] of CHANGES)
      for (const l of LANGS) {
        const doc = full(l);
        for (const t of c.texts[l].map(seen)) {
          for (const scope of [`page:${HOME}`, `section:${c.id}`])
            it(`${what} ${l} ${scope}: "${t}" is the change of that section only`, async () => {
              await accepts(doc, t, { scope }, c.right(doc()), l);
              // Outside the selection nothing can change anyway
              if (scope.startsWith('page:')) await rejects(doc, t, { scope }, c.wrong(doc()), l);
            });
          it(`${what} ${l}: "${t}" with nothing selected, and a search that returns another section`, async () => {
            for (const scope of [null, ['site']]) {
              const calls = ['site_locate', 'site_edit'];
              expect(await searched(doc(), t, scope, c.right(doc()), l)).toEqual({
                got: 'applied',
                calls,
              });
              for (const [name, ops] of c.wrong(doc()))
                expect(await searched(doc(), t, scope, ops, l), `${t} <- ${name}`).toEqual({
                  got: 'ai_out_of_scope',
                  calls: [...calls, 'site_edit'],
                });
            }
          });
          it(`${what} ${l}: "${t}" asks when another section or page is selected`, async () => {
            for (const scope of [`section:${FEAT}`, `section:${HERO}`, `page:${CONT}`])
              await asks(doc, t, { scope }, [c.right(doc()), ...c.old(doc())], l);
          });
          it(`${what} ${l}: "${t}" asks when no section has the name`, async () => {
            for (const scope of [
              `page:${HOME}`,
              `section:${FEAT}`,
              `section:${HERO}`,
              `section:${TEXT}`,
              `page:${CONT}`,
            ])
              await asks(bare, t, { scope }, c.old(bare()), l);
            for (const scope of [null, ['site']])
              expect(await searched(bare(), t, scope, c.old(bare())[0]!, l), t).toEqual({
                got: 'needs_input',
                calls: ['site_locate'],
              });
          });
          it(`${what} ${l}: "${t}" asks when two sections have the name`, async () => {
            const twice = () => {
              const d = doc();
              props(d, TEXT).heading = props(d, c.id).heading;
              return d;
            };
            await asks(twice, t, { scope: `page:${HOME}` }, [c.right(twice())], l);
            // The selection decides which of them is meant
            await accepts(twice, t, { scope: `section:${c.id}` }, c.right(twice()), l);
          });
        }
      }

    it('the question says which section was not found', () => {
      for (const l of LANGS)
        for (const [, c] of CHANGES)
          for (const t of c.texts[l]) {
            const name =
              c.id === CALL ? MORE[l].call : c.id === SHOP ? MORE[l].shop : HEADINGS[l].voice;
            const q = reasonOn(bare(), t, `page:${HOME}`, l);
            expect(q?.reason, t).toBe('section_not_found');
            expect(q?.question.toLowerCase(), t).toContain(name.replace(/^Our /, '').toLowerCase());
          }
    });

    it('the contract holds nothing of another section', () => {
      for (const l of LANGS)
        for (const [, c] of CHANGES)
          for (const t of c.texts[l]) {
            const d = full(l)();
            const r = resolveEditContract(editIntent(t, d), {
              userScope: [`page:${HOME}`],
              allowedPaths: null,
              focus: [`page:${HOME}`],
              doc: d,
              responseLocale: l,
              contentLocale: l,
            });
            expect('contract' in r, t).toBe(true);
            if (!('contract' in r)) continue;
            const { permit, membership, presence, literals, values, positions } = r.contract;
            const said = JSON.stringify([
              permit,
              membership,
              presence,
              literals,
              values,
              positions.map((p) => p.ids),
            ]);
            expect(new Set(said.match(/sec_\w+/g) ?? [c.id]), t).toEqual(new Set([c.id]));
          }
    });

    describe('other wordings of the same changes', () => {
      // Not every wording is read: a rare one is asked about. But only the section that a request names ever changes, and without that
      // section, or with another one selected, every wording is asked about
      const bothDevices = (id: string) => (['mobile', 'desktop'] as const).map((d) => hide(id, d));
      const reworded = (d: Doc, id: string, from: string) =>
        update(id, {
          items: items(d, id).map((x) => (x.title === from ? { ...x, title: 'NEW' } : x)),
        });
      /** The right output is saved and every wrong one refused, or every output is asked about */
      async function only(
        doc: () => Doc,
        t: string,
        sel: Selection,
        right: unknown[],
        wrong: Output[],
        l: Loc,
      ) {
        const r = await run(doc(), t, sel, right, l, l);
        if (!r.calls) return asks(doc, t, sel, [right, ...wrong.map(([, ops]) => ops)], l);
        expect(r, t).toMatchObject({ got: 'applied', calls: 1 });
        await rejects(doc, t, sel, wrong, l);
      }
      /** The same for a request about the section VOICE, on the site with it and on the site without it */
      async function onlyNamed(
        text: string,
        right: (d: Doc) => unknown[],
        wrong: (d: Doc) => Output[],
        l: Loc,
        id = VOICE,
      ) {
        const [t, doc] = [seen(text), full(l)];
        const outputs = [right(doc()), ...wrong(doc()).map(([, ops]) => ops)];
        await only(doc, t, { scope: `page:${HOME}` }, right(doc()), wrong(doc()), l);
        await only(doc, t, { scope: `section:${id}` }, right(doc()), [], l);
        for (const scope of [`section:${FEAT}`, `section:${HERO}`])
          await asks(doc, t, { scope }, outputs, l);
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`])
          await asks(bare, t, { scope }, outputs, l);
      }
      const HEADING: Output[] = [
        ['the main heading', [headed(HERO)]],
        ['the heading of the features', [headed(FEAT)]],
        ['another wording', [headed(VOICE, 'B')]],
      ];
      type Wording = [
        what: string,
        right: (d: Doc) => unknown[],
        wrong: (d: Doc) => Output[],
        texts: Record<Loc, string[]>,
        id?: string,
      ];
      const WORDINGS: Wording[] = [
        [
          'removal',
          () => [drop(VOICE)],
          () => [
            ['the features', [drop(FEAT)]],
            ['another section with a name', [drop(SERVICE)]],
            ['the features too', [drop(VOICE), drop(FEAT)]],
          ],
          {
            ja: [
              'お客様の声の部品はもういらないので削除して',
              'お客様の声、もういらないです。削除してください',
              'お客様の声が古いです。削除してください。',
              'お客様の声だけ削除して',
              'お客様の声、削除して',
              'お客様の声の削除をお願いします',
              'お客様の声を取り除いて',
              'お客様の声を撤去して',
              'お客様の声についての部品を削除して',
              '「お客様の声」というセクションを削除して',
              'トップページの「お客様の声」を削除して',
              'まず「お客様の声」、削除して',
              'お客様の声を隠すのではなく、削除して',
            ],
            en: [
              'The testimonials should be removed',
              'Could you delete the testimonials section?',
              'I want the testimonials section removed',
              "We don't need the testimonials section anymore, delete it",
              'We no longer need the testimonials. Please remove them.',
              'The testimonials are outdated and should be deleted',
              'Testimonials: remove',
              'Remove all the testimonials',
              'Delete the section called Testimonials',
              'Delete the section about testimonials',
              'On the homepage, delete the testimonials section',
              'Get rid of the testimonials',
              'Take the testimonials off the page',
              "Don't hide the testimonials, delete them",
            ],
            ko: [
              '고객 후기 섹션은 이제 필요 없으니 삭제해 주세요',
              '고객 후기가 오래됐어요. 삭제해 주세요.',
              '고객 후기만 삭제해 주세요',
              '고객 후기, 삭제해 주세요',
              '고객 후기 부분을 삭제해 주세요',
              '"고객 후기"라는 섹션을 삭제해 주세요',
              '고객 후기에 대한 섹션을 삭제해 주세요',
              '메인 페이지에서 고객 후기를 삭제해 주세요',
              '고객 후기를 빼 주세요',
              '고객 후기를 숨기지 말고 삭제해 주세요',
            ],
          },
        ],
        [
          'move to the top',
          () => [move(VOICE, 0)],
          () => [
            ['the features', [move(FEAT, 0)]],
            ['another section with a name', [move(SERVICE, 0)]],
            ['another place', [move(VOICE, 1)]],
            ['it is removed', [drop(VOICE)]],
          ],
          {
            ja: [
              'お客様の声を一番上に',
              'お客様の声を一番上に持ってきて',
              'お客様の声が最初に来るようにして',
              '一番上にお客様の声を移動して',
              'お客様の声が目立ちません。一番上に移動して。',
              'お客様の声を隠さずに、一番上に移動して',
            ],
            en: [
              'Put the testimonials at the top',
              'The testimonials should come first',
              'I want the testimonials at the top',
              'Testimonials first',
              "The testimonials don't stand out. Move them to the top.",
              "Don't hide the testimonials. Move them to the top.",
            ],
            ko: [
              '고객 후기를 맨 위에 놓아 주세요',
              '고객 후기가 맨 위로 오게 해 주세요',
              '맨 위로 고객 후기를 옮겨 주세요',
              '고객 후기는 숨기지 마세요. 맨 위로 옮겨 주세요.',
            ],
          },
        ],
        [
          'move next to another section with a name',
          () => [move(VOICE, 4)],
          () => [
            ['the other one', [move(SERVICE, 0)]],
            ['the features', [move(FEAT, 4)]],
            ['another place', [move(VOICE, 0)]],
          ],
          {
            ja: [
              'お客様の声をサービス内容の下に移動して',
              'お客様の声をサービス内容の下に置いて',
              'サービス内容の下にお客様の声を移動して',
              'お客様の声とサービス内容を入れ替えて',
            ],
            en: [
              'Move the testimonials below our services',
              'I want the testimonials below our services',
              'Swap the testimonials with our services',
            ],
            ko: [
              '고객 후기를 서비스 안내 아래로 옮겨 주세요',
              '서비스 안내 아래로 고객 후기를 옮겨 주세요',
              '고객 후기와 서비스 안내의 순서를 바꿔 주세요',
            ],
          },
        ],
        [
          'hiding',
          () => bothDevices(VOICE),
          () => [
            ['the features', bothDevices(FEAT)],
            ['the features too', [...bothDevices(VOICE), ...bothDevices(FEAT)]],
            ['the section is removed', [drop(VOICE)]],
          ],
          {
            ja: ['お客様の声を非表示に', 'お客様の声を見えないようにして', 'お客様の声も隠して'],
            en: [
              'The testimonials should be hidden',
              "Don't show the testimonials",
              'Turn off the testimonials',
            ],
            ko: ['고객 후기는 숨겨 주세요', '고객 후기가 안 보이게 해 주세요'],
          },
        ],
        [
          'hiding on mobile',
          () => [hide(VOICE)],
          () => [
            ['the features', [hide(FEAT)]],
            ['the other device', [hide(VOICE, 'desktop')]],
            ['the operation that is ruled out', [drop(VOICE)]],
          ],
          {
            ja: [
              'スマホだけお客様の声を隠して',
              'お客様の声はスマホでは隠して',
              'お客様の声は削除しないで、スマホで隠して',
            ],
            en: [
              'On mobile, hide the testimonials',
              "The testimonials shouldn't be visible on mobile",
              "Don't delete the testimonials, hide them on mobile",
              'Hide the testimonials on mobile instead of deleting them',
            ],
            ko: [
              '모바일에서만 고객 후기를 숨겨 주세요',
              '고객 후기는 모바일에서 숨겨 주세요',
              '고객 후기를 삭제하지 말고 모바일에서 숨겨 주세요',
              '고객 후기를 삭제하는 대신 모바일에서 숨겨 주세요',
            ],
          },
        ],
        [
          'heading',
          () => [headed(VOICE)],
          () => HEADING,
          {
            ja: [
              'お客様の声の見出しは「A」にして',
              'お客様の声：見出しを「A」に変えて',
              'お客様の声だけ見出しを「A」に変えて',
              'お客様の声は、見出しを「A」に変えて',
              'お客様の声について、見出しを「A」に変えて',
              'お客様の声の部品で、見出しを「A」に変えて',
              'お客様の声の中の見出しを「A」に変えて',
              'お客様の声のタイトルを「A」に変えて',
              'トップページの「お客様の声」の見出しを「A」に変えて',
              '見出しを「お客様の声」から「A」に変えて',
              'お客様の声の部品を開いて、見出しを「A」に変えて',
            ],
            en: [
              'The testimonials heading should be "A"',
              'Testimonials: change the heading to "A"',
              'In the testimonials: change the heading to "A"',
              'For the testimonials section, change the heading to "A"',
              'As for the testimonials, change the heading to "A"',
              'Under the "Testimonials" section, change the heading to "A"',
              'Change the testimonials\' heading to "A"',
              'Change the title of the testimonials to "A"',
              'Change the heading from "Testimonials" to "A"',
              'Go to the testimonials section and change the heading to "A"',
            ],
            ko: [
              '고객 후기의 제목은 "A"로 해 주세요',
              '고객 후기: 제목을 "A"로 바꿔 주세요',
              '고객 후기에서 제목을 "A"로 바꿔 주세요',
              '고객 후기는 제목을 "A"로 바꿔 주세요',
              '고객 후기 섹션에 있는 제목을 "A"로 바꿔 주세요',
              '고객 후기의 타이틀을 "A"로 바꿔 주세요',
              '제목을 "고객 후기"에서 "A"로 바꿔 주세요',
              '고객 후기 섹션을 선택하고, 제목을 "A"로 바꿔 주세요',
            ],
          },
        ],
        [
          'a wording in it',
          (d) => [reworded(d, VOICE, 'OLD')],
          (d) => [
            ['a wording of the features', [reworded(d, FEAT, '調光')]],
            ['the main heading', [headed(HERO, 'NEW')]],
          ],
          {
            ja: [
              'お客様の声の「OLD」を「NEW」に変えて',
              'トップページの「お客様の声」の「OLD」を「NEW」に変えて',
            ],
            en: [
              'Change "OLD" in the testimonials section to "NEW"',
              'In the testimonials, change "OLD" to "NEW"',
            ],
            ko: ['고객 후기의 "OLD"를 "NEW"로 바꿔 주세요'],
          },
        ],
        [
          'the whole section',
          (d) => [shorter(d, VOICE)],
          (d) => [
            ['the features', [shorter(d, FEAT)]],
            ['the features too', [shorter(d, VOICE), shorter(d, FEAT)]],
            ['another section with a name', [shorter(d, SERVICE)]],
            ['the main visual', [update(HERO, { subheading: 'S' })]],
          ],
          {
            ja: [
              'お客様の声をもっと短くして',
              'まず「お客様の声」、短くして',
              'お客様の声の口調をやわらかくして',
              'お客様の声が目立つようにして',
              'お客様の声が長すぎます。短くしてください。',
              'お客様の声をもっと短くしたい',
              'お客様の声は削除しないで。短くして。',
              'サービス内容が目立つように、お客様の声を短くして',
              'お客様の声はサービス内容より短くして',
              'お客様の声を短くしてください。サービス内容はそのままにしてください。',
            ],
            en: [
              'Shorten the testimonials',
              'Improve the wording of the testimonials',
              'Make the testimonials stand out',
              'Proofread the testimonials',
              'The testimonials are too long. Make them shorter.',
              'I want the testimonials to be shorter',
              'Do not delete the testimonials. Shorten them instead.',
              'Shorten the testimonials so our services get more attention',
              'Rewrite the testimonials in the tone of our services',
              'Shorten the testimonials. Keep our services as they are.',
            ],
            ko: [
              '고객 후기를 더 짧게 해 주세요',
              '고객 후기의 말투를 부드럽게 해 주세요',
              '고객 후기 눈에 띄게 해 주세요',
              '고객 후기가 너무 깁니다. 짧게 해 주세요.',
              '고객 후기를 더 짧게 하고 싶어요',
              '고객 후기는 삭제하지 말고, 짧게 해 주세요.',
              '서비스 안내가 눈에 띄도록 고객 후기를 짧게 해 주세요',
            ],
          },
        ],
        [
          'label of a button',
          () => [update(CALL, { primary: cta('A') })],
          () => [
            ['the main button', [update(HERO, { primaryCta: cta('A') })]],
            ['the heading', [headed(CALL)]],
          ],
          {
            ja: ['無料相談の予約ボタンの文言を「A」に変えて'],
            en: ['Change the consultation section\'s booking button to "A"'],
            ko: ['무료 상담의 예약 버튼 문구를 "A"로 바꿔 주세요'],
          },
          CALL,
        ],
        [
          'image',
          () => [update(SHOP, { media: { assetId: NEW_IMAGE } })],
          () => [['the main image', [update(HERO, { media: { assetId: NEW_IMAGE } })]]],
          {
            ja: ['店舗紹介の写真を変えて', '店舗紹介で画像を差し替えて'],
            en: ['In the "Our shop" section, replace the image'],
            ko: ['매장 소개 사진을 바꿔 주세요', '매장 소개에서 이미지를 교체해 주세요'],
          },
          SHOP,
        ],
      ];
      for (const [what, right, wrong, texts, id] of WORDINGS)
        for (const l of LANGS)
          for (const t of texts[l])
            it(`${what} ${l}: "${t}" changes that section only, or is asked about`, () =>
              onlyNamed(t, right, wrong, l, id));

      it('more than one section by name in one change is asked about', async () => {
        const T: Record<Loc, string[]> = {
          ja: [
            'お客様の声とサービス内容を隠して',
            'お客様の声・サービス内容を隠して',
            'お客様の声、サービス内容を隠して',
            'お客様の声と一緒にサービス内容も隠して',
            'お客様の声かサービス内容を隠して',
            'お客様の声、特長、サービス内容を隠して',
            '特長とお客様の声を隠して',
            'お客様の声とパートナーを隠して',
            'お客様の声とサービス内容を短くして',
            'お客様の声の見出しとサービス内容の本文を短くして',
            'お客様の声を特長とサービス内容の間に移動して',
            '特長をお客様の声とサービス内容の間へ移動して',
          ],
          en: [
            'Hide the testimonials and our services',
            'Hide the testimonials, and our services',
            'Hide the testimonials along with our services',
            'Hide not only the testimonials but also our services',
            'Hide the testimonials or our services',
            'Hide the testimonials, the features and our services',
            'Hide the features and the testimonials',
            'Hide the testimonials and our partners',
            'Make the testimonials and our services shorter',
            'Make the heading of the testimonials and the text of our services shorter',
            'Move the testimonials between the features and our services',
            'Move the features between the testimonials and our services',
          ],
          ko: [
            '고객 후기와 서비스 안내를 숨겨 주세요',
            '고객 후기, 서비스 안내를 숨겨 주세요',
            '고객 후기와 함께 서비스 안내도 숨겨 주세요',
            '고객 후기나 서비스 안내를 숨겨 주세요',
            '고객 후기, 특징, 서비스 안내를 숨겨 주세요',
            '특징과 고객 후기를 숨겨 주세요',
            '고객 후기와 파트너를 숨겨 주세요',
            '고객 후기와 서비스 안내를 짧게 해 주세요',
            '고객 후기의 제목과 서비스 안내의 본문을 짧게 해 주세요',
            '고객 후기를 특징과 서비스 안내 사이로 옮겨 주세요',
          ],
        };
        for (const l of LANGS)
          for (const t of T[l].map(seen))
            for (const doc of [full(l), mixed(l), bare])
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                await asks(
                  doc,
                  t,
                  { scope },
                  [
                    bothDevices(VOICE),
                    bothDevices(FEAT),
                    [move(VOICE, 2)],
                    [move(FEAT, 3)],
                    [headed(HERO)],
                    [headed(VOICE)],
                  ],
                  l,
                );
      });

      it('two changes in one request: each of them belongs to its own section, or they are asked about', async () => {
        const TWO: [Record<Loc, string[]>, (d: Doc) => unknown[], (d: Doc) => Output[]][] = [
          [
            {
              ja: [
                'お客様の声を隠して、サービス内容を短くして',
                'お客様の声を隠して。サービス内容を短くして。',
              ],
              en: [
                'Hide the testimonials and shorten our services',
                'Hide the testimonials. Shorten our services.',
              ],
              ko: ['고객 후기를 숨기고, 서비스 안내를 짧게 해 주세요'],
            },
            (d) => [...bothDevices(VOICE), shorter(d, SERVICE)],
            (d) => [
              ['the second one on the first section', [...bothDevices(VOICE), shorter(d, VOICE)]],
              ['swapped', [...bothDevices(SERVICE), shorter(d, VOICE)]],
              ['the features', [...bothDevices(FEAT), shorter(d, SERVICE)]],
              ['nothing is hidden', [shorter(d, SERVICE)]],
            ],
          ],
          [
            {
              ja: ['お客様の声を短くして、見出しを「A」に変えて'],
              en: ['Shorten the testimonials and change the heading to "A"'],
              ko: ['고객 후기를 짧게 하고 제목을 "A"로 바꿔 주세요'],
            },
            (d) => [update(VOICE, { heading: 'A', items: shorterItems(d, VOICE) })],
            (d) => [
              ['the main heading', [shorter(d, VOICE), headed(HERO)]],
              ['the heading of the features', [shorter(d, VOICE), headed(FEAT)]],
              ['another wording', [shorter(d, VOICE), headed(VOICE, 'B')]],
            ],
          ],
          [
            {
              ja: ['見出しを「A」に変えて、お客様の声を短くして'],
              en: ['Change the heading to "A" and shorten the testimonials'],
              ko: ['제목을 "A"로 바꾸고, 고객 후기를 짧게 해 주세요'],
            },
            (d) => [headed(HERO), shorter(d, VOICE)],
            (d) => [
              ['the heading of the other section', [headed(VOICE), shorter(d, VOICE)]],
              ['the features', [headed(HERO), shorter(d, FEAT)]],
            ],
          ],
        ];
        for (const [texts, right, wrong] of TWO)
          for (const l of LANGS)
            for (const t of texts[l].map(seen)) {
              const doc = full(l);
              await only(doc, t, { scope: `page:${HOME}` }, right(doc()), wrong(doc()), l);
              await asks(doc, t, { scope: `section:${FEAT}` }, [right(doc())], l);
              const outputs = [bothDevices(FEAT), [headed(HERO)], [shorter(bare(), FEAT)]];
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                await asks(bare, t, { scope }, outputs, l);
            }
      });

      it('something above a section, or one of the things in it, is asked about', async () => {
        const T: Record<Loc, string[]> = {
          ja: [
            'お客様の声の上の見出しを「A」に変えて',
            '「お客様の声」の上の見出しを「A」に変えて',
            'お客様の声の部品の下にあるボタンを削除して',
            '最後のお客様の声を削除して',
            'お客様の声の文言を削除して',
          ],
          en: [
            'Change the heading above the testimonials to "A"',
            'Change the heading above "Testimonials" to "A"',
            'Remove the button below the testimonials section',
            'Delete the first testimonial',
          ],
          ko: [
            '고객 후기 위의 제목을 "A"로 바꿔 주세요',
            '"고객 후기" 위의 제목을 "A"로 바꿔 주세요',
            '고객 후기 섹션 아래에 있는 버튼을 삭제해 주세요',
            '두 번째 고객 후기를 삭제해 주세요',
          ],
        };
        const outputs = [
          [headed(VOICE)],
          [headed(HERO)],
          [headed(FEAT)],
          [drop(VOICE)],
          [drop(FEAT)],
          [update(HERO, { primaryCta: null })],
        ];
        for (const l of LANGS)
          for (const t of T[l].map(seen))
            for (const doc of [full(l), bare])
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                await asks(doc, t, { scope }, outputs, l);
      });

      it('a section that stays, or is only mentioned, is asked about unless it is selected', async () => {
        const T: Record<Loc, string[]> = {
          ja: [
            'お客様の声が長いので、見出しを「A」に変えて',
            'お客様の声は良いですね。見出しを「A」に変えて',
            'お客様の声が目立つように、見出しを「A」に変えて',
            'お客様の声を活かして、見出しを「A」に変えて',
          ],
          en: [
            'The testimonials are too long, so change the heading to "A"',
            'Love the testimonials! Change the heading to "A"',
            'Change the heading to "A" so that the testimonials stand out',
            'Based on the testimonials, change the heading to "A"',
          ],
          ko: [
            '고객 후기가 길어서 제목을 "A"로 바꿔 주세요',
            '고객 후기가 좋네요. 제목을 "A"로 바꿔 주세요',
            '고객 후기를 활용해서 제목을 "A"로 바꿔 주세요',
          ],
        };
        for (const l of LANGS)
          for (const t of T[l].map(seen)) {
            for (const doc of [full(l), bare])
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                await asks(doc, t, { scope }, [[headed(HERO)], [headed(VOICE)], [headed(FEAT)]], l);
            await accepts(full(l), t, { scope: `section:${VOICE}` }, [headed(VOICE)], l);
          }
        const STAYS: Record<Loc, string[]> = {
          ja: ['お客様の声はもう不要です', 'お客様の声は変えないで', 'お客様の声はそのままで'],
          en: ['We no longer need the testimonials', 'Keep the testimonials'],
          ko: ['고객 후기는 이제 필요 없어요', '고객 후기는 그대로 두세요'],
        };
        for (const l of LANGS)
          for (const t of STAYS[l].map(seen))
            for (const doc of [full(l)(), bare()])
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                expect(reasonOn(doc, t, scope, l), t).not.toBeNull();
      });

      it('a section with an unknown name is asked about, whatever the request says of it', async () => {
        const T: Record<Loc, string[]> = {
          ja: [
            'パートナーの部品が古いです。削除してください。',
            'パートナーの部品が長いので見出しを「A」に変えて',
            'パートナーの部品を選んで見出しを「A」に変えて',
            '見出しをパートナーの部品で「A」に変えて',
            'パートナーの部品は削除しないで、スマホで隠して',
          ],
          en: [
            'The partners section is outdated. Delete it.',
            'The partners section is too long. Change the heading to "A"',
            'I want the partners section hidden',
            'I want to delete the partners',
            'The partners should be hidden',
            'Change the heading to "A" in the partners section',
            "Don't delete the partners section, hide it on mobile",
            "Don't delete the partners, hide them",
          ],
          ko: [
            '파트너 섹션이 오래됐어요. 삭제해 주세요.',
            '파트너 섹션이 깁니다. 제목을 "A"로 바꿔 주세요',
            '파트너 섹션이 길어서 제목을 "A"로 바꿔 주세요',
            '파트너 섹션을 선택하고 제목을 "A"로 바꿔 주세요',
            '제목을 "파트너" 섹션에서 "A"로 바꿔 주세요',
            '파트너 섹션은 삭제하지 마세요. 모바일에서 숨겨 주세요.',
            '파트너를 숨기고 싶어요',
          ],
        };
        const outputs = [[drop(FEAT)], [drop(HERO)], [headed(HERO)], [headed(FEAT)], [hide(FEAT)]];
        for (const l of LANGS)
          for (const t of T[l].map(seen))
            for (const doc of [bare, full(l)])
              for (const scope of [`page:${HOME}`, `section:${FEAT}`])
                await asks(doc, t, { scope }, outputs, l);
      });

      it('the name can be in another language than the request', async () => {
        const T: [Loc, string, unknown[], Loc][] = [
          ['en', 'Delete the お客様の声 section', [drop(VOICE)], 'ja'],
          ['en', 'Delete お客様の声', [drop(VOICE)], 'ja'],
          ['en', 'Move the お客様の声 section to the top', [move(VOICE, 0)], 'ja'],
          ['en', 'Hide the お客様の声 section on mobile', [hide(VOICE)], 'ja'],
          ['en', 'Change the heading of the お客様の声 section to "A"', [headed(VOICE)], 'ja'],
          ['en', 'Delete the 고객 후기 section', [drop(VOICE)], 'ko'],
          ['ja', 'Testimonialsの部品を削除して', [drop(VOICE)], 'en'],
          ['ja', 'Testimonialsを一番上に移動して', [move(VOICE, 0)], 'en'],
          ['ja', 'Testimonialsの見出しを「A」に変えて', [headed(VOICE)], 'en'],
          ['ko', 'Testimonials 섹션을 삭제해 주세요', [drop(VOICE)], 'en'],
          ['ko', 'Testimonials의 제목을 "A"로 바꿔 주세요', [headed(VOICE)], 'en'],
        ];
        for (const [l, t, right, site] of T) {
          await accepts(full(site), seen(t), { scope: `page:${HOME}` }, right, l);
          const wrong: Output[] = [
            ['the features are removed', [drop(FEAT)]],
            ['the main heading', [headed(HERO)]],
            ['the features move', [move(FEAT, 0)]],
          ];
          await rejects(full(site), t, { scope: `page:${HOME}` }, wrong, l);
          for (const scope of [`page:${HOME}`, `section:${FEAT}`])
            await asks(
              bare,
              t,
              { scope },
              wrong.map(([, ops]) => ops),
              l,
            );
        }
      });
    });

    describe('together with a change of a section named by its type', () => {
      interface Two {
        texts: Record<Loc, string[]>;
        right: (d: Doc) => unknown[];
        wrong: (d: Doc) => Output[];
      }
      const one = (d: Doc) => into(d, FEAT, item());
      const TWO: [what: string, Two][] = [
        [
          'an item for the features, and a removal',
          {
            texts: {
              ja: [
                '特長に項目を追加して、お客様の声の部品を削除して',
                '特長に項目を追加して、お客様の声を削除して',
                'お客様の声の部品を削除して、特長に項目を追加して',
              ],
              en: [
                'Add an item to the features section and delete the testimonials section',
                'Add an item to the features and delete the testimonials',
                'Delete the testimonials section and add an item to the features section',
              ],
              ko: [
                '특징에 항목을 추가하고, 고객 후기 섹션을 삭제해 주세요',
                '고객 후기 섹션을 삭제하고, 특징에 항목을 추가해 주세요',
              ],
            },
            right: (d) => [one(d), drop(VOICE)],
            wrong: (d) => [
              ['the features are removed', [drop(FEAT)]],
              ['another section is removed', [one(d), drop(SERVICE)]],
              ['only the item', [one(d)]],
              ['only the removal', [drop(VOICE)]],
            ],
          },
        ],
        [
          'the heading of the features, and a removal',
          {
            texts: {
              ja: [
                '特長の見出しを「A」に変えて、お客様の声の部品を削除して',
                'お客様の声の部品を削除して、特長の見出しを「A」に変えて',
              ],
              en: [
                'Change the features heading to "A" and delete the testimonials section',
                'Delete the testimonials section and change the features heading to "A"',
              ],
              ko: ['특징의 제목을 "A"로 바꾸고, 고객 후기 섹션을 삭제해 주세요'],
            },
            right: () => [headed(FEAT), drop(VOICE)],
            wrong: () => [
              ['the features are removed', [drop(FEAT)]],
              ['only the heading', [headed(FEAT)]],
              ['the main heading', [headed(HERO), drop(VOICE)]],
            ],
          },
        ],
        [
          'the main heading, and a removal',
          {
            texts: {
              ja: ['メインビジュアルの見出しを「A」に変えて、お客様の声の部品を削除して'],
              en: ['Change the hero heading to "A" and delete the testimonials section'],
              ko: ['메인 비주얼의 제목을 "A"로 바꾸고, 고객 후기 섹션을 삭제해 주세요'],
            },
            right: () => [headed(HERO), drop(VOICE)],
            wrong: () => [
              ['the main visual is removed', [drop(HERO)]],
              ['the features are removed', [headed(HERO), drop(FEAT)]],
            ],
          },
        ],
        [
          'the heading of the features, and a move',
          {
            texts: {
              ja: ['特長の見出しを「A」に変えて、お客様の声を一番上に移動して'],
              en: ['Change the features heading to "A" and move the testimonials to the top'],
              ko: ['특징의 제목을 "A"로 바꾸고, 고객 후기를 맨 위로 옮겨 주세요'],
            },
            right: () => [headed(FEAT), move(VOICE, 0)],
            wrong: () => [
              ['the features move', [headed(FEAT), move(FEAT, 0)]],
              ['another section moves', [headed(FEAT), move(SERVICE, 0)]],
            ],
          },
        ],
        [
          'the heading of the features, and hiding',
          {
            texts: {
              ja: ['特長の見出しを「A」に変えて、お客様の声の部品を非表示にして'],
              en: ['Change the features heading to "A" and hide the testimonials section'],
              ko: ['특징의 제목을 "A"로 바꾸고, 고객 후기 섹션을 숨겨 주세요'],
            },
            right: () => [headed(FEAT), hide(VOICE), hide(VOICE, 'desktop')],
            wrong: () => [
              ['the features are hidden', [headed(FEAT), hide(FEAT), hide(FEAT, 'desktop')]],
              ['only the heading', [headed(FEAT)]],
            ],
          },
        ],
        [
          'two headings, one by name',
          {
            texts: {
              ja: ['特長の見出しを「A」に、お客様の声の見出しを「B」に変えて'],
              en: ['Change the features heading to "A" and the testimonials heading to "B"'],
              ko: ['특징의 제목을 "A"로 바꾸고, 고객 후기의 제목을 "B"로 바꿔 주세요'],
            },
            right: () => [headed(FEAT), headed(VOICE, 'B')],
            wrong: () => [
              ['the second one on the page heading', [headed(FEAT), headed(HERO, 'B')]],
              ['swapped', [headed(FEAT, 'B'), headed(VOICE)]],
              ['only one of them', [headed(FEAT)]],
            ],
          },
        ],
      ];
      for (const [what, c] of TWO)
        for (const l of LANGS)
          for (const t of c.texts[l].map(seen)) {
            it(`${what} ${l}: "${t}"`, async () => {
              const doc = mixed(l);
              const at = { scope: `page:${HOME}` };
              await accepts(doc, t, at, c.right(doc()), l);
              await rejects(doc, t, at, c.wrong(doc()), l);
            });
            it(`${what} ${l}: "${t}" asks when no section has the name, and nothing of the features can go`, async () => {
              const outputs = [[drop(FEAT)], [one(fixture()), drop(FEAT)], [headed(FEAT)]];
              for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`])
                await asks(fixture, t, { scope }, outputs, l);
            });
          }
    });

    it('two sections by name in one request, and a clause that goes on with the same one', async () => {
      const TWO: [Loc, string, (d: Doc) => unknown[], Output[]][] = [
        [
          'ja',
          'お客様の声の見出しを「A」に、サービスの見出しを「B」に変えて',
          () => [headed(VOICE), headed(SERVICE, 'B')],
          [['swapped', [headed(VOICE, 'B'), headed(SERVICE)]]],
        ],
        [
          'en',
          'Change the testimonials heading to "A" and delete the free consultation section',
          () => [headed(VOICE), drop(CALL)],
          [['the first one is removed', [drop(VOICE)]]],
        ],
        [
          'ko',
          '고객 후기의 제목을 "A"로 바꾸고, 무료 상담 섹션을 삭제해 주세요',
          () => [headed(VOICE), drop(CALL)],
          [['the first one is removed', [drop(VOICE)]]],
        ],
        [
          'ja',
          'お客様の声の見出しを「A」に変えて、項目を1つ追加して',
          (d) => [headed(VOICE), into(d, VOICE, item())],
          [['the item in the features', [headed(VOICE), into(full('ja')(), FEAT, item())]]],
        ],
        [
          'en',
          'Change the heading of the testimonials section to "A" and add an item',
          (d) => [headed(VOICE), into(d, VOICE, item())],
          [['the item in the features', [headed(VOICE), into(full('en')(), FEAT, item())]]],
        ],
        [
          'ko',
          '고객 후기의 제목을 "A"로 바꾸고 항목을 하나 추가해 주세요',
          (d) => [headed(VOICE), into(d, VOICE, item())],
          [['the item in the features', [headed(VOICE), into(full('ko')(), FEAT, item())]]],
        ],
      ];
      for (const [l, t, right, wrong] of TWO) {
        const doc = full(l);
        await accepts(doc, seen(t), { scope: `page:${HOME}` }, right(doc()), l);
        await rejects(doc, t, { scope: `page:${HOME}` }, wrong, l);
      }
    });

    it('a part of the heading, the wording of the section and a usual word find it too', async () => {
      const FOUND: [Loc, string, string, (() => Doc)?][] = [
        ['ja', '声の部品を削除して', VOICE],
        ['ja', 'サービスの部品を削除して', SERVICE],
        ['ja', '私たちについての部品を削除して', TEXT],
        ['ja', 'バナーを削除して', HERO],
        ['ja', '強みの部品を削除して', FEAT, fixture],
        ['en', 'Delete the services section', SERVICE],
        ['en', 'Delete the about us section', TEXT],
        ['en', 'Remove the banner', HERO],
        ['en', 'Delete the benefits section', FEAT, fixture],
        ['ko', '후기 섹션을 삭제해 주세요', VOICE],
        ['ko', '회사 소개를 삭제해 주세요', TEXT],
        ['ko', '배너를 삭제해 주세요', HERO],
        ['ko', '장점 섹션을 삭제해 주세요', FEAT, fixture],
      ];
      // One main visual only, and one list of features, so that the usual word for it is clear
      for (const [l, t, id, doc = rich(l)] of FOUND) {
        const scope = `page:${HOME}`;
        await accepts(doc, seen(t), { scope }, [drop(id)], l);
        const others = doc()
          .pages.find((p) => p.id === HOME)!
          .sections.map((s) => s.id)
          .filter((x) => x !== id);
        await rejects(
          doc,
          t,
          { scope },
          others.map((x) => [`removes ${x}`, [drop(x)]]),
          l,
        );
        await asks(doc, t, { scope: `section:${id === FEAT ? HERO : FEAT}` }, [[drop(FEAT)]], l);
      }
    });

    it('a word inside a section, a counted section or something that is no section never removes the selected one', async () => {
      for (const [l, texts] of [
        [
          'ja',
          [
            '調光を削除して',
            '2番目の部品を削除して',
            '最後の部品を削除して',
            'フッターを消して',
            '会社概要を削除して',
            '電話番号を一番上に移動して',
          ],
        ],
        [
          'en',
          [
            'Delete 調光',
            'Delete the second section',
            'Remove the last section',
            'Remove the footer',
            'Delete the team section',
            'Move the phone number to the top',
          ],
        ],
        [
          'ko',
          [
            '두 번째 섹션을 삭제해 주세요',
            '마지막 섹션을 삭제해 주세요',
            '푸터를 삭제해 주세요',
            '팀 섹션을 삭제해 주세요',
            '전화번호를 맨 위로 옮겨 주세요',
          ],
        ],
      ] as const)
        for (const t of texts.map(seen))
          for (const [scope, id] of [
            [`page:${HOME}`, FEAT],
            [`section:${FEAT}`, FEAT],
            [`section:${TEXT}`, TEXT],
          ] as const)
            await asks(fixture, t, { scope }, [[drop(id)], [move(id, 0)]], l);
    });

    it('a name in quotes is looked up the same way', async () => {
      const T: [Loc, string, unknown[]][] = [
        ['ja', '「お客様の声」を削除して', [drop(VOICE)]],
        ['ja', '「お客様の声」の部品を削除して', [drop(VOICE)]],
        ['ja', '「お客様の声」を一番上に移動して', [move(VOICE, 0)]],
        ['ja', '「お客様の声」をスマホで隠して', [hide(VOICE)]],
        ['ja', '「お客様の声」の見出しを「A」に変えて', [headed(VOICE)]],
        ['en', 'Delete "Testimonials"', [drop(VOICE)]],
        ['en', 'Delete the "Testimonials" section', [drop(VOICE)]],
        ['en', 'Move "Testimonials" to the top', [move(VOICE, 0)]],
        ['en', 'Hide "Testimonials" on mobile', [hide(VOICE)]],
        ['en', 'Change the "Testimonials" heading to "A"', [headed(VOICE)]],
        ['ko', '"고객 후기"를 삭제해 주세요', [drop(VOICE)]],
        ['ko', '"고객 후기" 섹션을 삭제해 주세요', [drop(VOICE)]],
        ['ko', '"고객 후기"를 맨 위로 옮겨 주세요', [move(VOICE, 0)]],
        ['ko', '"고객 후기"를 모바일에서 숨겨 주세요', [hide(VOICE)]],
        ['ko', '"고객 후기"의 제목을 "A"로 바꿔 주세요', [headed(VOICE)]],
      ];
      const wrong: Output[] = [
        ['the features are removed', [drop(FEAT)]],
        ['the features move', [move(FEAT, 0)]],
        ['the features are hidden', [hide(FEAT)]],
        ['the main heading', [headed(HERO)]],
        ['another section with a name is removed', [drop(SERVICE)]],
      ];
      for (const [l, t, right] of T) {
        for (const scope of [`page:${HOME}`, `section:${VOICE}`])
          await accepts(full(l), seen(t), { scope }, right, l);
        await rejects(full(l), t, { scope: `page:${HOME}` }, wrong, l);
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`])
          await asks(
            fixture,
            t,
            { scope },
            wrong.slice(0, 4).map(([, ops]) => ops),
            l,
          );
      }
    });

    it('a quoted name that is only a page title or a menu label is no section of the selection', async () => {
      const removal = { op: 'remove_section', pageId: CONT, sectionId: FORM };
      const heading = update(FORM, { heading: 'A' }, CONT);
      for (const [l, t, right] of [
        ['ja', '「資料請求」の部品を削除して', removal],
        ['ja', '「資料請求」を削除して', removal],
        ['ja', '「資料請求」の見出しを「A」に変えて', heading],
        ['en', 'Delete the "資料請求" section', removal],
        ['en', 'Delete "資料請求"', removal],
        ['en', 'Change the "資料請求" heading to "A"', heading],
        ['ko', '"資料請求" 섹션을 삭제해 주세요', removal],
        ['ko', '"資料請求"를 삭제해 주세요', removal],
        ['ko', '"資料請求"의 제목을 "A"로 바꿔 주세요', heading],
      ] as const) {
        await accepts(fixture, seen(t), { scope: `page:${CONT}` }, [right], l);
        for (const [scope, id] of [
          [`page:${HOME}`, HERO],
          [`section:${FEAT}`, FEAT],
          [`section:${HERO}`, HERO],
        ] as const)
          await asks(fixture, t, { scope }, [[drop(id)], [headed(id)]], l);
      }
    });

    it('the title of an item in quotes never removes, moves or hides the section around it', async () => {
      for (const [l, t] of [
        ['ja', '「調光」を削除して'],
        ['ja', '「調光」を一番上に移動して'],
        ['ja', '「調光」を隠して'],
        ['en', 'Delete "調光"'],
        ['en', 'Move "調光" to the top'],
        ['en', 'Hide "調光"'],
        ['ko', '"調光"를 삭제해 주세요'],
        ['ko', '"調光"를 맨 위로 옮겨 주세요'],
        ['ko', '"調光"를 숨겨 주세요'],
      ] as const)
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${TEXT}`])
          await asks(fixture, seen(t), { scope }, [[drop(FEAT)], [move(FEAT, 0)], [hide(FEAT)]], l);
      // With the word for an item it is that item, as before
      for (const [l, t] of [
        ['ja', '「調光」の項目を削除して'],
        ['en', 'Delete the "調光" item'],
        ['ko', '"調光" 항목을 삭제해 주세요'],
      ] as const) {
        const at = { scope: `page:${HOME}` };
        await accepts(fixture, seen(t), at, [without(fixture(), FEAT, '調光')], l);
        await rejects(fixture, t, at, [['the features are removed', [drop(FEAT)]]], l);
      }
    });

    it('a known word in the place of the name ("料金の部品", "the contact form heading") names a section too', async () => {
      const PRICE: Record<Loc, string> = { ja: '料金', en: 'Pricing', ko: '요금' };
      const priced = (l: Loc) => () => {
        const d = full(l)();
        props(d, VOICE).heading = PRICE[l];
        return d;
      };
      for (const [l, t, right] of [
        ['ja', '料金の部品を削除して', drop(VOICE)],
        ['ja', '料金の部品の見出しを「A」に変えて', headed(VOICE)],
        ['ja', '料金の見出しを「A」に変えて', headed(VOICE)],
        ['ja', '料金の部品を一番上に移動して', move(VOICE, 0)],
        ['en', 'Delete the pricing section', drop(VOICE)],
        ['en', 'Change the heading of the pricing section to "A"', headed(VOICE)],
        ['en', 'Change the pricing heading to "A"', headed(VOICE)],
        ['en', 'Move the pricing section to the top', move(VOICE, 0)],
        ['ko', '요금 섹션을 삭제해 주세요', drop(VOICE)],
        ['ko', '요금 섹션의 제목을 "A"로 바꿔 주세요', headed(VOICE)],
        ['ko', '요금의 제목을 "A"로 바꿔 주세요', headed(VOICE)],
        ['ko', '요금 섹션을 맨 위로 옮겨 주세요', move(VOICE, 0)],
      ] as const) {
        const at = { scope: `page:${HOME}` };
        await accepts(priced(l), seen(t), at, [right], l);
        const wrong: Output[] = [
          ['the main heading', [headed(HERO)]],
          ['the features are removed', [drop(FEAT)]],
          ['the features move', [move(FEAT, 0)]],
        ];
        await rejects(priced(l), t, at, wrong, l);
        for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`])
          await asks(
            fixture,
            t,
            { scope },
            [...wrong.map(([, ops]) => ops), [headed(FEAT)], [drop(HERO)]],
            l,
          );
      }
      // The form is on another page
      for (const [l, t, right, main] of [
        ['ja', 'フォームの見出しを「A」に変えて', { heading: 'A' }, { heading: 'A' }],
        ['ja', '問い合わせフォームの見出しを「A」に変えて', { heading: 'A' }, { heading: 'A' }],
        [
          'ja',
          'フォームのボタンの文言を「A」に変えて',
          { submitLabel: 'A' },
          { primaryCta: cta('A') },
        ],
        ['en', 'Change the contact form heading to "A"', { heading: 'A' }, { heading: 'A' }],
        ['en', 'Change the heading of the form to "A"', { heading: 'A' }, { heading: 'A' }],
        [
          'en',
          'Change the form button label to "A"',
          { submitLabel: 'A' },
          { primaryCta: cta('A') },
        ],
        ['ko', '문의 양식의 제목을 "A"로 바꿔 주세요', { heading: 'A' }, { heading: 'A' }],
        [
          'ko',
          '문의 양식의 버튼 문구를 "A"로 바꿔 주세요',
          { submitLabel: 'A' },
          { primaryCta: cta('A') },
        ],
      ] as const) {
        await accepts(fixture, seen(t), { scope: `page:${CONT}` }, [update(FORM, right, CONT)], l);
        const other = 'heading' in right ? { submitLabel: 'A' } : { heading: 'A' };
        await rejects(
          fixture,
          t,
          { scope: `page:${CONT}` },
          [['another part of the form', [update(FORM, other, CONT)]]],
          l,
        );
        for (const scope of [`page:${HOME}`, `section:${HERO}`])
          await asks(fixture, t, { scope }, [[update(HERO, main)]], l);
      }
    });

    it('a button is found by its label or by where it leads, and is asked about when it is not there', async () => {
      for (const [l, there, gone] of [
        [
          'ja',
          ['資料請求のボタンの文言を「A」に変えて', 'お問い合わせのボタンの文言を「A」に変えて'],
          ['予約のボタンの文言を「A」に変えて', 'フッターのボタンの文言を「A」に変えて'],
        ],
        [
          'en',
          [
            'Change the contact button label to "A"',
            'Change the label of the contact button to "A"',
          ],
          [
            'Change the label of the booking\'s button to "A"',
            'Change the label of the button in the footer to "A"',
          ],
        ],
        [
          'ko',
          ['문의 버튼 문구를 "A"로 바꿔 주세요'],
          ['예약의 버튼 문구를 "A"로 바꿔 주세요', '푸터의 버튼 문구를 "A"로 바꿔 주세요'],
        ],
      ] as const) {
        const right = [update(HERO, { primaryCta: cta('A') })];
        for (const t of there.map(seen))
          for (const scope of [`page:${HOME}`, `section:${HERO}`])
            await accepts(fixture, t, { scope }, right, l);
        for (const t of gone.map(seen))
          for (const scope of [`page:${HOME}`, `section:${HERO}`])
            await asks(fixture, t, { scope }, [right], l);
      }
    });

    it('the place of a move is next to the section with the name, or is asked about', async () => {
      for (const [l, t] of [
        ['ja', '特長をお客様の声の下に移動して'],
        ['en', 'Move the features below the testimonials'],
        ['ko', '특징을 고객 후기 아래로 옮겨 주세요'],
      ] as const) {
        const doc = mixed(l);
        const at = { scope: `page:${HOME}` };
        await accepts(doc, seen(t), at, [move(FEAT, 3)], l);
        await rejects(
          doc,
          t,
          at,
          [
            ['below another section', [move(FEAT, 5)]],
            ['at the top', [move(FEAT, 0)]],
            ['the other section moves', [move(VOICE, 1)]],
          ],
          l,
        );
        for (const scope of [`page:${HOME}`, `section:${FEAT}`])
          await asks(fixture, t, { scope }, [[move(FEAT, 2)], [move(FEAT, 0)]], l);
      }
    });

    describe('controls: requests that name no section, or name one by its type, read as before', () => {
      /** What may change, in short (recorded before the names of changed sections were looked up) */
      const reading = (t: string, scope: string, l: Loc): string => {
        const d = bare();
        const read = editIntent(t, d);
        const r = resolveEditContract(
          scope.startsWith('section:')
            ? { ...read, sectionTypes: typesUnderSelection(read) }
            : read,
          {
            userScope: [scope],
            allowedPaths: null,
            focus: [scope],
            doc: d,
            responseLocale: l,
            contentLocale: l,
          },
        );
        if ('question' in r) return `asks ${r.reason}`;
        const { permit, membership, presence, positions } = r.contract;
        if (permit === null) return 'open';
        const id = (x: string) =>
          x.replace(/sec_(\w+?)0+1/g, (_, name: string) => name.toUpperCase());
        return id(
          [
            ...permit,
            ...membership.map((m) => `${m.mode} ${m.path} ${(m.ids ?? []).join()}`.trim()),
            ...presence.map((p) => `${p.mode} ${p.path}`),
            ...positions.map((p) => `${p.ids!.join()} ${p.relation}`),
          ].join(' | '),
        )
          .replace(/pages\[\w+\]\./g, '')
          .replace(/sections\[(\w+)\]\./g, '$1.')
          .replace(/props\./g, '');
      };
      const SAME: Record<Loc, [scope: string, reading: string, texts: string[]][]> = {
        ja: [
          [
            `page:${HOME}`,
            'HERO.heading',
            [
              'このページの部品の見出しを短くして',
              '各部品の見出しを短くして',
              'ページの見出しを「A」に変えて',
              'トップページの見出しを「A」に変えて',
              'メインの見出しを「A」に変えて',
              '最初の見出しを「A」に変えて',
              '新しい見出しを「A」にして',
              '今の見出しを「A」に変えて',
              '大きい見出しを「A」に変えて',
              'サイトの見出しを「A」に変えて',
              'メイン見出しを「A」に変えて',
              '大見出しを「A」に変えて',
              'トップ 見出しを「A」に変えて',
              '見出しを「お客様の声とサービス内容」に変えて',
              '写真は消さないで、見出しを短くして',
              'よくある質問が長いので、見出しを短くして',
              '確認すると、見出しが長いので短くして',
              'すみませんが、見出しを短くして',
              'シンプルかつ、力強い見出しに変えて',
              '読む人の目線で、見出しを変えて',
              'カメラマンが来る前に見出しを「A」に変えて',
            ],
          ],
          [
            `page:${HOME}`,
            'asks op_unsupported',
            ['一番上の見出しを「A」に変えて', '特長を本文とCTAの間に移動して'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.heading',
            [
              'このページのセクションの見出しを短くして',
              'それぞれの部品の見出しを短くして',
              'このセクションの見出しを「A」に変えて',
              '同じ部品の見出しを「A」に変えて',
              '選んだ部品の見出しを「A」に変えて',
              '部品の見出しを「A」に変えて',
              '目立つように見出しを変えて',
              '雰囲気に合わせて見出しを変えて',
              '4月から見出しを変えて',
              'お客様の立場で見出しを直して',
              'もっと、見出しを短くして',
              'いつか、見出しを短くして',
              'でも、見出しを直して',
              'ならびに、見出しを短くして',
              '強調するために、見出しを短くして',
              '記念日に合わせて見出し変えて',
              '公開したら見出しを変えて',
            ],
          ],
          [`page:${HOME}`, 'asks device_unrepresentable', ['スマホの見出しを「A」に変えて']],
          [
            `page:${HOME}`,
            'HERO.media',
            [
              '製品の画像を差し替えて',
              '商品の写真を差し替えて',
              '背景の画像を差し替えて',
              '人物の写真を差し替えて',
              'メインの画像を差し替えて',
              '古い画像を差し替えて',
              '画像を差し替えて',
              '個別に画像を変えて',
            ],
          ],
          [
            `section:${HERO}`,
            'HERO.subheading',
            [
              '商品の説明を短くして',
              '会社の説明を短くして',
              '英語の説明を直して',
              '長い説明を短くして',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.primaryCta.label',
            [
              '左のボタンの文言を「A」に変えて',
              '青いボタンの文言を「A」に変えて',
              'お問い合わせのボタンの文言を「A」に変えて',
            ],
          ],
          [
            `page:${HOME}`,
            'remove HERO.primaryCta',
            ['下のボタンを削除して', '余計なボタンを削除して'],
          ],
          [`page:${HOME}`, 'reorder FEAT.items[]', ['項目の順番を入れ替えて']],
          [
            `section:${FEAT}`,
            'remove sections[] FEAT',
            [
              'この部品を削除して',
              '部品を削除して',
              'これを削除して',
              'ここを削除して',
              '商品名を入れて削除して',
              'セールのために削除して',
              '今すぐ削除して',
              '一旦削除して',
              'イベントが終わりました。削除してください。',
              'この部品は古いです。削除してください。',
              'なにやら長いので、削除して',
              '急ぎで、削除して',
              'しばらく、削除して',
              'お客様から指摘があったので、削除して',
            ],
          ],
          [`section:${FEAT}`, 'open', ['全部を削除して', '枠を取って', 'コントラストを上げて']],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT last',
            ['部品を一番下に移動して'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['一番上に移動して', 'イベントの後に一番上に移動して'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT',
            ['もっと上に移動して', '位置を一番上に移動して'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden',
            [
              'この部品をスマホで隠して',
              '削除しないで、スマホで隠して',
              'これは削除しないで、スマホで隠して',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.layout.mobile.order | HERO.layout.desktop.order | FEAT.layout.mobile.order | FEAT.layout.desktop.order | TEXT.layout.mobile.order | TEXT.layout.desktop.order | reorder sections[]',
            ['順番を入れ替えて'],
          ],
          // Until round 14 the wording could change in place of the size
          [
            `page:${HOME}`,
            'asks look_by_hand',
            ['見出しの文字を大きくして', 'はっきりと、見出しを大きくして'],
          ],
          [`section:${FEAT}`, 'asks look_by_hand', ['文字が潰れているので、見出しを大きくして']],
          // Open until round 14: a request that names a section, or a wording in one, changes nothing outside of it
          [
            `page:${HOME}`,
            'FEAT.props',
            ['特長の部品をもっと目立たせて', '「調光」を「明るさ」に変えて'],
          ],
          [`page:${HOME}`, 'asks protect_only', ['不要な部品を削除して']],
          [
            `page:${HOME}`,
            'open',
            [
              '商品名を「ライトA」に変えて',
              '電話番号を変えて',
              '誤字を直して',
              '全体の雰囲気を明るくして',
              '営業時間を変更して',
              'ページが長すぎます',
              '電話番号の「03」を「06」に変えて',
              '住所の「東京」を「大阪」に変えて',
              'すべての部品を削除して',
              'ほかの部品を隠して',
            ],
          ],
          [`page:${HOME}`, 'scene.lighting.intensity', ['3Dの照明を明るくして']],
          [`page:${HOME}`, 'scene.camera.distance | scene.mobile.distance', ['カメラを近づけて']],
          [`page:${HOME}`, 'FEAT.heading', ['特長の見出しを「A」に変えて']],
          [
            `page:${HOME}`,
            'remove sections[] FEAT',
            ['特長の部品を削除して', '特長、削除して', '特長だけ削除して'],
          ],
          [
            `page:${HOME}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['特長を一番上に移動して', '特長の部品を一番上に配置して'],
          ],
          [`page:${HOME}`, 'FEAT.layout.mobile.hidden', ['特長をスマホで隠して']],
          [`page:${HOME}`, 'remove sections[] TEXT', ['「私たちについて」の部品を削除して']],
          [`page:${HOME}`, 'TEXT.heading', ['「私たちについて」の見出しを「A」に変えて']],
          [
            `section:${FEAT}`,
            'asks field_not_found',
            [
              '文字が多いのでボタンの文言を変えて',
              '可能なら説明を直して',
              'セールの数日前から文章を直して',
              '新しい法律のせいで文章を直して',
            ],
          ],
          [`section:${FEAT}`, 'add FEAT.items[]', ['見やすくするために項目を追加して']],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden | FEAT.layout.desktop.hidden',
            ['両方隠して'],
          ],
          [
            `page:${HOME}`,
            'asks ambiguous_target',
            ['文章を校正して', 'ブランドに合うように本文を短くして'],
          ],
          [`page:${HOME}`, 'asks unresolved_field', ['特長が長いので、見出しを短くして']],
          [
            `page:${HOME}`,
            'asks structure_target',
            [
              '古い部品を削除して',
              '内容が古いです。削除してください。',
              'できれば、削除して',
              '残念ですが、削除して',
              '質問ですが、削除して',
              '来週まで、削除して',
              '今の文をもとに削除して',
              '親の目線で、削除して',
            ],
          ],
          [
            `page:${HOME}`,
            'FEAT.layout.mobile.hidden | FEAT.layout.desktop.hidden | TEXT.layout.mobile.hidden | TEXT.layout.desktop.hidden',
            ['特長と、本文の部品を隠して'],
          ],
          [`page:${HOME}`, 'asks protect_only', ['特長はもういらないので削除して']],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden | remove sections[] FEAT',
            ['削除する代わりに、スマホで隠して'],
          ],
          [`section:${FEAT}`, 'asks protect_conflict', ['特長は削除しないで、スマホで隠して']],
          [
            `page:${HOME}`,
            'HERO.media | scene.lighting.intensity',
            ['写真が暗いので、照明を明るくして'],
          ],
          [`page:${HOME}`, 'asks unresolved', ['やっと、見出しを直せる']],
          [
            `section:${FEAT}`,
            'FEAT.items[itm_feat000001] | FEAT.items[itm_feat000002]',
            ['記憶に残る項目を減らして'],
          ],
          [`page:${HOME}`, 'HERO.subheading', ['ついでに小見出しを直して']],
        ],
        en: [
          [
            `page:${HOME}`,
            'HERO.heading',
            [
              "Change the homepage sections' headings",
              'Change the page heading to "A"',
              'Change the heading of the page to "A"',
              'Change the heading on the home page to "A"',
              'Change the main heading to "A"',
              'Change the first heading to "A"',
              'Change the top heading to "A"',
              'Change the current heading to "A"',
              'Change the big heading to "A"',
              'Change our heading to "A"',
              'Request: change the heading to "A"',
              'Note: change the heading to "A"',
              'Homepage: change the heading to "A"',
              'Change the heading to "Testimonials and our services"',
              'Change the heading so it mentions our services',
              'Change the heading and mention our services',
              'Nobody reads the heading. Change it to "A"',
              'Given the deadline, shorten the heading',
              'The FAQ is too long, so shorten the heading',
              'Change the heading without changing the meaning',
            ],
          ],
          [
            `section:${FEAT}`,
            'FEAT.heading',
            [
              "Shorten each section's heading",
              'Change the heading of this section to "A"',
              'Change the section heading to "A"',
              'Change the heading of the section to "A"',
              'Change the heading of the selected section to "A"',
              'Change the heading before the launch',
              'In the active voice, change the heading',
              'Change the heading so the page feels lighter',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.media',
            [
              'Replace the product image',
              'Replace the image of the product',
              'Replace the background image',
              'Replace the main image',
              'Replace the blurry image',
              'Replace the image',
              'Replace the image for a better one',
            ],
          ],
          [
            `section:${HERO}`,
            'HERO.subheading',
            [
              'Shorten the product description',
              'Shorten the description of the product',
              'Shorten the description of our company',
              'Shorten the long description',
              'Rewrite the description in English',
              'Rewrite the description for beginners',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.primaryCta.label',
            [
              'Change the button label to "A"',
              'Change the label of the button to "A"',
              'Change the left button to "A"',
              'Change the blue button to "A"',
              'Change the contact button to "A"',
            ],
          ],
          [
            `page:${HOME}`,
            'remove HERO.primaryCta',
            ['Remove the extra button', 'Remove the button from the page'],
          ],
          [
            `page:${HOME}`,
            'reorder FEAT.items[]',
            ['Reorder the items', 'Reorder the items in the list'],
          ],
          [
            `section:${FEAT}`,
            'remove sections[] FEAT',
            [
              'Delete this section',
              'Delete the section',
              'Delete it',
              'Delete this',
              'Delete it right away',
              'The launch is over. Delete it.',
              'This section is outdated. Delete it.',
              'If possible, delete it',
              'We have a new logo. Delete it.',
              "I don't need it. Delete it.",
              'Nobody reads it. Delete it.',
              'Also, delete it',
              'Honestly, delete it',
              'Delete it to the previous version',
            ],
          ],
          [
            `section:${FEAT}`,
            'open',
            [
              'Delete everything',
              'People like it. Make it bigger.',
              'The page is too long. Shorten it.',
            ],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT last',
            ['Move the section to the bottom'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['Move it to the top', 'Move it to the top after the event'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT',
            ['Move it down', 'Move this section up'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden',
            [
              'Hide it on mobile',
              'Instead of deleting it, hide it on mobile',
              "Don't delete it, hide it on mobile",
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.layout.mobile.order | HERO.layout.desktop.order | FEAT.layout.mobile.order | FEAT.layout.desktop.order | TEXT.layout.mobile.order | TEXT.layout.desktop.order | reorder sections[]',
            ['Swap the order of the sections'],
          ],
          // Until round 14 the wording could change in place of the size
          [`page:${HOME}`, 'asks look_by_hand', ['Make the heading bigger']],
          // Open until round 14: a request that names a section, or a wording in one, changes nothing outside of it
          [
            `page:${HOME}`,
            'FEAT.props',
            ['Make the features section stand out', 'Change "調光" to "明るさ"'],
          ],
          [`page:${HOME}`, 'asks structure_target', ['According to the brief, hide this']],
          [
            `page:${HOME}`,
            'open',
            [
              'Change the product name to "Light A"',
              'Change the phone number',
              'Fix the typo',
              'Take out the jargon',
              'Put more emphasis on quality',
              'Make the site look more premium',
              'Get rid of the typos',
              'Raise the contrast',
              'Bring the phone number to the top',
              'Update the opening hours',
              'Change "03" in the phone number to "06"',
              'In the second sentence, change "A" to "B"',
              'Proofread the page',
              'The page is too long',
            ],
          ],
          [
            `page:${HOME}`,
            'scene.lighting.intensity',
            ['Make the 3D lighting brighter', 'Because the photo is dark, brighten the lighting'],
          ],
          [
            `page:${HOME}`,
            'scene.camera.distance | scene.mobile.distance',
            ['Move the camera closer'],
          ],
          [`page:${HOME}`, 'FEAT.heading', ['Change the features heading to "A"']],
          [
            `page:${HOME}`,
            'remove sections[] FEAT',
            ['Delete the features section', 'Features: remove'],
          ],
          [
            `page:${HOME}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['Move the features to the top'],
          ],
          [`page:${HOME}`, 'FEAT.layout.mobile.hidden', ['Hide the features on mobile']],
          [`page:${HOME}`, 'remove sections[] TEXT', ['Delete the "私たちについて" section']],
          [
            `page:${HOME}`,
            'TEXT.heading',
            ['Change the heading of the "私たちについて" section to "A"'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden | FEAT.layout.desktop.hidden',
            [
              'Hide it for now',
              'Hide both',
              'Rather than deleting it, hide it',
              'Hide this for the sake of clarity',
              'Hide this with the kids in mind',
            ],
          ],
          [`page:${HOME}`, 'asks unresolved', ['Proofread the text']],
          [
            `page:${HOME}`,
            'asks ambiguous_target',
            [
              'Change only the order of the feature items',
              'Polish the copy to improve readability',
              'Shorten the text by the weekend',
              'Using the word "free", shorten the text',
              'Shorten the text for tourists from abroad',
              'Shorten the text as the client asked',
            ],
          ],
          [`page:${HOME}`, 'asks field_not_found', ['Change the headline to Light, Color & Form.']],
          [`page:${HOME}`, 'asks protect_only', ["Don't show the features on mobile"]],
          [
            `page:${HOME}`,
            'asks op_unsupported',
            ['Move the features between the text and the call to action'],
          ],
          [
            `page:${HOME}`,
            'asks structure_target',
            [
              'Delete the old section',
              'Delete every section',
              'Since the event is over, delete it',
            ],
          ],
          [
            `page:${HOME}`,
            'asks unresolved_field',
            [
              'In the features section, change the heading to "A"',
              'I want the features gone',
              'The features section is too long',
              'The features are too long, so shorten the heading',
            ],
          ],
          [
            `page:${HOME}`,
            'FEAT.layout.mobile.hidden | FEAT.layout.desktop.hidden | TEXT.layout.mobile.hidden | TEXT.layout.desktop.hidden',
            ['Hide the features and the text section'],
          ],
          // Until round 15 the features were hidden as well, and their texts were locked
          [
            `page:${HOME}`,
            'TEXT.layout.mobile.hidden | TEXT.layout.desktop.hidden | FEAT.props',
            ['Hide the text section and shorten the features'],
          ],
          [
            `section:${FEAT}`,
            'asks protect_conflict',
            ["Don't delete the features, hide them on mobile"],
          ],
          [
            `section:${FEAT}`,
            'asks field_not_found',
            [
              'Replace the image to thank our customers',
              'With the season in mind, shorten the text',
            ],
          ],
          [`section:${FEAT}`, 'asks protect_unsupported', ['Hide this without the price']],
        ],
        ko: [
          [
            `page:${HOME}`,
            'HERO.heading',
            [
              '각 섹션의 제목을 짧게 해 주세요',
              '메인 제목을 "A"로 바꿔 주세요',
              '첫 번째 제목을 "A"로 바꿔 주세요',
              '지금 제목을 "A"로 바꿔 주세요',
              '큰 제목을 "A"로 바꿔 주세요',
              '제목을 "고객 후기와 서비스 안내"로 바꿔 주세요',
              'FAQ가 길어서 제목을 짧게 해 주세요',
              '섹션을 선택하고, 제목을 "A"로 바꿔 주세요',
              '고객을 생각하고, 제목을 바꿔 주세요',
              '전환율을 높이기 위해 제목을 바꿔 주세요',
              '비슷하게 제목을 "A"로 바꿔 주세요',
              '상사 지시로 제목을 바꿔 주세요',
              '많이 제목을 "A"로 바꿔 주세요',
            ],
          ],
          [`page:${HOME}`, 'asks outside_user_scope', ['페이지의 제목을 "A"로 바꿔 주세요']],
          [
            `page:${HOME}`,
            'asks op_unsupported',
            ['맨 위의 제목을 "A"로 바꿔 주세요', '특징을 본문과 CTA 사이로 옮겨 주세요'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.heading',
            [
              '이 페이지 섹션의 제목을 짧게 해 주세요',
              '두 섹션의 제목을 짧게 해 주세요',
              '이 섹션의 제목을 "A"로 바꿔 주세요',
              '같은 섹션의 제목을 "A"로 바꿔 주세요',
              '선택한 섹션의 제목을 "A"로 바꿔 주세요',
              '섹션 제목을 "A"로 바꿔 주세요',
              '눈에 띄도록 제목을 바꿔 주세요',
              '분위기에 맞춰 제목을 바꿔 주세요',
              '글이 많으니 제목을 짧게 해 주세요',
              '4월부터 제목을 바꿔 주세요',
              '검토하고, 제목을 바꿔 주세요',
              '오타를 수정하고, 제목을 바꿔 주세요',
              '따뜻하고 친근하게 제목을 바꿔 주세요',
              '이번 주에 제목을 더 짧게 해 주세요',
              '크리스마스를 앞두고 제목을 "A"로 바꿔 주세요',
              '점주가 바뀌어서 제목을 "A"로 바꿔 주세요',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.media',
            [
              '제품 이미지를 교체해 주세요',
              '제품의 이미지를 교체해 주세요',
              '배경 이미지를 교체해 주세요',
              '흐릿한 이미지를 교체해 주세요',
              '이미지를 교체해 주세요',
            ],
          ],
          [
            `section:${HERO}`,
            'HERO.subheading',
            [
              '상품 설명을 짧게 해 주세요',
              '회사 설명을 짧게 해 주세요',
              '긴 설명을 짧게 해 주세요',
            ],
          ],
          [
            `page:${HOME}`,
            'HERO.primaryCta.label',
            [
              '버튼 문구를 "A"로 바꿔 주세요',
              '왼쪽 버튼 문구를 "A"로 바꿔 주세요',
              '파란 버튼 문구를 "A"로 바꿔 주세요',
              '문의 버튼 문구를 "A"로 바꿔 주세요',
            ],
          ],
          [`page:${HOME}`, 'remove HERO.primaryCta', ['필요 없는 버튼을 삭제해 주세요']],
          [`page:${HOME}`, 'reorder FEAT.items[]', ['항목 순서를 바꿔 주세요']],
          [
            `section:${FEAT}`,
            'remove sections[] FEAT',
            [
              '이 섹션을 삭제해 주세요',
              '섹션을 삭제해 주세요',
              '이것을 삭제해 주세요',
              '여기를 삭제해 주세요',
              '세일을 위해 삭제해 주세요',
              '행사가 끝났어요. 삭제해 주세요.',
              '이 섹션은 오래됐어요. 삭제해 주세요.',
              '미리보기를 확인하고, 삭제해 주세요',
              '다음으로 삭제해 주세요',
              '공개 전에 삭제해 주세요',
            ],
          ],
          [
            `section:${FEAT}`,
            'open',
            [
              '전체를 삭제해 주세요',
              '모두 숨겨 주세요',
              '존댓말로 글을 고쳐 주세요',
              '전부 다 글을 고쳐 주세요',
            ],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT last',
            ['섹션을 맨 아래로 옮겨 주세요'],
          ],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['맨 위로 옮겨 주세요', '행사 후에 맨 위로 옮겨 주세요'],
          ],
          [`section:${FEAT}`, 'FEAT.layout.mobile.hidden', ['이 섹션을 모바일에서 숨겨 주세요']],
          [
            `page:${HOME}`,
            'HERO.layout.mobile.order | HERO.layout.desktop.order | FEAT.layout.mobile.order | FEAT.layout.desktop.order | TEXT.layout.mobile.order | TEXT.layout.desktop.order | reorder sections[]',
            ['순서를 바꿔 주세요'],
          ],
          // Until round 14 the wording could change in place of the size
          [`page:${HOME}`, 'asks look_by_hand', ['제목을 크게 해 주세요']],
          // Open until round 14: a request that names a section, or a wording in one, changes nothing outside of it
          [`page:${HOME}`, 'FEAT.props', ['특징 섹션을 더 눈에 띄게 해 주세요']],
          [`page:${HOME}`, 'asks structure_target', ['백업하고 숨겨 주세요']],
          [
            `page:${HOME}`,
            'open',
            [
              '회사 이름을 "A"로 바꿔 주세요',
              '전화번호를 바꿔 주세요',
              '오타를 고쳐 주세요',
              '전체 분위기를 밝게 해 주세요',
              '불필요한 말을 빼 주세요',
              '대비를 올려 주세요',
              '영업시간을 바꿔 주세요',
              '전화번호의 "03"을 "06"으로 바꿔 주세요',
              '박람회 전에 글을 고쳐 주세요',
            ],
          ],
          [
            `page:${HOME}`,
            'scene.lighting.intensity',
            ['3D 조명을 밝게 해 주세요', '사진이 어두우니 조명을 밝게 해 주세요'],
          ],
          [`page:${HOME}`, 'FEAT.heading', ['특징의 제목을 "A"로 바꿔 주세요']],
          [
            `page:${HOME}`,
            'remove sections[] FEAT',
            ['특징 섹션을 삭제해 주세요', '특징만 삭제해 주세요'],
          ],
          [
            `page:${HOME}`,
            'FEAT.layout.mobile.order | FEAT.layout.desktop.order | reorder sections[] FEAT | FEAT first',
            ['특징을 맨 위로 옮겨 주세요'],
          ],
          [`page:${HOME}`, 'FEAT.layout.mobile.hidden', ['특징을 모바일에서 숨겨 주세요']],
          [`page:${HOME}`, 'remove sections[] TEXT', ['"私たちについて" 섹션을 삭제해 주세요']],
          [
            `section:${FEAT}`,
            'FEAT.layout.mobile.hidden | FEAT.layout.desktop.hidden',
            ['이제 숨겨 주세요', '당분간 숨겨 주세요'],
          ],
          [
            `page:${HOME}`,
            'asks structure_target',
            [
              '모든 섹션을 삭제해 주세요',
              '오래된 섹션을 삭제해 주세요',
              '화면을 캡처하고, 삭제해 주세요',
              '어차피, 삭제해 주세요',
              '가능하다면 삭제해 주세요',
              '일일이, 삭제해 주세요',
              '사진작가가 오기 전에, 삭제해 주세요',
            ],
          ],
          [`page:${HOME}`, 'asks protect_only', ['특징은 이제 필요 없으니 삭제해 주세요']],
          [`section:${FEAT}`, 'FEAT.layout.desktop', ['이걸 삭제하지 말고 모바일에서 숨겨 주세요']],
          [
            `section:${FEAT}`,
            'asks device_unrepresentable',
            ['삭제하는 대신 모바일에서 숨겨 주세요'],
          ],
          [`section:${FEAT}`, 'asks protect_only', ['특징을 삭제하지 말고 모바일에서 숨겨 주세요']],
          [`page:${HOME}`, 'asks unresolved_field', ['특징이 길어서 제목을 짧게 해 주세요']],
          [
            `page:${HOME}`,
            'asks ambiguous_target',
            ['사이트를 분석하고, 문구를 고쳐 주세요', '눈에 띄도록 문구를 다듬어 주세요'],
          ],
          [
            `section:${FEAT}`,
            'asks member_unresolved',
            ['오래되었거나, 필요 없는 항목을 삭제해 주세요'],
          ],
          [`page:${HOME}`, 'asks protect_unrecognized', ['안 쓰니까 삭제해 주세요']],
          [
            `section:${FEAT}`,
            'asks field_not_found',
            ['어색하니까 버튼 문구를 바꿔 주세요', '근데 이미지를 바꿔 주세요'],
          ],
          [`section:${FEAT}`, 'asks op_conflict', ['올바른 순서로 삭제해 주세요']],
        ],
      };
      for (const l of LANGS)
        for (const [scope, want, texts] of SAME[l])
          for (const t of texts.map(seen))
            it(`${l} ${scope}: "${t}"`, () => expect(reading(t, scope, l)).toBe(want));
    });
  });
});

describe('Round 13, the questions', () => {
  // One request for every question that is new in this round
  const ASKED: [text: string, scope: string, reason: string][] = [
    ['Add "Warranty" to the features section', `section:${FEAT}`, 'part_unresolved'],
    ['特長に追加して', `section:${FEAT}`, 'part_unresolved'],
    ['Add a FAQ section to the features section', `page:${HOME}`, 'section_in_section'],
    ['特長に部品を追加して', `section:${FEAT}`, 'section_in_section'],
    ['Add a FAQ section in the middle of the page', `page:${HOME}`, 'place_unclear'],
    ['「軽さ」の下に項目を追加して', `page:${HOME}`, 'place_unsupported'],
    ['Add a features section. The heading should be "Warranty"', `page:${HOME}`, 'owner_unclear'],
    ['メインビジュアルを追加して。ボタンの文言は「見る」にして', `page:${HOME}`, 'owner_unclear'],
    ['Add a FAQ section with an image', `page:${HOME}`, 'part_unsupported'],
    ['ボタン付きのよくある質問の部品を追加して', `page:${HOME}`, 'part_unsupported'],
    ['よくある質問の部品と画像を追加して', `page:${HOME}`, 'create_binding_unresolved'],
    ['Add a button linking to the careers page', `page:${HOME}`, 'page_not_found'],
    ['Add a button linking to Instagram', `page:${HOME}`, 'page_not_found'],
    ['Add a button linking to the contact form', `page:${HOME}`, 'link_target_not_found'],
    [
      'Change the button label to "See R1" and let it lead to the product page',
      `section:${HERO}`,
      'button_parts_unresolved',
    ],
  ];
  /** The example requests that a question gives. An example with "…" is a pattern to fill in */
  const examples = (question: string, l: Loc): string[] =>
    [
      ...question.matchAll(
        {
          ja: /（例：(.+?)）/g,
          en: /(?:[Ff]or example|Or):\s+(.+?)(?:\.(?=\s|$)|\)\.)/g,
          ko: /\(예: ((?:[^()]|\([^()]*\))+)\)/g,
        }[l],
      ),
    ]
      .flatMap((m) => m[1]!.split(l === 'en' ? '\u0000' : /\s*[／/]\s*/))
      .filter((x) => !x.includes('…'));

  for (const [t, scope, reason] of ASKED)
    it(`${reason}: "${t}" gives examples that work, in every language`, () => {
      seen(t);
      for (const l of LANGS) {
        const r = resolve(t, scope, l);
        expect('question' in r && r.reason, l).toBe(reason);
        if (!('question' in r)) continue;
        for (const x of examples(r.question, l)) {
          const again = resolve(seen(x), `page:${HOME}`, l);
          expect('question' in again ? again.question : 'a contract', `${l}: ${x}`).toBe(
            'a contract',
          );
          expect('contract' in again && again.contract.permit, `${l}: ${x} is open`).not.toBeNull();
        }
      }
    });

  it('the examples are found', () => {
    const count = (t: string, scope: string, l: Loc) => {
      const r = resolve(t, scope, l);
      return 'question' in r ? examples(r.question, l).length : 0;
    };
    for (const l of LANGS) {
      expect(count(ASKED[0]![0], ASKED[0]![1], l), l).toBeGreaterThan(0);
      expect(count(ASKED[2]![0], ASKED[2]![1], l), l).toBe(2);
    }
  });
});

describe('Round 13, characters that the parser uses for its own marks', () => {
  it('are ignored in a request', () => {
    const plain = editIntent('特長の部品の見出しを「保証」に変えて');
    for (const t of [
      '特長の部品の\uE000F9\uE001見出しを「保証」に変えて',
      '特長の部品の見出しを「\uE000R0\uE001保証」に変えて',
    ]) {
      const read = editIntent(t);
      expect(read.modify).toEqual(plain.modify);
      expect(read.literals.map((l) => l.field)).toEqual(['heading']);
    }
  });
});

describe('Round 13, long requests', () => {
  // The longest instruction that the API takes. A pattern that can match the same text in many ways would run for minutes
  const LIMIT = 2000;
  const UNITS = [
    '特長の部品と',
    '特長に項目を',
    '追加した特長の',
    '一番上に',
    '料金表',
    'へのボタン',
    'ボタンを押すと',
    '良い  ',
    '、',
    'a button and ',
    'put "a" in the ',
    'linking to the ',
    'price list ',
    'where another ',
    'we need a new ',
    '특징 섹션과 ',
    '이랑',
    '가 이랑 ',
    '이 섹션 아래에 ',
    '2番目と',
    '과 특징',
    // Quoted wording and addresses leave a long gap between the words around them
    '「あ」 ',
    'http://a.b/c ',
  ];
  it('are read in bounded time', { timeout: 120_000 }, () => {
    const g = globalThis as unknown as { __read?: typeof parseEditRequest; __text?: string };
    g.__read = parseEditRequest;
    try {
      for (const unit of [...UNITS, ' '])
        for (const [start, end] of [
          ['', ''],
          ['', '特長の部品を追加して'],
          ['', ' a FAQ section'],
          ['', '섹션을 추가해 주세요'],
          ['ボタンのリンク先を', 'に変えて'],
          ['Change the button link to ', '!'],
          ['Add a button linking to ', ''],
          ['製品ページ ', '一番上 や'],
          ['ボタン ', 'を追加して'],
          ['제품 페이지 ', '을 추가해 주세요'],
        ] as const) {
          const room = LIMIT - start.length - end.length;
          g.__text = start + unit.repeat(Math.floor(room / unit.length)) + end;
          expect(
            () => vm.runInThisContext('__read(__text)', { timeout: 8000 }),
            `${JSON.stringify(start)} + ${JSON.stringify(unit)} + ${JSON.stringify(end)}`,
          ).not.toThrow();
        }
    } finally {
      delete g.__read;
      delete g.__text;
    }
  });
});

// Last in the file, so that the sentences used inside the tests above are included
describe('Membership rules on one path, for every sentence above', () => {
  it('no sentence of this file gives two membership rules for one path', () => {
    let checked = 0;
    for (const t of ALL_TEXTS) {
      const read = editIntent(t, fixture());
      for (const scope of [`page:${HOME}`, `section:${FEAT}`, `section:${HERO}`, `page:${CONT}`]) {
        const r = resolve(t, scope, 'ja', read);
        if ('question' in r) continue;
        checked++;
        const paths = r.contract.membership.map((m) => m.path);
        expect(new Set(paths).size, `${t} (${scope}): ${paths.join()}`).toBe(paths.length);
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});
