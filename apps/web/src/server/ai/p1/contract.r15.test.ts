import { Section, type SiteDocument } from '@mirai/site-schema';
import { describe, expect, it } from 'vitest';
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

type Decision = { reason: string; question: string } | { contract: EditContract };
/** What runEditP1 decides before the inference that edits, in the same order. Without a selection the search returns the page */
function decide(doc: Doc, t: string, scope: Scope, l: Loc): Decision {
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
  const input = { userScope, allowedPaths: null, focus: page.focus ?? located, doc };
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
            ['the section is gone', [{ op: 'remove_section', pageId: HOME, sectionId: TEXT }]],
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
