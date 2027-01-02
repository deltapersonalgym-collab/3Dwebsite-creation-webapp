import {
  BASIC_SECTION_TYPES,
  createExtensionBlockSection,
  createSection,
  Section,
  type SiteDocument,
} from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
import {
  allowedPathsFor,
  scopeFor,
  suggestionsFor,
  textFieldsOf,
  type Selection,
} from '@/app/app/[orgSlug]/sites/[siteId]/studio/model';
import { withParticles } from '@/i18n/format';
import { messagesFor } from '@/i18n/messages';
import { lookup } from '@/i18n/t';
import { editFixtureDoc } from '../fixtures';
import type { InferenceProvider } from '../provider';
import {
  resolveEditContract,
  resolvePageFocus,
  selectionConflict,
  typesUnderSelection,
  type EditContract,
} from './contract';
import { runEditP1 } from './edit';
import { clarifyQuestion, conflictQuestion, editIntent } from './intent';

/**
 * Requests whose contract itself was wrong: the right output was refused, and the wrong one was demanded and saved. For each of them
 * there are two acceptable results: the contract of a wording that is known to work, or a question.
 *
 * The outputs go through runEditP1 with scripted inference and no database, like in contract.r14.test.ts: a wrong output is returned
 * twice, so it must still fail after the one repair attempt.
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
const FAQ = 'sec_faq0000001';
const CTA = 'sec_ctaa000001';
const ON_PAGE = `page:${HOME}`;
const on = (id: string) => `section:${id}`;
/** What is selected on the screen. null: nothing */
type Scope = string | null;
const whole = (scope: Scope): scope is 'site' | null => !scope || scope === 'site';

const sections = (d: Doc) => d.pages.find((p) => p.id === HOME)!.sections;
const props = (d: Doc, id: string) =>
  sections(d).find((s) => s.id === id)!.props as unknown as Props;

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
    return { got: r.status as string, calls, ...('questions' in r && { asks: r.questions }) };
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

type Decision = { reason: string; question: string } | { contract: EditContract };
/** What runEditP1 decides before the inference that edits, in the same order. Without a selection the search returns the page */
function decide(
  doc: Doc,
  t: string,
  scope: Scope,
  l: Loc,
  allowedPaths: string[] | null = null,
): Decision {
  const read = editIntent(t, doc);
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
  const input = { userScope, allowedPaths, focus: page.focus ?? located, doc };
  const unclear = clarifyQuestion(intent, { ...input, responseLocale: l });
  if (unclear) return { reason: 'clarify', question: unclear };
  return resolveEditContract(intent, { ...input, located, responseLocale: l, contentLocale: l });
}
const asked = (d: Decision): d is { reason: string; question: string } => 'question' in d;

const update = (sectionId: string, p: Props) => ({
  op: 'update_section',
  pageId: HOME,
  sectionId,
  changes: { props: p },
});
const cta = (label: string) => ({ label, action: { type: 'page', pageId: CONT } });
const removed = (sectionId: string) => ({ op: 'remove_section', pageId: HOME, sectionId });
const moved = (sectionId: string, toIndex: number) => ({
  op: 'move_section',
  pageId: HOME,
  sectionId,
  toIndex,
});
const laidOut = (sectionId: string, device: string, layout: Props) => ({
  op: 'set_section_layout',
  pageId: HOME,
  sectionId,
  device,
  layout,
});
const added = (type = 'text', heading = 'ZZZ') => ({
  op: 'add_section',
  pageId: HOME,
  section: {
    id: 'sec_new0000001',
    type,
    props: {
      text: { heading, body: 'ZZZ' },
      faq: { heading, items: [{ id: 'itm_new0000001', question: 'Q', answer: 'A' }] },
      cta: { heading, body: 'ZZZ', primary: cta('ZZZ') },
      features: { heading, items: [{ id: 'itm_new0000001', title: 'T', body: 'B' }] },
    }[type],
  },
});

const WORDS: Record<Loc, Record<'feat' | 'about' | 'voice' | 'faq' | 'cta', string>> = {
  ja: {
    feat: '特長',
    about: '私たちについて',
    voice: 'お客様の声',
    faq: 'よくある質問',
    cta: '資料をお送りします',
  },
  en: {
    feat: 'Features',
    about: 'About us',
    voice: 'Testimonials',
    faq: 'FAQ',
    cta: 'Get the brochure',
  },
  ko: {
    feat: '특징',
    about: '회사 소개',
    voice: '고객 후기',
    faq: '자주 묻는 질문',
    cta: '자료를 보내 드립니다',
  },
};
/** The home page: hero, features, two texts, a FAQ and a call to action, with headings in the language of the request */
const site = (l: Loc): Doc => {
  const d = editFixtureDoc();
  props(d, FEAT).heading = WORDS[l].feat;
  props(d, TEXT).heading = WORDS[l].about;
  sections(d).push(
    Section.parse({
      id: VOICE,
      type: 'text',
      props: { heading: WORDS[l].voice, body: 'What people say' },
    }),
    Section.parse({
      id: FAQ,
      type: 'faq',
      props: {
        heading: WORDS[l].faq,
        items: [
          { id: 'itm_faq0000001', question: 'Q1', answer: 'A1' },
          { id: 'itm_faq0000002', question: 'Q2', answer: 'A2' },
        ],
      },
    }),
    Section.parse({
      id: CTA,
      type: 'cta',
      props: { heading: WORDS[l].cta, body: 'Text', primary: cta('OLD') },
    }),
  );
  return d;
};

/** The FAQ gets a new item, at the end or at an index */
const withItem = (d: Doc, at?: number) => {
  const items = [...(props(d, FAQ).items as unknown[])];
  items.splice(at ?? items.length, 0, { id: 'itm_new0000001', question: 'Q', answer: 'A' });
  return update(FAQ, { items });
};
const IMAGE = { assetId: '6f1f7a52-3c1b-4c0e-9f55-0a1b2c3d4e5f', version: 1 };
const hide = (id: string, devices = ['mobile', 'desktop']) =>
  devices.map((d) => laidOut(id, d, { hidden: true }));

describe('Words that become a part of a text are not the whole text', () => {
  /** `add`: the same request with the add verb, which asks because the section has that text already */
  const INTO_TEXT: Record<Loc, { add: string; texts: string[] }> = {
    ja: {
      add: '本文に「創業50年」を追加して',
      texts: [
        '本文に「創業50年」を入れて',
        '本文に「創業50年」と入れて',
        '本文に「創業50年」と書いて',
        '本文に「創業50年」と追記して',
        '本文に「創業50年」を含めて',
        '本文に「創業50年」を盛り込んで',
        '本文に「創業50年」という言葉を使って',
        '本文に「創業50年」を反映して',
        '本文で「創業50年」に触れて',
        '本文の最後に「創業50年」と書いて',
        '本文の一番下に「創業50年」を入れて',
        '本文は「創業50年」を含めて',
        '本文を「創業50年」で締めて',
        '本文を「創業50年」で始めて',
        '「創業50年」を本文に入れて',
        '「創業50年」という言葉を本文に入れて',
        '「創業50年」を含む本文にして',
        '本文を「創業50年」を含む文章にして',
      ],
    },
    en: {
      add: 'Add "Since 1970" to the body',
      texts: [
        'Include "Since 1970" in the body',
        'Mention "Since 1970" in the body',
        'Use "Since 1970" in the body',
        'Put "Since 1970" in the body',
        'Say "Since 1970" in the body',
        'Work "Since 1970" into the body',
        'Include the words "Since 1970" in the body',
        'Write "Since 1970" at the end of the body',
        'Put "Since 1970" at the bottom of the body',
        'Use "Since 1970" as the last line of the body',
        'End the body with "Since 1970"',
        'Start the body with "Since 1970"',
        'The body should end with "Since 1970"',
        'The body should mention "Since 1970"',
        'Make the body mention "Since 1970"',
      ],
    },
    ko: {
      add: '본문에 "50년 전통"을 추가해 주세요',
      texts: [
        '본문에 "50년 전통"을 포함해 주세요',
        '본문에 "50년 전통"을 넣어 주세요',
        '본문에 "50년 전통"이라고 써 주세요',
        '본문에 "50년 전통"이라고 적어 주세요',
        '본문에 "50년 전통"을 사용해 주세요',
        '본문에서 "50년 전통"을 언급해 주세요',
        '본문 끝에 "50년 전통"이라고 써 주세요',
        '본문은 "50년 전통"을 포함해 주세요',
        '본문을 "50년 전통"으로 끝내 주세요',
        '본문을 "50년 전통"으로 시작해 주세요',
        '"50년 전통"을 본문에 넣어 주세요',
      ],
    },
  };
  /** The body by its name, and the text below the main visual by the two names it has */
  const FIELDS: Record<Loc, [name: string, scope: Scope][]> = {
    ja: [
      ['本文', on(TEXT)],
      ['説明文', on(HERO)],
      ['サブ見出し', on(HERO)],
      ['「私たちについて」の本文', ON_PAGE],
    ],
    en: [
      ['the body', on(TEXT)],
      ['the description', on(HERO)],
      ['the subheading', on(HERO)],
      ['the body of the "About us" section', ON_PAGE],
    ],
    ko: [
      ['본문', on(TEXT)],
      ['설명', on(HERO)],
      ['부제목', on(HERO)],
      ['"회사 소개" 섹션의 본문', ON_PAGE],
    ],
  };
  const NAME: Record<Loc, string> = { ja: '本文', en: 'the body', ko: '본문' };
  for (const l of LANGS)
    for (const [field, scope] of FIELDS[l])
      it(`${l}: ${field}: the same question as for "${INTO_TEXT[l].add}"`, () => {
        const said = (t: string) => t.replace(new RegExp(NAME[l], 'i'), field);
        const known = decide(site(l), said(INTO_TEXT[l].add), scope, l);
        expect(known).toMatchObject({ reason: 'already_present' });
        const other = INTO_TEXT[l].texts
          .map(said)
          .filter((t) => JSON.stringify(decide(site(l), t, scope, l)) !== JSON.stringify(known));
        expect(other).toEqual([]);
      });

  it('the same without quotes', () => {
    for (const t of ['End the body with Since 1970', 'Put Since 1970 in the body'])
      expect(decide(site('en'), t, on(TEXT), 'en'), t).toMatchObject({ reason: 'already_present' });
  });

  it('a text that the section does not have yet is added with exactly these words', async () => {
    for (const [l, t] of [
      ['ja', 'サブ見出しに「創業50年」を入れて'],
      ['en', 'Put "Since 1970" in the subheading'],
      ['ko', '부제목에 "Since 1970"이라고 써 주세요'],
    ] as const) {
      const words = l === 'ja' ? '創業50年' : 'Since 1970';
      const doc = site(l);
      delete props(doc, HERO).subheading;
      await accepts(doc, t, on(HERO), [update(HERO, { subheading: words })], l);
      await rejects(doc, t, on(HERO), [['other words', [update(HERO, { subheading: 'ZZZ' })]]], l);
    }
  });

  it('next to a verb of rewriting, the text may change and the words are no obligation', async () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        '本文を「創業50年」を使って書き直して',
        '本文を「創業50年」を入れて書き直して',
        '本文の最後を「創業50年」に変えて',
        '本文の最後の一文を「創業50年」に変えて',
        '本文の1行目を「創業50年」に変えて',
      ],
      en: [
        'Rewrite the body to include "Since 1970"',
        'Rewrite the body using "Since 1970"',
        'Rewrite the body with "Since 1970" in it',
        'Change the last sentence of the body to "Since 1970"',
        'Replace the first line of the body with "Since 1970"',
        'Highlight "Since 1970" in the body',
      ],
      ko: [
        '"50년 전통"을 포함한 본문으로 바꿔 주세요',
        '본문 마지막 문장을 "50년 전통"으로 바꿔 주세요',
        '본문의 끝을 "50년 전통"으로 바꿔 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l]) {
        const body = `${props(site(l), TEXT).body as string} ${l === 'en' ? 'Since 1970' : l === 'ja' ? '創業50年' : '50년 전통'}`;
        await accepts(site(l), t, on(TEXT), [update(TEXT, { body })], l);
        await rejects(
          site(l),
          t,
          on(TEXT),
          [['the heading', [update(TEXT, { heading: 'ZZZ' })]]],
          l,
        );
      }
  });

  it('words that leave a text: the rest of the text stays', async () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        '本文から「手作り」を削除して',
        '本文の「手作り」を消して',
        '「手作り」を本文から削除して',
        '本文にある「手作り」という言葉を消して',
      ],
      en: [
        'Remove "handmade" from the body',
        'Delete the words "handmade" from the body',
        'Delete "handmade" in the body',
      ],
      ko: ['본문에서 "수제"를 삭제해 주세요', '본문의 "수제"를 지워 주세요'],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l]) {
        await accepts(site(l), t, on(TEXT), [update(TEXT, { body: 'We make lamps.' })], l);
        await rejects(
          site(l),
          t,
          on(TEXT),
          [
            ['the section is gone', [removed(TEXT)]],
            ['the heading', [update(TEXT, { heading: 'ZZZ' })]],
          ],
          l,
        );
      }
  });

  it('the body in a list of fields is read like the body alone', () => {
    for (const [l, t] of [
      ['en', 'Put "A one" in the heading and "B two" in the body'],
      ['en', 'Change the heading to "A one" and mention "B two" in the body'],
      ['ja', '見出しに「春の光」、本文に「創業50年」を入れて'],
      ['ja', '見出しを「春の光」に変えて、本文に「創業50年」を入れて'],
      ['ko', '제목을 "봄"으로 바꾸고 본문에 "50년 전통"을 넣어 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, on(TEXT), l)), t).toBe(true);
  });

  it('a request that names the whole text still gets exactly these words', async () => {
    const TEXTS: Record<Loc, [t: string, words: string][]> = {
      ja: [
        ['本文を「手で作っています」に変えて', '手で作っています'],
        ['本文を「手で作っています」にして', '手で作っています'],
        ['本文は「手で作っています」と書いて', '手で作っています'],
        ['本文に「手で作っています」を設定して', '手で作っています'],
        ['「手で作っています」を本文にして', '手で作っています'],
        ['本文：「手で作っています」', '手で作っています'],
      ],
      en: [
        ['Change the body to "Made by hand"', 'Made by hand'],
        ['Change the text in the body to "Made by hand"', 'Made by hand'],
        ['Replace the body with "Made by hand"', 'Made by hand'],
        ['The body should read "Made by hand"', 'Made by hand'],
        ['Use "Made by hand" as the body', 'Made by hand'],
        ['Use "Made by hand" for the body', 'Made by hand'],
        ['Make "Made by hand" the body', 'Made by hand'],
        ['Body: "Made by hand"', 'Made by hand'],
      ],
      ko: [
        ['본문을 "손으로 만듭니다"로 바꿔 주세요', '손으로 만듭니다'],
        ['본문을 "손으로 만듭니다"라고 써 주세요', '손으로 만듭니다'],
      ],
    };
    for (const l of LANGS)
      for (const [t, words] of TEXTS[l]) {
        await accepts(site(l), t, on(TEXT), [update(TEXT, { body: words })], l);
        await rejects(site(l), t, on(TEXT), [['others', [update(TEXT, { body: 'ZZZ' })]]], l);
      }
  });

  describe('a heading and a button', () => {
    it('words that are put or written there are the new wording', async () => {
      const TEXTS: Record<Loc, string[]> = {
        ja: ['見出しに「保証」を入れて', '見出しに「保証」と書いて', '見出しに「保証」を使って'],
        en: [
          'Put "保証" in the heading',
          'Write "保証" in the heading',
          'Use "保証" in the heading',
        ],
        ko: ['제목에 "保証"이라고 써 주세요'],
      };
      for (const l of LANGS)
        for (const t of TEXTS[l]) {
          await accepts(site(l), t, on(TEXT), [update(TEXT, { heading: '保証' })], l);
          await rejects(site(l), t, on(TEXT), [['others', [update(TEXT, { heading: 'Z' })]]], l);
        }
    });

    it('words that the request calls a part of it are not: the question for "add"', () => {
      const TEXTS: Record<Loc, { add: string; texts: string[] }> = {
        ja: {
          add: '見出しに「保証」を追加して',
          texts: [
            '見出しに「保証」を含めて',
            '見出しに「保証」と追記して',
            '見出しの最後に「保証」と書いて',
            '見出しを「保証」で締めて',
          ],
        },
        en: {
          add: 'Add "Warranty" to the heading',
          texts: [
            'Include "Warranty" in the heading',
            'Mention "Warranty" in the heading',
            'Write "Warranty" at the end of the heading',
            'End the heading with "Warranty"',
          ],
        },
        ko: {
          add: '제목에 "보증"을 추가해 주세요',
          texts: [
            '제목에 "보증"을 포함해 주세요',
            '제목에서 "보증"을 언급해 주세요',
            '제목 끝에 "보증"이라고 써 주세요',
            '제목을 "보증"으로 끝내 주세요',
          ],
        },
      };
      for (const l of LANGS) {
        const known = decide(site(l), TEXTS[l].add, on(TEXT), l);
        expect(known).toMatchObject({ reason: 'already_present' });
        for (const t of TEXTS[l].texts) expect(decide(site(l), t, on(TEXT), l), t).toEqual(known);
      }
    });
  });
});

describe('A language, a length or a form is no wording', () => {
  const FIELD: Record<Loc, Record<'heading' | 'body' | 'button', string>> = {
    ja: { heading: '見出し', body: '本文', button: 'ボタン' },
    en: { heading: 'heading', body: 'body', button: 'button' },
    ko: { heading: '제목', body: '본문', button: '버튼' },
  };
  const DESCRIBED: Record<Loc, string[]> = {
    ja: [
      'Xを英語にして',
      'Xを英語に直して',
      'Xを英語に変えて',
      'Xをやさしい日本語にして',
      'Xを簡体字中国語にして',
      'Xを20文字以内にして',
      'Xを二行にして',
      'Xを10文字から20文字にして',
      'Xを箇条書きにして',
      'Xを疑問形にして',
      'Xをお客様への質問の形にして',
      'Xを丁寧語にして',
      'Xを大文字にして',
      'Xを短い文にして',
      'Xを短い一言にして',
      'Xを印象的なキャッチコピーにして',
      'Xを分かりやすい説明にして',
      'Xをシンプルにして',
      'Xを簡潔にして',
    ],
    en: [
      'Translate the X into Japanese',
      'Translate the X to Spanish',
      'Translate the X into Simplified Chinese',
      'Change the X to English',
      'Change the X to British English',
      'Change the X to Title Case',
      'Change the X to 20 characters or less',
      'Change the X to Two lines',
      'Change the X to Helvetica',
      'Shorten the X to 5 words',
    ],
    ko: [
      'X을 영어로 바꿔 주세요',
      'X을 쉬운 한국어로 바꿔 주세요',
      'X을 한 줄로 해 주세요',
      'X을 20자 이내로 해 주세요',
      'X을 세 단어로 바꿔 주세요',
      'X을 질문 형식으로 바꿔 주세요',
      'X을 존댓말로 바꿔 주세요',
      'X을 간결한 문장으로 바꿔 주세요',
      'X을 짧은 한마디로 바꿔 주세요',
      'X을 인상적인 문구로 바꿔 주세요',
    ],
  };
  /** Any new text of the field, and the same text in another field */
  const NEW: Record<'heading' | 'body' | 'button', [right: unknown, wrong: unknown]> = {
    heading: [update(HERO, { heading: 'ZZZ' }), update(HERO, { subheading: 'ZZZ' })],
    body: [update(TEXT, { body: 'ZZZ' }), update(TEXT, { heading: 'ZZZ' })],
    button: [update(HERO, { primaryCta: { label: 'ZZZ' } }), update(HERO, { heading: 'ZZZ' })],
  };
  for (const l of LANGS)
    for (const field of ['heading', 'body', 'button'] as const)
      it(`${l}: the ${field} may change, without a fixed text`, async () => {
        const scope = on(field === 'body' ? TEXT : HERO);
        const [right, wrong] = NEW[field];
        for (const pattern of DESCRIBED[l]) {
          const t = pattern.replace('X', FIELD[l][field]);
          await accepts(site(l), t, scope, [right], l);
          await rejects(site(l), t, scope, [['another field', [wrong]]], l);
        }
      });

  it('a phrase without quotes is still the new wording', async () => {
    const TEXTS: Record<Loc, [t: string, words: string][]> = {
      ja: [
        ['見出しを新しい光に変えて', '新しい光'],
        ['見出しを光と色のデザインにして', '光と色のデザイン'],
        ['ボタンをカタログを見るに変えて', 'カタログを見る'],
      ],
      en: [
        ['Change the heading to New Light', 'New Light'],
        ['Change the button to Go to the shop', 'Go to the shop'],
      ],
      ko: [['제목을 새로운 빛으로 바꿔 주세요', '새로운 빛']],
    };
    for (const l of LANGS)
      for (const [t, words] of TEXTS[l]) {
        const op = (x: string) =>
          update(HERO, /ボタン|button/.test(t) ? { primaryCta: { label: x } } : { heading: x });
        await accepts(site(l), t, on(HERO), [op(words)], l);
        await rejects(site(l), t, on(HERO), [['others', [op('ZZZ')]]], l);
      }
  });

  it('one word is the new wording when the verb can only mean words', async () => {
    const TEXTS: [l: Loc, t: string, words: string][] = [
      ['en', 'Rename the heading to Welcome', 'Welcome'],
      ['en', 'Make the heading say Welcome', 'Welcome'],
      ['en', 'The heading should read Welcome', 'Welcome'],
      ['ko', '제목을 환영합니다라고 해 주세요', '환영합니다'],
    ];
    for (const [l, t, words] of TEXTS) {
      await accepts(site(l), t, on(HERO), [update(HERO, { heading: words })], l);
      await rejects(site(l), t, on(HERO), [['others', [update(HERO, { heading: 'ZZZ' })]]], l);
    }
  });
});

describe('変更なし, ノータッチ, 対象外, 변경 없음: the field stays', () => {
  const TEXTS: Record<Loc, string[]> = {
    ja: [
      '本文を短くして、見出しは変更なしで',
      '本文を短くして、見出しは変更なしにして',
      '本文を短くして。見出しは変更なし。',
      '見出しは変更無しで、本文を短くして',
      '本文を短くして、見出しは修正なしで',
      '本文を短くして、見出しはノータッチで',
      '本文を短くして、見出しは対象外で',
      '本文を短くして、見出しは対象外にして',
      '本文を短くして、見出しは不変で',
      '本文を短くして、見出しは今の通りで',
      '本文を短くして、見出しは変えないで',
    ],
    en: [
      'Shorten the body, no changes to the heading',
      'Shorten the body. The heading: no change.',
      'Shorten the body, the heading is off limits',
    ],
    ko: [
      '본문을 짧게 해 주세요. 제목은 변경 없음',
      '본문을 짧게 해 주세요. 제목은 수정 없음으로 해 주세요',
      '본문을 짧게 해 주세요. 제목은 대상 외로 해 주세요',
      '본문을 짧게 해 주세요. 제목은 바꾸지 마세요',
    ],
  };
  for (const l of LANGS)
    it(l, async () => {
      for (const t of TEXTS[l]) {
        await accepts(site(l), t, on(TEXT), [update(TEXT, { body: 'ZZZ' })], l);
        await rejects(
          site(l),
          t,
          on(TEXT),
          [
            ['both', [update(TEXT, { body: 'ZZZ', heading: 'ZZZ' })]],
            ['the heading', [update(TEXT, { heading: '変更なし' })]],
          ],
          l,
        );
      }
    });

  it('a request that only says what stays asks', () => {
    for (const [l, t] of [
      ['ja', '見出しは変更なしで'],
      ['ja', '見出しは対象外で'],
      ['ko', '제목은 변경 없음'],
    ] as const)
      expect(asked(decide(site(l), t, on(TEXT), l)), t).toBe(true);
  });
});

describe('Next to a change of everything, what is excepted stays', () => {
  type Part = 'headings' | 'faq' | 'colors';
  const PARTS: Record<Loc, Record<Part, string>> = {
    ja: { headings: '見出し', faq: 'よくある質問', colors: '色' },
    en: { headings: 'the headings', faq: 'the FAQ', colors: 'the colors' },
    ko: { headings: '제목', faq: '자주 묻는 질문', colors: '색상' },
  };
  const OTHER = [update(TEXT, { body: 'ZZZ' })];
  /** The part itself changes */
  const WRONG: Record<Part, Output[]> = {
    headings: [['a heading', [...OTHER, update(FEAT, { heading: 'ZZZ' })]]],
    faq: [
      ['its heading', [...OTHER, update(FAQ, { heading: 'ZZZ' })]],
      ['it is gone', [...OTHER, removed(FAQ)]],
    ],
    colors: [
      ['a color', [...OTHER, { op: 'update_theme', changes: { colors: { primary: '#123456' } } }]],
    ],
  };
  /** `keep`: words that are read, with the contract of 以外, except and 제외하고. `ask`: unknown words, which are asked back */
  const SAID: Record<Loc, { keep: string[]; ask: string[] }> = {
    ja: {
      keep: [
        'X以外、全体を書き直して',
        'Xを除いて、全体を書き直して',
        'Xを除いてすべて書き直して',
        'Xを除き、全体を書き直して',
        'Xを除く全体を書き直して',
        'Xのほかは全体を書き直して',
        'Xは別として、全体を書き直して',
        '全体を書き直して。Xは除いて',
        '全体を書き直して。Xは除いてください',
        '全体を書き直して。Xは除外してください',
        '全体を書き直して。ただしXは除く',
        '全体を書き直して（Xは除く）',
        '全体を書き直して。Xは変更なしで',
        '全体を書き直して（Xは変更なし）',
        '全体を書き直して。Xは対象外です',
        '全体を書き直して。Xは変えないで',
      ],
      ask: [
        '全体を書き直して、Xは飛ばして',
        '全体を書き直して、Xは省いて',
        '全体を書き直して、Xは抜きで',
        '全体を書き直して、Xは無視して',
        '全体を書き直して、Xは後回しにして',
        'X抜きで全体を書き直して',
        'ページを書き直して、Xはスキップして',
      ],
    },
    en: {
      keep: [
        'Rewrite everything except X',
        'Rewrite everything other than X',
        'Rewrite everything besides X',
        'Rewrite everything aside from X',
        'Rewrite everything save for X',
        'Rewrite everything minus X',
        'Rewrite everything excluding X',
        'Rewrite everything with the exception of X',
        'Rewrite everything. No changes to X.',
      ],
      ask: [
        'Rewrite everything bar X',
        'Rewrite everything less X',
        'Rewrite everything save X',
        'Rewrite everything but X',
        'Rewrite everything. Skip X.',
        'Rewrite everything. Please skip X.',
        'Besides X, rewrite everything',
      ],
    },
    ko: {
      keep: [
        'X을 제외하고 전체를 다시 써 주세요',
        'X을 제외한 전체를 다시 써 주세요',
        '전체를 다시 써 주세요. X은 제외해 주세요',
        '전체를 다시 써 주세요. X은 제외입니다',
        '전체를 다시 써 주세요(X 제외)',
        '전체를 다시 써 주세요. X은 변경 없음',
        '전체를 다시 써 주세요. X은 바꾸지 마세요',
      ],
      ask: [
        '전체를 다시 써 주세요. X은 빼 주세요',
        '전체를 다시 써 주세요. X은 건너뛰어 주세요',
        '전체를 다시 써 주세요. X은 넘어가 주세요',
        '페이지를 다시 써 주세요. X은 빼 주세요',
      ],
    },
  };
  for (const l of LANGS) {
    it(`${l}: with the words for it`, async () => {
      for (const pattern of SAID[l].keep)
        for (const [part, name] of Object.entries(PARTS[l]) as [Part, string][])
          for (const scope of [ON_PAGE, 'site', null]) {
            const t = pattern.replace('X', name);
            await accepts(site(l), t, scope, OTHER, l);
            await rejects(site(l), t, scope, WRONG[part], l);
          }
    });
    it(`${l}: with other words the request is asked back`, () => {
      for (const pattern of SAID[l].ask)
        for (const name of Object.values(PARTS[l]))
          for (const scope of [ON_PAGE, 'site', null]) {
            const t = pattern.replace('X', name);
            expect(asked(decide(site(l), t, scope, l)), `${scope} ${t}`).toBe(true);
          }
    });
    it(`${l}: a section that is named by its heading never changes`, () => {
      for (const pattern of [...SAID[l].keep, ...SAID[l].ask])
        for (const name of [WORDS[l].voice, `「${WORDS[l].voice}」`]) {
          const t = pattern.replace(
            'X',
            l === 'ja' ? name : name.replace('「', '"').replace('」', '"'),
          );
          expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
        }
    });
  }

  it('next to a change of one part, only that part changes', async () => {
    for (const [l, t] of [
      ['ja', '本文を短くして、見出しは除いて'],
      ['ja', '本文を短くして、見出しは除いてください'],
      ['ja', '見出しを除いて、本文を短くして'],
      ['ko', '본문을 짧게 해 주세요. 제목은 제외해 주세요'],
    ] as const) {
      await accepts(site(l), t, on(TEXT), [update(TEXT, { body: 'ZZZ' })], l);
      await rejects(
        site(l),
        t,
        on(TEXT),
        [
          ['the heading', [update(TEXT, { body: 'ZZZ', heading: 'ZZZ' })]],
          ['another section', [update(TEXT, { body: 'ZZZ' }), update(CTA, { body: 'ZZZ' })]],
        ],
        l,
      );
      // On the page nobody knows which body: the exception doesn't open all of them
      expect(decide(site(l), t, ON_PAGE, l), t).toMatchObject({ reason: 'ambiguous_target' });
    }
  });

  it('a clause that says how a part changes is no exception', () => {
    for (const [l, t] of [
      ['ja', '全体を明るくして、特長を目立たせて'],
      ['ja', '特長が伝わるようにページを整えて'],
      ['ja', '全体を明るくして。よろしくお願いします'],
      ['en', 'Make everything calmer and highlight the features'],
      ['ko', '전체를 밝게 하고 특징을 강조해 주세요'],
    ] as const)
      expect(decide(site(l), t, ON_PAGE, l), t).toMatchObject({ contract: { permit: null } });
  });
});

describe('Next to an open request, what is forbidden stays forbidden', () => {
  const CALMER: Record<Loc, string> = {
    ja: 'ページを落ち着いた感じにして。',
    en: 'Make the page calmer. ',
    ko: '페이지를 차분하게 바꿔 주세요. ',
  };
  const ORDER: Output[] = [
    ['moved in the list', [moved(FAQ, 0)]],
    ['moved on phones', [laidOut(FAQ, 'mobile', { order: -5 })]],
    ['moved on desktops', [laidOut(FAQ, 'desktop', { order: -5 })]],
  ];
  const right = [update(TEXT, { body: 'ZZZ' })];

  it('the sections are not to move: neither in the list nor on one device', async () => {
    for (const ban of [
      "Don't move the sections.",
      "Don't reorder the sections.",
      'Leave the sections where they are and don’t move them.',
    ]) {
      const t = CALMER.en + ban;
      const d = decide(site('en'), t, ON_PAGE, 'en');
      if (asked(d)) continue;
      await accepts(site('en'), t, ON_PAGE, right, 'en');
      await rejects(site('en'), t, ON_PAGE, ORDER, 'en');
    }
    const t = `${CALMER.en}Don't move the sections.`;
    await accepts(
      site('en'),
      t,
      ON_PAGE,
      [...right, laidOut(FAQ, 'mobile', { hidden: true })],
      'en',
    );
  });

  const NOTHING_NEW: Record<Loc, string[]> = {
    ja: [
      '部品は追加しないで',
      '新しい部品はなしで',
      '新しい部品は無しで',
      '新しい部品は不要です',
      '新しい部品はいらない',
      '部品は増やさないで',
      '部品の追加はなしで',
    ],
    en: [
      "Don't add any sections.",
      'No new sections.',
      'No more sections.',
      'No additional sections please.',
      'Avoid new sections.',
    ],
    ko: [
      '섹션은 추가하지 마세요',
      '새 섹션 없이요',
      '새 섹션은 필요 없어요',
      '새로운 섹션은 만들지 마세요',
      '섹션 추가 없이요',
      '섹션은 늘리지 마세요',
    ],
  };
  for (const l of LANGS)
    it(`${l}: no new sections`, async () => {
      for (const ban of NOTHING_NEW[l])
        for (const scope of [ON_PAGE, 'site', null]) {
          const t = CALMER[l] + ban;
          await accepts(site(l), t, scope, right, l);
          await rejects(site(l), t, scope, [['a new section', [...right, added()]]], l);
        }
    });

  it('the same in one sentence, and for one kind of section', async () => {
    for (const [l, t, type] of [
      ['en', 'Rewrite the page, no new sections', 'text'],
      ['en', 'Rewrite the page without any new sections', 'text'],
      ['en', 'Rewrite the page. No new FAQ section.', 'faq'],
      ['ja', '全体を書き直して、新しい部品はなしで', 'text'],
      ['ja', '全体を書き直して。新しいよくある質問はなしで', 'faq'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, right, l);
      await rejects(site(l), t, ON_PAGE, [['a new section', [...right, added(type)]]], l);
    }
  });

  it('a ban on the sections that is not understood is asked back', () => {
    for (const [l, t] of [
      ['en', "Don't make any sections darker. Make the page calmer."],
      ['en', 'Make the page calmer without making the sections longer'],
      ['ja', 'ページを落ち着いた感じにして。部品を暗くしないで'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });

  it('"Match … to …" is about what it names, and does not open the page', async () => {
    for (const scope of [ON_PAGE, on(HERO)]) {
      const t = 'Match the colors to the hero';
      expect(asked(decide(site('en'), t, scope, 'en')), `${scope} ${t}`).toBe(true);
      await rejects(
        site('en'),
        'Match the heading to the subheading',
        scope,
        [['another field', [update(HERO, { subheading: 'ZZZ' })]]],
        'en',
      );
    }
  });
});

describe('A clause with a verb of its own is not drawn into the clause next to it', () => {
  type Kind = 'hide' | 'phone' | 'bottom' | 'above' | 'remove';
  const DONE: Record<Kind, (id: string) => unknown[]> = {
    hide: (id) => hide(id),
    phone: (id) => hide(id, ['mobile']),
    bottom: (id) => [moved(id, 5)],
    above: (id) => [moved(id, 1)],
    remove: (id) => [removed(id)],
  };
  /** The section that is improved, what happens to the FAQ, and the request */
  const SAID: Record<Loc, [section: string, Kind, string][]> = {
    ja: [
      [HERO, 'hide', 'メインビジュアルを書き直して、よくある質問を隠して'],
      [HERO, 'hide', 'メインビジュアルを書き直し、よくある質問を隠して'],
      [HERO, 'hide', 'よくある質問を隠して、メインビジュアルを書き直して'],
      [HERO, 'hide', 'メインビジュアルを書き直して。よくある質問は隠して'],
      [FEAT, 'hide', '特長を分かりやすくして、よくある質問は非表示にして'],
      [FEAT, 'hide', '特長をいい感じにして、よくある質問は非表示にして'],
      [VOICE, 'hide', '「お客様の声」を書き直して、よくある質問を隠して'],
      [FEAT, 'phone', '特長を分かりやすくして、よくある質問はスマホで非表示にして'],
      [HERO, 'bottom', 'メインビジュアルを良くして、よくある質問は一番下に移動して'],
      [HERO, 'bottom', 'メインビジュアルを書き直して、よくある質問を一番下に置いて'],
      [CTA, 'above', 'CTAの部品を分かりやすくして、よくある質問を特長の上に置いて'],
      [HERO, 'remove', 'メインビジュアルを書き直して、よくある質問を削除して'],
    ],
    en: [
      [HERO, 'hide', 'Improve the hero and hide the FAQ'],
      [HERO, 'hide', 'Rewrite the hero and hide the FAQ'],
      [HERO, 'hide', 'Simplify the hero, hide the FAQ'],
      [HERO, 'hide', 'Polish the hero. Hide the FAQ.'],
      [HERO, 'hide', 'Hide the FAQ and improve the hero'],
      [HERO, 'hide', 'The hero should be simpler. Hide the FAQ.'],
      [VOICE, 'hide', 'Improve the "Testimonials" section and hide the FAQ'],
      [FEAT, 'phone', 'Clean up the features section and hide the FAQ on mobile'],
      [HERO, 'bottom', 'Improve the hero and move the FAQ to the bottom'],
      [HERO, 'bottom', 'Improve the hero and put the FAQ at the bottom'],
      [CTA, 'above', 'Simplify the CTA section and put the FAQ above the features'],
      [HERO, 'remove', 'Improve the hero and delete the FAQ'],
    ],
    ko: [
      [HERO, 'hide', '메인 비주얼을 바꾸고 자주 묻는 질문을 숨겨 주세요'],
      [HERO, 'hide', '자주 묻는 질문을 숨기고 메인 비주얼을 개선해 주세요'],
      [HERO, 'hide', '메인 비주얼을 바꿔 주세요. 자주 묻는 질문은 숨겨 주세요.'],
      [FEAT, 'phone', '특징을 다듬어 주세요. 자주 묻는 질문은 모바일에서 숨겨 주세요'],
      [HERO, 'bottom', '메인 비주얼을 바꾸고 자주 묻는 질문은 맨 아래로 옮겨 주세요'],
      [HERO, 'remove', '메인 비주얼을 바꾸고 자주 묻는 질문을 삭제해 주세요'],
    ],
  };
  const better = (id: string) =>
    update(
      id,
      id === FEAT ? { heading: 'ZZZ' } : id === HERO ? { subheading: 'ZZZ' } : { body: 'ZZZ' },
    );
  for (const l of LANGS)
    it(`${l}: only the section of the second clause is hidden, moved or removed`, async () => {
      for (const [first, kind, t] of SAID[l])
        for (const scope of [ON_PAGE, 'site', null]) {
          const done = DONE[kind];
          await accepts(site(l), t, scope, done(FAQ), l);
          await accepts(site(l), t, scope, [better(first), ...done(FAQ)], l);
          await rejects(
            site(l),
            t,
            scope,
            [
              ['the same happens to the other section', [...done(FAQ), ...done(first)]],
              ['nothing happens to the FAQ', [better(first)]],
              ['a third section changes', [update(TEXT, { body: 'ZZZ' }), ...done(FAQ)]],
            ],
            l,
          );
        }
    });

  it('a list without a verb of its own stays one clause', async () => {
    for (const [l, t] of [
      ['ja', '特長の部品、よくある質問の部品を隠して'],
      ['ja', '特長とよくある質問を隠して'],
      ['ja', '特長も、よくある質問も隠して'],
      ['en', 'Hide the features and the FAQ'],
      ['en', 'Hide the features, the FAQ'],
      ['ko', '특징과 자주 묻는 질문을 숨겨 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [...hide(FEAT), ...hide(FAQ)], l);
      await rejects(site(l), t, ON_PAGE, [['only the last one', hide(FAQ)]], l);
    }
  });

  it('a clause that is no order is asked back', () => {
    for (const [l, t] of [
      ['ja', 'メインビジュアルを直したので、よくある質問を隠して'],
      ['ja', 'メインビジュアルを書き直しました。よくある質問を隠して'],
      ['ja', '特長を紹介するよくある質問を隠して'],
      ['en', 'Since we changed the hero, hide the FAQ'],
      ['en', 'We rewrote the hero. Hide the FAQ.'],
      ['en', 'Jazz up the hero and hide the FAQ'],
      ['ko', '메인 비주얼을 바꿨으니 자주 묻는 질문을 숨겨 주세요'],
    ] as const)
      expect(decide(site(l), t, ON_PAGE, l), t).toMatchObject({ reason: 'unresolved_field' });
  });

  it('an addition goes where its own clause says, and no second hero or FAQ is added', async () => {
    for (const [l, t] of [
      ['ja', 'メインビジュアルを書き直して、よくある質問に項目を追加して'],
      ['en', 'Improve the hero and add an item to the FAQ'],
      ['en', 'Add an item to the FAQ and improve the hero'],
      ['en', 'Improve the FAQ and add an item'],
      ['ko', '메인 비주얼을 바꾸고 자주 묻는 질문에 항목을 추가해 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [withItem(site(l))], l);
      await rejects(site(l), t, ON_PAGE, [['a new FAQ', [added('faq')]]], l);
    }
    for (const [l, t] of [
      ['ja', 'メインビジュアルを書き直して、よくある質問を一番下に追加して'],
      ['en', 'Improve the hero and add a FAQ section at the bottom'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [added('faq')], l);
      await rejects(site(l), t, ON_PAGE, [['nothing new', [better(HERO)]]], l);
    }
    for (const [l, t] of [
      ['ja', 'メインビジュアルを書き直して、料金の部品を追加して'],
      ['en', 'Improve the hero and add a pricing section'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });

  it('a verb that describes what is added makes no clause of its own', async () => {
    const toProduct = { label: 'ZZZ', action: { type: 'page', pageId: 'pg_prod000001' } };
    for (const [l, t] of [
      ['ja', 'メインビジュアルに、製品ページへ移動するボタンを1つ追加して'],
      ['en', 'Add a button that links to the product page to the hero'],
      ['ko', '메인 비주얼에 제품 페이지로 연결되는 버튼을 하나 추가해 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [update(HERO, { secondaryCta: toProduct })], l);
      const heading: Output = ['the heading of the hero', [update(HERO, { heading: 'ZZZ' })]];
      await rejects(site(l), t, ON_PAGE, [heading], l);
    }
  });

  it('a device that stands in no clause is asked back', () => {
    for (const t of [
      'On mobile, shorten the hero heading and hide the FAQ',
      'On mobile, improve the features and hide the FAQ',
    ])
      expect(decide(site('en'), t, ON_PAGE, 'en'), t).toMatchObject({
        reason: 'device_scope_ambiguous',
      });
  });
});

describe('The name of a section counts in its own clause, whatever another clause adds', () => {
  /** The right output, and the same change of the section that gets the new part */
  type Case = [Loc, string, right: (d: Doc) => unknown[], wrong: (d: Doc) => unknown[]];
  const image = update(HERO, { media: IMAGE });
  const CASES: Case[] = [
    [
      'ja',
      'よくある質問に項目を1つ入れて、「お客様の声」の部品を隠して',
      (d) => [withItem(d), ...hide(VOICE)],
      (d) => [withItem(d), ...hide(FAQ)],
    ],
    [
      'ja',
      'よくある質問に項目を1つ追加して、「お客様の声」を隠して',
      (d) => [withItem(d), ...hide(VOICE)],
      (d) => [withItem(d), ...hide(FAQ)],
    ],
    [
      'ja',
      '「お客様の声」の部品を隠して、よくある質問に項目を1つ追加して',
      (d) => [...hide(VOICE), withItem(d)],
      (d) => [...hide(FAQ), withItem(d)],
    ],
    [
      'ja',
      'よくある質問に項目を1つ追加して、「お客様の声」をスマホで隠して',
      (d) => [withItem(d), ...hide(VOICE, ['mobile'])],
      (d) => [withItem(d), ...hide(FAQ, ['mobile'])],
    ],
    [
      'ja',
      'メインビジュアルに画像を入れて、「お客様の声」の部品を一番上に移動して',
      () => [image, moved(VOICE, 0)],
      () => [image, moved(HERO, 0)],
    ],
    [
      'ja',
      'よくある質問に項目を1つ追加して、「お客様の声」の見出しを「声」に変えて',
      (d) => [withItem(d), update(VOICE, { heading: '声' })],
      (d) => [withItem(d), update(FAQ, { heading: '声' })],
    ],
    [
      'en',
      'Put an item in the FAQ and hide the "Testimonials" section',
      (d) => [withItem(d), ...hide(VOICE)],
      (d) => [withItem(d), ...hide(FAQ)],
    ],
    [
      'en',
      'Hide the "Testimonials" section and put an item in the FAQ',
      (d) => [...hide(VOICE), withItem(d)],
      (d) => [...hide(FAQ), withItem(d)],
    ],
    [
      'en',
      'Add an item to the FAQ and hide "Testimonials" on mobile',
      (d) => [withItem(d), ...hide(VOICE, ['mobile'])],
      (d) => [withItem(d), ...hide(FAQ, ['mobile'])],
    ],
    [
      'en',
      'Add an image to the hero and move "Testimonials" to the top',
      () => [image, moved(VOICE, 0)],
      () => [image, moved(HERO, 0)],
    ],
    [
      'en',
      'Put an image in the hero and change the text of the "Testimonials" section to "We make lamps by hand."',
      () => [image, update(VOICE, { body: 'We make lamps by hand.' })],
      () => [image, update(HERO, { subheading: 'We make lamps by hand.' })],
    ],
    [
      'en',
      'Add an item to the FAQ and change the heading of "Testimonials" to "Voices"',
      (d) => [withItem(d), update(VOICE, { heading: 'Voices' })],
      (d) => [withItem(d), update(FAQ, { heading: 'Voices' })],
    ],
    [
      'ko',
      '자주 묻는 질문에 항목을 넣고 "고객 후기" 섹션을 숨겨 주세요',
      (d) => [withItem(d), ...hide(VOICE)],
      (d) => [withItem(d), ...hide(FAQ)],
    ],
    [
      'ko',
      '자주 묻는 질문에 항목을 추가하고 "고객 후기" 섹션의 제목을 짧게 해 주세요',
      (d) => [withItem(d), update(VOICE, { heading: 'ZZZ' })],
      (d) => [withItem(d), update(FAQ, { heading: 'ZZZ' })],
    ],
  ];
  for (const [l, t, right, wrong] of CASES)
    it(`${l}: ${t}`, async () => {
      for (const scope of [ON_PAGE, null]) {
        await accepts(site(l), t, scope, right(site(l)), l);
        await rejects(site(l), t, scope, [['the other section', wrong(site(l))]], l);
      }
    });

  const ADDS: Record<Loc, string[]> = {
    ja: [
      'よくある質問に項目を1つ追加して',
      'よくある質問に項目を入れて',
      'メインビジュアルに画像を入れて',
      '料金表の部品を1つ追加して',
      '特長の下に部品を置いて',
    ],
    en: [
      'Add an item to the FAQ',
      'Put an image in the hero',
      'Add a pricing section',
      'Insert a section below the features',
      'Give the FAQ a new item',
    ],
    ko: [
      '자주 묻는 질문에 항목을 하나 추가해 주세요',
      '메인 비주얼에 이미지를 넣어 주세요',
      '요금 섹션을 하나 추가해 주세요',
    ],
  };
  /** N: the quoted heading of the section */
  const ACTS: Record<Loc, string[]> = {
    ja: [
      'Nの部品を隠して',
      'Nはスマホで非表示にして',
      'Nを一番下へ移して',
      'Nの部品を削除して',
      'Nの本文を短くして',
      'Nを書き直して',
      'Nの部品を磨いて',
      'Nの部品はそのままにして',
      'Nは変えないで',
      'Nを「みんなの声」に変えて',
      'Nの部品を特長の上に置いて',
    ],
    en: [
      'hide the N section',
      'hide N on mobile',
      'move N to the bottom',
      'remove N',
      'shorten the heading of the N section',
      'rewrite the N section',
      'keep the N section',
      "don't change N",
      'rename N to "Voices"',
      'put the N section above the features',
      'clean up the N section',
    ],
    ko: [
      'N 섹션을 숨겨 주세요',
      'N를 지워 주세요',
      'N 섹션을 맨 위로 옮겨 주세요',
      'N의 본문을 짧게 해 주세요',
      'N 섹션을 다시 써 주세요',
      'N 섹션을 정리해 주세요',
      'N 섹션은 그대로 두세요',
      'N 섹션을 특징 위에 배치해 주세요',
    ],
  };
  const AND: [RegExp, string][] = [
    [/해 주세요$/, '하고'],
    [/숨겨 주세요$/, '숨기고'],
    [/지워 주세요$/, '지우고'],
    [/옮겨 주세요$/, '옮기고'],
    [/써 주세요$/, '쓰고'],
    [/넣어 주세요$/, '넣고'],
    [/두세요$/, '두고'],
  ];
  const upper = (x: string) => x[0]!.toUpperCase() + x.slice(1);
  /** As one sentence, and as two */
  const joined = (l: Loc, a: string, b: string): string[] => {
    if (l === 'ja') return [`${a}、${b}`, `${a}。${b}。`];
    if (l === 'en')
      return [`${upper(a)} and ${b[0]!.toLowerCase()}${b.slice(1)}`, `${upper(a)}. ${upper(b)}.`];
    return [`${AND.reduce((x, [re, to]) => x.replace(re, to), a)} ${b}`, `${a}. ${b}.`];
  };
  for (const l of LANGS)
    it(`${l}: every addition with every change of a quoted section, in both orders`, () => {
      const name = l === 'ja' ? `「${WORDS[l].voice}」` : `"${WORDS[l].voice}"`;
      let contracts = 0;
      for (const add of ADDS[l])
        for (const act of ACTS[l].map((x) => x.replace('N', name)))
          for (const t of [...joined(l, add, act), ...joined(l, act, add)]) {
            const d = decide(site(l), t, ON_PAGE, l);
            if (asked(d)) continue;
            contracts++;
            const { permit, values, positions } = d.contract;
            const may = JSON.stringify([
              permit,
              values.map((v) => v.path),
              positions.map((p) => p.ids),
            ]);
            expect(permit, t).not.toBeNull();
            // The clause about the quoted section is in the contract, and no other section takes its place
            expect(JSON.stringify(d.contract), t).toContain(VOICE);
            expect(
              [...may.matchAll(/sec_[a-z]+\d+/g)].map((m) => m[0]).filter((x) => x !== VOICE),
              t,
            ).toEqual([]);
          }
      expect(contracts).toBeGreaterThan(30);
    });

  it('a clause that protects the quoted section is not lost', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問に項目を1つ追加して、「お客様の声」はそのままにして'],
      ['en', 'Add an item to the FAQ and keep the "Testimonials" section as it is'],
      ['en', 'Leave "Testimonials" as it is and add an item to the FAQ'],
      ['ko', '자주 묻는 질문에 항목을 추가하고 "고객 후기" 섹션은 그대로 두세요'],
    ] as const)
      await rejects(site(l), t, ON_PAGE, [['it changes', [update(VOICE, { body: 'ZZZ' })]]], l);
  });

  it('a wording that is there is replaced where it stands, not in what is added or changed next to it', async () => {
    for (const [l, t, to] of [
      [
        'ja',
        'メインビジュアルの見出しを短くして、「お客様の声」を「みんなの声」に変えて',
        'みんなの声',
      ],
      ['en', 'Shorten the hero heading and rename "Testimonials" to "Voices"', 'Voices'],
      ['en', 'Hide the FAQ and replace "Testimonials" with "Voices"', 'Voices'],
      [
        'ko',
        '메인 비주얼의 제목을 짧게 하고 "고객 후기"를 "모두의 후기"로 바꿔 주세요',
        '모두의 후기',
      ],
    ] as const) {
      const first = /FAQ/.test(t) ? hide(FAQ) : [update(HERO, { heading: 'ZZZ' })];
      await accepts(site(l), t, ON_PAGE, [...first, update(VOICE, { heading: to })], l);
      await rejects(
        site(l),
        t,
        ON_PAGE,
        [['in the hero', [...first, update(HERO, { subheading: to })]]],
        l,
      );
    }
    for (const [l, t] of [
      ['ja', 'よくある質問に項目を1つ追加して、「お客様の声」を「みんなの声」に変えて'],
      ['ja', 'よくある質問に項目を1つ追加して「お客様の声」を「みんなの声」に変えて'],
      ['en', 'Add an item to the FAQ and rename "Testimonials" to "Voices"'],
      ['en', 'Add an item to the FAQ and replace "Not on the page" with "Voices"'],
      ['ko', '자주 묻는 질문에 항목을 추가하고 "고객 후기"를 "모두의 후기"로 바꿔 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });

  it('a quoted heading that is the wording of what is added stays that', async () => {
    for (const [l, t, words] of [
      [
        'ja',
        'メインビジュアルの見出しを「お客様の声」にして、よくある質問に項目を1つ追加して',
        'お客様の声',
      ],
      [
        'en',
        'Add an item to the FAQ and change the hero heading to "Testimonials"',
        'Testimonials',
      ],
      [
        'ko',
        '메인 비주얼의 제목을 "고객 후기"로 바꾸고 자주 묻는 질문에 항목을 추가해 주세요',
        '고객 후기',
      ],
    ] as const)
      await accepts(site(l), t, ON_PAGE, [update(HERO, { heading: words }), withItem(site(l))], l);
    for (const [l, t] of [
      ['ja', 'よくある質問を隠して、「お客様の声」という部品を追加して'],
      ['en', 'Hide the FAQ and add a section titled "Testimonials"'],
    ] as const)
      await accepts(site(l), t, ON_PAGE, [...hide(FAQ), added('text', WORDS[l].voice)], l);
  });
});

describe('"It" after a part that is added or changed is that part, not the section', () => {
  const at = (d: Doc, i: number) => [withItem(d, i)];
  const last = (d: Doc) => at(d, (props(d, FAQ).items as unknown[]).length);

  it('a new item goes to the place that the next clause names', async () => {
    const PLACES: [Loc, string, right: (d: Doc) => unknown[], wrong: (d: Doc) => unknown[]][] = [
      ['ja', 'よくある質問に項目を1つ追加して、2番目に置いて', (d) => at(d, 1), last],
      ['ja', 'よくある質問に項目を1つ追加して。2番目に置いて。', (d) => at(d, 1), last],
      ['ja', 'よくある質問に項目を1つ追加して、一番上に置いて', (d) => at(d, 0), last],
      ['ja', 'よくある質問に項目を1つ追加して、それを一番上に置いて', (d) => at(d, 0), last],
      ['ja', 'よくある質問に項目を1つ追加して、一番下に置いて', last, (d) => at(d, 0)],
      ['en', 'Add an item to the FAQ and put it in second place', (d) => at(d, 1), last],
      ['en', 'Add an item to the FAQ and place it second', (d) => at(d, 1), last],
      ['en', 'Add an item to the FAQ and place it first', (d) => at(d, 0), last],
      ['en', 'Add an item to the FAQ and put it at the top', (d) => at(d, 0), last],
      ['en', 'Add an item to the FAQ. Put it at the top.', (d) => at(d, 0), last],
      ['en', 'Add an item to the FAQ and put it at the bottom', last, (d) => at(d, 0)],
    ];
    for (const [l, t, right, wrong] of PLACES)
      for (const scope of [ON_PAGE, on(FAQ), null]) {
        const d = site(l);
        const index = sections(d).findIndex((x) => x.id === FAQ);
        await accepts(d, t, scope, right(d), l);
        await rejects(
          d,
          t,
          scope,
          [
            ['another place', wrong(d)],
            ['the section moves', [...right(d), moved(FAQ, index ? 0 : 1)]],
          ],
          l,
        );
      }
  });

  it('two new items stay together at the place', async () => {
    const d = site('en');
    const two = (i: number, j: number) => {
      const items = [...(props(d, FAQ).items as unknown[])];
      items.splice(i, 0, { id: 'itm_new0000001', question: 'Q', answer: 'A' });
      items.splice(j, 0, { id: 'itm_new0000002', question: 'R', answer: 'B' });
      return update(FAQ, { items });
    };
    const t = 'Add two items to the FAQ and put them at the top';
    await accepts(d, t, ON_PAGE, [two(0, 1)], 'en');
    await rejects(d, t, ON_PAGE, [['one at the end', [two(0, 3)]]], 'en');
  });

  it('a section that is added goes to the place, too', async () => {
    const d = site('en');
    for (const [t, index] of [
      ['Add a text section and place it second', 1],
      ['Add a text section and place it first', 0],
      ['Add a text section and place it last', undefined],
    ] as const) {
      const right = { ...added('text', 'Hello'), index };
      const wrong = { ...added('text', 'Hello'), index: index === undefined ? 0 : 3 };
      await accepts(d, t, ON_PAGE, [right], 'en');
      await rejects(d, t, ON_PAGE, [['another place', [wrong]]], 'en');
    }
  });

  it('everything else about what was just added or changed is asked about', () => {
    const TEXTS: [Loc, string[]][] = [
      [
        'ja',
        [
          'メインビジュアルにボタンを追加して、スマホでは隠して',
          'メインビジュアルに画像を入れて、スマホでは非表示にして',
          'よくある質問に項目を1つ追加して、スマホで隠して',
          'よくある質問に項目を1つ追加して、削除して',
          'よくある質問に項目を1つ追加して、一番上に移動して',
          'よくある質問に項目を1つ追加して、スマホでは一番上に置いて',
          'よくある質問に項目を1つ追加して、9番目に置いて',
          'メインビジュアルの説明文を短くして、スマホでは隠して',
          'よくある質問の部品を追加して、スマホで隠して',
        ],
      ],
      [
        'en',
        [
          'Add a button to the hero and hide it on mobile',
          'Add a button to the hero. Hide it on mobile.',
          'Put an image in the hero and hide it on mobile',
          'Put an image in the hero and put it at the bottom',
          'Add a button to the hero and place it second',
          'Add an item to the FAQ and delete it',
          'Add an item to the FAQ and move it to the top',
          'Add an item to the FAQ and put it above the features',
          'Add an item to the FAQ and place it tenth',
          'Add an item to the FAQ and place it twentieth',
          'Shorten the FAQ heading, add an item and hide it on mobile',
          'Shorten the hero heading, add a FAQ section and hide it on mobile',
          'Change the hero button and hide it on mobile',
          'Add a text section and change its heading to "Hello"',
        ],
      ],
      [
        'ko',
        [
          '메인 비주얼에 버튼을 추가하고 모바일에서는 숨겨 주세요',
          '메인 비주얼에 이미지를 넣고 모바일에서는 숨겨 주세요',
          '자주 묻는 질문에 항목을 하나 추가하고 두 번째에 놓아 주세요',
        ],
      ],
    ];
    for (const [l, texts] of TEXTS)
      for (const t of texts)
        for (const scope of [ON_PAGE, on(/FAQ|よくある|자주/.test(t) ? FAQ : HERO), null])
          expect(asked(decide(site(l), t, scope, l)), `${scope} ${t}`).toBe(true);
  });

  it('a section that is named, or called a section, still is the section', async () => {
    for (const [l, t, ops] of [
      ['ja', 'よくある質問に項目を1つ追加して、この部品をスマホで隠して', hide(FAQ, ['mobile'])],
      [
        'ja',
        'よくある質問に項目を1つ追加して、よくある質問をスマホで隠して',
        hide(FAQ, ['mobile']),
      ],
      ['en', 'Add an item to the FAQ, then hide the section on mobile', hide(FAQ, ['mobile'])],
      ['en', 'Add an item to the FAQ and hide the FAQ on mobile', hide(FAQ, ['mobile'])],
      ['en', 'Add an item to the FAQ and put the section at the top', [moved(FAQ, 0)]],
      ['en', 'Hide the FAQ and put it at the top', [moved(FAQ, 0)]],
    ] as const) {
      const first = /^Hide/.test(t) ? hide(FAQ) : [withItem(site(l))];
      await accepts(site(l), t, ON_PAGE, [...first, ...ops], l);
    }
  });
});

describe('Putting a section somewhere adds one or moves the one that is there, and never rewrites it', () => {
  const KINDS = ['faq', 'cta'] as const;
  const ID = { faq: FAQ, cta: CTA };
  const NAME = {
    ja: { faq: 'よくある質問', cta: 'CTA' },
    en: { faq: 'FAQ', cta: 'CTA' },
    ko: { faq: '자주 묻는 질문', cta: 'CTA' },
  };
  /** What was accepted before in place of the new section */
  const wrong = (id: string): [string, unknown[]][] => [
    ['its texts are rewritten', [update(id, { heading: 'ZZZ' })]],
    ['the one that is there moves', [moved(id, 0)]],
  ];

  it('with a count or a word for "new" it is an addition', async () => {
    /** S: the name of the kind */
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        'Sの部品を1つ置いて',
        'Sの部品を1つ配置して',
        '新しいSの部品を置いて',
        '新しいSの部品を配置してください',
        'Sの部品をもう1つ置いて',
      ],
      en: [
        'Put a S section on the page',
        'Place one more S section',
        'Put a new S section on the page',
      ],
      ko: [
        'S 섹션을 하나 배치해 주세요',
        'S 섹션을 하나 놓아 주세요',
        '새 S 섹션을 배치해 주세요',
        '새로운 S 섹션을 배치해 주세요',
      ],
    };
    for (const l of LANGS)
      for (const kind of KINDS)
        for (const x of TEXTS[l]) {
          const t = x.replace('S', NAME[l][kind]);
          await accepts(site(l), t, ON_PAGE, [added(kind, 'ZZZ')], l);
          await rejects(
            site(l),
            t,
            ON_PAGE,
            [['nothing new', [update(HERO, { heading: 'Z' })]]],
            l,
          );
          await rejects(site(l), t, ON_PAGE, wrong(ID[kind]), l);
        }
  });

  it('the count is kept, and so is the place', async () => {
    const two = [added('cta', 'A'), added('cta', 'B')].map((x, i) => ({
      ...x,
      section: { ...x.section, id: `sec_new000000${i + 1}` },
    }));
    for (const [l, t] of [
      ['ja', 'CTAの部品を2つ置いて'],
      ['en', 'Place two CTA sections'],
      ['ko', 'CTA 섹션을 두 개 배치해 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, two, l);
      await rejects(site(l), t, ON_PAGE, [['only one', two.slice(0, 1)]], l);
    }
    const top = { ...added('cta', 'A'), index: 0 };
    const below = { ...added('cta', 'A'), index: 2 };
    for (const [l, t, right, elsewhere] of [
      ['ja', 'CTAの部品を一番上に1つ置いて', top, below],
      ['ja', 'CTAの部品を1つ一番上に置いて', top, below],
      ['ja', '特長の下にCTAの部品を1つ置いて', below, top],
      ['ja', 'CTAの部品を特長の下に1つ置いて', below, top],
      ['ko', '맨 위에 새 CTA 섹션을 배치해 주세요', top, below],
      ['ko', 'CTA 섹션을 특징 아래에 하나 놓아 주세요', below, top],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [right], l);
      await rejects(site(l), t, ON_PAGE, [['elsewhere', [elsewhere]], ...wrong(CTA)], l);
    }
  });

  it('without a count, a word for "new" and a place it asks which of the two is meant', () => {
    const TEXTS: Record<Loc, string[]> = {
      ja: [
        'よくある質問の部品を置いて',
        'よくある質問を置いて',
        'よくある質問の部品を配置して',
        'よくある質問の部品を並べて',
        'よくある質問の部品を掲載して',
        'よくある質問の部品を1つ上に置いて',
        'よくある質問の部品を置いて、よくある質問の見出しを短くして',
        'CTAの部品を置いて',
        // The page says where, but no place on it
        'よくある質問の部品をページに置いて',
        'よくある質問の部品をトップページに置いて',
        'よくある質問の部品をこのページに置いてください',
        'よくある質問の部品をサイトに配置して',
        'よくある質問をトップページに置いて',
        'CTAの部品をページに置いて',
      ],
      en: ['Put the FAQ section on the page', 'Put the FAQ here', 'Put in the FAQ section'],
      ko: [
        '자주 묻는 질문 섹션을 페이지에 놓아 주세요',
        '자주 묻는 질문 섹션을 배치해 주세요',
        '자주 묻는 질문 섹션을 놓아 주세요',
        '자주 묻는 질문 섹션을 올려 주세요',
      ],
    };
    for (const l of LANGS)
      for (const t of TEXTS[l])
        for (const scope of [ON_PAGE, on(/CTA/.test(t) ? CTA : FAQ), null])
          expect(decide(site(l), t, scope, l), `${scope} ${t}`).toMatchObject({
            reason: 'add_or_change',
          });
    for (const t of [
      'よくある質問の部品を置いて、メインビジュアルの見出しを短くして',
      'よくある質問の部品を置いて、特長を一番上に移動して',
    ])
      expect(asked(decide(site('ja'), t, ON_PAGE, 'ja')), t).toBe(true);
    expect(decide(site('ja'), '部品を置いて', ON_PAGE, 'ja')).toMatchObject({
      reason: 'add_or_change',
    });
  });

  it('a quoted name can be the place, like the word for its type', async () => {
    const TEXTS: Record<'ja' | 'ko', { faq: string; laid: string[]; counted: string }> = {
      ja: {
        faq: 'よくある質問',
        laid: [
          '特長の部品をNの下に置いて',
          'Nの下に特長の部品を置いて',
          '特長の部品をNの下に配置して',
        ],
        counted: '特長の部品をNの下に1つ置いて',
      },
      ko: {
        faq: '자주 묻는 질문',
        laid: ['특징 섹션을 N 아래에 놓아 주세요', '특징 섹션을 N 아래에 배치해 주세요'],
        counted: '특징 섹션을 N 아래에 하나 배치해 주세요',
      },
    };
    for (const l of ['ja', 'ko'] as const) {
      const { faq, laid, counted } = TEXTS[l];
      const all = sections(site(l));
      const about = (all.find((s) => s.id === TEXT)!.props as Props).heading;
      const quote = (x: unknown) => (l === 'ja' ? `「${x}」` : `"${x}"`);
      for (const [name, id] of [
        [faq, FAQ],
        [quote(faq), FAQ],
        [quote(about), TEXT],
      ] as const) {
        const there = all.findIndex((s) => s.id === id) + 1;
        const made = { ...added('features'), index: there };
        const move = moved(
          FEAT,
          all.filter((s) => s.id !== FEAT).findIndex((s) => s.id === id) + 1,
        );
        for (const t of laid.map((x) => x.replace('N', name))) {
          await accepts(site(l), t, null, [move], l);
          await rejects(site(l), t, null, [['a new one', [made]]], l);
        }
        const t = counted.replace('N', name);
        await accepts(site(l), t, null, [made], l);
        await rejects(site(l), t, null, [['the one that is there moves', [move]]], l);
      }
    }
    // Only a section stands next to a section
    for (const [l, t] of [
      ['ja', '見出し「速い」を「私たちについて」の上に置いて'],
      ['ja', '「私たちについて」の上に見出し「速い」を配置して'],
      ['ja', '「私たちについて」の下に置いてある特長の見出しを短くして'],
      ['ko', '"회사 소개" 위에 제목 "빠름"을 놓아 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, null, l)), t).toBe(true);
  });

  it('controls: a place moves the one that is there, and a verb of writing changes it', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を一番上に置いて'],
      ['ja', 'よくある質問の部品を一番上に配置して'],
      ['en', 'Put the FAQ section at the top'],
      ['ko', '자주 묻는 질문 섹션을 맨 위에 배치해 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [moved(FAQ, 0)], l);
      await rejects(site(l), t, ON_PAGE, [['a new one', [added('faq', 'ZZZ')]]], l);
    }
    for (const [l, t] of [
      ['ja', 'よくある質問を書き直して'],
      ['ko', '자주 묻는 질문을 다시 써 주세요'],
      ['en', 'Put the FAQ into plain words'],
    ] as const)
      await accepts(site(l), t, ON_PAGE, [update(FAQ, { heading: 'ZZZ' })], l);
    for (const [l, t] of [
      ['ja', 'よくある質問の部品を置かないで'],
      ['en', "Don't put a FAQ section on the page"],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });
});

describe('what the studio itself says', () => {
  const text = (l: Loc, key: string) => lookup(messagesFor(l, { ai: true }), key)!;

  /** One of every type of section, with the 3D scene of the fixture. Without headings: what a heading can be taken from */
  const everything = (headings: boolean): Doc => {
    const d = editFixtureDoc();
    sections(d).splice(
      0,
      Infinity,
      ...BASIC_SECTION_TYPES.map((t) => createSection(t)),
      createExtensionBlockSection({
        extensionId: 'acme.calendar',
        blockId: 'calendar',
        name: 'Calendar',
        settings: {},
      }),
    );
    for (const s of sections(d)) {
      const p = s.props as Props;
      if (headings && s.type !== 'extension_block') p.heading ??= 'A heading';
      else if (!['hero', 'cta', 'contact_form'].includes(s.type)) delete p.heading;
    }
    return d;
  };
  const selections = (d: Doc): Selection[] => [
    { kind: 'page' },
    ...(d.pages[0]!.scene ? [{ kind: 'scene' } as const] : []),
    ...sections(d).flatMap((s): Selection[] => [
      { kind: 'section', sectionId: s.id },
      ...textFieldsOf(s).map((f) => ({
        kind: 'element' as const,
        sectionId: s.id,
        path: f.path.replace(/^(props\.(?:primary|secondary)(?:Cta)?)\.label$/, '$1'),
      })),
    ]),
  ];

  it.each(LANGS)('every suggestion works where it is offered: %s', (l) => {
    const offered = new Set<string>();
    for (const d of [site(l), everything(true), everything(false)])
      for (const sel of selections(d))
        for (const key of suggestionsFor(sel, d.pages[0]!)) {
          offered.add(key);
          const scope = scopeFor(sel, HOME)![0]!;
          const allowed = allowedPathsFor(sel);
          const got = decide(d, text(l, key), scope, l, allowed);
          const note = `${text(l, key)} <- ${JSON.stringify(sel)}`;
          expect(asked(got) ? got.question : 'goes on', note).toBe('goes on');
        }
    // The example of the AI panel stands there for any site, with the whole site as the target
    const example = text(l, 'panels.ai.editExample').replace(/^(?:例：|Example: |예: )/, '');
    for (const d of [site(l), everything(true), everything(false)]) {
      const got = decide(d, example, null, l);
      expect(asked(got) ? got.question : 'goes on', example).toBe('goes on');
    }
    expect([...offered].sort()).toEqual(
      Object.keys(messagesFor(l, { ai: true }).studio.ai.suggest)
        .map((k) => `studio.ai.suggest.${k}`)
        .sort(),
    );
  });
});

describe('questions can be answered the way they ask for it', () => {
  const PROD = 'pg_prod000001';
  const TITLES: Record<Loc, string[]> = {
    ja: ['ホーム', '製品', 'お問い合わせ'],
    en: ['Home', 'Product', 'Contact'],
    ko: ['홈', '제품', '문의'],
  };
  /** The site in one language, also the titles of its pages */
  const titled = (l: Loc): Doc => {
    const d = site(l);
    [HOME, PROD, CONT].forEach((id, i) => {
      d.pages.find((p) => p.id === id)!.title = TITLES[l][i]!;
    });
    return d;
  };
  type Pair = [ask: string, again: string];
  /** The request that is asked about, and the same one corrected as the question says. `then` is what the question asks to select */
  interface Row {
    reason: string;
    scope?: Scope;
    then?: Scope;
    allowed?: string[];
    ja?: Pair;
    en?: Pair;
    ko?: Pair;
  }
  const same = (t: string): Pair => [t, t];
  const ROWS: Row[] = [
    {
      reason: 'ambiguous_target',
      ja: ['本文を短くして', '「私たちについて」の本文を短くして'],
      en: ['Shorten the text', 'Shorten the body of the about us section'],
      ko: ['본문을 줄여 주세요', '"회사 소개"의 본문을 줄여 주세요'],
    },
    {
      reason: 'ambiguous_target',
      then: on(TEXT),
      ja: same('本文を短くして'),
      en: same('Shorten the text'),
      ko: same('본문을 줄여 주세요'),
    },
    {
      reason: 'clarify',
      ja: ['本文の部品の見出しを短くして', '「私たちについて」の見出しを短くして'],
      en: ['Shorten the text section heading', 'Shorten the heading of "About us"'],
      ko: ['본문 섹션의 제목을 줄여 주세요', '"회사 소개"의 제목을 줄여 주세요'],
    },
    {
      reason: 'clarify',
      scope: ON_PAGE,
      then: null,
      ja: same('施工事例のページを追加して'),
      en: same('Add a case studies page'),
      ko: same('시공 사례 페이지를 추가해 주세요'),
    },
    {
      reason: 'clarify',
      scope: ON_PAGE,
      ja: ['施工事例のページを追加して', 'よくある質問の部品を追加して'],
      en: ['Add a case studies page', 'Add a FAQ section'],
      ko: ['시공 사례 페이지를 추가해 주세요', '자주 묻는 질문 섹션을 추가해 주세요'],
    },
    {
      reason: 'structure_target',
      ja: ['部品を一番上に移動して', 'よくある質問の部品を一番上に移動して'],
      en: ['Move a section to the top', 'Move the FAQ to the top'],
      ko: ['섹션을 맨 위로 옮겨 주세요', '자주 묻는 질문 섹션을 맨 위로 옮겨 주세요'],
    },
    {
      reason: 'structure_target',
      then: on(FAQ),
      ja: same('削除して'),
      en: same('Delete it'),
      ko: same('삭제해 주세요'),
    },
    {
      reason: 'look_by_hand',
      ja: ['見出しを青に変えて', 'サイトの色を青くして'],
      en: ['Make the heading blue', 'Change the site colors to blue'],
      ko: ['제목을 파란색으로 바꿔 주세요', '사이트 색을 파란색으로 바꿔 주세요'],
    },
    {
      reason: 'look_by_hand',
      ja: ['見出しを青くして', 'では、見出しを短くして'],
      en: ['Make the heading blue', 'Just shorten the heading then'],
      ko: ['제목을 파란색으로 바꿔 주세요', '그럼 제목만 줄여 주세요'],
    },
    {
      reason: 'look_by_hand',
      scope: on(TEXT),
      then: null,
      ja: ['見出しを青くして', 'サイトの色を青くして'],
      en: ['Make the heading blue', 'Change the site colors to blue'],
      ko: ['제목을 파란색으로 바꿔 주세요', '사이트 색을 파란색으로 바꿔 주세요'],
    },
    {
      reason: 'outside_named_section',
      scope: on(FAQ),
      then: null,
      ja: same('背景を青くして'),
      en: same('Make the background blue'),
    },
    {
      reason: 'outside_named_section',
      ja: ['よくある質問の背景を青くして', '背景を青くして'],
      en: ['Make the background of the FAQ blue', 'Make the background blue'],
      ko: ['자주 묻는 질문의 배경을 파란색으로 바꿔 주세요', '배경을 파란색으로 바꿔 주세요'],
    },
    {
      reason: 'outside_named_section',
      ja: ['特長にメニューの項目を追加して', 'メニューの項目を追加して'],
      en: ['Give the features a menu item', 'Add a menu item'],
      ko: ['특징에 메뉴 항목을 추가해 주세요', '메뉴 항목을 추가해 주세요'],
    },
    {
      reason: 'outside_user_scope',
      scope: ON_PAGE,
      then: null,
      ja: same('サイトの色を青くして'),
      en: same('Change the site colors to blue'),
      ko: same('사이트 색을 파란색으로 바꿔 주세요'),
    },
    {
      reason: 'outside_user_scope',
      scope: on(HERO),
      then: ON_PAGE,
      ja: same('回転を半分に'),
      en: same('Halve the rotation'),
      ko: same('회전만 절반으로'),
    },
    {
      reason: 'selection_conflict',
      scope: on(HERO),
      then: on(FEAT),
      ja: same('特長を短くして'),
      en: same('Shorten the features'),
      ko: same('특징을 줄여 주세요'),
    },
    {
      reason: 'scope_conflict',
      scope: ON_PAGE,
      then: `page:${PROD}`,
      ja: same('製品ページの見出しを短くして'),
      en: same('Shorten the heading of the product page'),
      ko: same('제품 페이지 메인 비주얼의 제목을 줄여 주세요'),
    },
    {
      reason: 'field_not_found',
      scope: on(FEAT),
      then: on(HERO),
      ja: same('小見出しを短くして'),
      en: same('Shorten the subheading'),
      ko: same('부제목을 줄여 주세요'),
    },
    {
      reason: 'field_not_found',
      ja: ['特長の小見出しを短くして', 'メインビジュアルの小見出しを短くして'],
      en: ['Shorten the subheading of the features', 'Shorten the subheading of the hero'],
      ko: ['특징의 부제목을 줄여 주세요', '메인 비주얼의 부제목을 줄여 주세요'],
    },
    {
      reason: 'section_not_found',
      ja: ['フッターを削除して', '「お客様の声」を削除して'],
      en: ['Remove the footer', 'Remove "Testimonials"'],
      ko: ['푸터를 삭제해 주세요', '"고객 후기"를 삭제해 주세요'],
    },
    {
      reason: 'section_not_found',
      scope: on(FEAT),
      ja: ['バナーを削除して', '削除して'],
      en: ['Remove the banner', 'Remove it'],
      ko: ['배너를 삭제해 주세요', '삭제해 주세요'],
    },
    {
      reason: 'page_not_found',
      ja: ['事例のページに特長を追加して', '製品のページに特長を追加して'],
      en: [
        'Link the button to our Instagram',
        'Link the button to https://www.instagram.com/voxigon',
      ],
      ko: ['버튼 링크를 채용 페이지로 바꿔 주세요', '버튼 링크를 제품 페이지로 바꿔 주세요'],
    },
    {
      reason: 'conflict',
      ja: ['見出しを変えて。見出しは変えないで', '見出しを「新しい光」に変えて'],
      en: ['Change the button text but keep the button', 'Change the button text to "See more"'],
      ko: ['버튼 문구를 바꾸되 버튼은 그대로 두세요', '버튼 문구를 "더 보기"로 바꿔 주세요'],
    },
    {
      reason: 'already_present',
      ja: ['メインビジュアルに見出しを追加して', 'メインビジュアルの見出しを「新しい光」に変えて'],
      en: ['Add a heading to the hero', 'Change the heading of the hero to "New light"'],
      ko: [
        '메인 비주얼에 제목을 추가해 주세요',
        '메인 비주얼의 제목을 "새로운 빛"으로 바꿔 주세요',
      ],
    },
    {
      reason: 'already_present',
      scope: on(TEXT),
      ja: ['本文に「送料無料」を入れて', '本文を「送料無料」を入れて書き直して'],
      en: [
        'Add "free shipping" to the body text',
        'Rewrite the body text to include "free shipping"',
      ],
      ko: ['본문에 "무료 배송"을 넣어 주세요', '"무료 배송"이 들어가도록 본문을 고쳐 주세요'],
    },
    {
      reason: 'already_present',
      scope: on(HERO),
      ja: ['小見出しに「送料無料」を入れて', '小見出しを「送料無料」を入れて書き直して'],
      en: [
        'Add "free shipping" to the subheading',
        'Rewrite the subheading to include "free shipping"',
      ],
      ko: ['부제목에 "무료 배송"을 넣어 주세요', '"무료 배송"이 들어가도록 부제목을 고쳐 주세요'],
    },
    {
      reason: 'already_absent',
      ja: ['メインビジュアルの画像を削除して', 'メインビジュアルの小見出しを削除して'],
      en: ['Remove the hero image', 'Remove the hero subheading'],
      ko: ['메인 비주얼의 이미지를 삭제해 주세요', '메인 비주얼의 부제목을 삭제해 주세요'],
    },
    {
      reason: 'already_in_state',
      scope: on(HERO),
      ja: ['一番上に移動して', '一番下に移動して'],
      en: ['Move it to the top', 'Move it to the bottom'],
      ko: ['맨 위로 옮겨 주세요', '맨 아래로 옮겨 주세요'],
    },
    {
      reason: 'op_unsupported',
      ja: ['メインビジュアルの見出しだけ隠して', 'メインビジュアルを隠して'],
      en: ['Hide only the hero heading', 'Hide the hero section'],
      ko: ['메인 비주얼의 제목만 숨겨 주세요', '메인 비주얼을 숨겨 주세요'],
    },
    {
      reason: 'field_required',
      ja: ['ボタンの文言を削除して', 'ボタンを削除して'],
      en: ['Delete the button text', 'Remove the button'],
      ko: ['버튼 문구를 삭제해 주세요', '버튼을 삭제해 주세요'],
    },
    {
      reason: 'device_unrepresentable',
      ja: ['スマホだけ見出しを短くして', '見出しを短くして'],
      en: ['Shorten the heading on mobile only', 'Shorten the heading'],
      ko: ['모바일에서만 제목을 줄여 주세요', '제목을 줄여 주세요'],
    },
    {
      reason: 'device_scope_ambiguous',
      ja: [
        '特長をスマホで非表示にして。よくある質問の部品を一番上に移動して。',
        '特長をスマホで非表示にして。よくある質問の部品をスマホで一番上に移動して。',
      ],
      en: [
        'Hide the features on mobile and move the FAQ to the top',
        'Hide the features on mobile and move the FAQ to the top on mobile',
      ],
      ko: [
        '특징을 모바일에서 숨겨 주세요. 자주 묻는 질문을 맨 위로 옮겨 주세요.',
        '특징을 모바일에서 숨겨 주세요. 자주 묻는 질문을 모바일에서 맨 위로 옮겨 주세요.',
      ],
    },
    {
      reason: 'add_or_change',
      ja: ['よくある質問の部品を置いて', 'よくある質問の部品を追加して'],
      en: ['Put the FAQ section on the page', 'Add a FAQ section'],
      ko: ['자주 묻는 질문 섹션을 배치해 주세요', '자주 묻는 질문 섹션을 추가해 주세요'],
    },
    {
      reason: 'add_or_change',
      ja: ['よくある質問の部品を置いて', 'よくある質問の部品を一番上に移動して'],
      en: ['Put the FAQ section on the page', 'Move the FAQ section to the top'],
      ko: ['자주 묻는 질문 섹션을 배치해 주세요', '자주 묻는 질문 섹션을 맨 위로 옮겨 주세요'],
    },
    {
      reason: 'create_binding_unresolved',
      ja: ['特長に項目とボタンを追加して', '特長に項目を1つ追加して'],
      en: ['Add a FAQ section and a features section', 'Add a features section'],
      ko: ['자주 묻는 질문 섹션과 버튼을 추가해 주세요', '자주 묻는 질문 섹션을 추가해 주세요'],
    },
    {
      reason: 'part_unresolved',
      ja: ['特長に「保証あり」を入れて', '特長の部品に「保証あり」という項目を追加して'],
      en: ['Add "Warranty" to the features', 'Add an item "Warranty" to the features section'],
      ko: ['특징 섹션에 "보증 포함"을 원해요', '특징 섹션에 "보증 포함" 항목을 추가해 주세요'],
    },
    {
      reason: 'part_unresolved',
      ja: ['特長に「保証あり」を入れて', '「保証あり」という見出しの特長の部品を新しく追加して'],
      en: [
        'Add "Warranty" to the features',
        'Add a new features section with the heading "Warranty"',
      ],
    },
    {
      reason: 'part_unsupported',
      ja: ['ボタン付きのよくある質問の部品を追加して', 'よくある質問の部品を追加して'],
      en: ['Add a FAQ section with an image', 'Add a FAQ section'],
      ko: [
        '이미지가 있는 자주 묻는 질문 섹션을 추가해 주세요',
        '자주 묻는 질문 섹션을 추가해 주세요',
      ],
    },
    {
      reason: 'part_in_item',
      scope: on(FEAT),
      ja: ['項目に説明を追加して', '項目を詳しく書き直して'],
      en: ['Add a description to the items', 'Rewrite the items with more detail'],
      ko: ['항목에 설명을 추가해 주세요', '항목을 더 자세하게 바꿔 주세요'],
    },
    {
      reason: 'place_unclear',
      ja: ['よくある質問の部品を9番目に追加して', 'よくある質問の部品を一番下に追加して'],
      en: ['Add a FAQ section in 99th place', 'Add a FAQ section at the bottom'],
      ko: ['메인 비주얼을 0번째로 옮겨 주세요', '메인 비주얼을 맨 아래로 옮겨 주세요'],
    },
    {
      reason: 'place_unsupported',
      ja: [
        '製品ページのボタンを一番上に追加して',
        '製品ページのメインビジュアルにボタンを追加して',
      ],
      en: [
        'Add a menu item for the product page at the top',
        'Add a menu item for the product page',
      ],
    },
    {
      reason: 'place_no_room',
      ja: ['PCで特長の部品を4番目に移動して', 'PCで特長の部品を一番下に移動して'],
      en: [
        'Move the CTA section to 2nd place on mobile',
        'Move the CTA section to the top on mobile',
      ],
      ko: ['PC에서 특징 섹션을 4번째로 옮겨 주세요', 'PC에서 특징 섹션을 맨 아래로 옮겨 주세요'],
    },
    {
      reason: 'ref_ambiguous',
      ja: ['特長の部品を本文の部品の下に置いて', '特長の部品を「お客様の声」の下に置いて'],
      en: ['Move the hero below the text section', 'Move the hero below "Testimonials"'],
      ko: [
        '특징 섹션을 본문 섹션 아래로 옮겨 주세요',
        '특징 섹션을 "고객 후기" 아래로 옮겨 주세요',
      ],
    },
    {
      reason: 'ref_not_found',
      ja: ['この部品の下によくある質問の部品を追加して', '特長の下によくある質問の部品を追加して'],
      en: ['Add a FAQ section below this one', 'Add a FAQ section below the features section'],
      ko: [
        '이 섹션 아래에 자주 묻는 질문 섹션을 추가해 주세요',
        '특징 섹션 아래에 자주 묻는 질문 섹션을 추가해 주세요',
      ],
    },
    {
      reason: 'ambiguous_literal',
      en: ['Change the heading to Design and Color', 'Change the heading to "Design and Color"'],
    },
    {
      reason: 'literal_conflict',
      en: [
        'Change the homepage hero heading to "Alpha" or "Beta"',
        'Change the homepage hero heading to "Beta"',
      ],
    },
    {
      reason: 'protect_only',
      ja: ['見出しは、そのままで。', '見出しは、そのままで。小見出しを短くして'],
      en: ['Change the heading to Never Settle.', 'Change the heading to "Never Settle."'],
      ko: ['버튼은 바꾸지 마세요.', '버튼은 바꾸지 마세요. 제목을 줄여 주세요.'],
    },
    {
      reason: 'protect_unsupported',
      ja: ['価格はそのままで、見出しを短くして', '見出しを短くして'],
      en: ['Shorten the heading and leave the price as it is', 'Shorten the heading'],
      ko: ['제목을 줄이고 가격은 그대로 두세요', '제목을 줄여 주세요'],
    },
    {
      reason: 'reference_not_found',
      ja: ['お客様の声の「OLD」を「NEW」に変えて', '「お客様の声」を「みんなの声」に変えて'],
      en: ['In the testimonials, change "OLD" to "NEW"', 'Change "Testimonials" to "Voices"'],
      ko: [
        '고객 후기의 "OLD"를 "NEW"로 바꿔 주세요',
        '"고객 후기"를 "모두의 목소리"로 바꿔 주세요',
      ],
    },
    {
      reason: 'section_in_section',
      ja: ['特長によくある質問の部品を追加して', '特長の下によくある質問の部品を追加して'],
      en: ['Add a FAQ to "Testimonials"', 'Add a new FAQ section at the bottom'],
      ko: [
        '특징 섹션에 자주 묻는 질문 섹션을 추가해 주세요',
        '특징 섹션 아래에 새 자주 묻는 질문 섹션을 추가해 주세요',
      ],
    },
    {
      reason: 'owner_unclear',
      ja: [
        '特長の部品を追加して。見出しは「保証」にして',
        '見出しが「保証」の特長の部品を追加して',
      ],
      en: [
        'Add a features section. The heading should be "Warranty"',
        'Add a features section with the heading "Warranty"',
      ],
      ko: [
        '특징 섹션을 추가해 주세요. 제목은 "보증"으로 해 주세요',
        '"보증" 제목의 특징 섹션을 추가해 주세요',
      ],
    },
    {
      reason: 'button_parts_unresolved',
      ja: [
        'ボタンの文言を「見る」にして製品ページへ飛ばして',
        'ボタンのリンク先を製品ページに変えて',
      ],
      en: [
        'Add a "Contact" button to the hero. Link it to the product page',
        'Add a button "Contact" linking to the "Product" page to the hero',
      ],
      ko: [
        '버튼 문구를 "보기"로 바꾸고 제품 페이지로 이동하게 해 주세요',
        '버튼 링크를 제품 페이지로 바꿔 주세요',
      ],
    },
    {
      reason: 'member_unresolved',
      ja: ['特長の項目を削除して', '特長の項目「調光」を削除して'],
      en: ['Remove the features items', 'Remove the item "調光" from the features'],
      ko: ['특징의 항목만 삭제해 주세요', '특징의 "調光" 항목을 삭제해 주세요'],
    },
    {
      reason: 'subfield_unresolved',
      ja: ['3Dの色だけ変えて', '3Dの照明の明るさを変えて'],
      en: ['Change only the 3D glow', 'Change the 3D lighting brightness'],
      ko: ['3D 색만 바꿔 주세요', '3D 조명 밝기를 바꿔 주세요'],
    },
    {
      reason: 'unresolved_exclusive',
      ja: ['少しだけ良くして', '見出しだけ短くして'],
      en: ['Just make it pop.', 'Just shorten the heading.'],
      ko: ['밝게만 해 주세요', '3D 조명 밝기만 밝게 해 주세요'],
    },
    {
      reason: 'unresolved_field',
      ja: ['お客様の声を一番上に', '「お客様の声」を一番上に移動して'],
      en: ['Testimonials first', 'Move "Testimonials" to the top'],
      ko: ['고객 후기를 맨 위로', '"고객 후기"를 맨 위로 옮겨 주세요'],
    },
    {
      reason: 'unresolved',
      en: ['The heading, only.', 'Change only the heading to "New light"'],
    },
    {
      reason: 'url_ambiguous',
      ja: ['製品のページにURLを追加して', '製品のページのボタンのリンク先を変えて'],
      en: ['Add a URL to the product page', 'Change the page URL of the product page to "r1"'],
    },
    {
      reason: 'clause_binding_unresolved',
      ja: [
        'メニューにトップへの項目を追加して。メニューに製品ページへの項目を追加して。',
        'メニューに製品ページへの項目を追加して',
      ],
      ko: [
        '메뉴에 홈페이지로 가는 항목을 추가해 주세요. 메뉴에 제품 페이지로 가는 항목을 추가해 주세요.',
        '메뉴에 제품 페이지로 가는 항목을 추가해 주세요',
      ],
    },
    {
      reason: 'device_conflict',
      ja: ['スマホで特長を一番上に移動して、スマホは変えないで', 'PCで特長を一番上に移動して'],
    },
    {
      reason: 'exclusive_broad_conflict',
      ja: ['見出しだけ変えて、それ以外も全部変えてください', 'メインビジュアルの見出しだけ変えて'],
      en: [
        'Only change the heading, and change everything else too',
        'Only change the heading of the hero',
      ],
      ko: ['제목만 바꾸고 다른 것도 전부 바꿔 주세요', '전부 바꿔 주세요'],
    },
    {
      reason: 'exclusive_conflict',
      ja: [
        '見出しだけ変えて、ボタンの文言も「見る」にして',
        'メインビジュアルの見出しを変えて、ボタンの文言を「見る」にして',
      ],
      ko: [
        '제목만 "새로운 빛"으로 바꾸고 나머지 항목도 모두 바꿔 주세요',
        '메인 비주얼의 제목만 "새로운 빛"으로 바꿔 주세요',
      ],
    },
    {
      reason: 'link_target_not_found',
      ja: [
        'メインビジュアルにフォームへのボタンを追加して',
        'メインビジュアルに製品ページへのボタンを追加して',
      ],
      en: ['Add a button linking to the contact form', 'Add a button linking to the contact page'],
    },
    {
      reason: 'op_conflict',
      ko: ['올바른 순서로 삭제해 주세요', '자주 묻는 질문 섹션을 삭제해 주세요'],
    },
    {
      reason: 'prohibition_conflict',
      scope: on(TEXT),
      ja: [
        'トップの本文の部品を削除して。部品は削除しないで。',
        '「私たちについて」の部品を削除して。',
      ],
      en: [
        'Add a FAQ section to the homepage and do not add any sections',
        'Add a FAQ section to the homepage',
      ],
    },
    {
      reason: 'protect_conflict',
      scope: on(FEAT),
      ja: ['特長は削除しないで、スマホで隠して', '特長をスマホで隠して'],
      en: ["Don't delete the features, hide them on mobile", 'Hide the features on mobile'],
    },
    {
      reason: 'protect_unrecognized',
      ja: ['ページを作り直さないで。明るくして', '見出しは変えないで。全体を明るくして'],
      en: [
        "Don't make any sections darker. Make the page calmer.",
        "Don't change the headings. Rewrite everything.",
      ],
    },
    {
      reason: 'too_many_buttons',
      ja: ['ボタンを2つ追加して', 'ボタンを1つ追加して'],
      en: ['Add two buttons', 'Add one button'],
      ko: ['버튼을 2개 추가해 주세요', '버튼을 1개 추가해 주세요'],
    },
    {
      reason: 'unresolved_restricted',
      ja: ['見出しを変えずに短くして', '見出しを変えずに、小見出しを短くして'],
      en: ["Don't make the heading bigger. Make the page calmer.", 'Shorten the heading'],
    },
    {
      reason: 'value_conflict',
      ja: [
        '製品ページの3Dの回転を半分にして。製品ページの3Dの回転の速さを2にして。',
        '製品ページの3Dの回転を半分にして。',
      ],
      en: [
        'Halve the 3D rotation on the product page and set the 3D rotation speed on the product page to 2',
        'Halve the 3D rotation on the product page',
      ],
    },
    {
      reason: 'allowed_paths_mismatch',
      scope: on(FAQ),
      allowed: ['props'],
      ja: same('この部品をスマホで隠して'),
      en: same('Hide this on mobile'),
      ko: same('이 섹션을 모바일에서 숨겨 주세요'),
    },
    {
      reason: 'allowed_paths_mismatch',
      scope: on(HERO),
      allowed: ['props.heading'],
      ja: same('小見出しを短くして'),
      en: same('Shorten the subheading'),
      ko: same('부제목을 줄여 주세요'),
    },
  ];
  const ASKED = ROWS.flatMap((row) =>
    LANGS.flatMap((l) => (row[l] ? [{ ...row, l, ask: row[l][0], again: row[l][1] }] : [])),
  );

  it.each(LANGS)('the corrected request goes on: %s', (l) => {
    const wrong = ASKED.filter((x) => x.l === l).flatMap((x) => {
      const scope = x.scope ?? null;
      const first = decide(titled(l), x.ask, scope, l, x.allowed);
      const then = decide(titled(l), x.again, x.then === undefined ? scope : x.then, l);
      return [
        ...(asked(first) && first.reason === x.reason
          ? []
          : [`${x.ask}: ${asked(first) ? first.reason : 'goes on'}, not ${x.reason}`]),
        ...(asked(then) ? [`${x.ask} -> ${x.again}: ${then.reason} ${then.question}`] : []),
      ];
    });
    expect(wrong).toEqual([]);
  });

  it.each(LANGS)('no question shows an ID, a path or the marks of another language: %s', (l) => {
    const texts = JSON.stringify(titled(l));
    const wrong = ASKED.filter((x) => x.l === l).flatMap((x) => {
      const got = decide(titled(l), x.ask, x.scope ?? null, l, x.allowed);
      if (!asked(got)) return [x.ask];
      // Words of the person and of the site stay as they are
      const own = withParticles(got.question).replace(
        /「([^「」]*)」|"([^"]*)"/g,
        (m, ja, other) => (x.ask.includes(ja ?? other) || texts.includes(ja ?? other) ? '' : m),
      );
      const shown = [
        /\b(?:pg|sec|itm|nav|obj|scn)_\w+/,
        /\b(?:props|layout|theme|navigation|pages|sections|scene)[.[]|\(props\)/,
        ...(l === 'ja' ? [/\(s\)/] : [/[\u3000-\u30ff\u4e00-\u9fff\uff01-\uff5e]/]),
        ...(l === 'ko' ? [/[가-힣]["”)]*(?:을\(를\)|은\(는\)|이\(가\))/] : []),
      ].filter((re) => re.test(own));
      return shown.map((re) => `${x.ask}: ${re} ${got.question}`);
    });
    expect(wrong).toEqual([]);
  });

  it.each(LANGS)('the target that a question names is the one in the AI panel: %s', (l) => {
    const site = messagesFor(l, { ai: true }).panels.ai.wholeSite;
    const outside = decide(
      titled(l),
      ROWS.find((r) => r.reason === 'outside_user_scope')![l]![0],
      ON_PAGE,
      l,
    );
    expect(asked(outside) && outside.question).toContain(site);
  });

  it('a name that nobody wrote is not to be left out', () => {
    const blue = 'Make the background blue';
    const selected = decide(titled('en'), blue, on(FAQ), 'en');
    expect(asked(selected) && selected.question).toMatch(/Whole site/);
    expect(asked(selected) && selected.question).not.toMatch(/leave the name/);
    const named = decide(titled('en'), 'Make the background of the FAQ blue', null, 'en');
    expect(asked(named) && named.question).toMatch(/leave the name of the section out/);
  });

  it('a Korean particle follows the word before it', async () => {
    expect(
      withParticles('제목을(를) 본문은(는) 메뉴이(가) "홈"을(를) "문의"을(를) (폼)이(가)'),
    ).toBe('제목을 본문은 메뉴가 "홈"을 "문의"를 (폼)이');
    // The last sound of a word in another script is not known
    expect(withParticles('"FAQ"을(를) 3D은(는)')).toBe('"FAQ"을(를) 3D은(는)');
    const { asks } = await run(titled('ko'), '메인 비주얼에 제목을 추가해 주세요', null, [], 'ko');
    // services/ai.ts does it for every question of an edit
    const question = withParticles(asks!.join());
    expect(question).toMatch(/제목이 이미 있습니다/);
    expect(question).not.toMatch(/\((?:를|는|가)\)/);
  });
});

describe('A clause that is not understood is asked about: never dropped, and never a permission', () => {
  /** The clause about the FAQ, by a verb that doesn't say how its texts change */
  const CLAUSES: Record<Loc, string[]> = {
    ja: [
      'よくある質問をやめて',
      'よくある質問は放っておいて',
      'よくある質問をオフにして',
      'よくある質問を非公開に変えて',
      'よくある質問を閉じて',
      'よくある質問を後回しにして',
      'よくある質問を複製して',
      'よくある質問は無視して',
      'よくある質問は保留にして',
      'よくある質問を避けて',
    ],
    en: [
      'Turn off the FAQ',
      'Set the FAQ aside',
      'Get rid of the FAQ',
      'Take the FAQ off the phone version',
      'Cut the FAQ',
      'Pause the FAQ',
      'Duplicate the FAQ',
      'Make the FAQ a slider',
      'Change the FAQ to private',
      "Don't use the FAQ",
    ],
    ko: [
      '자주 묻는 질문을 빼 주세요',
      '자주 묻는 질문은 무시해 주세요',
      '자주 묻는 질문을 치워 주세요',
      '자주 묻는 질문을 닫아 주세요',
      '자주 묻는 질문을 복사해 주세요',
      '자주 묻는 질문을 비공개로 변경해 주세요',
      '자주 묻는 질문은 쓰지 않아요',
    ],
  };
  /** Clauses that are understood */
  const NEXT: Record<Loc, string[]> = {
    ja: [
      'メインビジュアルの見出しを短くして',
      '「お客様の声」の部品を隠して',
      '特長に項目を1つ追加して',
      'メインビジュアルに写真を入れて',
    ],
    en: [
      'shorten the hero heading',
      'hide the "Testimonials" section',
      'add an item to the features',
      'put a photo in the hero',
    ],
    ko: [
      '메인 비주얼의 제목을 줄여 주세요',
      '"고객 후기" 섹션을 숨겨 주세요',
      '특징에 항목을 하나 추가해 주세요',
      '메인 비주얼에 사진을 넣어 주세요',
    ],
  };
  const NAME: Record<Loc, string> = {
    ja: 'よくある質問の部品',
    en: 'the FAQ section',
    ko: '자주 묻는 질문 섹션',
  };

  for (const l of LANGS)
    it(`${l}: next to a clause that is understood, in both orders, and alone`, () => {
      for (const c of CLAUSES[l]) {
        const joined = NEXT[l].flatMap((n) =>
          l === 'ja'
            ? [`${c}、${n}`, `${c}。${n}`, `${n}。${c}`]
            : l === 'en'
              ? [`${c} and ${n}`, `${c}. Also ${n}`, `${n}. ${c}.`]
              : [`${c}. ${n}`, `${n}. ${c}`],
        );
        for (const t of [c, ...joined])
          for (const scope of [ON_PAGE, null])
            expect(asked(decide(site(l), t, scope, l)), t).toBe(true);
      }
    });

  it('the question names the section and the clause, and the wordings that work', async () => {
    for (const [l, t, clause] of [
      ['ja', 'よくある質問をやめて、メインビジュアルの見出しを短くして', 'よくある質問をやめて'],
      ['en', 'Turn off the FAQ and shorten the hero heading', 'Turn off the FAQ'],
      [
        'ko',
        '자주 묻는 질문을 빼 주세요. 메인 비주얼의 제목을 줄여 주세요',
        '자주 묻는 질문을 빼 주세요',
      ],
    ] as const) {
      const d = decide(site(l), t, ON_PAGE, l);
      expect(d, t).toMatchObject({ reason: 'unresolved_field' });
      const question = asked(d) ? d.question : '';
      expect(question).toContain(NAME[l]);
      expect(question).toContain(clause);
    }
    // Each wording that the question names does what the question says
    for (const [l, [rewrite, hidden, deleted, kept]] of [
      ['ja', ['を書き直して', 'を隠して', 'を削除して', 'は変えないで']],
      ['en', ['Rewrite', 'Hide', 'Remove', "Don't change"]],
      ['ko', ['을 고쳐 주세요', '을 숨겨 주세요', '을 삭제해 주세요', '은 바꾸지 마세요']],
    ] as const) {
      const say = (x: string) => (l === 'en' ? `${x} ${NAME.en}` : `${NAME[l]}${x}`);
      const d = decide(
        site(l),
        say(l === 'en' ? 'Turn off' : l === 'ja' ? 'をやめて' : '을 빼 주세요'),
        null,
        l,
      );
      const question = asked(d) ? withParticles(d.question) : '';
      for (const x of [rewrite, hidden, deleted, kept]) expect(question).toContain(say(x));
      const first = `${say(rewrite)}. ${NEXT[l][0]}`;
      await accepts(site(l), say(rewrite), ON_PAGE, [update(FAQ, { heading: 'ZZZ' })], l);
      await accepts(site(l), say(hidden), ON_PAGE, hide(FAQ), l);
      await accepts(site(l), say(deleted), ON_PAGE, [removed(FAQ)], l);
      const both = [update(FAQ, { heading: 'ZZZ' }), update(HERO, { heading: 'ZZZ' })];
      await accepts(site(l), first, ON_PAGE, both, l);
      const keeps = `${NEXT[l][0]}. ${say(kept)}`;
      await accepts(site(l), keeps, ON_PAGE, [update(HERO, { heading: 'ZZZ' })], l);
      await rejects(site(l), keeps, ON_PAGE, [['the FAQ changes, too', both]], l);
    }
  });

  it('a section that is named by its heading is treated the same', () => {
    for (const [l, t] of [
      ['ja', 'お客様の声をやめて、メインビジュアルの見出しを短くして'],
      ['en', 'Get rid of the testimonials. Also put a photo in the hero'],
      ['ko', '"회사 소개" 섹션을 맨 끝으로 보내 주세요, 메인 비주얼에 사진을 넣어 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });

  it('no part of a request is lost without a word', () => {
    for (const [l, t] of [
      ['ja', 'メインビジュアルは放っておいて、よくある質問を隠して'],
      ['ja', '特長はスマホでは出さないで、「お客様の声」を非表示にして'],
      ['en', 'Include one more question in the FAQ and put a photo in the hero'],
      ['en', 'Take the features off the phone version and put a photo in the hero'],
      ['en', "We don't need the FAQ anymore. Shorten the hero heading."],
      [
        'ko',
        '특징 섹션은 모바일에서 안 보이게 해 주세요. 그리고 "회사 소개" 섹션을 맨 끝으로 보내 주세요',
      ],
      ['ko', '자주 묻는 질문을 더 읽기 쉽게 하고 메인 비주얼에 버튼을 추가해 주세요'],
    ] as const)
      for (const scope of [ON_PAGE, null])
        expect(asked(decide(site(l), t, scope, l)), t).toBe(true);
  });

  it('the same for a text: next to another clause it is not lost, and not opened', async () => {
    for (const [l, t] of [
      ['ja', '見出しは飛ばして、説明文を短くして'],
      ['ja', 'ボタンは放っておいて、見出しを短くして'],
      ['ja', 'ボタンをやめて、見出しを短くして'],
      ['ja', 'ボタンをやめて'],
      ['ko', '버튼을 빼 주세요'],
      ['en', 'Ignore the heading and shorten the subheading'],
      ['en', 'Get rid of the button and shorten the heading'],
      ['ko', '제목은 건너뛰고 부제목을 줄여 주세요'],
    ] as const) {
      const d = decide(site(l), t, on(HERO), l);
      expect(d, t).toMatchObject({ reason: 'unresolved_field' });
      expect(asked(d) && d.question, t).toContain(
        l === 'en' ? t.split(' and ')[0] : t.split(/[、 ]/)[0],
      );
    }
    // The wordings of the question
    for (const [l, t] of [
      ['ja', 'ボタンを削除して'],
      ['ja', 'ボタンの文言を書き直して'],
      ['ja', 'ボタンを目立たせて'],
      ['ja', 'ボタンを見直して'],
      ['ko', '버튼을 눈에 띄게 해 주세요'],
      ['en', 'Remove the button'],
      ['en', 'Rewrite the button text'],
      ['ko', '버튼을 삭제해 주세요'],
      ['ko', '버튼 문구를 고쳐 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, on(HERO), l)), t).toBe(false);
    // Alone, or with a verb that is known, it is about the text
    for (const [l, t] of [
      ['ja', '見出しをひねって'],
      ['ja', '見出しは印象的にして'],
      ['ko', '제목을 새로 지어 주세요'],
      ['en', 'Nobody reads the heading. Change it to something shorter.'],
      ['en', 'Shorten everything and make the headings punchy'],
    ] as const)
      await accepts(site(l), t, on(HERO), [update(HERO, { heading: 'ZZZ' })], l);
  });

  it('Korean: "…고" with a known verb is a clause like the one behind it', async () => {
    const photo = update(HERO, { media: IMAGE });
    const first: [string, unknown[]][] = [
      ['특징 섹션의 문장을 정리하고', [update(FEAT, { heading: 'ZZZ' })]],
      ['특징을 다듬고', [update(FEAT, { heading: 'ZZZ' })]],
      ['자주 묻는 질문의 제목을 줄이고', [update(FAQ, { heading: 'ZZZ' })]],
      ['자주 묻는 질문을 맨 위로 옮기고', [moved(FAQ, 0)]],
    ];
    for (const [c, ops] of first)
      for (const t of [
        `${c} 메인 비주얼에 사진을 넣어 주세요`,
        `${c}, 메인 비주얼에 사진을 넣어 주세요`,
      ]) {
        await accepts(site('ko'), t, ON_PAGE, [...ops, photo], 'ko');
        await rejects(
          site('ko'),
          t,
          ON_PAGE,
          [['another section changes, too', [...ops, photo, update(CTA, { heading: 'ZZZ' })]]],
          'ko',
        );
      }
  });

  it('controls: a verb that says how the texts change goes on, also when a section only stays', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問を親しみやすくして'],
      ['ja', 'よくある質問をもっと丁寧にして'],
      ['ja', 'よくある質問を整理して'],
      ['ja', 'よくある質問に土曜配送のことを書いて'],
      ['en', 'Make the FAQ friendlier'],
      ['en', 'Mention free delivery in the FAQ'],
      ['en', 'The FAQ should be shorter'],
      ['en', 'Give the FAQ a calmer look'],
      ['en', 'Turn the FAQ into something friendlier'],
      ['en', 'Write better answers in the FAQ'],
      ['en', 'Cut the FAQ by half'],
      ['ko', '자주 묻는 질문을 더 친근하게 해 주세요'],
      ['ko', '자주 묻는 질문을 다듬어 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [update(FAQ, { heading: 'ZZZ' })], l);
      await rejects(site(l), t, ON_PAGE, [['the FAQ goes', [removed(FAQ)]]], l);
    }
    for (const [l, t] of [
      ['ja', 'よくある質問が長いので、見出しを短くして'],
      ['en', 'The FAQ is too long, so shorten the heading'],
      ['en', 'Shorten the hero heading, not the FAQ'],
      ['en', 'Do nothing to the FAQ and shorten the hero heading'],
      ['ko', 'FAQ가 길어서 제목을 짧게 해 주세요'],
    ] as const)
      expect(asked(decide(editFixtureDoc(), t, ON_PAGE, l)), t).toBe(false);
  });

  it('"make it invisible" hides, and removes nothing', async () => {
    for (const t of ['よくある質問を見えなくして', '「お客様の声」の部品を見えなくして']) {
      const id = t.startsWith('「') ? VOICE : FAQ;
      await accepts(site('ja'), t, ON_PAGE, hide(id), 'ja');
      await rejects(site('ja'), t, ON_PAGE, [['it is removed', [removed(id)]]], 'ja');
    }
    await accepts(site('ja'), 'よくある質問をなくして', ON_PAGE, [removed(FAQ)], 'ja');
  });
});

describe('An exception is a list of parts: all of them stay, or the request is asked back', () => {
  /** What may change after "everything except the headings and the buttons" and "… except the hero and the FAQ" */
  const button = { primaryCta: cta('ZZZ') };
  const FIELDS: Record<Loc, string[]> = {
    ja: [
      '見出しとボタンを除いて全体を書き直して',
      '見出し、ボタンを除いて全体を書き直して',
      '見出しとボタン以外を書き直して',
      '全体を書き直して。見出しとボタンは除いて',
      '全体を書き直して。ただし見出しとボタンは除きます',
      '全体を書き直して。見出しとボタン以外で',
    ],
    en: [
      'Rewrite everything except the headings and the buttons',
      'Rewrite everything besides the headings and the buttons',
      'Rewrite everything aside from the headings and the buttons',
      'Rewrite everything save for the headings and the buttons',
      'Rewrite everything excluding the headings and the buttons',
      'Rewrite everything outside of the headings and the buttons',
      'Rewrite everything except for the headings, and the buttons',
      'Except for the headings and the buttons, rewrite everything',
    ],
    ko: [
      '제목과 버튼을 제외하고 전체를 다시 써 주세요',
      '제목, 버튼을 제외하고 전체를 다시 써 주세요',
      '제목과 버튼 빼고 전체를 다시 써 주세요',
    ],
  };
  const SECTIONS: Record<Loc, string[]> = {
    ja: [
      'メインビジュアルとよくある質問以外を書き直して',
      'メインビジュアル、よくある質問を除いて全体を書き直して',
      '全体を短く、メインビジュアルとよくある質問は除いて',
    ],
    en: [
      'Rewrite everything except the hero and the FAQ',
      'Rewrite everything excluding the hero and the FAQ',
      'Rewrite everything except the hero, the call to action and the FAQ',
    ],
    ko: ['메인 비주얼과 자주 묻는 질문을 제외하고 전체를 다시 써 주세요'],
  };
  for (const l of LANGS) {
    it(`${l}: every field of the list stays, and the rest changes`, async () => {
      for (const t of FIELDS[l]) {
        await accepts(site(l), t, ON_PAGE, [update(TEXT, { body: 'ZZZ' })], l);
        await rejects(
          site(l),
          t,
          ON_PAGE,
          [
            ['a heading changes', [update(TEXT, { heading: 'ZZZ' })]],
            ['a button changes', [update(HERO, button)]],
          ],
          l,
        );
      }
    });
    it(`${l}: every section of the list stays, and the rest changes`, async () => {
      for (const t of SECTIONS[l]) {
        await accepts(site(l), t, ON_PAGE, [update(TEXT, { body: 'ZZZ' })], l);
        await rejects(
          site(l),
          t,
          ON_PAGE,
          [
            ['the hero changes', [update(HERO, { subheading: 'ZZZ' })]],
            ['the FAQ changes', [update(FAQ, { heading: 'ZZZ' })]],
            ['the FAQ is removed', [removed(FAQ)]],
          ],
          l,
        );
      }
    });
  }

  it('a page of the list stays, wherever it stands', async () => {
    for (const [l, t] of [
      ['ja', '製品ページとお問い合わせページを除いて全体を書き直して'],
      ['ja', '全体を書き直して。お問い合わせページ以外で'],
      ['en', 'Except for the contact page, rewrite everything'],
      ['en', 'Rewrite everything minus the contact page'],
      ['ko', '문의 페이지를 제외하고 전체를 다시 써 주세요'],
    ] as const) {
      const form = site(l).pages.find((p) => p.id === CONT)!.sections[0]!.id;
      await accepts(site(l), t, 'site', [update(TEXT, { body: 'ZZZ' })], l);
      await rejects(
        site(l),
        t,
        'site',
        [['the page changes', [{ ...update(form, { heading: 'ZZZ' }), pageId: CONT }]]],
        l,
      );
    }
  });

  /** A part that names nothing of the site */
  const UNREAD: Record<Loc, string[]> = {
    ja: [
      '営業時間',
      '最初の部品',
      '最後のセクション',
      '見出しと営業時間',
      '営業時間、見出し',
      'フッター',
    ],
    en: [
      'the opening hours',
      'the first section',
      'the last section',
      'the headings and the opening hours',
      'the opening hours and the headings',
      'the hero, the footer and the FAQ',
    ],
    ko: ['영업시간', '제목과 영업시간', '영업시간, 제목', '마지막 섹션'],
  };
  const AROUND: Record<Loc, ((x: string) => string)[]> = {
    ja: [
      (x) => `${x}を除いて全体を書き直して`,
      (x) => `${x}以外の全体を書き直して`,
      (x) => `全体を書き直して。${x}は除外して`,
      (x) => `全体を書き直して。${x}以外で`,
      (x) => `すべての文章を短くして、${x}を除いて`,
    ],
    en: [
      ...['except', 'besides', 'aside from', 'save for', 'excluding', 'minus', 'other than'].map(
        (w) => (x: string) => `Rewrite everything ${w} ${x}`,
      ),
      (x) => `Except for ${x}, rewrite everything`,
      (x) => `Shorten all the texts except ${x}`,
    ],
    ko: [
      (x) => `${x}을 제외하고 전체를 다시 써 주세요`,
      (x) => `전체를 다시 써 주세요. ${x}은 제외해 주세요`,
      (x) => `${x} 빼고 전체를 다시 써 주세요`,
      (x) => `전체를 다시 써 주세요. ${x}은 빼 주세요`,
    ],
  };
  for (const l of LANGS)
    it(`${l}: a part that is not read is asked about, whatever word introduces the list`, () => {
      for (const part of UNREAD[l])
        for (const say of AROUND[l])
          for (const scope of [ON_PAGE, null])
            expect(asked(decide(site(l), say(part), scope, l)), say(part)).toBe(true);
    });

  it('a change of the colors can leave no section out', () => {
    for (const [l, t] of [
      ['ja', '色を青に変えて。よくある質問は除いて'],
      ['en', 'Change the colors to blue except the FAQ'],
      ['ko', '색을 파란색으로 바꿔 주세요. 자주 묻는 질문은 제외하고요'],
    ] as const)
      expect(decide(site(l), t, null, l), t).toMatchObject({ reason: 'outside_named_section' });
  });

  it('the question names the list', () => {
    for (const [l, t, list] of [
      ['ja', '見出しと営業時間以外を書き直して', '「見出しと営業時間」'],
      ['en', 'Rewrite everything except the opening hours', '"the opening hours"'],
      ['ko', '제목과 영업시간을 제외하고 전체를 다시 써 주세요', '"제목과 영업시간"'],
    ] as const) {
      const d = decide(site(l), t, ON_PAGE, l);
      expect(d, t).toMatchObject({ reason: 'protect_unrecognized' });
      expect(asked(d) && d.question, t).toContain(list);
    }
  });

  it('an order to skip something is asked about next to a change of everything', () => {
    for (const [l, t] of [
      ['en', 'Rewrite everything. Skip the opening hours.'],
      ['ja', '全体を書き直して。営業時間は飛ばして'],
      ['ko', '전체를 다시 써 주세요. 영업시간은 넘어가 주세요'],
      ['en', 'Shorten all the texts. Skip the opening hours.'],
      ['ja', 'すべての文章を短くして。営業時間は飛ばして'],
      ['ko', '모든 글을 짧게 해 주세요. 영업시간은 빼 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(true);
  });

  /** Only one part may change, and a second clause changes the texts of everything: the two contradict each other */
  const ONLY_ONE: Record<Loc, { part: string[]; limit: string[]; all: string[]; join: string }> = {
    ja: {
      part: ['見出し', 'ボタンの文言', 'ボタンの色', 'メインビジュアルの見出し', '見出しとボタン'],
      limit: ['以外はそのままで', '以外は今のままで', '以外は変えないで', '以外は触らずに'],
      all: ['全体の文章を丁寧に直して', '全体の文章を短い言葉に直して', '全部の文章を短くして'],
      join: '、',
    },
    en: {
      part: ['the heading', 'the button label', 'the button color', 'the hero heading'],
      limit: [
        'Leave everything alone except',
        'Keep everything unchanged except',
        'Change nothing but',
      ],
      all: ['rewrite all the texts politely', 'make all the texts shorter', 'rewrite everything'],
      join: ', and ',
    },
    ko: {
      part: ['제목', '버튼 문구', '버튼 색', '메인 비주얼의 제목'],
      limit: [
        ' 이외에는 그대로 두고',
        ' 말고는 그대로 두고',
        ' 말고는 바꾸지 말고',
        ' 외에는 건드리지 말고',
      ],
      all: ['전체 문장을 정중하게 바꿔 주세요', '모든 글을 짧게 해 주세요'],
      join: ' ',
    },
  };
  for (const l of LANGS)
    it(`${l}: a part that alone may change is not forgotten next to a change of everything`, () => {
      const { part, limit, all, join } = ONLY_ONE[l];
      const lost: string[] = [];
      for (const x of part)
        for (const y of limit)
          for (const z of all) {
            const only = l === 'en' ? `${y} ${x}` : `${x}${y}`;
            const joined = l === 'ja' ? [`${only}${z}`] : [];
            for (const t of [...joined, `${only}${join}${z}`, `${only}. ${z}`, `${z}. ${only}`])
              if (!asked(decide(site(l), t, ON_PAGE, l))) lost.push(t);
          }
      expect(lost).toEqual([]);
    });

  it('controls: a limit goes on when nothing speaks against it', async () => {
    for (const [l, t] of [
      ['ja', '見出しだけ、ページ全体で短くして'],
      ['ja', '見出しだけを、すべてのページで短くして'],
      ['ja', '見出し以外は変えないで。見出しは全部短くして'],
      ['en', 'Shorten only the headings on all pages'],
      ['en', 'Change nothing but the headings. Make all of them shorter'],
      ['en', 'Rewrite only the hero heading. Everything else stays'],
      ['ko', '제목만 모든 페이지에서 짧게 해 주세요'],
      ['ko', '제목 말고는 바꾸지 마세요'],
      ['ko', '제목 말고는 바꾸지 마세요. 제목을 모두 짧게 해 주세요'],
      ['ko', '메인 비주얼의 제목 말고는 아무것도 바꾸지 마세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [update(HERO, { heading: 'ZZZ' })], l);
      await rejects(site(l), t, ON_PAGE, [['more', [update(HERO, { subheading: 'ZZZ' })]]], l);
    }
  });

  it('controls: an exception from a ban, and what the texts are to be like', async () => {
    for (const [l, t] of [
      ['ja', '今言ったところ以外は変えないで、見出しを短くして'],
      ['ja', '見出しを短くして。それ以外は変えないで'],
      ['en', "Don't change anything except what I said. Shorten the hero heading."],
      ['en', "Don't change anything except the hero heading"],
      ['en', "Don't change anything except the heading"],
    ] as const) {
      await accepts(site(l), t, on(HERO), [update(HERO, { heading: 'ZZZ' })], l);
      await rejects(site(l), t, on(HERO), [['more', [update(HERO, { subheading: 'ZZZ' })]]], l);
    }
    for (const [l, t] of [
      ['ja', '全体を書き直して。難しい言葉は避けて'],
      ['ja', '全体を書き直して。語尾は統一して'],
      ['ja', '全体を書き直して。あとは任せます'],
      ['en', 'Rewrite everything. Mention the opening hours.'],
      ['en', 'Rewrite everything. Use our slogan.'],
      ['ko', '전체를 다시 써 주세요. 어려운 말은 줄여 주세요'],
    ] as const)
      await accepts(site(l), t, ON_PAGE, [update(TEXT, { body: 'ZZZ' })], l);
  });
});

describe('A ban that no check comes out of is asked about next to a change of everything', () => {
  const ALL: Record<Loc, string> = {
    ja: 'ページ全体を書き直して',
    en: 'Rewrite the whole page',
    ko: '페이지 전체를 다시 써 주세요',
  };
  const BANS: Record<Loc, string[]> = {
    ja: [
      '。何も消さないで',
      '。何も隠さないで',
      '。部品の数は変えないで',
      '。部品の入れ替えはなしで',
      '。入れ替えはなしで',
      '。削除禁止',
      '。営業時間は変えないで',
    ],
    en: [
      '. Do not delete anything.',
      '. Do not add anything.',
      ". Don't rearrange anything.",
      ' without deleting anything',
      '. Nothing should disappear.',
      '. No section may go missing.',
      '. No deletions.',
      '. The opening hours stay.',
    ],
    ko: [
      '. 섹션 수는 그대로 두세요',
      '. 아무것도 지우지 마세요',
      '. 섹션 이동은 없이',
      '. 영업시간은 그대로 두세요',
      // An address on the street, or a URL
      '. 주소는 바꾸지 마세요',
      '. 주소는 제외해 주세요',
    ],
  };
  for (const l of LANGS)
    it(`${l}: asked, and the wording that the question names works`, async () => {
      for (const ban of BANS[l])
        for (const scope of [ON_PAGE, null])
          expect(asked(decide(site(l), ALL[l] + ban, scope, l)), ALL[l] + ban).toBe(true);
      const d = decide(site(l), ALL[l] + BANS[l][0], ON_PAGE, l);
      const works = {
        ja: '部品は削除しないで',
        en: "Don't remove any sections",
        ko: '섹션은 삭제하지 마세요',
      }[l];
      expect(asked(d) && d.question).toContain(works);
      const t = `${ALL[l]}. ${works}`;
      await accepts(site(l), t, ON_PAGE, [update(TEXT, { body: 'ZZZ' })], l);
      await rejects(site(l), t, ON_PAGE, [['a section is removed', [removed(FAQ)]]], l);
    });

  it('controls: a ban next to one part, and what no check can tell, go on', async () => {
    for (const [l, t] of [
      ['ja', '見出しを短くして。何も消さないで'],
      ['en', 'Shorten the heading. Do not delete anything.'],
      ['ko', '제목을 줄여 주세요. 섹션 수는 그대로 두세요'],
      ['ja', 'ページ全体を書き直して。事実は変えないで'],
      ['en', 'Rewrite the whole page. Keep the meaning.'],
      ['en', 'Rewrite the whole page. Don\'t use the word "cheap".'],
      ['ko', '페이지 전체를 다시 써 주세요. 사실은 바꾸지 마세요'],
    ] as const)
      expect(asked(decide(site(l), t, ON_PAGE, l)), t).toBe(false);
  });
});

describe('A quote is the new text only where a new wording stands', () => {
  /** The quote says what the text is about, how it sounds, or what a part of it is */
  const DESCRIBES: Record<Loc, string[]> = {
    ja: [
      '本文を「創業50年」を軸に書き直して',
      '「創業50年」が分かる本文にして',
      '本文を「創業50年」が分かるようにして',
      '「創業50年」を強調した本文にして',
      '本文を「創業50年」に沿って書き直して',
      '本文を「創業50年」らしくして',
      '本文を「創業50年」のように書いて',
      '本文を「高級感」のある文章にして',
      '本文の書き出しを「創業50年」にして',
      '本文の結びを「お気軽にどうぞ」にして',
      '本文の締めくくりを「お気軽にどうぞ」に変えて',
      '本文のトーンを「親しみやすい」にして',
      '本文の雰囲気を「高級感」にして',
    ],
    en: [
      'Make the body about "Since 1970"',
      'Rewrite the body with "Since 1970" in mind',
      'Rewrite the body around "Since 1970"',
      'Make the body similar to "Since 1970"',
      'Rewrite the body with "Since 1970" as the main idea',
      'Change the ending of the body to "Call us today"',
      'Change the tone of the body to "friendly"',
      'Change the mood in the body to "calm"',
    ],
    ko: [
      '본문을 "50년 전통"을 주제로 다시 써 주세요',
      '본문을 "50년 전통"이 느껴지게 해 주세요',
      '본문을 "50년 전통"처럼 써 주세요',
      '본문을 "50년 전통"과 같은 느낌으로 써 주세요',
      '본문의 마무리를 "50년 전통"으로 해 주세요',
      '본문의 분위기를 "친근함"으로 바꿔 주세요',
    ],
  };
  /** The quote is the text */
  const IS_TEXT: Record<Loc, string[]> = {
    ja: [
      '本文を「新しい本文です」にして',
      '本文を「新しい本文です」と書き換えて',
      '本文は「新しい本文です」で',
      '本文の文言を「新しい本文です」にして',
      '「新しい本文です」を本文にして',
      '本文：「新しい本文です」',
    ],
    en: [
      'Change the body to "A new body"',
      'Make the body say "A new body"',
      'Change the text of the body to "A new body"',
      'Rewrite the body as "A new body"',
      'Use "A new body" as the body',
      'The body should read "A new body"',
      'Swap the body for "A new body"',
      'Body: "A new body"',
    ],
    ko: [
      '본문을 "새 본문입니다"로 바꿔 주세요',
      '본문을 "새 본문입니다"라고 해 주세요',
      '본문의 문구를 "새 본문입니다"로 바꿔 주세요',
      '본문은 "새 본문입니다"로',
    ],
  };
  const NEW: Record<Loc, string> = {
    ja: '新しい本文です',
    en: 'A new body',
    ko: '새 본문입니다',
  };
  const BODY: Record<Loc, [RegExp, string]> = {
    ja: [/本文/, '見出し'],
    en: [/body/i, 'heading'],
    ko: [/본문/, '제목'],
  };
  for (const l of LANGS) {
    it(`${l}: a description is asked about, for the body and for the heading`, () => {
      for (const t of DESCRIBES[l])
        for (const said of [t, t.replace(...BODY[l])])
          expect(decide(site(l), said, on(TEXT), l), said).toMatchObject({
            reason: 'wording_unclear',
          });
    });
    it(`${l}: a new wording is the whole text, and nothing else`, async () => {
      for (const t of IS_TEXT[l]) {
        await accepts(site(l), t, on(TEXT), [update(TEXT, { body: NEW[l] })], l);
        await rejects(
          site(l),
          t,
          on(TEXT),
          [['the words are only a part', [update(TEXT, { body: `A ${NEW[l]} B` })]]],
          l,
        );
      }
    });
    it(`${l}: both wordings that the question names work`, async () => {
      const d = decide(site(l), DESCRIBES[l][0]!, on(TEXT), l);
      const question = asked(d) ? withParticles(d.question) : '';
      const said = { ja: '創業50年', en: 'Since 1970', ko: '50년 전통' }[l];
      const [exact, free] = {
        ja: [`本文を「${said}」に変えて`, `${said}が伝わるように本文を書き直して`],
        en: [`Change the body to "${said}"`, `Rewrite the body so that it is about ${said}`],
        ko: [`본문을 "${said}"으로 바꿔 주세요`, `${said}이 느껴지게 본문을 다시 써 주세요`],
      }[l] as [string, string];
      for (const x of [exact, free]) expect(question).toContain(x);
      const worked = [update(TEXT, { body: `A ${said} B` })];
      await accepts(site(l), exact, on(TEXT), [update(TEXT, { body: said })], l);
      await rejects(site(l), exact, on(TEXT), [['worked in', worked]], l);
      await accepts(site(l), free, on(TEXT), worked, l);
    });
  }
});

describe('What the review of round 15 found next to an addition', () => {
  it('a new section and its place: the question names one sentence, and it works', async () => {
    const TEXTS: Record<Loc, { said: string[]; first: string; last: [string, string] }> = {
      ja: {
        said: [
          'ギャラリーの部品を追加して、一番上に置いて',
          'ギャラリーの部品を追加して、ギャラリーの部品を一番上に置いて',
        ],
        first: 'ギャラリーの部品を一番上に追加して',
        last: ['CTAの部品を追加して、一番下に置いて', 'CTA の部品を一番下に追加して'],
      },
      en: {
        said: [
          'Add a gallery section and put it at the top',
          'Add a gallery section and put the gallery section at the top',
          'Add a gallery section and move it to the top',
        ],
        first: 'Add a gallery section at the top',
        last: [
          'Add a gallery section and put it at the bottom',
          'Add a gallery section at the bottom',
        ],
      },
      ko: {
        said: [
          '갤러리 섹션을 추가하고 갤러리 섹션을 맨 위로 옮겨 주세요',
          '갤러리 섹션을 추가해 주세요. 갤러리 섹션을 맨 위로 옮겨 주세요',
        ],
        first: '갤러리 섹션을 맨 위에 추가해 주세요',
        last: [
          '갤러리 섹션을 추가하고 갤러리 섹션을 맨 아래로 옮겨 주세요',
          '갤러리 섹션을 맨 아래에 추가해 주세요',
        ],
      },
    };
    for (const l of LANGS) {
      const { said, first, last } = TEXTS[l];
      for (const [t, works] of [...said.map((x) => [x, first]), last] as [string, string][]) {
        const d = decide(site(l), t, ON_PAGE, l);
        expect(asked(d) && withParticles(d.question), t).toContain(works);
        expect(asked(decide(site(l), works, ON_PAGE, l)), works).toBe(false);
      }
    }
  });

  it('a place in a sentence of its own is not lost', () => {
    for (const [l, t] of [
      ['en', 'Add a FAQ section. Place it at the top.'],
      ['en', 'Add an item to the FAQ and keep it at the top'],
      ['ja', 'ギャラリーの部品を追加して。場所は一番上で'],
      ['ja', 'フォームの一番上に入力欄を追加して'],
      ['ko', '양식 맨 위에 입력란을 추가해 주세요'],
    ] as const)
      expect(asked(decide(site(l), t, null, l)), t).toBe(true);
    for (const [l, t] of [
      ['en', 'Add a FAQ section. Keep the hero at the top.'],
      ['en', 'First, add an item to the FAQ'],
      ['ja', 'ギャラリーの部品を追加して。メインビジュアルは一番上のままで'],
    ] as const)
      expect(asked(decide(site(l), t, null, l)), t).toBe(false);
  });

  it('an item at another place than the end: the question names the wording that works', async () => {
    const TEXTS: Record<Loc, [said: string[], works: string]> = {
      ja: [
        ['よくある質問の一番上に項目を追加して', 'よくある質問の先頭に項目を追加して'],
        'よくある質問の部品に項目を追加して、一番上に置いて',
      ],
      en: [
        ['Add an item to the top of the FAQ', 'Add an item to the FAQ in second place'],
        'Add an item to the FAQ section and put it at the top',
      ],
      ko: [
        [
          '자주 묻는 질문 맨 위에 항목을 추가해 주세요',
          '자주 묻는 질문에 항목을 추가하고 맨 위에 놓아 주세요',
        ],
        '자주 묻는 질문 섹션에 항목을 추가해 주세요. 맨 위에 놓아 주세요',
      ],
    };
    for (const l of LANGS) {
      const [said, works] = TEXTS[l];
      for (const t of said) {
        const d = decide(site(l), t, ON_PAGE, l);
        expect(d, t).toMatchObject({ reason: 'place_unsupported' });
        expect(asked(d) && withParticles(d.question), t).toContain(works);
      }
      await accepts(site(l), works, ON_PAGE, [withItem(site(l), 0)], l);
      await rejects(site(l), works, ON_PAGE, [['at the end', [withItem(site(l))]]], l);
    }
    // A place that the list doesn't have gets another answer
    const far = decide(site('en'), 'Add an item and put it in 99th place', on(FAQ), 'en');
    expect(asked(far) && far.question).toContain('no such place');
  });

  it('the link of a new button is never given to the button that is there', async () => {
    const to = (pageId: string) => ({ label: 'ZZZ', action: { type: 'page', pageId } });
    for (const t of [
      'Add a button to the hero and make it link to the contact page',
      'Add a button called "ZZZ" to the hero and make it link to the contact page',
      'Add a button to the hero and have it go to the contact page',
    ]) {
      await accepts(site('en'), t, ON_PAGE, [update(HERO, { secondaryCta: to(CONT) })], 'en');
      await rejects(
        site('en'),
        t,
        ON_PAGE,
        [['the old button leads there, too', [update(HERO, { primaryCta: to(CONT) })]]],
        'en',
      );
    }
    for (const [l, t] of [
      ['en', 'Add a button to the hero and change the link to the product page'],
      ['ko', '메인 비주얼에 버튼을 추가하고 링크를 제품 페이지로 바꿔 주세요'],
    ] as const)
      expect(decide(site(l), t, ON_PAGE, l), t).toMatchObject({
        reason: 'button_parts_unresolved',
      });
  });
});

describe('A thing in a section is not the section', () => {
  /** What is removed, hidden or moved is a part of the FAQ or of the features. The second value: with the section selected */
  const PARTS: Record<Loc, [onPage: string[], selected: string[]]> = {
    ja: [
      [
        'よくある質問の最後の質問を消して',
        'よくある質問の2番目の質問を削除して',
        'よくある質問から質問を1つ削除して',
        'よくある質問の誤字を消して',
        'よくある質問から電話番号を消して',
        'よくある質問の最後の質問を隠して',
        'よくある質問の最後の質問を一番上に移動して',
        '特長の3つ目を消して',
        '最後の特長を消して',
        '特長を1つ消して',
        'よくある質問では最後の質問を消して',
        'よくある質問は最後の質問を消して',
      ],
      ['質問を1つ消して', '最後の質問を消して', '2番目を消して'],
    ],
    en: [
      [
        'Remove the last question in the FAQ',
        'Remove the second question from the FAQ',
        'Delete a question from the FAQ',
        'Remove the last FAQ question',
        'Remove the last entry of the FAQ',
        'Delete the second sentence of the features',
        'Remove the word "cheap" from the FAQ',
        'Remove everything in the FAQ',
        'Hide the last question in the FAQ',
        'Move the last question in the FAQ to the top',
        'From the FAQ remove the last question',
        'The last question in the FAQ should be removed',
        "Remove the FAQ's last question",
        'Delete FAQ number 2',
        'Remove some features',
      ],
      ['Remove the last question', 'Remove one question', 'Remove the last one'],
    ],
    ko: [
      [
        '자주 묻는 질문의 마지막 질문을 지워 주세요',
        '자주 묻는 질문에서 두 번째 질문을 삭제해 주세요',
        '자주 묻는 질문에서 질문 하나를 삭제해 주세요',
        '자주 묻는 질문의 오타를 지워 주세요',
        '자주 묻는 질문 마지막 질문을 지워 주세요',
        '마지막 특징을 지워 주세요',
        '특징을 하나 지워 주세요',
        '자주 묻는 질문은 마지막 질문을 지워 주세요',
      ],
      ['마지막 질문을 지워 주세요', '질문 하나를 지워 주세요'],
    ],
  };
  for (const l of LANGS)
    it(`${l}: the request is asked back, and the item can be named the way the question says`, async () => {
      const [onPage, selected] = PARTS[l];
      for (const [texts, scope] of [
        [onPage, ON_PAGE],
        [onPage, null],
        [selected, on(FAQ)],
      ] as const)
        for (const t of texts)
          expect(decide(site(l), t, scope, l), `${scope} ${t}`).toMatchObject({
            reason: 'member_unresolved',
          });
      const d = decide(site(l), onPage[0]!, ON_PAGE, l);
      const question = asked(d) ? withParticles(d.question) : '';
      const [item, whole] = {
        ja: ['よくある質問の部品の項目「Q1」を削除して', 'よくある質問の部品を削除して'],
        en: ['Remove the item "Q1" from the FAQ section', 'Remove the FAQ section'],
        ko: [
          '자주 묻는 질문 섹션의 "Q1" 항목을 삭제해 주세요',
          '자주 묻는 질문 섹션을 삭제해 주세요',
        ],
      }[l] as [string, string];
      for (const x of [item, whole]) expect(question).toContain(x);
      const rest = (props(site(l), FAQ).items as unknown[]).slice(1);
      await accepts(site(l), item, ON_PAGE, [update(FAQ, { items: rest })], l);
      await rejects(site(l), item, ON_PAGE, [['the whole FAQ goes', [removed(FAQ)]]], l);
      await accepts(site(l), whole, ON_PAGE, [removed(FAQ)], l);
    });

  it('the question names the operation that was asked for', () => {
    for (const [l, t, works] of [
      [
        'ja',
        'よくある質問の最後の質問を一番上に移動して',
        'よくある質問の部品の項目「Q1」を一番上に移動して',
      ],
      [
        'en',
        'Move the last question in the FAQ to the top',
        'Move the item "Q1" in the FAQ section to the top',
      ],
      ['en', 'Hide the last question in the FAQ', 'Hide the FAQ section'],
      ['ko', '자주 묻는 질문의 마지막 질문을 숨겨 주세요', '자주 묻는 질문 섹션을 숨겨 주세요'],
    ] as const) {
      const d = decide(site(l), t, ON_PAGE, l);
      const question = asked(d) ? withParticles(d.question) : '';
      expect(question, t).toContain(works);
      expect(question, t).not.toMatch(/削除|Remove|삭제/);
      expect(asked(decide(site(l), works, ON_PAGE, l)), works).toBe(false);
    }
  });

  it('controls: the section itself, also with other words around it', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問をページから消して'],
      ['ja', 'よくある質問を丸ごと消して'],
      ['ja', 'よくある質問の部品を全部消して'],
      ['ja', '最後のよくある質問の部品を消して'],
      ['en', 'Remove the whole FAQ'],
      ['en', 'Remove the FAQ from the page'],
      ['en', 'Remove the outdated FAQ for now'],
      ['en', 'The FAQ should be removed'],
      ['ko', '자주 묻는 질문은 이제 지워 주세요'],
      ['ko', '자주 묻는 질문을 페이지에서 지워 주세요'],
      ['ko', '자주 묻는 질문 섹션을 모두 지워 주세요'],
      ['ko', '자주 묻는 질문 섹션 전체를 지워 주세요'],
    ] as const)
      await accepts(site(l), t, ON_PAGE, [removed(FAQ)], l);
  });

  it('controls: the selected section can be "this one"', async () => {
    for (const [l, t] of [
      ['en', 'Remove this one'],
      ['en', 'Delete this section'],
      ['ja', 'これを消して'],
      ['ko', '이 섹션을 지워 주세요'],
    ] as const)
      await accepts(site(l), t, on(FAQ), [removed(FAQ)], l);
  });

  it('"all of the FAQ" is not all of the page', async () => {
    for (const [l, t] of [
      ['ja', 'よくある質問を全部書き直して'],
      ['ja', 'よくある質問の全体を短くして'],
      ['ja', 'よくある質問全体を書き直して'],
      ['en', 'Rewrite everything in the FAQ'],
      ['ko', '자주 묻는 질문을 전부 다시 써 주세요'],
      ['ko', '자주 묻는 질문 섹션 전체를 다시 써 주세요'],
    ] as const) {
      await accepts(site(l), t, ON_PAGE, [update(FAQ, { heading: 'ZZZ' })], l);
      await rejects(
        site(l),
        t,
        ON_PAGE,
        [['another section changes', [update(HERO, { heading: 'ZZZ' })]]],
        l,
      );
    }
  });
});
