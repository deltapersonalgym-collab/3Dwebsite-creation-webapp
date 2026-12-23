import { applyOps, Section, type EditOp, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import {
  contractViolations,
  resolveEditContract,
  resolvePageFocus,
  selectionConflict,
  typesUnderSelection,
  type EditContract,
} from './contract';
import { runEditP1 } from './edit';
import { clarifyQuestion, conflictQuestion, editIntent } from './intent';

/**
 * Finite acceptance tables for round 14 of the independent audit: P1-C-007, P1-C-008 and P1-C-010. P1-C-009 is in
 * contract.look.test.ts and field-places.test.ts.
 *
 * The outputs go through runEditP1 with scripted inference and no database, like in contract.r13.test.ts: a wrong output is
 * returned twice, so it must still fail after the one repair attempt.
 *
 * Invariant
 * - P1-C-007: a request with another verb of adding ("put", "入れて", "달아") gets the contract of the same request with the add
 *   verb, or a question. There is no third result. The matrix below checks it for every verb, place, part and selection.
 *   A request that only says what must not be added asks for nothing, so it gets a question with every verb.
 * - P1-C-008: the menu, the colors and the 3D scene belong to no section. A request that adds or changes them in or next to a section
 *   that it names, by its heading or by its type, asks. It never changes them for the whole site. The 3D scene has colors, a size and a
 *   place of its own: a request for those never changes the ones of the site.
 * - P1-C-010: a place counted from the top is counted in the order that the device shows. A place that isn't one known place asks.
 *
 * Only the development fixture and sentences written for this file are used.
 */

type Loc = 'ja' | 'en' | 'ko';
type Doc = SiteDocument;
type Props = Record<string, unknown>;
type Output = [name: string, ops: unknown[]];
const LANGS: Loc[] = ['ja', 'en', 'ko'];
const HOME = 'pg_home000001';
const CONT = 'pg_cont000001';
const HERO = 'sec_hero000001';
const FEAT = 'sec_feat000001';
const TEXT = 'sec_text000001';
const VOICE = 'sec_voic000001';
const SERVICE = 'sec_serv000001';
const ON_PAGE = `page:${HOME}`;
const on = (id: string) => `section:${id}`;
/** What is selected on the screen. null: nothing */
type Scope = string | null;
const whole = (scope: Scope): scope is 'site' | null => !scope || scope === 'site';

const props = (d: Doc, id: string) =>
  d.pages.flatMap((p) => p.sections).find((s) => s.id === id)!.props as unknown as Props;

/** `calls` counts the inferences that edit. Without a selection the search comes first, and returns the page */
async function run(doc: Doc, instruction: string, scope: Scope, ops: unknown[], loc: Loc) {
  let calls = 0;
  const provider: InferenceProvider = {
    driver: 'scripted',
    model: 'scripted',
    revision: null,
    simulated: true,
    async complete(req) {
      const search = req.schemaName === 'site_locate';
      if (!search) calls++;
      const targets = [whole(scope) ? (search ? ON_PAGE : 'site') : scope];
      return {
        text: JSON.stringify({ status: 'ok', targets, ...(search ? {} : { summary: 'ok', ops }) }),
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
      scope: scope ? [scope] : null,
      contentLocale: loc,
      responseLocale: loc,
      maxTokens: 1000,
      temperature: 0,
    });
    return { got: r.status as string, calls };
  } catch (err) {
    return { got: (err as { code?: string }).code ?? String(err), calls };
  }
}
/** The right output is saved after one inference */
async function accepts(doc: Doc, t: string, scope: Scope, right: unknown[], l: Loc) {
  expect(await run(doc, t, scope, right, l), `${scope} ${t}`).toEqual({ got: 'applied', calls: 1 });
}
/** Every wrong output is refused, also after the repair attempt */
async function rejects(doc: Doc, t: string, scope: Scope, wrong: Output[], l: Loc) {
  for (const [name, ops] of wrong)
    expect((await run(doc, t, scope, ops, l)).got, `${scope} ${t} <- ${name}`).toBe(
      'ai_out_of_scope',
    );
}
/** A question comes back before any inference, whatever the model would have said */
async function asks(doc: Doc, t: string, scope: Scope, outputs: Output[], l: Loc) {
  for (const [, ops] of outputs)
    expect(await run(doc, t, scope, ops, l), `${scope} ${t}`).toEqual({
      got: 'needs_input',
      calls: 0,
    });
}

const update = (sectionId: string, p: Props) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId,
  changes: { props: p },
});
const newSection = {
  op: 'add_section',
  pageId: HOME,
  section: {
    id: 'sec_newfeat001',
    type: 'features',
    props: { heading: 'NEW', items: [{ id: 'itm_newfeat001', title: 'T', body: 'B' }] },
  },
};
const item = (title = 'NEW') => ({ id: 'itm_new0000001', title, body: 'B' });
const into = (d: Doc, id: string, ...items: unknown[]) =>
  update(id, { items: [...((props(d, id).items as unknown[] | undefined) ?? []), ...items] });
const cta = (label: string) => ({ label, action: { type: 'page', pageId: CONT } });
const button = update(HERO, { secondaryCta: cta('NEW') });
const picture = update(HERO, {
  media: { asset: { assetId: '6f1f7a52-3c1b-4c0e-9f55-0a1b2c3d4e5f', version: 1 }, alt: 'NEW' },
});

const HEADINGS: Record<Loc, Record<'feat' | 'voice' | 'service' | 'about', string>> = {
  ja: { feat: '特長', voice: 'お客様の声', service: 'サービス内容', about: '私たちについて' },
  en: { feat: 'Features', voice: 'Testimonials', service: 'Our services', about: 'About us' },
  ko: { feat: '특징', voice: '고객 후기', service: '서비스 안내', about: '회사 소개' },
};
/** The fixture with headings in the language of the request, and two more sections that have items */
const rich = (l: Loc): Doc => {
  const d = editFixtureDoc();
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

type Decision = { reason: string; question: string } | { contract: EditContract };
/** What runEditP1 decides before the inference that edits, in the same order. Without a selection the search returns the page */
function decide(doc: Doc, t: string, scope: Scope, l: Loc, read = editIntent(t, doc)): Decision {
  const userScope = scope ? [scope] : null;
  const mismatch = selectionConflict(read, userScope, doc, l);
  if (mismatch) return mismatch;
  const intent = scope?.startsWith('section:')
    ? { ...read, sectionTypes: typesUnderSelection(read) }
    : read;
  const both = conflictQuestion(intent, { focus: userScope ?? [], doc, responseLocale: l });
  if (both) return { reason: 'conflict', question: both };
  const located = whole(scope) ? (intent.addPage ? ['pages'] : [ON_PAGE]) : [scope];
  const page = resolvePageFocus(intent, { userScope, focus: located, doc, responseLocale: l });
  if ('question' in page) return page;
  const input = { userScope, allowedPaths: null, focus: page.focus ?? located, doc };
  const unclear = clarifyQuestion(intent, { ...input, responseLocale: l });
  if (unclear) return { reason: 'clarify', question: unclear };
  return resolveEditContract(intent, { ...input, located, responseLocale: l, contentLocale: l });
}
const asked = (d: Decision): d is { reason: string; question: string } => 'question' in d;

describe('P1-C-007: a part that goes to a named place', () => {
  const NOWHERE: Output[] = [
    ['a button in the hero', [button]],
    ['a picture in the hero', [picture]],
    ['an item in the features', [into(editFixtureDoc(), FEAT, item())]],
  ];

  describe('the place cannot get the part, or no section has the name: it asks', () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        '私たちについてにボタンを入れて',
        '私たちについてに項目を入れて',
        '私たちについてに画像を入れて',
        '「フッター」の部品にボタンを入れて',
        '「お客様の声」の部品に項目を入れて',
        'フッターにボタンを置いて',
        'チームの部品に項目を作って',
        'ボタンをフッターに付けて',
        'フッターにボタンがほしいです',
        '私たちについてに、ボタンを追加して',
        '「フッター」に、ボタンを入れて',
      ],
      en: [
        'Put a button in the "Footer" section',
        'Put an item in the "Testimonials" section',
        'Put a button in the About us section',
        'Put a button into About us',
        'Put a button in About us',
        'Put a button in footer',
        'Place an image in our team',
        'Create an item in the team section',
        'Give the footer a button',
        'The footer needs a button',
        'I want a button in the footer',
        'There should be a button in the footer',
        'A button should be placed in the footer',
        'Have a button in the footer',
        'In "Footer", add a button',
        'In Footer, add a button',
        'In About us, add a button',
        'In About us, put an image',
        'To Testimonials, add a button',
      ],
      ko: [
        '"푸터" 섹션에 버튼을 넣어 주세요',
        '"고객 후기" 섹션에 항목을 넣어 주세요',
        '회사 소개에 버튼을 달아 주세요',
        '회사 소개에 항목을 만들어 주세요',
        '회사 소개에 이미지를 넣어 주세요',
        '버튼을 푸터에 놓아 주세요',
        '푸터에 버튼이 필요해요',
        '푸터에 버튼이 있으면 좋겠어요',
        '회사 소개에, 버튼을 추가해 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l])
        it(`${l}: "${t}"`, async () => {
          for (const scope of [ON_PAGE, on(HERO), on(FEAT)])
            await asks(editFixtureDoc(), t, scope, NOWHERE, l);
        });
  });

  describe('a section has the name as its heading: only that section gets the part', () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        'お客様の声に項目を入れて',
        '「お客様の声」の部品に項目を入れて',
        'お客様の声に項目を1つ置いて',
        'お客様の声へ項目を付けて',
        '項目をお客様の声に入れて',
        'お客様の声に項目が必要です',
        'お客様の声に、項目を追加して',
      ],
      en: [
        'Put an item in the Testimonials section',
        'Put an item into Testimonials',
        'Put an item in Testimonials',
        'Put an item in the "Testimonials" section',
        'Put an item on the testimonials',
        'Give the testimonials section an item',
        'The testimonials section needs another item',
        'Could we have an item in the testimonials?',
        "I'd like to put an item in the testimonials",
        'In Testimonials, add an item',
        'In "Testimonials", put an item',
      ],
      ko: [
        '고객 후기에 항목을 넣어 주세요',
        '"고객 후기" 섹션에 항목을 넣어 주세요',
        '고객 후기 섹션에 항목을 하나 만들어 주세요',
        '항목을 고객 후기에 달아 주세요',
        '고객 후기에 항목이 있으면 좋겠어요',
      ],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l])
        it(`${l}: "${t}"`, async () => {
          const doc = rich(l);
          const right = [into(doc, VOICE, item())];
          const elsewhere: Output[] = [
            ['an item in the features', [into(doc, FEAT, item())]],
            ['an item in the services', [into(doc, SERVICE, item())]],
          ];
          for (const scope of [ON_PAGE, on(VOICE)]) {
            await accepts(doc, t, scope, right, l);
            await rejects(doc, t, scope, [...elsewhere, ['a new section', [newSection]]], l);
          }
          for (const scope of [on(FEAT), on(HERO)])
            await asks(doc, t, scope, [['the named section', right], ...elsewhere], l);
        });
  });

  // ---- The matrix ----

  /** `add`: the same request with the add verb. `known`: the verb is read like the add verb */
  interface Row {
    t: string;
    add: string;
    known: boolean;
  }
  type Pattern<V> = (name: string, part: string, verb: V) => string;
  interface Grammar<V> {
    /** Sections by their heading, by their type, and names that no section has */
    names: string[];
    parts: string[];
    add: V;
    verbs: V[];
    /** Verbs that the parser doesn't know, or that can also mean a change */
    others: V[];
    basic: Pattern<V>;
    patterns: Pattern<V>[];
    negative: Pattern<V>[];
    /** Whole sentences and the add form of each */
    pairs: Pattern<V>[];
  }

  interface Ja {
    te: string;
    i: string;
    dict: string;
    nai: string;
  }
  const suru = (noun: string): Ja => ({
    te: `${noun}して`,
    i: `${noun}し`,
    dict: `${noun}する`,
    nai: `${noun}しない`,
  });
  const eru = (stem: string): Ja => ({
    te: `${stem}て`,
    i: stem,
    dict: `${stem}る`,
    nai: `${stem}ない`,
  });
  const ja: Grammar<Ja> = {
    names: [
      'お客様の声',
      '「お客様の声」の部品',
      '私たちについて',
      '「フッター」の部品',
      'チーム',
      '特長の部品',
      'メインビジュアル',
    ],
    parts: ['項目', 'ボタン', '画像', '「保証あり」', '「保証あり」という項目', '3D'],
    add: suru('追加'),
    verbs: [
      ...['入れ', '付け', 'つけ', '設け', '載せ', 'のせ', '加え', '添え', '並べ', '据え'].map(eru),
      ...['取り付け', '貼り付け'].map(eru),
      ...['作成', '新設', '増設', '設置', '挿入', '用意', '導入', '実装', '搭載', '登録'].map(suru),
      ...['配置', '掲載', '記載', '設定'].map(suru),
      { te: '置いて', i: '置き', dict: '置く', nai: '置かない' },
      { te: '作って', i: '作り', dict: '作る', nai: '作らない' },
      { te: '貼って', i: '貼り', dict: '貼る', nai: '貼らない' },
      { te: '書いて', i: '書き', dict: '書く', nai: '書かない' },
      { te: '足して', i: '足し', dict: '足す', nai: '足さない' },
      { te: '増やして', i: '増やし', dict: '増やす', nai: '増やさない' },
      { te: '出して', i: '出し', dict: '出す', nai: '出さない' },
      { te: '埋め込んで', i: '埋め込み', dict: '埋め込む', nai: '埋め込まない' },
    ],
    others: [
      suru('表示'),
      suru('アップ'),
      ...['くっつけ', '立て', '登場させ'].map(eru),
      { te: '仕込んで', i: '仕込み', dict: '仕込む', nai: '仕込まない' },
      { te: '生やして', i: '生やし', dict: '生やす', nai: '生やさない' },
      { te: '持ってきて', i: '持ってき', dict: '持ってくる', nai: '持ってこない' },
    ],
    basic: (n, p, v) => `${n}に${p}を${v.te}`,
    patterns: [
      (n, p, v) => `${n}に${p}を${v.te}ください`,
      (n, p, v) => `${n}に${p}を${v.te}ほしい`,
      (n, p, v) => `${n}に${p}を${v.te}もらえますか`,
      (n, p, v) => `${n}に${p}を${v.i}たいです`,
      (n, p, v) => `${n}に${p}を${v.i}ましょう`,
      (n, p, v) => `${n}に${p}を${v.dict}`,
      (n, p, v) => `${p}を${n}に${v.te}`,
      (n, p, v) => `${n}には${p}を${v.te}`,
      (n, p, v) => `${n}にも${p}を${v.te}`,
      (n, p, v) => `${n}へ${p}を${v.te}`,
      (n, p, v) => `${n}の中に${p}を${v.te}`,
      (n, p, v) => `${n}に、${p}を${v.te}`,
      (n, p, v) => `${n}に${p}を1つ${v.te}`,
      (n, p, v) => `${n}に新しい${p}を${v.te}`,
      (n, p, v) => `見出しを短くして、${n}に${p}を${v.te}`,
      (n, p, v) => `${n}に${p}を${v.te}、見出しを短くして`,
    ],
    negative: [
      (n, p, v) => `${n}に${p}を${v.nai}で、見出しを短くして`,
      (_n, p, v) => `${p}は${v.nai}で、見出しを短くして`,
    ],
    pairs: [
      (n, p) => `${n}に${p}がほしい`,
      (n, p) => `${n}に${p}が必要です`,
      (n, p) => `${n}に${p}があるといいです`,
    ],
  };

  const cap = (x: string) => x[0]!.toUpperCase() + x.slice(1);
  const en: Grammar<string> = {
    names: [
      'the testimonials section',
      'Testimonials',
      'About us',
      'the "Footer" section',
      'the team section',
      'the features section',
      'the hero section',
    ],
    parts: [
      'an item',
      'a button',
      'an image',
      '"Warranty"',
      'an item called "Warranty"',
      'a 3D scene',
    ],
    add: 'add',
    verbs: [
      ...['insert', 'put', 'place', 'include', 'create', 'build', 'generate', 'attach', 'install'],
      ...['embed', 'introduce', 'set up', 'mount', 'stick', 'pop', 'position', 'provide', 'make'],
    ],
    others: [
      ...['write', 'show', 'display', 'feature', 'throw', 'slap', 'bring', 'incorporate', 'upload'],
      ...['post', 'plug', 'slot', 'fit', 'squeeze', 'hang', 'integrate'],
    ],
    basic: (n, p, v) => `${cap(v)} ${p} in ${n}`,
    patterns: [
      (n, p, v) => `${cap(v)} ${p} into ${n}`,
      (n, p, v) => `${cap(v)} ${p} to ${n}`,
      (n, p, v) => `${cap(v)} ${p} at the end of ${n}`,
      (n, p, v) => `In ${n}, ${v} ${p}`,
      (n, p, v) => `Please ${v} ${p} in ${n}`,
      (n, p, v) => `Could you ${v} ${p} in ${n}?`,
      (n, p, v) => `I'd like to ${v} ${p} in ${n}`,
      (n, p, v) => `We should ${v} ${p} in ${n}`,
      (n, p, v) => `Shorten the heading and ${v} ${p} in ${n}`,
      (n, p, v) => `${cap(v)} ${p} in ${n} and shorten the heading`,
    ],
    negative: [
      (n, p, v) => `Don't ${v} ${p} in ${n}, just shorten the heading`,
      (_n, p, v) => `Don't ${v} ${p}, just shorten the heading`,
    ],
    pairs: [
      (n, p) => `Give ${n} ${p}`,
      (n, p) => `${cap(n)} needs ${p}`,
      (n, p) => `${cap(n)} should have ${p}`,
      (n, p) => `I want ${p} in ${n}`,
      (n, p) => `We need ${p} in ${n}`,
      (n, p) => `There should be ${p} in ${n}`,
      (n, p) => `Could we have ${p} in ${n}?`,
      (n, p) => `How about putting ${p} in ${n}?`,
      (n, p) => `${cap(p)} should be placed in ${n}`,
      (n, p) => `Put ${p} on ${n}`,
    ],
  };

  interface Ko {
    hae: string;
    ha: string;
  }
  const hada = (noun: string): Ko => ({ hae: `${noun}해`, ha: `${noun}하` });
  const ko: Grammar<Ko> = {
    names: [
      '고객 후기',
      '"고객 후기" 섹션',
      '회사 소개',
      '"푸터" 섹션',
      '팀 섹션',
      '특징 섹션',
      '히어로 섹션',
    ],
    parts: ['항목', '버튼', '이미지', '"보증 포함"', '"보증 포함"이라는 항목', '3D'],
    add: hada('추가'),
    verbs: [
      ...['삽입', '설치', '생성', '신설', '마련', '등록', '준비', '도입', '부착', '첨부'].map(hada),
      ...['배치', '게재', '구성', '설정'].map(hada),
      { hae: '넣어', ha: '넣' },
      { hae: '더해', ha: '더하' },
      { hae: '만들어', ha: '만들' },
      { hae: '달아', ha: '달' },
      { hae: '붙여', ha: '붙이' },
      { hae: '늘려', ha: '늘리' },
      { hae: '놓아', ha: '놓' },
      { hae: '올려', ha: '올리' },
      { hae: '적어', ha: '적' },
      { hae: '심어', ha: '심' },
      { hae: '끼워', ha: '끼우' },
      { hae: '세워', ha: '세우' },
    ],
    others: [hada('표시'), { hae: '내', ha: '내' }, { hae: '띄워', ha: '띄우' }],
    basic: (n, p, v) => `${n}에 ${p}을 ${v.hae} 주세요`,
    patterns: [
      (n, p, v) => `${n}에 ${p}을 ${v.hae}줘`,
      (n, p, v) => `${n}에 ${p}을 ${v.ha}고 싶어요`,
      (n, p, v) => `${p}을 ${n}에 ${v.hae} 주세요`,
      (n, p, v) => `${n}에도 ${p}을 ${v.hae} 주세요`,
      (n, p, v) => `${n} 안에 ${p}을 ${v.hae} 주세요`,
      (n, p, v) => `${n}에 ${p}을 하나 ${v.hae} 주세요`,
      (n, p, v) => `${n}에 새 ${p}을 ${v.hae} 주세요`,
      (n, p, v) => `제목을 짧게 하고 ${n}에 ${p}을 ${v.hae} 주세요`,
      (n, p, v) => `${n}에 ${p}을 ${v.ha}고 제목을 짧게 해 주세요`,
    ],
    negative: [
      (n, p, v) => `${n}에 ${p}을 ${v.ha}지 말고 제목을 짧게 해 주세요`,
      (_n, p, v) => `${p}은 ${v.ha}지 말고 제목을 짧게 해 주세요`,
    ],
    pairs: [
      (n, p) => `${n}에 ${p}이 필요해요`,
      (n, p) => `${n}에 ${p}을 원해요`,
      (n, p) => `${n}에 ${p}이 있으면 좋겠어요`,
    ],
  };

  function rowsOf<V>(g: Grammar<V>): { every: Row[]; patterns: Row[]; negative: Row[] } {
    const cross = (forms: Pattern<V>[], names: string[], parts: string[], verbs: V[]): Row[] =>
      forms.flatMap((form) =>
        names.flatMap((n) =>
          parts.flatMap((p) =>
            verbs.map((v) => ({
              t: form(n, p, v),
              add: form(n, p, g.add),
              known: g.verbs.includes(v),
            })),
          ),
        ),
      );
    // Four verbs stand for the others in the sentence patterns: the first ones, the last one, and one that isn't known
    const some = [g.verbs[0]!, g.verbs[1]!, g.verbs.at(-1)!, g.others.at(-1)!];
    const [names, parts] = [g.names.slice(0, 4), g.parts.slice(0, 4)];
    return {
      every: [
        ...cross([g.basic], g.names, g.parts, [...g.verbs, ...g.others]),
        ...cross(g.pairs, g.names, g.parts, [g.add]).map((r, i) => ({
          ...r,
          add: cross(
            g.pairs.map(() => g.basic),
            g.names,
            g.parts,
            [g.add],
          )[i]!.t,
          known: true,
        })),
      ],
      patterns: cross(g.patterns, names, parts, some),
      negative: cross(g.negative, names, parts, some),
    };
  }
  const ROWS = { ja: rowsOf(ja), en: rowsOf(en), ko: rowsOf(ko) };

  /** The rows of the matrix whose result is neither the contract of the add form nor a question, and how many got a contract */
  function check(
    l: Loc,
    site: Doc,
    rows: Row[],
    scopes: (string | null)[],
    key: (c: EditContract) => unknown,
  ) {
    const wrong: string[] = [];
    const lost: string[] = [];
    let [count, contracts] = [0, 0];
    const all = (t: string) => {
      const read = editIntent(t, site);
      return scopes.map((scope) => decide(site, t, scope, l, read));
    };
    const adds = new Map<string, Decision[]>();
    for (const { t, add, known } of rows) {
      const wanted = adds.get(add) ?? all(add);
      adds.set(add, wanted);
      for (const [i, got] of all(t).entries()) {
        const [scope, want] = [scopes[i], wanted[i]!];
        count++;
        if (asked(got)) {
          if (known && !asked(want)) lost.push(`${scope} ${t}: ${got.reason}`);
          continue;
        }
        contracts++;
        if (asked(want) || JSON.stringify(key(got.contract)) !== JSON.stringify(key(want.contract)))
          wrong.push(`${scope} ${t}: ${asked(want) ? want.reason : 'another contract'}`);
      }
    }
    return { wrong, lost, count, contracts };
  }

  describe('another verb of adding gives the contract of the add verb, or a question', () => {
    const ALL = [ON_PAGE, on(HERO), on(FEAT), null];
    const TWO = [ON_PAGE, on(FEAT)];
    const whole = (c: EditContract) => c;

    it.each(LANGS)('%s: every verb with every place and part', (l) => {
      const { wrong, lost, count, contracts } = check(l, rich(l), ROWS[l].every, ALL, whole);
      expect(contracts).toBeGreaterThan(400);
      expect(wrong).toEqual([]);
      // A verb that is read like the add verb doesn't ask where "add" is clear
      expect(lost).toEqual([]);
      expect(count).toBe({ ja: 7560, en: 7392, ko: 5376 }[l]);
    });

    it.each(LANGS)('%s: on a site without these sections', (l) => {
      const rows = ROWS[l].every.filter((_r, i) => i % 3 === 0);
      const { wrong, lost, count } = check(l, editFixtureDoc(), rows, TWO, whole);
      expect(wrong).toEqual([]);
      expect(lost).toEqual([]);
      expect(count).toBe({ ja: 1260, en: 1232, ko: 896 }[l]);
    });

    it.each(LANGS)('%s: every form of the sentence', (l) => {
      const { wrong, lost, count } = check(l, rich(l), ROWS[l].patterns, TWO, whole);
      expect(wrong).toEqual([]);
      expect(lost).toEqual([]);
      expect(count).toBe({ ja: 2048, en: 1280, ko: 1152 }[l]);
    });

    it.each(LANGS)('%s: what must not be added', (l) => {
      const rows = (known: boolean) => ROWS[l].negative.filter((r) => r.known === known);
      const same = check(l, rich(l), rows(true), TWO, whole);
      // The part of a verb that isn't known is kept as it is. That allows nothing more
      const allowed = (c: EditContract) => [c.permit, c.membership, c.presence];
      const kept = check(l, rich(l), rows(false), TWO, allowed);
      expect([...same.wrong, ...kept.wrong]).toEqual([]);
      expect(same.count + kept.count).toBe(256);
    });

    /** Nothing is asked for, so nothing may change. This holds for the add verb too */
    const FORBID: Record<Loc, { parts: string[]; verbs: string[]; and: string; change: string }> = {
      ja: {
        parts: ['メニューの項目', 'ボタン', '項目', '画像', '見出し', '3D', '特長の部品'],
        verbs: [
          'を追加しないで',
          'を足さないで',
          'は増やさないでください',
          'を入れないで',
          'を作らないで',
        ],
        and: '。',
        change: '見出しを「新しい光」に変えて。',
      },
      en: {
        parts: [
          'a menu item',
          'a button',
          'an item',
          'an image',
          'a heading',
          'a 3D scene',
          'a FAQ section',
        ],
        verbs: [
          "Don't add ",
          'Do not insert ',
          "Don't create ",
          "Please don't include ",
          'Never add ',
        ],
        and: '. ',
        change: 'Change the heading to "New light". ',
      },
      ko: {
        parts: ['메뉴 항목을', '버튼을', '항목을', '이미지를', '제목을', '3D를', '특징 섹션을'],
        verbs: [
          ' 추가하지 마세요',
          ' 넣지 마세요',
          ' 만들지 마세요',
          ' 추가하지 말아 주세요',
          ' 더하지 마세요',
        ],
        and: '. ',
        change: '제목을 "새로운 빛"으로 바꿔 주세요. ',
      },
    };
    const forbid = (l: Loc, part: string, verb: string) =>
      l === 'en' ? `${verb}${part}` : `${part}${verb}`;
    it.each(LANGS)('%s: a request that only says what must not be added asks', (l) => {
      const { parts, verbs, and } = FORBID[l];
      const open: string[] = [];
      let count = 0;
      for (const verb of verbs)
        for (const [i, part] of parts.entries()) {
          const one = forbid(l, part, verb);
          const two = `${one}${and}${forbid(l, parts[(i + 1) % parts.length]!, verb)}`;
          for (const t of [one, two])
            for (const scope of ALL) {
              count++;
              if (!asked(decide(rich(l), t, scope, l))) open.push(`${scope} ${t}`);
            }
        }
      expect(open).toEqual([]);
      expect(count).toBe(280);
    });
    it('a new section stays forbidden with every verb when something else is open', async () => {
      const faq = {
        ...newSection,
        section: {
          id: 'sec_newfaq0001',
          type: 'faq',
          props: { heading: 'NEW', items: [{ id: 'itm_newfaq0001', question: 'Q', answer: 'A' }] },
        },
      };
      const d = rich('en');
      const heading = update(HERO, { heading: 'New light' });
      for (const verb of ['add', 'create', 'build', 'make', 'put in', 'include', 'introduce'])
        for (const [object, added] of [
          ['a new section', newSection],
          ['another section', newSection],
          ['a FAQ section', faq],
        ] as const)
          for (const not of ["Don't", 'Do not', 'Never']) {
            const t = `Make the page brighter. ${not} ${verb} ${object}`;
            const r = decide(d, t, ON_PAGE, 'en');
            if (asked(r)) throw new Error(`${t}: ${r.reason}`);
            const left = (ops: unknown[]) =>
              contractViolations(r.contract, d, applyOps(d, ops as EditOp[]).document).length;
            expect([t, left([heading]), left([heading, added]) > 0]).toEqual([t, 0, true]);
          }
    });
    it.each(LANGS)('%s: with a change next to it, only that change is made', (l) => {
      const d = rich(l);
      const heading = update(HERO, {
        heading: { ja: '新しい光', en: 'New light', ko: '새로운 빛' }[l],
      });
      for (const verb of FORBID[l].verbs) {
        const t = `${FORBID[l].change}${forbid(l, FORBID[l].parts[1]!, verb)}`;
        const r = decide(d, t, on(HERO), l);
        if (asked(r)) throw new Error(`${t}: ${r.reason}`);
        const left = (ops: unknown[]) =>
          contractViolations(r.contract, d, applyOps(d, ops as EditOp[]).document).length;
        expect([t, left([heading])]).toEqual([t, 0]);
        expect([t, left([heading, button]) > 0]).toEqual([t, true]);
      }
    });

    it.each(LANGS)('%s: the matrix decides like runEditP1', async (l) => {
      const doc = rich(l);
      const some = ROWS[l].every.filter((_r, i) => i % 41 === 0);
      expect(some.length).toBeGreaterThan(30);
      for (const { t } of some)
        for (const scope of TWO)
          expect(
            await run(doc, t, scope, [button], l).then((r) => r.calls === 0),
            `${scope} ${t}`,
          ).toBe(asked(decide(doc, t, scope, l)));
    });
  });

  it('the type of the named place alone is enough to see that another section is selected', () => {
    const doc = rich('ja');
    const read = editIntent('メインビジュアルにボタンを置いて', doc);
    const owned = { ...read, sectionTypes: [], ownerTypes: ['hero' as const], clauses: [] };
    expect(selectionConflict(owned, [on(FEAT)], doc, 'ja')).not.toBeNull();
    expect(selectionConflict(owned, [on(HERO)], doc, 'ja')).toBeNull();
    expect(selectionConflict(owned, [ON_PAGE], doc, 'ja')).toBeNull();
  });

  it('a verb that is not known: it asks whether the part is new', () => {
    const TEXTS: Record<Loc, [string, RegExp][]> = {
      ja: [
        ['フッターにボタンを仕込んで', /ボタン.*新しく追加.*今あるものを変える/],
        ['お客様の声に項目を生やして', /項目.*新しく追加.*今あるものを変える/],
        ['お客様の声に「保証あり」を仕込んで', /かっこの中の文言.*新しい項目.*今ある文言/],
      ],
      en: [
        ['Please throw a button in the hero section', /something new \(.*button.*\) or changes/i],
        ['Shorten the heading and slap an item in the testimonials section', /item/i],
        ['Drop a button in the hero section', /button/i],
        ['Please throw "Warranty" in the testimonials section', /quoted text is for a new item/],
      ],
      ko: [
        ['푸터에 버튼을 띄워 주세요', /버튼/],
        ['고객 후기에 항목을 표시하고 제목을 짧게 해 주세요', /항목/],
      ],
    };
    for (const l of LANGS)
      for (const [t, text] of TEXTS[l]) {
        const d = decide(rich(l), t, ON_PAGE, l);
        expect(d, t).toMatchObject({ reason: 'add_or_change' });
        expect(asked(d) && d.question, t).toMatch(text);
      }
  });

  describe('controls: what the same words mean elsewhere', () => {
    const heading = (id: string, text: string) => update(id, { heading: text });
    const label = (text: string) => update(HERO, { primaryCta: cta(text) });

    it('a value that is set, shown or written into a field stays a change of the field', async () => {
      for (const [l, t, right] of [
        ['ja', '見出しを「春の新作」に設定して', heading(HERO, '春の新作')],
        ['ja', 'ボタンを「購入」に設定して', label('購入')],
        ['ja', '見出しに「春の新作」と書いて', heading(HERO, '春の新作')],
        ['en', 'Use "Buy now" for the button', label('Buy now')],
        ['en', 'Have the heading say "Spring"', heading(HERO, 'Spring')],
        ['ko', '제목을 "봄 신상품"으로 설정해 주세요', heading(HERO, '봄 신상품')],
      ] as const) {
        await accepts(rich(l), t, ON_PAGE, [right], l);
        await rejects(rich(l), t, ON_PAGE, [['a second button', [button]]], l);
      }
    });

    it('what is there is described or arranged: nothing is added', async () => {
      for (const [l, t] of [
        ['ja', '特長に「軽さ」と書いてありますが、見出しを短くして'],
        ['ja', '項目を2列に配置して'],
        ['en', 'Give the heading more space'],
        ['ko', '항목을 2열로 배치해 주세요'],
      ] as const)
        await rejects(rich(l), t, on(FEAT), [['an item', [into(rich(l), FEAT, item())]]], l);
    });

    it('"give" with something that is there already is a change of it', () => {
      const sceneOf = 'pages[pg_home000001].scene';
      const hero = `pages[${HOME}].sections[${HERO}].props`;
      for (const [t, permit] of [
        ['Give the 3D scene a sunset mood', [sceneOf]],
        ['Give the 3D scene warmer lighting', [`${sceneOf}.lighting`]],
        ['Give the 3D scene a slower rotation', [`${sceneOf}.motion.rotateSpeed`]],
        ['Give the 3D scene a white background', [`${sceneOf}.background`]],
        ['Give the hero heading a friendlier tone', [`${hero}.heading`]],
        ['Give the hero button a stronger label', [`${hero}.primaryCta.label`]],
        ['Give our homepage a fresh headline', [`${hero}.heading`]],
      ] as const) {
        const d = decide(rich('en'), t, ON_PAGE, 'en');
        expect(asked(d) ? d.reason : d.contract.permit, t).toEqual(permit);
        expect(asked(d) || [...d.contract.presence, ...d.contract.membership], t).toEqual([]);
      }
    });

    it('a text that is not wanted is not the new heading', async () => {
      for (const [l, t] of [
        ['ja', '「保証あり」は入れないで見出しを短くして'],
        ['ko', '"보증 포함"은 넣지 말고 제목을 짧게 해 주세요'],
      ] as const)
        await accepts(rich(l), t, on(FEAT), [heading(FEAT, 'NEW')], l);
    });

    it('a side of the page is no place that can be read: it asks', async () => {
      for (const [l, t] of [
        ['ja', '画像を左に配置して'],
        ['ja', 'ボタンを右に置いて'],
        ['ko', '이미지를 왼쪽에 배치해 주세요'],
        ['ko', '버튼을 오른쪽에 추가해 주세요'],
      ] as const)
        await asks(rich(l), t, ON_PAGE, NOWHERE, l);
    });

    it('words after "in" and "to" that are no name of a section', async () => {
      const doc = rich('en');
      for (const t of [
        'Add an item in English',
        'Add an item in line with our services',
        'Add an item to explain our services',
        'Put an item in quotation marks',
        'In English, add an item',
        'In addition, add an item',
        'For now, add an item',
      ])
        await accepts(doc, t, on(FEAT), [into(doc, FEAT, item())], 'en');
    });

    it('a heading is found behind "in" without an article, also with words after it', async () => {
      const doc = rich('en');
      for (const t of [
        'Add an item in our services please',
        'Put an item in our services if possible',
      ])
        await accepts(doc, t, ON_PAGE, [into(doc, SERVICE, item())], 'en');
    });

    it('a list that the part goes into is the place in both orders', () => {
      for (const [a, b] of [
        ['画像をサービスのリストに追加して', 'サービスのリストに画像を追加して'],
        ['項目をお客様の声のリストに追加して', 'お客様の声のリストに項目を追加して'],
      ] as const)
        for (const scope of [ON_PAGE, on(FEAT), null])
          expect(decide(rich('ja'), a, scope, 'ja'), a).toEqual(decide(rich('ja'), b, scope, 'ja'));
    });

    it('"…にあるボタン" names the place like "…のボタン"', async () => {
      for (const [l, t] of [
        ['ja', 'フッターにあるボタンの文言を変えて'],
        ['ko', '푸터에 있는 버튼의 문구를 바꿔 주세요'],
      ] as const)
        await asks(rich(l), t, ON_PAGE, [['the hero button', [label('NEW')]]], l);
      for (const [l, t] of [
        ['ja', 'お客様の声にある項目を短くして'],
        ['ko', '고객 후기에 있는 항목을 짧게 해 주세요'],
      ] as const) {
        const doc = rich(l);
        const shorter = (id: string) => {
          const [first, ...rest] = props(doc, id).items as { id: string }[];
          return update(id, { items: [{ ...first, title: 'NEW' }, ...rest] });
        };
        await accepts(doc, t, ON_PAGE, [shorter(VOICE)], l);
        await rejects(doc, t, ON_PAGE, [['an item of the features', [shorter(FEAT)]]], l);
      }
    });
  });
});

describe('P1-C-008: the menu, the colors and the 3D scene belong to no section', () => {
  const link = (label = 'NEW') => ({ id: 'nav_new0000001', label, pageId: CONT });
  const menuItem = (d: Doc, label?: string) => ({
    op: 'set_navigation',
    items: [...d.navigation.items, link(label)],
  });
  const colors = { op: 'update_theme', changes: { colors: { background: '#dbeafe' } }, unset: [] };
  const sceneOn = (d: Doc) => {
    const scene = structuredClone(editFixtureDoc().pages.find((p) => p.id === HOME)!.scene!);
    return {
      op: 'set_scene',
      pageId: HOME,
      scene: { ...scene, id: `scn_new${d.pages.length}000001` },
    };
  };
  /** Without a 3D scene on the page, so that one can be added */
  const flat = (l: Loc): Doc => {
    const d = rich(l);
    delete d.pages.find((p) => p.id === HOME)!.scene;
    return d;
  };
  const SITE_WIDE = (d: Doc): Output[] => [
    ['an item in the menu', [menuItem(d)]],
    ['the colors of the site', [colors]],
    ['a 3D scene on the page', [sceneOn(d)]],
  ];
  const SCOPES: Scope[] = ['site', null, ON_PAGE];

  const OWNERS: Record<Loc, string[]> = {
    ja: [
      'お客様の声の部品',
      'お客様の声',
      '「お客様の声」の部品',
      '「お客様の声」',
      '特長の部品',
      '特長',
      '私たちについての部品',
    ],
    en: [
      'the testimonials section',
      'the testimonials',
      'Testimonials',
      'the "Testimonials" section',
      '"Testimonials"',
      'the features section',
      'the features',
      'the about us section',
    ],
    ko: [
      '고객 후기 섹션',
      '고객 후기',
      '"고객 후기" 섹션',
      '"고객 후기"',
      '특징 섹션',
      '특징',
      '회사 소개 섹션',
    ],
  };
  /** The 3D scene of a page is shown at its main visual, so only the menu and the colors ask there */
  const HERO_NAMES: Record<Loc, string[]> = {
    ja: ['メインビジュアル', 'メインビジュアルの部品'],
    en: ['the hero', 'the hero section'],
    ko: ['히어로 섹션'],
  };
  const THINGS: Record<Loc, Record<'site' | 'scene', string[]>> = {
    ja: {
      site: ['メニュー', 'メニューの項目', 'ナビゲーションの項目', '色', '背景色'],
      scene: ['3D', '3D演出'],
    },
    en: {
      site: [
        'a menu item',
        'a navigation item',
        'a new menu item',
        'a color',
        'a background color',
      ],
      scene: ['a 3D scene', '3D'],
    },
    ko: {
      site: ['메뉴', '메뉴 항목', '내비게이션 항목', '색', '배경색'],
      scene: ['3D', '3D 장면'],
    },
  };
  const FORMS: Record<Loc, ((owner: string, thing: string) => string)[]> = {
    ja: [
      (o, t) => `${o}に${t}を追加して`,
      (o, t) => `${o}に、${t}を追加してください`,
      (o, t) => `${t}を${o}に追加して`,
      (o, t) => `${o}へ${t}を足して`,
      (o, t) => `${o}に${t}を入れて`,
      (o, t) => `${o}に${t}を付けて`,
      (o, t) => `${o}に${t}を設置して`,
    ],
    en: [
      (o, t) => `Add ${t} to ${o}`,
      (o, t) => `In ${o}, add ${t}`,
      (o, t) => `Please insert ${t} into ${o}`,
      (o, t) => `Put ${t} in ${o}`,
      (o, t) => `Place ${t} in ${o}`,
      (o, t) => `Include ${t} in ${o}`,
      (o, t) => `Give ${o} ${t}`,
    ],
    ko: [
      (o, t) => `${o}에 ${t}을 추가해 주세요`,
      (o, t) => `${t}을 ${o}에 추가해 주세요`,
      (o, t) => `${o}에 ${t}을 넣어 주세요`,
      (o, t) => `${o}에 ${t}을 달아 주세요`,
      (o, t) => `${o}에 ${t}을 만들어 주세요`,
    ],
  };
  const rows = (l: Loc) =>
    FORMS[l].flatMap((form) => [
      ...OWNERS[l].flatMap((o) => [...THINGS[l].site, ...THINGS[l].scene].map((t) => form(o, t))),
      ...HERO_NAMES[l].flatMap((o) => THINGS[l].site.map((t) => form(o, t))),
    ]);

  it.each(LANGS)('%s: whatever the section, the thing and the verb, it asks', (l) => {
    const doc = flat(l);
    const wrong = rows(l).flatMap((t) =>
      [...SCOPES, on(VOICE)]
        .filter((scope) => !asked(decide(doc, t, scope, l)))
        .map((scope) => `${scope} ${t}`),
    );
    expect(wrong).toEqual([]);
  });

  it.each(LANGS)('%s: the add verb says that it is not for one section', (l) => {
    const doc = flat(l);
    const [form] = FORMS[l];
    for (const o of OWNERS[l])
      for (const t of [...THINGS[l].site, ...THINGS[l].scene])
        for (const scope of ['site', null]) {
          const d = decide(doc, form!(o, t), scope, l);
          expect(asked(d) && d.reason, `${scope} ${form!(o, t)}`).toBe('outside_named_section');
        }
  });

  it.each(LANGS)('%s: next to a section it asks too', (l) => {
    const doc = flat(l);
    const BESIDE: Record<Loc, ((owner: string, thing: string) => string)[]> = {
      ja: ['の下', 'の上', 'の横', 'の後ろ'].flatMap((where) => [
        (o, t) => `${o}${where}に${t}を追加して`,
        (o, t) => `${o}${where}に${t}を置いて`,
        (o, t) => `${o}${where}に${t}を入れて`,
        (o, t) => `${t}を${o}${where}に置いて`,
      ]),
      en: ['below', 'above', 'next to', 'behind'].flatMap((where) => [
        (o, t) => `Add ${t} ${where} ${o}`,
        (o, t) => `Put ${t} ${where} ${o}`,
        (o, t) => `Insert ${t} ${where} ${o}`,
      ]),
      ko: ['아래에', '위에', '옆에', '뒤에'].flatMap((where) => [
        (o, t) => `${o} ${where} ${t}을 추가해 주세요`,
        (o, t) => `${o} ${where} ${t}을 놓아 주세요`,
        (o, t) => `${o} ${where} ${t}을 넣어 주세요`,
      ]),
    };
    const wrong = BESIDE[l].flatMap((form) =>
      [...OWNERS[l], ...HERO_NAMES[l]].flatMap((o) =>
        THINGS[l].site.flatMap((t) =>
          SCOPES.filter((scope) => !asked(decide(doc, form(o, t), scope, l))).map(
            (scope) => `${scope} ${form(o, t)}`,
          ),
        ),
      ),
    );
    expect(wrong).toEqual([]);
  });

  it.each(LANGS)('%s: in a text, a picture, an item or the menu it asks too', (l) => {
    const doc = flat(l);
    const FIELDS: Record<Loc, string[]> = {
      ja: ['見出し', '本文', '画像', 'ロゴ', '項目', '特長の見出し', '特長の項目'],
      en: ['the heading', 'the text', 'the image', 'the logo', 'the items', 'the features items'],
      ko: ['제목', '본문', '이미지', '로고', '항목', '특징의 항목'],
    };
    const MENU: Record<Loc, string[]> = {
      ja: ['メニュー', 'ナビゲーション'],
      en: ['the menu', 'the navigation'],
      ko: ['메뉴', '내비게이션'],
    };
    const COLORS: Record<Loc, string[]> = {
      ja: ['色', '赤い色', '背景', '暗い背景'],
      en: ['a color', 'a red color', 'a background', 'a dark background'],
      ko: ['색', '빨간 색', '배경', '어두운 배경'],
    };
    const PUTS: Record<Loc, ((owner: string, thing: string) => string)[]> = {
      ja: [
        (o, t) => `${o}に${t}を追加して`,
        (o, t) => `${o}に${t}を付けて`,
        (o, t) => `${o}に${t}を入れて`,
        (o, t) => `${o}の後ろに${t}を置いて`,
      ],
      en: [
        (o, t) => `Add ${t} to ${o}`,
        (o, t) => `Put ${t} on ${o}`,
        (o, t) => `Place ${t} behind ${o}`,
      ],
      ko: [
        (o, t) => `${o}에 ${t}을 추가해 주세요`,
        (o, t) => `${o}에 ${t}을 넣어 주세요`,
        (o, t) => `${o}에 ${t}을 달아 주세요`,
      ],
    };
    const wrong = PUTS[l].flatMap((form) =>
      [
        ...FIELDS[l].flatMap((o) => THINGS[l].site.map((t) => form(o, t))),
        ...[...FIELDS[l], ...MENU[l]].flatMap((o) => COLORS[l].map((t) => form(o, t))),
      ].flatMap((t) =>
        SCOPES.filter((scope) => !asked(decide(doc, t, scope, l))).map((scope) => `${scope} ${t}`),
      ),
    );
    expect(wrong).toEqual([]);
  });

  it.each(LANGS)('%s: the colors and the space at one place are not the ones of the site', (l) => {
    const doc = flat(l);
    const PLACES: Record<Loc, string[]> = {
      ja: [
        '特長の下の',
        '特長の部品の上の',
        'メインビジュアルの後ろの',
        '特長と本文の間の',
        'この部品の',
        '選択中の部品の',
      ],
      en: [
        'below the features',
        'above the features section',
        'behind the hero',
        'between the hero and the features',
        'of this section',
        'of the selected section',
      ],
      ko: ['특징 아래의 ', '특징 섹션 위의 ', '히어로 뒤의 ', '특징과 본문 사이의 ', '이 섹션의 '],
    };
    const CHANGES: Record<Loc, ((place: string) => string)[]> = {
      ja: [(p) => `${p}余白を広げて`, (p) => `${p}色を変えて`, (p) => `${p}背景を暗くして`],
      en: [
        (p) => `Increase the spacing ${p}`,
        (p) => `Change the color ${p}`,
        (p) => `Make the background ${p} darker`,
      ],
      ko: [
        (p) => `${p}여백을 넓혀 주세요`,
        (p) => `${p}색을 바꿔 주세요`,
        (p) => `${p}배경을 어둡게 해 주세요`,
      ],
    };
    const wrong = PLACES[l].flatMap((place) =>
      CHANGES[l].flatMap((form) =>
        SCOPES.filter((scope) => !asked(decide(doc, form(place), scope, l))).map(
          (scope) => `${scope} ${form(place)}`,
        ),
      ),
    );
    expect(wrong).toEqual([]);
  });

  it('a section that the site does not have is looked for, and the areas of the site are no section', () => {
    const doc = editFixtureDoc();
    for (const [l, t] of [
      ['ja', 'お客様の声に色を追加して'],
      ['ja', '製品紹介にメニューの項目を入れて'],
      ['en', 'Add a gray background to the partners'],
      ['en', 'Put a menu item in our story'],
      ['ko', '고객 후기에 메뉴 항목을 넣어 주세요'],
    ] as const) {
      const d = decide(doc, t, null, l);
      expect(asked(d) && d.reason, t).toBe('section_not_found');
    }
    for (const [l, t, permit, add] of [
      ['ja', 'ヘッダーにメニューの項目を追加して', [], ['navigation.items[]']],
      ['ja', 'アクセントに赤い色を追加して', ['theme.colors'], []],
      ['ja', 'ボタンに色を付けて', ['theme.colors'], []],
      ['ja', 'サイト全体に暖かい色を使って', ['theme.colors'], []],
      ['en', 'Put a menu item in the header', [], ['navigation.items[]']],
      ['en', 'Add a blue color to the accents', ['theme.colors'], []],
      ['en', 'Put a color on the button', ['theme.colors'], []],
      ['ko', '헤더에 메뉴 항목을 넣어 주세요', [], ['navigation.items[]']],
      ['ko', '포인트에 빨간 색을 추가해 주세요', ['theme.colors'], []],
    ] as const) {
      const d = decide(doc, t, null, l);
      if (asked(d)) throw new Error(`${t}: ${d.reason}`);
      const { contract } = d;
      expect([contract.permit, contract.membership.map((m) => m.path)], t).toEqual([permit, add]);
    }
  });

  const SENTENCES: Record<Loc, string[]> = {
    ja: [
      'お客様の声の部品にメニューを追加して',
      'お客様の声の部品に色を追加して',
      'お客様の声の部品に3Dを追加して',
      '特長にメニューの項目を入れて',
      'お客様の声の背景色を青にして',
      '特長の背景色を青にして',
      '特長の部品の色を変えて',
      '特長の部品で、背景色を青にして',
    ],
    en: [
      'Add a menu item to the testimonials section',
      'Add a color to the testimonials section',
      'Add a 3D scene to the testimonials section',
      'Put a menu item in the features section',
      'Make the background color of the testimonials section blue',
      'Change the background color of the features section to blue',
      "Change the features section's color",
      'In the features section, change the background color to blue',
    ],
    ko: [
      '고객 후기 섹션에 메뉴를 추가해 주세요',
      '고객 후기 섹션에 색을 추가해 주세요',
      '고객 후기 섹션에 3D를 추가해 주세요',
      '특징에 메뉴 항목을 넣어 주세요',
      '고객 후기의 배경색을 파란색으로 바꿔 주세요',
      '특징 섹션의 배경색을 파란색으로 바꿔 주세요',
    ],
  };
  for (const l of LANGS)
    for (const t of SENTENCES[l])
      it(`${l}: "${t}"`, async () => {
        const doc = flat(l);
        for (const scope of SCOPES) await asks(doc, t, scope, SITE_WIDE(doc), l);
      });

  it('the question says what cannot go where', () => {
    for (const [l, t, words] of [
      [
        'ja',
        'お客様の声の部品にメニューを追加して',
        ['メニュー', '「お客様の声」の部品', '追加できません'],
      ],
      ['ja', '特長に背景色を追加して', ['色', '特長', '追加できません']],
      ['ja', '特長の背景色を青にして', ['色', '特長', '変えられません', '「背景と文字色」']],
      ['ja', 'この部品の余白を広げて', ['余白', 'この部品だけは変えられません', '「余白」']],
      [
        'en',
        'Add a 3D scene to the testimonials section',
        ['3D', '"Testimonials"', "can't be added"],
      ],
      ['en', 'Change the features background color', ['color', 'features', "can't be changed"]],
      [
        'ko',
        '고객 후기 섹션에 색을 추가해 주세요',
        ['색', '"고객 후기" 섹션', '추가할 수 없습니다'],
      ],
      ['ko', '특징 배경색을 바꿔 주세요', ['색', '특징', '바꿀 수 없습니다']],
    ] as const) {
      const d = decide(flat(l), t, null, l);
      expect(asked(d) && d.reason, t).toBe('outside_named_section');
      for (const word of words) expect(asked(d) && d.question, t).toContain(word);
    }
  });

  describe('controls', () => {
    /** The right output is saved for the whole site and for nothing selected, and nothing else is */
    const only = async (doc: Doc, l: Loc, t: string, right: unknown[], wrong: Output[]) => {
      for (const scope of ['site', null]) {
        await accepts(doc, t, scope, right, l);
        await rejects(doc, t, scope, wrong, l);
      }
    };
    const without = (d: Doc, name: string) => SITE_WIDE(d).filter(([n]) => !n.includes(name));

    it.each([
      ['ja', 'メニューに項目を追加して'],
      ['ja', 'ヘッダーにメニューの項目を追加して'],
      ['ja', 'サイトにメニューの項目を追加して'],
      ['ja', 'お客様の声へのメニュー項目を追加して'],
      ['en', 'Add a menu item'],
      ['en', 'Add a menu item to the header'],
      ['en', 'Add a menu item for the testimonials'],
      ['en', 'Add a menu item for the features section'],
      ['ko', '메뉴에 항목을 추가해 주세요'],
      ['ko', '사이트에 메뉴 항목을 추가해 주세요'],
    ] as const)('%s: "%s" adds one item to the menu', async (l, t) => {
      const doc = flat(l);
      await only(doc, l, t, [menuItem(doc)], without(doc, 'menu'));
    });

    it('quotation marks that are not the name of a section are the wording of the item', async () => {
      const t = 'Add a menu item to "Products"';
      await only(
        flat('en'),
        'en',
        t,
        [menuItem(flat('en'), 'Products')],
        [['other words', [menuItem(flat('en'))]]],
      );
    });

    it.each([
      ['ja', '3Dを追加して'],
      ['ja', 'ページに3D演出を追加して'],
      ['ja', 'メインビジュアルに3Dを追加して'],
      ['en', 'Add a 3D scene to the page'],
      ['en', 'Add a 3D scene to the hero'],
      ['ko', '히어로 섹션에 3D 장면을 추가해 주세요'],
    ] as const)('%s: "%s" adds the 3D scene of the page', async (l, t) => {
      const doc = flat(l);
      await accepts(doc, t, ON_PAGE, [sceneOn(doc)], l);
      await rejects(doc, t, ON_PAGE, without(doc, '3D'), l);
    });

    it.each([
      ['ja', 'サイトの色を青にして'],
      ['ja', '特長に合わせてサイトの色を変えて'],
      ['ja', 'メインビジュアルの画像に合わせて、サイトの色を変えて'],
      ['ja', '特長の部品はそのままで、サイトの色を変えて'],
      ['en', 'Change the site colors so that the CTA stands out'],
      ['en', 'Change the colors to match the hero'],
      ['ko', '특징에 맞춰 사이트 색을 바꿔 주세요'],
    ] as const)('%s: "%s" changes the colors of the site', async (l, t) => {
      const doc = flat(l);
      await only(doc, l, t, [colors], without(doc, 'colors'));
    });

    it('a part that only the page has, next to an item of the section: both are saved', async () => {
      const doc = flat('ja');
      const t = 'お客様の声に項目を追加して、サイトの色を青にして';
      await only(
        doc,
        'ja',
        t,
        [into(doc, VOICE, item()), colors],
        [['the item in another section', [into(doc, FEAT, item()), colors]]],
      );
    });

    it('something that has no name still asks what it is', () => {
      for (const [l, t] of [
        ['ja', 'お客様の声の部品に飾りを追加して'],
        ['en', 'Add more space to the testimonials section'],
        ['en', 'Add more space to the "Testimonials" section'],
        ['ko', '고객 후기 섹션에 장식을 추가해 주세요'],
      ] as const) {
        const d = decide(rich(l), t, null, l);
        expect(asked(d) && d.reason, t).toBe('part_unresolved');
      }
    });
  });

  it.each([
    ['ja', 'メニューによくある質問を追加して'],
    ['ja', 'よくある質問をメニューに追加して'],
    ['ja', 'メニューに特長の部品を追加して'],
    ['ja', 'メニューに特長を載せて'],
    ['en', 'Add the features section to the menu'],
    ['en', 'Add an FAQ to the menu'],
    ['en', 'Put the features in the menu'],
    ['ko', '메뉴에 자주 묻는 질문을 추가해 주세요'],
    ['ko', '특징을 메뉴에 넣어 주세요'],
  ] as const)('%s: "%s" is an item of the menu, not a new section', async (l, t) => {
    const doc = rich(l);
    for (const scope of ['site', null]) {
      await accepts(doc, t, scope, [menuItem(doc)], l);
      await rejects(doc, t, scope, [['a new section', [newSection]]], l);
    }
  });
});

describe('P1-C-008: the colors, the size and the place of the 3D scene are its own', () => {
  type Form = (scene: string, thing: string) => string;
  const SCENES: Record<Loc, string[]> = {
    ja: ['3D', '3Dシーン', '3Dモデル', 'この3D', '3Dシーンのモデル', 'トップの3D'],
    en: ['the 3D scene', 'the 3D', 'the 3D model', 'our 3D'],
    ko: ['3D', '3D 장면', '3D 모델', '이 3D'],
  };
  const THINGS: Record<Loc, string[]> = {
    ja: [
      '背景',
      '背景色',
      '背景の色',
      '色',
      '位置',
      '配置',
      'サイズ',
      '余白',
      'デザイン',
      'レイアウト',
    ],
    en: [
      'background',
      'background color',
      'color',
      'position',
      'size',
      'layout',
      'spacing',
      'design',
    ],
    ko: ['배경', '배경색', '색', '위치', '배치', '크기', '여백', '디자인'],
  };
  const FORMS: Record<Loc, Form[]> = {
    ja: [
      (s, x) => `${s}の${x}を変えて`,
      (s, x) => `${s}の${x}だけ変えて`,
      (s, x) => `${s}の${x}を白にして`,
      (s, x) => `${s}の後ろの${x}を変えて`,
      (s, x) => `${s}は${x}を変えて`,
      (s, x) => `${s}では、${x}を変えて`,
      (s, x) => `${s}に${x}を追加して`,
      (s, x) => `${s}に新しい${x}を入れて`,
      (s, x) => `${s}に${x}を付けて`,
    ],
    en: [
      (s, x) => `Change ${s}'s ${x}`,
      (s, x) => `Change ${s} ${x}`,
      (s, x) => `Change the ${x} of ${s}`,
      (s, x) => `Only change the ${x} of ${s}`,
      (s, x) => `Make the ${x} of ${s} white`,
      (s, x) => `In ${s}, change the ${x}`,
      (s, x) => `Add a ${x} to ${s}`,
      (s, x) => `Give ${s} a new ${x}`,
      (s, x) => `Put a new ${x} in ${s}`,
    ],
    ko: [
      (s, x) => `${s}의 ${x}을 바꿔 주세요`,
      (s, x) => `${s} ${x}을 바꿔 주세요`,
      (s, x) => `${s} ${x}만 바꿔 주세요`,
      (s, x) => `${s}에서 ${x}을 바꿔 주세요`,
      (s, x) => `${s} 뒤의 ${x}을 바꿔 주세요`,
      (s, x) => `${s}에 ${x}을 추가해 주세요`,
      (s, x) => `${s}에 새 ${x}을 넣어 주세요`,
    ],
  };
  it.each(LANGS)('%s: only the scene changes, or it asks', (l) => {
    const doc = rich(l);
    const wrong = FORMS[l].flatMap((form) =>
      SCENES[l].flatMap((s) =>
        THINGS[l].flatMap((x) =>
          ['site', null, ON_PAGE].flatMap((scope) => {
            const d = decide(doc, form(s, x), scope, l);
            if (asked(d)) return [];
            const { permit, presence, membership } = d.contract;
            const paths = [
              ...(permit ?? ['anything']),
              ...[...presence, ...membership].map((p) => p.path),
            ];
            const out = paths.filter((p) => !/^pages\[pg_home000001\]\.scene(?:\.|$)/.test(p));
            return out.length ? [`${scope} ${form(s, x)}: ${out[0]}`] : [];
          }),
        ),
      ),
    );
    expect(wrong).toEqual([]);
  });

  const white = {
    op: 'update_scene',
    pageId: HOME,
    changes: { background: { color: '#ffffff' } },
  };
  const colors = { op: 'update_theme', changes: { colors: { background: '#ffffff' } }, unset: [] };
  it.each([
    ['ja', '3Dの背景を白にして'],
    ['ja', '3Dシーンの背景色を白に変えて'],
    ['ja', '3Dでは、背景を白くして'],
    ['en', 'Change the background of the 3D scene to white'],
    ['en', 'In the 3D scene, make the background white'],
    ['en', 'Give the 3D scene a white background'],
    ['ko', '3D 장면의 배경을 흰색으로 바꿔 주세요'],
    ['ko', '3D 배경을 흰색으로 바꿔 주세요'],
  ] as const)('%s: "%s"', async (l, t) => {
    for (const scope of ['site', null, ON_PAGE]) {
      await accepts(rich(l), t, scope, [white], l);
      await rejects(rich(l), t, scope, [['the background of the site', [colors]]], l);
    }
  });

  it('next to the 3D, or matched to it, the colors are those of the site', () => {
    for (const [l, t, field] of [
      ['ja', '3Dと背景色を変えて', 'both'],
      ['ja', '3Dに合わせて配色を変えて', 'site'],
      ['ja', '3Dに合う色に変えて', 'site'],
      ['ja', '3Dはそのままで背景を変えて', 'site'],
      ['ja', '3Dより背景を目立たせて', 'site'],
      ['ja', '3Dのような色に変えて', 'site'],
      ['ja', '3Dデザインに変えて', 'site'],
      ['ja', '3Dを目立たせて背景を暗くして', 'both'],
      ['en', 'Change the 3D scene and the colors', 'both'],
      ['en', 'Change the colors to match the 3D scene', 'site'],
      ['en', 'Change the site to a 3D design', 'site'],
      ['ko', '3D와 배경을 바꿔 주세요', 'both'],
      ['ko', '3D에 맞게 배색을 바꿔 주세요', 'site'],
      ['ko', '3D는 그대로 두고 배경을 바꿔 주세요', 'site'],
      ['ko', '3D보다 배경을 눈에 띄게 해 주세요', 'site'],
    ] as const) {
      const d = decide(rich(l), t, null, l);
      const permit = asked(d) ? [d.reason] : d.contract.permit!;
      expect(
        permit.some((p) => /^theme/.test(p)),
        t,
      ).toBe(true);
      expect(
        permit.some((p) => /\.scene/.test(p)),
        t,
      ).toBe(field === 'both');
    }
  });

  it('a color of the scene that changes, while the colors stay: it asks', async () => {
    for (const [l, t] of [
      ['ja', 'サイトの色は変えないで、3Dのモデルの色を赤にして'],
      ['ja', 'レイアウトは変えないで、3Dの位置を右にして'],
      ['en', "Keep the site colors and change the 3D model's color to red"],
      ['en', 'Change the background of the 3D scene to white and keep the colors'],
      ['ko', '배색은 그대로 두고 3D 배경을 흰색으로 바꿔 주세요'],
    ] as const)
      for (const scope of ['site', null, ON_PAGE])
        await asks(rich(l), t, scope, [['the background of the scene', [white]]], l);
  });
});

describe('P1-C-010: a place that is counted from the top', () => {
  type Device = 'desktop' | 'mobile';
  const DEVICES: Device[] = ['desktop', 'mobile'];
  const CTA = 'sec_ctaa000001';
  const BASE = [HERO, FEAT, TEXT, CTA];
  const NAMES: Record<Loc, Record<string, string>> = {
    ja: {
      [HERO]: 'メインビジュアル',
      [FEAT]: '特長の部品',
      [TEXT]: '本文の部品',
      [CTA]: 'CTAの部品',
    },
    en: {
      [HERO]: 'the hero section',
      [FEAT]: 'the features section',
      [TEXT]: 'the text section',
      [CTA]: 'the CTA section',
    },
    ko: { [HERO]: '메인 비주얼', [FEAT]: '특징 섹션', [TEXT]: '본문 섹션', [CTA]: 'CTA 섹션' },
  };
  const ON: Record<Loc, Record<Device, string>> = {
    ja: { mobile: 'スマホ', desktop: 'PC' },
    en: { mobile: 'mobile', desktop: 'desktop' },
    ko: { mobile: '모바일', desktop: 'PC' },
  };
  const NTH = ['', '1st', '2nd', '3rd', '4th'];
  const ORDINAL = ['', 'first', 'second', 'third', 'fourth'];
  const KANJI = ' 一二三四';
  const KO_NTH = ['', '첫', '두', '세', '네'];
  /**
   * The sections stand in the order of the list, unless a device has an order of its own. gap: 1 is what the studio writes, and with 2 a
   * section always fits in between
   */
  const page = (orders: Partial<Record<Device, string[]>>, hidden: string[] = [], gap = 2): Doc => {
    const d = editFixtureDoc();
    const home = d.pages.find((p) => p.id === HOME)!;
    home.sections.push(
      Section.parse({
        id: CTA,
        type: 'cta',
        props: { heading: 'CTA', primary: cta('OLD') },
      }),
    );
    for (const s of home.sections)
      for (const device of DEVICES) {
        const order = orders[device] && { order: orders[device].indexOf(s.id) * gap };
        const off = device === 'mobile' && hidden.includes(s.id) && { hidden: true };
        if (order || off) s.layout = { ...s.layout, [device]: { ...order, ...off } };
      }
    return d;
  };
  const shown = (d: Doc, device: Device) => {
    const { sections } = d.pages.find((p) => p.id === HOME)!;
    const at = (i: number) => sections[i]!.layout?.[device]?.order ?? 0;
    return sections
      .map((_, i) => i)
      .sort((a, b) => at(a) - at(b) || a - b)
      .map((i) => sections[i]!.id);
  };
  const place = (sectionId: string, device: Device, order: number) => ({
    op: 'set_section_layout',
    pageId: HOME,
    sectionId,
    device,
    layout: { order },
  });
  const after = (d: Doc, ops: unknown[]) => applyOps(d, ops as EditOp[]).document;
  const numbers = (d: Doc) =>
    JSON.stringify(
      d.pages
        .find((p) => p.id === HOME)!
        .sections.map((s) => [s.id, ...DEVICES.map((x) => s.layout?.[x]?.order ?? 0)]),
    );
  /** An output that changes nothing is never saved */
  const saved = (contract: EditContract, d: Doc, ops: unknown[]) => {
    const next = after(d, ops);
    return numbers(next) !== numbers(d) && !contractViolations(contract, d, next).length;
  };
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  const MOBILE = [
    [CTA, TEXT, HERO, FEAT],
    [TEXT, HERO, FEAT, CTA],
    [FEAT, CTA, TEXT, HERO],
  ];
  const ON_DEVICE: Record<Loc, ((device: string, name: string, n: number) => string)[]> = {
    ja: [
      (d, s, n) => `${d}で${s}を${n}番目に移動して`,
      (d, s, n) => `${d}では、${s}を上から${KANJI[n]}番目に移動して`,
      (d, s, n) => `${d}で${s}を${n}番目の位置に移動して`,
    ],
    en: [
      (d, s, n) => `Move ${s} to ${NTH[n]} place on ${d}`,
      (d, s, n) => `On ${d}, move ${s} to the ${ORDINAL[n]} position`,
      (d, s, n) => `On ${d}, move ${s} to position ${n}`,
    ],
    ko: [
      (d, s, n) => `${d}에서 ${s}을 ${n}번째로 옮겨 주세요`,
      (d, s, n) => `${d}에서는 ${s}을 ${KO_NTH[n]} 번째로 옮겨 주세요`,
    ],
  };
  const there = (d: ReturnType<typeof decide>) => asked(d) && d.reason === 'already_in_state';

  it.each(LANGS)('%s: on one device, in the order of that device', (l) => {
    const wrong: string[] = [];
    for (const device of DEVICES)
      for (const order of MOBILE) {
        const doc = page({ [device]: order });
        for (const form of ON_DEVICE[l])
          for (const id of BASE)
            for (const n of [1, 2, 3, 4]) {
              const t = form(ON[l][device], NAMES[l][id]!, n);
              const d = decide(doc, t, ON_PAGE, l);
              if (order.indexOf(id) === n - 1) {
                if (!there(d)) wrong.push(`${order} ${t}: is there already`);
                continue;
              }
              if (asked(d)) {
                wrong.push(`${order} ${t}: ${d.reason}`);
                continue;
              }
              for (const o of range(-1, 7)) {
                const ops = [place(id, device, o)];
                const right = shown(after(doc, ops), device).indexOf(id) === n - 1;
                if (saved(d.contract, doc, ops) !== right) wrong.push(`${order} ${t} <- ${o}`);
              }
            }
      }
    expect(wrong).toEqual([]);
  });

  it('the example of the audit goes through the whole edit', async () => {
    for (const gap of [1, 2]) {
      const doc = page({ mobile: [CTA, TEXT, HERO, FEAT] }, [], gap);
      for (const [l, t] of [
        ['ja', 'スマホでメインビジュアルを2番目に移動して'],
        ['en', 'Move the hero section to 2nd place on mobile'],
        ['ko', '모바일에서 메인 비주얼을 2번째로 옮겨 주세요'],
      ] as const) {
        await accepts(doc, t, ON_PAGE, [place(HERO, 'mobile', 1)], l);
        await rejects(
          doc,
          t,
          ON_PAGE,
          [
            ['to the end', [place(HERO, 'mobile', 7)]],
            ['on the desktop', [place(HERO, 'desktop', 1)]],
          ],
          l,
        );
      }
    }
    const three = page({ mobile: [TEXT, HERO, FEAT, CTA] });
    for (const [l, t] of [
      ['ja', 'スマホで特長の部品を2番目に移動して'],
      ['en', 'Move the features section to 2nd place on mobile'],
      ['ko', '모바일에서 특징 섹션을 2번째로 옮겨 주세요'],
    ] as const) {
      await accepts(three, t, ON_PAGE, [place(FEAT, 'mobile', 1)], l);
      await asks(three, t.replace('2', '3').replace('nd', 'rd'), ON_PAGE, [['', []]], l);
    }
  });

  it.each(LANGS)('%s: without a device, in the order of each device', (l) => {
    const MOVES: Record<Loc, (name: string, n: number) => string> = {
      ja: (s, n) => `${s}を${n}番目に移動して`,
      en: (s, n) => `Move ${s} to ${ORDINAL[n]} place`,
      ko: (s, n) => `${s}을 ${n}번째로 옮겨 주세요`,
    };
    const wrong: string[] = [];
    for (const order of MOBILE) {
      const doc = page({ mobile: order });
      for (const id of BASE)
        for (const n of [1, 2, 3, 4]) {
          const t = MOVES[l](NAMES[l][id]!, n);
          const d = decide(doc, t, ON_PAGE, l);
          if (order.indexOf(id) === n - 1 && BASE.indexOf(id) === n - 1) {
            if (!there(d)) wrong.push(`${order} ${t}: is there already`);
            continue;
          }
          if (asked(d)) {
            wrong.push(`${order} ${t}: ${d.reason}`);
            continue;
          }
          for (const toIndex of range(0, 3))
            for (const o of range(-1, 7)) {
              const ops = [
                { op: 'move_section', pageId: HOME, sectionId: id, toIndex },
                place(id, 'mobile', o),
              ];
              const moved = after(doc, ops);
              const right = DEVICES.every((x) => shown(moved, x).indexOf(id) === n - 1);
              if (saved(d.contract, doc, ops) !== right)
                wrong.push(`${order} ${t} <- ${toIndex}, ${o}`);
            }
        }
    }
    expect(wrong).toEqual([]);
  });

  it('a new section gets its place on each device', async () => {
    const doc = page({ mobile: [CTA, TEXT, HERO, FEAT] });
    const add = (index: number, order?: number) => ({
      op: 'add_section',
      pageId: HOME,
      index,
      section: {
        id: 'sec_newfaq0001',
        type: 'faq',
        props: { heading: 'NEW', items: [{ id: 'itm_newfaq0001', question: 'Q', answer: 'A' }] },
        ...(order === undefined ? {} : { layout: { mobile: { order } } }),
      },
    });
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を2番目に追加して'],
      ['en', 'Add a FAQ section in second place'],
      ['ko', '자주 묻는 질문 섹션을 두 번째에 추가해 주세요'],
    ] as const) {
      await accepts(doc, t, ON_PAGE, [add(1, 1)], l);
      await rejects(
        doc,
        t,
        ON_PAGE,
        [
          ['the first on phones', [add(1, -1)]],
          ['next to the hero on phones', [add(1, 5)]],
          ['the last on the desktop', [add(4, 1)]],
        ],
        l,
      );
    }
  });

  /**
   * On one device a section moves by its number alone. When no number leads to the place, every output would be refused after the
   * inference, so it is asked about before. The tables try every number (and every place in the list) and compare
   */
  describe('a place without a free number', () => {
    const PLACES: Record<Loc, ((name: string, ref: string) => string)[]> = {
      ja: [(s, r) => `${s}を${r}の下に移動して`, (s, r) => `${s}を${r}の上に移動して`],
      en: [(s, r) => `Move ${s} below ${r}`, (s, r) => `Move ${s} above ${r}`],
      ko: [(s, r) => `${s}을 ${r} 아래로 옮겨 주세요`, (s, r) => `${s}을 ${r} 위로 옮겨 주세요`],
    };
    const NTH_PLACE: Record<Loc, (name: string, n: number) => string> = {
      ja: (s, n) => `${s}を${n}番目に移動して`,
      en: (s, n) => `Move ${s} to ${ORDINAL[n]} place`,
      ko: (s, n) => `${s}을 ${n}번째로 옮겨 주세요`,
    };
    const ONLY: Record<Loc, (device: string, rest: string) => string> = {
      ja: (d, t) => `${d}で${t}`,
      en: (d, t) => `On ${d}, m${t.slice(1)}`,
      ko: (d, t) => `${d}에서 ${t}`,
    };
    const ADD: Record<Loc, (n: number) => string> = {
      ja: (n) => `よくある質問の部品を${n}番目に追加して`,
      en: (n) => `Add a FAQ section in ${ORDINAL[n]} place`,
      ko: (n) => `자주 묻는 질문 섹션을 ${n}번째에 추가해 주세요`,
    };
    /** Never reordered; numbered by the studio (-4 to -1); with gaps; some numbers twice; at the ends of what a number can be */
    const PAGES: [string, Doc][] = [
      ['one order', page({})],
      ...MOBILE.flatMap((order): [string, Doc][] => {
        const like = (f: (i: number) => number): Doc => {
          const d = page({ mobile: order }, [], 1);
          for (const s of d.pages.find((p) => p.id === HOME)!.sections)
            s.layout!.mobile!.order = f(order.indexOf(s.id));
          return d;
        };
        return [
          [`studio ${order}`, like((i) => i - 4)],
          [`gaps ${order}`, like((i) => i * 2)],
          [`pairs ${order}`, like((i) => Math.floor(i / 2))],
          [`ends ${order}`, like((i) => [-100, -99, 99, 100][i]!)],
        ];
      }),
    ];
    const NUMBERS = [...range(-5, 7), -100, -99, -98, 98, 99, 100];
    /** Where each section must stand after the request, in the order that the device shows */
    const holds = (
      d: Doc,
      device: Device,
      id: string,
      want: { n?: number; rel?: 0 | 1; ref?: string },
    ) => {
      const order = shown(d, device);
      const at = order.indexOf(id);
      if (want.n) return at === want.n - 1;
      return want.rel ? at === order.indexOf(want.ref!) - 1 : at === order.indexOf(want.ref!) + 1;
    };
    const requests = (l: Loc) =>
      BASE.flatMap((id) => [
        ...[1, 2, 3, 4].map((n) => ({ id, want: { n }, t: NTH_PLACE[l](NAMES[l][id]!, n) })),
        ...BASE.filter((x) => x !== id).flatMap((ref) =>
          ([0, 1] as const).map((rel) => ({
            id,
            want: { rel, ref },
            t: PLACES[l][rel]!(NAMES[l][id]!, NAMES[l][ref]!),
          })),
        ),
      ]);
    it.each(LANGS)('%s: on phones, it asks exactly when no number leads there', (l) => {
      const wrong: string[] = [];
      const seen = { asked: 0, open: 0 };
      for (const [name, doc] of PAGES)
        for (const { id, want, t } of requests(l)) {
          const said = ONLY[l](ON[l].mobile, t);
          const d = decide(doc, said, ON_PAGE, l);
          if (holds(doc, 'mobile', id, want)) {
            if (!there(d)) wrong.push(`${name} ${said}: is there already`);
            continue;
          }
          const way = NUMBERS.some((o) =>
            holds(after(doc, [place(id, 'mobile', o)]), 'mobile', id, want),
          );
          seen[way ? 'open' : 'asked']++;
          const got = asked(d) ? d.reason : 'contract';
          if (got !== (way ? 'contract' : 'place_no_room')) wrong.push(`${name} ${said}: ${got}`);
          // Selecting the section, or asking for the whole site, changes nothing about it
          for (const scope of [on(id), null]) {
            const e = decide(doc, said, scope, l);
            if ((asked(e) ? e.reason : 'contract') !== got) wrong.push(`${name} ${scope} ${said}`);
          }
        }
      expect(wrong).toEqual([]);
      expect(seen.asked).toBeGreaterThan(0);
      expect(seen.open).toBeGreaterThan(0);
    });

    it.each(LANGS)('%s: on both devices, it asks exactly when nothing leads there', (l) => {
      const wrong: string[] = [];
      const seen = { asked: 0, open: 0 };
      for (const [name, doc] of PAGES)
        for (const { id, want, t } of requests(l)) {
          const d = decide(doc, t, ON_PAGE, l);
          if (DEVICES.every((x) => holds(doc, x, id, want))) {
            if (!there(d)) wrong.push(`${name} ${t}: is there already`);
            continue;
          }
          const way = range(0, 3).some((toIndex) => {
            const list = after(doc, [{ op: 'move_section', pageId: HOME, sectionId: id, toIndex }]);
            return DEVICES.every((x) =>
              NUMBERS.some((o) => holds(after(list, [place(id, x, o)]), x, id, want)),
            );
          });
          seen[way ? 'open' : 'asked']++;
          const got = asked(d) ? d.reason : 'contract';
          if (got !== (way ? 'contract' : 'place_no_room')) wrong.push(`${name} ${t}: ${got}`);
        }
      expect(wrong).toEqual([]);
      expect(seen.asked).toBeGreaterThan(0);
      expect(seen.open).toBeGreaterThan(0);
    });

    it.each(LANGS)('%s: a new section, on both devices', (l) => {
      const wrong: string[] = [];
      const seen = { asked: 0, open: 0 };
      const NEW = 'sec_newfaq0001';
      const add = (index: number, order: number) => ({
        op: 'add_section',
        pageId: HOME,
        index,
        section: {
          id: NEW,
          type: 'faq',
          props: { heading: 'NEW', items: [{ id: 'itm_newfaq0001', question: 'Q', answer: 'A' }] },
          layout: { mobile: { order } },
        },
      });
      for (const [name, doc] of PAGES)
        for (const n of [1, 2, 3, 4, 5]) {
          const t = ADD[l](n);
          const d = decide(doc, t, ON_PAGE, l);
          const right = range(0, 4)
            .flatMap((index) => NUMBERS.map((o) => add(index, o)))
            .find((op) => DEVICES.every((x) => holds(after(doc, [op]), x, NEW, { n })));
          seen[right ? 'open' : 'asked']++;
          const got = asked(d) ? d.reason : 'contract';
          if (got !== (right ? 'contract' : 'place_no_room')) wrong.push(`${name} ${t}: ${got}`);
          if (right && !asked(d) && contractViolations(d.contract, doc, after(doc, [right])).length)
            wrong.push(`${name} ${t}: refuses the right place`);
        }
      expect(wrong).toEqual([]);
      expect(seen.asked).toBeGreaterThan(0);
      expect(seen.open).toBeGreaterThan(0);
    });

    it('the second example of the audit, on a page that the studio has numbered: it says where it works', async () => {
      const doc = page({ mobile: [TEXT, HERO, FEAT, CTA] }, [], 1);
      for (const [l, t, words] of [
        ['ja', 'スマホで特長の部品を2番目に移動して', /プレビューを「スマホ」に切り替えて/],
        ['en', 'Move the features section to 2nd place on mobile', /Switch the preview to Phone/],
        ['ko', '모바일에서 특징 섹션을 2번째로 옮겨 주세요', /미리보기를 "모바일"/],
      ] as const) {
        const d = decide(doc, t, ON_PAGE, l);
        expect(asked(d) && d.question).toMatch(words);
        await asks(doc, t, ON_PAGE, [['', [place(FEAT, 'mobile', 1)]]], l);
        await asks(doc, t, on(FEAT), [['', [place(FEAT, 'mobile', 1)]]], l);
      }
    });
  });

  it('hidden sections make the number unclear only when they are counted', () => {
    const order = [TEXT, CTA, HERO, FEAT];
    for (const [l, t] of [
      ['ja', 'スマホで特長の部品を2番目に移動して'],
      ['en', 'Move the features section to 2nd place on mobile'],
      ['ko', '모바일에서 특징 섹션을 2번째로 옮겨 주세요'],
    ] as const) {
      const first = decide(page({ mobile: order }, [TEXT]), t, ON_PAGE, l);
      expect(asked(first) && first.reason, t).toBe('place_unclear');
      const behind = decide(page({ mobile: order }, [HERO]), t, ON_PAGE, l);
      expect(asked(behind), t).toBe(false);
    }
  });

  const UNCLEAR: Record<Loc, { add: (at: string) => string; move: (at: string) => string }> = {
    ja: {
      add: (at) => `よくある質問の部品を${at}に追加して`,
      move: (at) => `メインビジュアルを${at}に移動して`,
    },
    en: {
      add: (at) => `Add a FAQ section ${at}`,
      move: (at) => `Move the hero section ${at}`,
    },
    ko: {
      add: (at) => `자주 묻는 질문 섹션을 ${at}에 추가해 주세요`,
      move: (at) => `메인 비주얼을 ${at}로 옮겨 주세요`,
    },
  };
  const AT: Record<Loc, string[]> = {
    ja: [
      '0番目',
      '０番目',
      '〇番目',
      '零番目',
      'ゼロ番目',
      '0つ目',
      '0番目の位置',
      '-1番目',
      '1.5番目',
      '99番目',
      '100番目',
      '十一番目',
      '下から2番目',
      '最後から2番目',
      '2番目か3番目',
      '真ん中',
    ],
    en: [
      'in the 0th place',
      'to the 0th position',
      'at position 0',
      'to position -1',
      'in the zeroth place',
      'in 99th place',
      'to the 100th place',
      'in the eleventh place',
      'to the twenty-first place',
      'to first or second place',
      'second from the bottom',
      'second from the end',
      'in second or third place',
      'in the middle',
    ],
    ko: [
      '0번째',
      '０번째',
      '영 번째',
      '0번째 위치',
      '-1번째',
      '99번째',
      '100번째',
      '열한 번째',
      '아래에서 두 번째',
      '뒤에서 2번째',
      '두 번째나 세 번째',
      '한가운데',
    ],
  };
  describe.each(LANGS)('%s: a place that is not one known place', (l) => {
    it.each(AT[l])('"%s" asks', async (at) => {
      const doc = page({});
      for (const [kind, op] of [
        ['add', newSection],
        ['move', { op: 'move_section', pageId: HOME, sectionId: HERO, toIndex: 3 }],
      ] as const) {
        const t = UNCLEAR[l][kind](at);
        for (const scope of ['site', null, ON_PAGE]) {
          const d = decide(doc, t, scope, l);
          expect(asked(d) && d.reason, `${scope} ${t}`).toBe('place_unclear');
        }
        await asks(doc, t, ON_PAGE, [[kind, [op]]], l);
      }
    });
  });

  it('the first place is the top, and a move without a place stays free', async () => {
    const move = (toIndex: number) => ({
      op: 'move_section',
      pageId: HOME,
      sectionId: FEAT,
      toIndex,
    });
    for (const [l, t] of [
      ['ja', '特長の部品を1番目に移動して'],
      ['ja', '特長の部品を一番目の位置に移動して'],
      ['en', 'Move the features section to 1st place'],
      ['en', 'Move the features section to position 1'],
      ['ko', '특징 섹션을 1번째로 옮겨 주세요'],
    ] as const) {
      await accepts(page({}), t, ON_PAGE, [move(0)], l);
      await rejects(page({}), t, ON_PAGE, [['to the end', [move(3)]]], l);
    }
    for (const [l, t] of [
      ['ja', '特長の部品を移動して'],
      ['en', 'Move the features section'],
      ['ko', '특징 섹션을 옮겨 주세요'],
    ] as const)
      for (const index of [0, 2, 3]) await accepts(page({}), t, ON_PAGE, [move(index)], l);
  });

  /** "first" is the top and a number at once: alone it is the top, next to another number it is no known place (above) */
  it.each([
    ['ja', '特長の部品を最初に移動して', 'top'],
    ['ja', '特長の部品を最後に移動して', 'bottom'],
    ['ja', 'スマホでは特長を一番上に表示して', 'top'],
    ['ja', 'スマホでは特長を一番下に表示して', 'bottom'],
    ['en', 'Move the features section first', 'top'],
    ['en', 'Move the features section last', 'bottom'],
    ['en', 'Show the features section first', 'top'],
    ['en', 'On mobile, show the features section first', 'top'],
    ['ko', '특징 섹션을 맨 처음으로 옮겨 주세요', 'top'],
    ['ko', '모바일에서는 특징을 맨 위에 보여 주세요', 'top'],
    ['ko', '모바일에서는 특징을 맨 아래에 보여 주세요', 'bottom'],
  ] as const)('%s: "%s" is the %s', (l, t, end) => {
    const d = page({});
    const at = (to: 'top' | 'bottom') =>
      /スマホ|mobile|모바일/.test(t)
        ? [place(FEAT, 'mobile', to === 'top' ? -1 : 1)]
        : [{ op: 'move_section', pageId: HOME, sectionId: FEAT, toIndex: to === 'top' ? 0 : 3 }];
    for (const scope of [ON_PAGE, on(FEAT), null]) {
      const r = decide(d, t, scope, l);
      if (asked(r)) throw new Error(`${scope}: ${r.reason}`);
      expect(saved(r.contract, d, at(end))).toBe(true);
      expect(saved(r.contract, d, at(end === 'top' ? 'bottom' : 'top'))).toBe(false);
    }
  });
});
