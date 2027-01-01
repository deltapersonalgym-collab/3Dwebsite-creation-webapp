/**
 * The first answer of the AI to "make me a website": what the site looks like and what is on it, without its copy.
 *
 * The model chooses from lists (looks, things, sections); everything visual is then made by rules
 * (templates/looks.ts). A choice that is missing or unknown falls back to a sound one, so a small slip of the
 * model does not cost another round trip.
 */
import type { SceneMaterial, SiteLang } from '@mirai/site-schema';
import { z } from 'zod';
import { HOME, TEMPLATE_KEYS, type TemplateKey } from '@/templates';
import { isColor, SHOWS, type Show } from '@/templates/looks';
import { sayIn } from '@/templates/scenes';
import { SUBJECT_KEYS, SUBJECT_MEANING, type Chosen } from '@/templates/subjects';
import type { FactInput } from '../fact-guard';
import { scriptProblem } from '../p1/draft';
import { factsBlock } from '../prompts';
import type { ChatMessage } from '../provider';

/** Raise it with every change of the wording (stored with each run). */
export const DESIGN_PROMPT_VERSION = 'design-2027-01-01.4';
export const DESIGN_CATALOG_VERSION = 'design-catalog-2027-01-01.1';

export const LANGUAGE = {
  ja: '日本語',
  en: '英語（English）',
  ko: '韓国語（한국어）',
} as const satisfies Record<SiteLang, string>;

/** An answer to learn the form from. Its trade is rare, as small models copy from it. */
const EXAMPLE = {
  status: 'ok',
  siteName: '…',
  headline: '止まった時計を、もう一度動かす',
  look: 'studio',
  dark: false,
  show: 'scroll',
  color: '#1F4E5F',
  subjects: [{ item: 'watch', color: '#1F4E5F', finish: 'steel' }],
  alt: '青い文字盤の腕時計',
  pages: [
    {
      key: 'home',
      title: '…',
      kind: 'home',
      about: '…',
      sections: ['hero', 'features', 'text', 'specs', 'cta'],
    },
    { key: 'repair', title: '…', kind: 'service', about: '…', sections: ['features', 'faq'] },
  ],
  contact: { purpose: 'inquiry', title: '…', button: '…', heading: '…', body: '…' },
  reply: '…',
  missing: ['…'],
};

export const LOOK_MEANING: Record<TemplateKey, string> = {
  launch: '黒い舞台に置いた1つの物。新製品、家電、車、時計、音楽、高級感、先進的',
  story: 'スクロールすると物が部品に分かれて戻る。機械・工程・品質・技術の説明、製造業',
  app: '画面や物が浮かぶ明るい場面。アプリ、Webサービス、オンラインの教室、予約の仕組み',
  shop: '1色の棚に商品が並ぶ。カフェ、食品、化粧品、雑貨、花、木の店など小さな店。あたたかい、やさしい',
  studio: '広い余白に1つの立体。デザイン、写真、建築、コンサルティング、個人の仕事。静か、ミニマル',
  corporate: '空の下の建物や台。会社案内、工務店、不動産、病院、士業、行政。誠実、安心',
  showroom: '静かな部屋の3つの台。ギャラリー、展示会、家具のショールーム、宿、伝統工芸',
  event: '1色で塗った元気な場面。イベント、採用、子ども、ジム、ペット、キャンペーン',
};

export const SHOW_MEANING: Record<Show, string> = {
  thing: '物を置いて見せる。商品・料理・道具など、形のあるものを売るとき',
  turn: '物がゆっくり回る。回して見せたい、全方向から見せたい、という希望があるとき',
  scroll:
    'ページを送ると視点が動き、順に説明する。教室・相談・代行・工事・システムなど、形のないサービスのとき',
  room: '部屋を見て回る。ギャラリー・展示会・ショールーム・モデルルーム・宿など、場所そのものを見せるとき',
};

export const FINISHES = [
  'matte',
  'satin',
  'gloss',
  'ceramic',
  'rubber',
  'fabric',
  'steel',
  'chrome',
  'gold',
  'copper',
  'glass',
  'frosted',
  'obsidian',
] as const satisfies readonly SceneMaterial['kind'][];

/** Sections the AI may put on a page. The form has a page of its own. */
export const WRITTEN = ['hero', 'text', 'features', 'specs', 'cases', 'faq', 'cta'] as const;
export type Written = (typeof WRITTEN)[number];

const SECTION_MEANING: Record<Written, string> = {
  hero: '最初の画面。トップの先頭に必ず1つ',
  text: '考え方・由来・流れなどを文章で',
  features: '商品・サービス・特長を3〜4件',
  specs: '営業時間・場所・仕様・料金などの表。載せる事実が2つ以上あるときだけ',
  cases: '事例・作品。依頼文に具体的な事例が書いてあるときだけ',
  faq: '訪問者が迷う点を3件',
  cta: 'ページの最後の呼びかけ',
};

const Line = (max: number) => z.string().trim().min(1).max(max);
const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const PageKey = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);

const PageOutline = z.object({
  key: PageKey,
  title: Line(40),
  kind: z.enum(['home', 'product', 'service', 'case', 'about', 'custom']).catch('custom'),
  about: z.string().trim().max(300).catch(''),
  sections: z.array(z.unknown()).catch([]),
});

const Raw = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    siteName: Line(60),
    headline: z.string().trim().max(80).catch(''),
    look: z.enum(TEMPLATE_KEYS).catch('corporate'),
    dark: z.boolean().catch(false),
    show: z.enum(SHOWS).catch('thing'),
    color: Hex.catch('#164257'),
    subjects: z.array(z.unknown()).catch([]),
    alt: z.string().trim().max(200).catch(''),
    pages: z.array(z.unknown()).min(1),
    contact: z
      .object({
        purpose: z.enum(['inquiry', 'document_request', 'reservation']).catch('inquiry'),
        title: Line(30),
        button: Line(30),
        heading: Line(80),
        body: z.string().trim().max(300).catch(''),
      })
      .optional(),
    reply: z.string().trim().max(400).catch(''),
    missing: z.array(z.string().trim().min(1).max(60)).catch([]),
  }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(Line(200)).min(1).max(3),
  }),
]);

export interface OutlinePage {
  key: string;
  title: string;
  home: boolean;
  kind: z.infer<typeof PageOutline>['kind'];
  /** Opens with a 3D view of its own: the home page, and the page of the product or service. */
  view: boolean;
  /** What the page says, for the one who writes it. */
  about: string;
  sections: Written[];
  /** Stands below the form, on the page that has it. */
  form?: boolean;
}
export interface Outline {
  siteName: string;
  /** The first thing a visitor reads. */
  headline: string;
  look: TemplateKey;
  dark: boolean;
  /** How the 3D of the home page shows its things. */
  show: Show;
  color: string;
  subjects: Chosen[];
  alt: string;
  pages: OutlinePage[];
  contact: {
    purpose: 'inquiry' | 'document_request' | 'reservation';
    title: string;
    button: string;
    heading: string;
    body: string;
  };
  /** What the AI says to the person who asked. */
  reply: string;
  /** What the site still needs from that person before it goes live. */
  missing: string[];
}

const CONTACT = {
  ja: { title: 'お問い合わせ', button: '問い合わせる', heading: 'お問い合わせ', body: '' },
  en: { title: 'Contact', button: 'Contact us', heading: 'Get in touch', body: '' },
  ko: { title: '문의', button: '문의하기', heading: '문의하기', body: '' },
} as const satisfies Record<SiteLang, Omit<Outline['contact'], 'purpose'>>;
/** What stands on the stage of a look when the model names nothing that exists. */
const STAND_IN: Record<TemplateKey, Chosen['key']> = {
  launch: 'sphere',
  story: 'gear',
  app: 'phone',
  shop: 'package',
  studio: 'knot',
  corporate: 'tower',
  showroom: 'torus',
  event: 'star',
};
/** Pages with copy of their own; the page with the form comes on top. */
export const DESIGN_MAX_PAGES = 3;

export const Subject = z.object({
  item: z.enum(SUBJECT_KEYS as unknown as [Chosen['key'], ...Chosen['key'][]]),
  color: Hex.optional().catch(undefined),
  finish: z.enum(FINISHES).optional().catch(undefined),
});
export const each = <T>(schema: z.ZodType<T>, list: unknown[]): T[] =>
  list.flatMap((v) => {
    const r = schema.safeParse(v);
    return r.success ? [r.data] : [];
  });

/** The sections of a page in a sound order: the first view first, the call to action last, no kind twice in a row. */
function sound(list: unknown[], home: boolean, view: boolean): Written[] {
  const known = list.filter((t): t is Written => (WRITTEN as readonly unknown[]).includes(t));
  const middle = known.filter((t) => t !== 'hero' && t !== 'cta');
  const out = middle.filter((t, i) => t !== middle[i - 1] || t === 'text').slice(0, 5);
  if (out.length === 0) out.push('features');
  return [...(view ? (['hero'] as const) : []), ...out, ...(home ? (['cta'] as const) : [])];
}

export type ReadOutline = { outline: Outline } | { questions: string[] } | { problems: string[] };

export function readOutline(raw: unknown, lang: SiteLang): ReadOutline {
  const parsed = Raw.safeParse(raw);
  if (!parsed.success)
    return {
      problems: parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || '(全体)'}: ${i.message}`),
    };
  const r = parsed.data;
  if (r.status === 'needs_input') return { questions: r.questions };
  if (r.headline === EXAMPLE.headline)
    return { problems: ['headline: 見本の文です。依頼文の言葉で書いてください'] };
  const foreign = scriptProblem(lang, [r.headline, r.contact?.heading].join(' '));
  if (foreign) return { problems: [foreign] };
  const seen = new Set<string>();
  const given = each(PageOutline, r.pages).filter((p) => {
    // The form is made by rules and has a page of its own
    if (seen.has(p.key) || /contact|inquiry|reserv|booking/.test(p.key)) return false;
    seen.add(p.key);
    return true;
  });
  const first = given.find((p) => p.key === 'home' || p.kind === 'home') ?? given[0];
  if (!first) return { problems: ['pages: トップページ（key は home）を書いてください'] };
  const pages = [first, ...given.filter((p) => p !== first)].slice(0, DESIGN_MAX_PAGES);
  const subjects = each(Subject, r.subjects)
    .filter((s, i, all) => all.findIndex((o) => o.item === s.item) === i)
    .slice(0, 3)
    .map(({ item, color, finish }): Chosen => ({ key: item, color, finish }));
  const { contact = { ...CONTACT[lang], purpose: 'inquiry' as const } } = r;
  // Two pages of the same name in the menu: what one says about the visit belongs to the form for it
  const same = (title: string) => title.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  const twin = pages.find((p, i) => i > 0 && same(p.title) === same(contact.title));
  const shown = pages.find(
    (p, i) => i > 0 && p !== twin && (p.kind === 'product' || p.kind === 'service'),
  );
  return {
    outline: {
      siteName: r.siteName,
      headline: r.headline || r.siteName,
      // The colors and the arrangement of the room belong to it
      look: r.show === 'room' ? 'showroom' : r.look,
      show: r.show,
      dark: r.dark,
      // On a gray there is nothing to build a look on, except in a room that is black or white anyway
      color: isColor(r.color) ? r.color : r.dark || r.look === 'launch' ? '#c9a227' : '#3a4a55',
      subjects: subjects.length ? subjects : [{ key: STAND_IN[r.look] }],
      alt: r.alt || r.siteName,
      pages: pages.map((p, i) => {
        const view = i === 0 || (p === shown && p !== twin);
        return {
          ...p,
          key: p === twin ? 'contact' : i === 0 ? 'home' : p.key === 'home' ? `page_${i}` : p.key,
          title: i === 0 ? sayIn(lang)(HOME) : p.title,
          home: i === 0,
          kind: i === 0 ? 'home' : p.kind === 'home' ? 'custom' : p.kind,
          view,
          sections: sound(p.sections, i === 0, view),
          ...(p === twin ? { form: true } : {}),
        };
      }),
      contact,
      reply: r.reply,
      // A small model may close its brackets twice
      missing: r.missing
        .map((m) => m.replace(/[\]}"]+$/, '').trim())
        .filter(Boolean)
        .slice(0, 3),
    },
  };
}

export const list = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');

export interface DesignInput {
  brief: string;
  facts: FactInput[];
  currentSiteName: string;
  contentLocale: SiteLang;
  responseLocale: SiteLang;
}

export function outlineMessages(i: DesignInput): ChatMessage[] {
  const system = `【設計】あなたは、3D を使ったWebサイトを作るアートディレクターです。依頼文を読み、サイトの見た目とページの構成を決めます。文章は後で別の人が書きます。

決めること：
0. headline：トップの大きな見出し。訪問者が最初に読む言葉で、何がどう良いかを依頼文の具体的な言葉で言い切る。店名・会社名だけにしない。日本語・韓国語は8〜20文字、英語は3〜8語。「革新的」「最高」のような言葉、書かれていない数は使わない
1. look：場面と配置。依頼の業種と雰囲気に合うものを1つ
${list(LOOK_MEANING)}
2. dark：背景を暗くするなら true。黒・夜・高級・ダークなどの希望があるとき、または夜の商売のとき
   show：トップの 3D の見せ方を1つ
${list(SHOW_MEANING).replace(/^/gm, '   ')}
3. color：その事業らしい色（#RRGGBB）。依頼に色の希望があればその色。灰色・白・黒は避け、扱う物や土地の色から選ぶ
4. subjects：3D で見せる物を1〜3個。最初の1つが主役。item は次から選ぶ。color（#RRGGBB）と finish は変えたいときだけ書く
${list(SUBJECT_MEANING)}
   finish：${FINISHES.join(', ')}
5. pages：key が home のトップと、必要なら1〜2枚（商品・サービス・会社紹介など）。問い合わせや予約のページは contact に書き、pages には入れない
   sections は並べる順に、次から選ぶ。トップは4〜6個、ほかのページは2〜3個
${list(SECTION_MEANING)}
   about：そのページで伝えること。依頼文の具体的な内容を振り分けて書く
6. contact：訪問者にしてほしいこと。purpose は reservation（予約・来店・見学）, document_request（資料請求）, inquiry（問い合わせ・見積もり）。button は行動を表す短い言葉。body は受け付ける内容を1文で。「お気軽に」は使わない
7. reply：依頼した人への返事。どんな見た目にしたかと理由を、話し言葉で1〜2文
8. missing：公開の前に足すとよい情報を最大3つ。依頼文にもう書いてあるものは挙げない。例：住所、料金、写真

規則：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
- 依頼が短くても、業種から考えて作る。質問で返す（needs_input）のは、何のサイトかまったく分からないときだけ。
- siteName は依頼文の店名・会社名。なければ業種が分かる短い仮の名前。

出力形式：
${JSON.stringify(EXAMPLE)}
または {"status":"needs_input","questions":["…"]}`;
  const user = `### 依頼
${i.brief}

### 事業情報
${factsBlock(i.facts)}

### 現在のサイト名
${i.currentSiteName}

### 言語
サイトの文章（siteName・headline・title・alt・contact）：${LANGUAGE[i.contentLocale]}
依頼した人への文（reply・missing・questions・about）：${LANGUAGE[i.responseLocale]}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
