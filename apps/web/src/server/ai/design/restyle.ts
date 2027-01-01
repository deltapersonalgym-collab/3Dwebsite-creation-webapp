/**
 * "Put a cake there instead", "make it darker": changes the 3D and the look of a site in the conversation.
 *
 * Only what the request names may change, and that is decided here, from its words, before the model is asked. The model
 * then chooses from the same lists as for a first draft, and rules build the result. So no text, page, link or form can
 * change on this way. What else the request asks for goes to the ordinary edit, in the words of the person.
 */
import {
  applyOps,
  diffDocuments,
  newId,
  type EditOp,
  type Scene,
  type SceneObject,
  type SiteDocument,
  type SiteLang,
} from '@mirai/site-schema';
import { z } from 'zod';
import { luminance } from '@/site-renderer/tone';
import { TEMPLATE_KEYS, TYPE, type TemplateKey } from '@/templates';
import {
  ALONE,
  isColor,
  near,
  lookColors,
  lookDetail,
  lookHome,
  lookStyles,
  SHOWS,
  type Show,
} from '@/templates/looks';
import { sayIn } from '@/templates/scenes';
import { SUBJECT_MEANING, thingsAmong, type Chosen } from '@/templates/subjects';
import { findUnsupportedClaims } from '../fact-guard';
import { call, emptyTotals, type Outcome, type PipelineOptions } from '../pipeline';
import { AiError, extractJson, type ChatMessage } from '../provider';
import { localizedChanges } from '../user-text';
import { FINISHES, LANGUAGE, list, LOOK_MEANING, SHOW_MEANING, Subject, each } from './outline';

/** Raise it with every change of the wording (stored with each run). */
export const RESTYLE_PROMPT_VERSION = 'restyle-2027-01-01.3';

/** What a request can change on this way. */
export type Aspect = 'subjects' | 'color' | 'dark' | 'look' | 'show';
const ALL: Aspect[] = ['subjects', 'color', 'dark', 'look', 'show'];
/** What makes the mood of a site. Its things and the way through them change only by name. */
const AIR: Aspect[] = ['color', 'dark', 'look'];

/** The names of colors, and not the beginning of another word: 青山, 赤ワイン, 보라카이 */
const COLOR_JA =
  '(?<![\\p{scx=Han}--[濃淡深薄]])(?:青|赤|緑|黄|紫|紺)(?![[\\p{scx=Han}\\p{scx=Katakana}]--[色系基調]])(?!ちゃん)|ピンク|オレンジ|ブルー|グリーン';
const COLOR_KO = '파란|빨간|초록|노란|분홍|주황(?!불)|보라(?=색|빛|로|$)';
const COLOR_EN = '\\b(?:blue|red|green|yellow|purple|pink|orange|navy|brown|teal)\\b';
const COLORS = new RegExp(`${COLOR_JA}|${COLOR_KO}|${COLOR_EN}`, 'iv');

const WORDS: Record<Aspect, RegExp> = {
  subjects: /[3３][DdＤ]|立体|オブジェ|입체/,
  color: new RegExp(
    `色|カラー|colou?r|palette|(?<![검특각염탈])색(?![다인])|${COLORS.source}`,
    'iv',
  ),
  dark: /暗く|暗い|ダーク|黒く|黒い|黒っぽ|黒基調|夜の(?:よう|感じ|イメージ)|白く|白い|白っぽ|白基調|明るい|ライトモード|\bdark|\blight(?:er)? (?:theme|mode|background)|\bblack|\bwhite|어둡|어두운|다크|검은|검정|하얀|밝은/i,
  look: /見た目|雰囲気|デザイン|テイスト|印象|スタイル|テーマ|\blook\b|\bfeel\b|\bdesign|\bstyle|\bmood|\btheme|디자인|분위기|느낌|스타일|테마/i,
  show: /見せ方|部屋|ショールーム|スクロールで|スクロールに|showroom|\broom\b|\bscroll|보여\s?주는 (?:방식|방법)|보이는 방식|전시|쇼룸|스크롤/i,
};
/** A way to show the 3D, where the 3D itself is not named: a hotel also has rooms */
const SHOW_ITSELF =
  /見せ方|(?:部屋|ショールーム)(?:に(?:並|置|飾|し|変)|の(?:中|よう)|風|みたい|を(?:見て|歩|回))|スクロールで|スクロールに|(?:in|like|into) (?:a|the) (?:show)?room\b|\bscroll|보여\s?주는 (?:방식|방법)|보이는 방식|(?:전시장|전시실|쇼룸)처럼|스크롤/i;
/** Parts and settings that the ordinary edit takes care of, more exactly than this way could. */
const PART =
  /見出し|文章|文言|本文|説明|ボタン|ページ|メニュー|フォーム|写真|画像|ロゴ|アイコン|書体|フォント|文字|表の|質問|リンク|セクション|部品|heading|headline|title|\btext|copy|button|\bpages?\b|menu|\bform|photo|image|logo|font|\blink|section|제목|문구|글자|버튼|페이지|메뉴|사진|이미지|로고|글꼴|링크|섹션/i;
const SETTING =
  /回転|回す|回して|速|遅|照明|ライティング|カメラ|角度|距離|大きさ|大きく|小さく|位置|動か|rotat|spin|speed|slow|fast|lighting|camera|angle|zoom|\bsize|bigger|smaller|position|\bmove|회전|속도|빠르|느리|조명|카메라|각도|크기|크게|작게|위치|옮/i;
const KEEP =
  /そのまま|このまま|変えない|変えず|変更しない|変更せず|触らない|残し|維持|禁止|\bkeep|don['’]?t|do not|\bnot\b|without|unchanged|그대로|유지|말고|말아|바꾸지/i;
const BUT_THIS = /以外|ほかは|他は|\bexcept|\bother than|제외|외에/i;
const REMOVE =
  /消し|消す|削除|なくし|外し|取り除|やめ|\bremove|\bdelete|\bhide|get rid|삭제|없애|지워|제거|빼/i;

/** The arrangement on one device is a matter of the ordinary edit. A phone can also be the thing in the 3D. */
const DEVICE =
  /(?:スマホ|スマートフォン|携帯|モバイル|パソコン|PC|タブレット|デスクトップ)(?:で|版|表示|画面|の(?:とき|時|画面|表示))|\b(?:on|for) (?:a |the |my )?(?:mobile|phones?|desktops?|tablets?|computers?)\b|(?:모바일|스마트폰|휴대폰|태블릿|데스크톱|PC)(?:에서|용|\s?화면)/i;

/** How a site as a whole may seem. It counts only where nothing else is named: see `aboutAll`. */
const MOOD =
  /落ち着|にぎやか|賑やか|おしゃれ|お洒落|かっこよ|格好良|かわい|可愛|シンプルに|シンプルな|モダン|シック|ポップ|上品|高級|ゴージャス|ミニマル|クール|暖か|温か|あたたか|楽しげ|大人っぽ|和風|洋風|北欧|未来的|感じに|感じで|\b(?:modern|elegant|calm|lively|livelier|playful|premium|luxur\w*|minimal\w*|simple|simpler|stylish|cool|cooler|warm|warmer|cozy|cosy|fun|sleek|bold|bolder|classy|futuristic|friendly|friendlier|serious)\b|차분|활기|세련|고급|귀엽|귀여|멋지|멋있|심플|모던|따뜻|미니멀|화사|발랄/i;
/** Brighter than now: the ground of the site, unless something else is named */
const BRIGHT = /明るく|\bbright(?:er)?\b|\blighter\b|밝게/i;
const GROUND = /背景|\bbackground\b|배경/i;
const ONLY = /だけ|のみ|\bonly\b|\bjust\b|[\uac00-\ud7a3]만(?:\s|$)/i;

/** The words of a request without the site itself: nothing is left of "the whole site" */
const withoutSite = (text: string) =>
  text
    .replace(
      /(?:この|今の)?(?:ウェブ|Web)?(?:サイト|ホームページ|全体|全部|これ|それ)(?:の?全体)?[をはがの]/gi,
      '',
    )
    .replace(/感[をがの]/g, '')
    .replace(
      /(?:이|지금)?\s*(?:사이트|홈페이지|전체|전부|이걸|이것)(?:\s*전체)?(?:을|를|은|는|의)?/g,
      '',
    )
    .replace(
      /\b(?:make|give|turn|let)\s+(?:it|this|everything|(?:(?:the|this|my|our)\s+)?(?:whole\s+|entire\s+)?(?:web)?site)\b/gi,
      '',
    );
/** "Make it more elegant", "もっと上品に": about the site, and not about something in it. */
const aboutAll = (text: string) =>
  !/を|[\p{scx=Han}\p{scx=Katakana}][はが]|[\uac00-\ud7a3](?:을|를|은|는)(?:\s|$)|\b(?:the|my|our|your|we|they|make|add|show|change|turn|set|put|write|use)\b/iu.test(
    withoutSite(text),
  );
/** The words for the look itself, as the thing that a request is about: "the color", 「背景を」, "분위기를" */
const LOOK_ITSELF = [
  /(?<![\p{scx=Han}\p{scx=Katakana}]の)(?:(?:今|メイン|アクセント|ベース|キー|基調)の?)?(?:(?:テーマ|メイン|アクセント|キー|ベース|イメージ)?カラー|色合い|色味|配色|色|トーン|背景|見た目|雰囲気|デザイン性?|テイスト|印象|イメージ|スタイル|テーマ|見せ方|基調|部屋)[をはがの]/gu,
  new RegExp(`(?:${COLOR_JA}|黒|白)(?:色|系)*[をはがの]`, 'gv'),
  /(?:^|\s)(?:(?:메인|포인트|배경|전체|주요)\s*)?(?:색상|색깔|색|컬러|배경|톤|분위기|디자인|느낌|스타일|테마|인상|보여\s?주는 (?:방식|방법)|보이는 방식)(?:을|를|은|는|이|가|의)?(?=\s|$)/g,
  /\b(?:(?:use|make|change|set|turn|give(?: it)?|go for|switch to|try)\s+)?(?:the|a|an|our|my|your|this)\s+(?:[\w-]+,?\s+){0,3}?(?:colou?rs?|palette|background|theme|look|feel|feeling|design|style|mood|tone|atmosphere)(?:\s+(?:of|for)\s+(?:the|my|our|this)\s+(?:whole\s+|entire\s+)?(?:web)?site)?(?=\s*(?:$|[,.]|(?:to|into|so|and|or|as|like|with|from|a bit|a little|much|more|less|instead|please|everywhere|dark\w*|light\w*|bright\w*|warm\w*|cool\w*|calm\w*|bold\w*|black|white|blue|red|green|yellow|purple|pink|orange|navy|brown|teal)\b))/gi,
  /\b(?:use|make|set)\s+(?=(?:more |less )?(?:black|white|blue|red|green|yellow|purple|pink|orange|navy|brown|teal)\b)/gi,
  /\b(?:we|i)(?:['’]d| would)?\s+(?:want|like|need|prefer)\s+(?:to have\s+)?/gi,
];
/** "Make the background darker", 「色は青に」: not 「青山店を足して」 or "Show our red bags" */
const aboutLook = (text: string) =>
  aboutAll(LOOK_ITSELF.reduce((t, words) => t.replace(words, ' '), withoutSite(text)));
/** Words between the wishes, such as "please" */
const COURTESY =
  /^(?:(?:どうぞ)?(?:よろしく)?お願い(?:し|いた|致)?(?:ます)?|よろしく|ありがとう(?:ございます)?|すみません|please|thanks?(?: you)?|부탁(?:해요|드려요|드립니다|합니다)?|감사(?:합니다|해요)?|고마워요?)$/i;

/** The sentences of a request. Nothing is cut inside quotation marks. */
export function clausesOf(instruction: string): string[] {
  const out = [''];
  let open = 0;
  for (const c of instruction) {
    if ('「『“（'.includes(c)) open++;
    else if ('」』”）'.includes(c)) open = Math.max(0, open - 1);
    const ends = !open && /[。、．！？!?;；\n]/.test(c);
    if (ends) out.push('');
    else out[out.length - 1] += c;
  }
  return out
    .flatMap((s) =>
      s.split(
        /(?<=そのままで|変えずに|変えないで|残して|維持して)|(?<=[a-z"”\uac00-\ud7a3])\.\s+|(?<=["”\uac00-\ud7a3]),\s+|(?<=[a-z]),\s+(?:and\s+|then\s+)?(?=(?:make|change|turn|set|add|keep|put|write|remove|rename|replace|give|use|show|leave|delete|don['’]?t|do not|without)\b)|,?\s+but\s+|\s+and\s+(?=(?:make|change|turn|set|add|keep|put|write|remove|rename|replace)\b)/i,
      ),
    )
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Whether a thing of the 3D is spoken of by its name. 「本」 is also in 「日本」, and "book" in "Book a table". */
function speaksOf(text: string, names: string[]): boolean {
  return names.some((name) => {
    const n = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return (
      /^[\x20-\x7e]+$/.test(name)
        ? new RegExp(`\\bthe ${n}\\b`, 'i')
        : new RegExp(
            `(?<![\\p{scx=Han}\\p{scx=Katakana}\\p{scx=Hangul}])${n}(?:を|は|も|から|より|の代わり|じゃな|ではな|을|를|은|는|에서|대신)`,
            'u',
          )
    ).test(text);
  });
}

export interface Asked {
  aspects: Set<Aspect>;
  /** What the request wants besides, in its own words. */
  rest: string[];
}
/**
 * What a request wants to have changed here. A clause that protects something takes it back from the whole request, and
 * a clause about a part of the page, or about a setting of the 3D, is none of ours. Where a page was chosen and not the
 * whole site, "make it nicer" is about what stands on that page.
 */
export function asked(instruction: string, things: string[], whole = true): Asked {
  const aspects = new Set<Aspect>();
  const kept = new Set<Aspect>();
  const rest: string[] = [];
  for (const clause of clausesOf(instruction)) {
    const plain = clause.replace(/「.*?」|『.*?』|“.*?”|".*?"/g, '');
    const named = ALL.filter((a) => WORDS[a].test(plain));
    const thing = WORDS.subjects.test(plain) || speaksOf(plain, things);
    if (BUT_THIS.test(plain)) {
      // "Nothing but the 3D"
      if (thing || named.length)
        for (const a of ALL) if (!named.includes(a) && !(thing && a === 'subjects')) kept.add(a);
      continue;
    }
    if (KEEP.test(plain)) {
      for (const a of named.includes('look') ? [...AIR, ...named] : named) kept.add(a);
      if (thing) kept.add('subjects');
      // Whoever protects a part speaks about the other changes too
      if (PART.test(plain) || SETTING.test(plain)) rest.push(clause);
      continue;
    }
    if (
      SETTING.test(plain) ||
      REMOVE.test(plain) ||
      DEVICE.test(plain) ||
      // The ground of one 3D view, not of the site
      (thing && GROUND.test(plain)) ||
      (PART.test(plain) && !WORDS.subjects.test(plain))
    ) {
      rest.push(clause);
      continue;
    }
    // "The color of the 3D" is about the thing, not about the site. "How the 3D is shown" is about neither
    if (thing) {
      if (!/見せ方|\bhow\b|방식|방법/i.test(plain)) aspects.add('subjects');
      if (named.includes('show')) aspects.add('show');
      continue;
    }
    const wishes = aboutLook(plain)
      ? named.filter((a) => a !== 'show' || SHOW_ITSELF.test(plain))
      : [];
    if (
      wishes.includes('look') ||
      (whole && MOOD.test(plain) && aboutAll(plain) && !ONLY.test(plain))
    )
      for (const a of [...AIR, ...wishes]) aspects.add(a);
    else if (BRIGHT.test(plain) && (GROUND.test(plain) || aboutAll(plain))) aspects.add('dark');
    else if (wishes.length) for (const a of wishes) aspects.add(a);
    else if (withoutSite(plain).trim() && !COURTESY.test(plain)) rest.push(clause);
  }
  for (const a of kept) aspects.delete(a);
  return { aspects, rest: aspects.size ? rest : [] };
}

/** How the 3D of the site looks now, in the terms of the lists. */
export interface Sight {
  look: TemplateKey;
  dark: boolean;
  show: Show;
  color: string;
  subjects: Chosen[];
}
const isOurs = (scene: Scene) =>
  !scene.model && !scene.objects?.some((o) => o.source.kind !== 'catalog' || o.image);

const nameOf = (o: SceneObject) =>
  `${o.source.kind === 'catalog' ? o.source.key : ''}|${o.name ?? ''}`;
/** The things of a scene and the objects that belong to them. */
function thingsIn(objects: SceneObject[], lang: SiteLang): { things: Chosen[]; ids: Set<string> } {
  const found = thingsAmong(objects, sayIn(lang));
  return { things: found.map((f) => f.thing), ids: new Set(found.flatMap((f) => f.ids)) };
}

/** `null` where the 3D was not made from our lists, such as a model of the customer's own. */
export function sightOf(doc: SiteDocument, lang: SiteLang): Sight | null {
  const home = doc.pages[0]!;
  const { scene } = home;
  if (scene ? !isOurs(scene) : home.sections[0]?.type !== 'hero' || !!home.sections[0].props.media)
    return null;
  const objects = scene?.objects ?? [];
  const { things } = thingsIn(objects, lang);
  const look = TEMPLATE_KEYS.find((k) => TYPE[k].headingFont === doc.theme.typography.headingFont);
  const show: Show =
    scene?.preset === 'spatial_exhibit'
      ? 'room'
      : scene?.preset === 'scroll_explainer'
        ? 'scroll'
        : scene?.stage?.level === ALONE
          ? 'turn'
          : 'thing';
  const { colors } = doc.theme;
  return {
    look: show === 'room' ? 'showroom' : (look ?? 'studio'),
    dark: luminance(doc.theme.colors.background) < 0.18,
    show,
    // On black and on a loud ground the buttons have no color, and the second one has it
    color: [colors.primary, colors.secondary].find((c) => c && isColor(c)) ?? colors.primary,
    subjects: things,
  };
}

/** Small models also write the things as `{ cake: { color } }`. */
const named = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.entries(v).map(([item, more]) => ({
        ...(more && typeof more === 'object' ? more : {}),
        item,
      }))
    : v;

const Answer = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    look: z.enum(TEMPLATE_KEYS).optional().catch(undefined),
    dark: z.boolean().optional().catch(undefined),
    show: z.enum(SHOWS).optional().catch(undefined),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional()
      .catch(undefined),
    subjects: z.preprocess(named, z.array(z.unknown())).optional().catch(undefined),
    alt: z.string().trim().max(200).optional().catch(undefined),
  }),
  z.object({
    status: z.literal('needs_input'),
    questions: z.array(z.string().trim().min(1).max(200)).min(1).max(3),
  }),
  z.object({ status: z.literal('other') }),
]);

const FIELD: Record<Aspect, string> = {
  subjects: `subjects：3D で見せる物の一覧。依頼にある物だけを書く（1〜3個、最初の1つが主役）。今の物は、残すように頼まれたときだけ書く。item は次から選ぶ。color（#RRGGBB）と finish は、依頼に色や質感の指定があるときだけ書く
${list(SUBJECT_MEANING)}
   finish：${FINISHES.join(', ')}
- alt：3D に映る物の短い説明`,
  color: 'color：サイトの色（#RRGGBB）。灰色・白・黒は避ける',
  dark: 'dark：背景を暗くするなら true、明るくするなら false',
  look: `look：場面と配置\n${list(LOOK_MEANING)}`,
  show: `show：3D の見せ方\n${list(SHOW_MEANING)}`,
};

const SHAPE: Record<Aspect, string> = {
  subjects: '"subjects":[{"item":"…"}],"alt":"…"',
  color: '"color":"#…"',
  dark: '"dark":true か false',
  look: '"look":"…"',
  show: '"show":"…"',
};

function restyleMessages(
  instruction: string,
  now: Sight,
  aspects: Set<Aspect>,
  doc: SiteDocument,
  lang: SiteLang,
  reply: SiteLang,
): ChatMessage[] {
  const open = ALL.filter((a) => aspects.has(a));
  const system = `【見た目】あなたは、3D を使ったWebサイトのアートディレクターです。今のサイトの 3D と見た目を、依頼のとおりに変えます。

変えてよい項目（依頼にあるものだけを書く。書かない項目は今のまま）：
${open.map((a) => `- ${FIELD[a]}`).join('\n')}

規則：
- 出力は JSON だけ。前置き・説明・コードブロックは付けない。
- 雰囲気を変える依頼では、今と違う look を選ぶか、dark か color を変える。
- 依頼の物が一覧にないときは、いちばん近い物を選ぶ。
- 依頼が 3D と見た目のことでなければ {"status":"other"}。どう変えるか決められないときだけ {"status":"needs_input","questions":["…"]}。

出力形式：
{"status":"ok",${open.map((a) => SHAPE[a]).join(',')}}`;
  const user = `### 依頼
${instruction}

### 今のサイト
名前：${doc.meta.name}
look：${now.look}
dark：${now.dark}
show：${now.show}
color：${now.color}
subjects：${now.subjects.map((s) => s.key).join(', ') || '（なし）'}

### 言語
alt：${LANGUAGE[lang]}
questions：${LANGUAGE[reply]}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/**
 * The scene for what is wanted now. Where only the things change, the place they stand in stays as it is, with what
 * somebody has moved or colored in it.
 */
function sceneFor(
  before: Scene | undefined,
  next: Omit<Scene, 'id' | 'alt'>,
  same: { place: boolean; show: boolean },
  lang: SiteLang,
  alt: string,
): Scene {
  const id = before?.id ?? newId('scene');
  if (!before || !same.place) return { id, alt, ...next };
  const own = thingsIn(before.objects ?? [], lang).ids;
  const set = (before.objects ?? []).filter((o) => !own.has(o.id) && o.name);
  const { ids: fresh } = thingsIn(next.objects ?? [], lang);
  const objects = next.objects?.map((o) => {
    const old = fresh.has(o.id) ? undefined : set.find((s) => nameOf(s) === nameOf(o));
    return !old ? o : same.show ? old : { ...o, material: old.material ?? o.material };
  });
  const room = { background: before.background, lighting: before.lighting, stage: before.stage };
  const moves = next.steps?.some((s) => s.poses?.length);
  if (!same.show || moves) return { id, alt, ...next, ...room, objects };
  const { hotspots: _hotspots, fallbackImage: _fallback, ...kept } = before;
  return { ...kept, alt, objects };
}

const NOTE = {
  ja: {
    rest: (s: string) => `次の変更はまだしていません。続けて送ってください：${s}`,
    scope: 'サイト全体の見た目を変えるときは、対象を「サイト全体」にして送ってください',
    spots: '3D に付けていた目印は外しました',
    full: '物が多く、場所に入りきらなかったため、置く数を減らしました',
  },
  en: {
    rest: (s: string) => `Not changed yet. Send it as your next request: ${s}`,
    scope: 'To change the look of the whole site, choose “Whole site” for the request',
    spots: 'The labels in the 3D view were taken off',
    full: 'There was no room for all the things, so there are fewer of them',
  },
  ko: {
    rest: (s: string) => `다음 변경은 아직 하지 않았습니다. 이어서 보내 주세요: ${s}`,
    scope: '사이트 전체의 모습을 바꾸려면 대상을 ‘사이트 전체’로 선택해 보내 주세요',
    spots: '3D에 붙어 있던 표시는 뺐습니다',
    full: '물건이 많아 자리에 다 들어가지 않아서, 놓는 수를 줄였습니다',
  },
} as const;

/** What was changed, as it was. The word of a model is no proof of it: one wrote "blue" and had chosen green. */
function summaryOf(
  things: Chosen[],
  changed: Exclude<Aspect, 'subjects'>[],
  lang: SiteLang,
): string {
  const t = DONE[lang];
  const names = things.map((s) =>
    lang === 'ja' ? SUBJECT_MEANING[s.key].split('（')[0]! : s.key.replace(/[_-]/g, ' '),
  );
  const look = changed.map((a) => t[a]);
  return [
    ...(names.length ? [t.things(names)] : []),
    ...(look.length ? [t.others(look, names.length > 0)] : []),
  ].join(lang === 'ja' ? '' : ' ');
}
const DONE = {
  ja: {
    things: (n: string[]) => `3Dを${n.join('・')}に変えました。`,
    others: (w: string[], also: boolean) => `${w.join('・')}${also ? 'も' : 'を'}変えました。`,
    color: 'サイトの色',
    dark: '背景の明るさ',
    look: '見た目',
    show: '3Dの見せ方',
  },
  en: {
    things: (n: string[]) => `Changed the 3D: ${n.join(', ')}.`,
    others: (w: string[], also: boolean) => `Changed ${w.join(' and ')}${also ? ' as well' : ''}.`,
    color: 'the color of the site',
    dark: 'the brightness of the background',
    look: 'the look',
    show: 'how the 3D is shown',
  },
  ko: {
    things: () => '3D를 바꿨습니다.',
    others: (w: string[], also: boolean) =>
      `${w.join(' · ')}${also ? '도' : w.at(-1)!.endsWith('기') ? '를' : '을'} 바꿨습니다.`,
    color: '사이트 색',
    dark: '배경 밝기',
    look: '디자인',
    show: '3D를 보여 주는 방식',
  },
} as const;

export interface RestyleOptions extends PipelineOptions {
  instruction: string;
  scope: string[] | null;
  allowedPaths?: string[] | null;
  contentLocale: SiteLang;
  responseLocale: SiteLang;
  /** The organization has fixed the colors and the typefaces. */
  brandLocked?: boolean;
}

/** Which requests come this way at all. */
function within(opts: RestyleOptions): 'site' | 'home' | null {
  if (opts.allowedPaths?.length) return null;
  if (!opts.scope?.length || opts.scope.includes('site')) return 'site';
  const home = opts.doc.pages[0]!.id;
  return opts.scope.every((s) => s === `page:${home}` || s === `scene:${home}`) ? 'home' : null;
}

/** `null` when the request is not about the 3D or the look: then nothing was spent, or only the question whether it is. */
async function restyle(
  opts: RestyleOptions,
  { aspects }: Asked,
  now: Sight,
  where: 'site' | 'home',
  totals = emptyTotals(),
): Promise<{ outcome: Outcome | null; totals: typeof totals }> {
  const { doc, contentLocale: lang, responseLocale: reply } = opts;
  const note = NOTE[reply];
  const notes: string[] = [];
  if (where === 'home') {
    // The mood belongs to all pages. The background of a single 3D view is a matter of the ordinary edit
    if (aspects.has('look'))
      return { outcome: { status: 'needs_input', questions: [note.scope], totals }, totals };
    const wide = (['dark', 'color'] as const).filter((a) => aspects.delete(a));
    if (!aspects.size) return { outcome: null, totals };
    if (wide.length) notes.push(note.scope);
  }
  const talk = restyleMessages(opts.instruction, now, aspects, doc, lang, reply);
  const text = await call(
    { ...opts, maxTokens: Math.min(opts.maxTokens, 1500) },
    talk,
    'site_look',
    totals,
  );
  let parsed;
  try {
    parsed = Answer.safeParse(extractJson(text));
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    return { outcome: null, totals };
  }
  if (!parsed.success || parsed.data.status === 'other') return { outcome: null, totals };
  if (parsed.data.status === 'needs_input')
    return { outcome: { status: 'needs_input', questions: parsed.data.questions, totals }, totals };
  const a = parsed.data;
  // What the 3D is called is text of the site, and says nothing that nobody has confirmed
  const alt =
    a.alt && !findUnsupportedClaims([{ path: 'alt', text: a.alt }], opts.facts).length
      ? a.alt
      : undefined;

  // Only what was asked for counts, whatever else the answer says
  const may = <T>(aspect: Aspect, value: T | undefined, old: T): T =>
    aspects.has(aspect) && value !== undefined ? value : old;
  const things = aspects.has('subjects')
    ? each(Subject, a.subjects ?? [])
        .filter((s, i, all) => all.findIndex((o) => o.item === s.item) === i)
        .slice(0, 3)
        .map(({ item, color, finish }): Chosen => ({ key: item, color, finish }))
    : [];
  const wanted = may('look', a.look, now.look);
  // The room is a look of its own: with another one its walls go too
  const leaves = now.show === 'room' && wanted !== 'showroom';
  const show = may(
    'show',
    a.show === 'room' && leaves ? undefined : a.show,
    leaves ? 'thing' : now.show,
  );
  const next: Sight = {
    look: show === 'room' ? 'showroom' : wanted,
    show,
    dark: may('dark', a.dark, now.dark),
    color: aspects.has('color') && a.color && isColor(a.color) ? a.color : now.color,
    subjects: [],
  };
  // What had the color of the site goes along with it
  const before = now.subjects.map((s) =>
    isColor(now.color) && near(s.color, now.color) ? { ...s, color: next.color } : s,
  );
  next.subjects = things.length ? things : before.length ? before : [{ key: 'knot' }];
  const same = {
    place: next.look === now.look && next.dark === now.dark && next.color === now.color,
    show: next.show === now.show,
  };
  if (same.place && same.show && !things.length) return { outcome: null, totals };

  const home = doc.pages[0]!;
  const input = {
    color: next.color,
    dark: next.dark,
    subjects: next.subjects,
    say: sayIn(lang),
    sectionIds: home.sections.filter((s) => s.type !== 'cta').map((s) => s.id),
  };
  const colors = same.place ? doc.theme.colors : lookColors(next.look, next.color, next.dark);
  const ops: EditOp[] = [];
  for (const page of doc.pages) {
    const first = page === home;
    if (!first && (where === 'home' || !page.scene || !isOurs(page.scene))) continue;
    // The 3D of another page belongs to this one only where it shows the same thing
    if (
      !first &&
      !thingsIn(page.scene!.objects ?? [], lang).things.some((t) => t.key === now.subjects[0]?.key)
    )
      continue;
    const built = first ? lookHome(next.look, input, next.show) : lookDetail(next.look, input);
    if (page.scene?.hotspots?.length) notes.push(note.spots);
    const put = thingsIn(built.objects ?? [], lang).things.map((t) => t.key);
    if (first && things.some((t) => !put.includes(t.key)) && next.show !== 'turn')
      notes.push(note.full);
    ops.push({
      op: 'set_scene',
      pageId: page.id,
      scene: sceneFor(
        page.scene,
        built,
        { place: same.place, show: first ? same.show : true },
        lang,
        (things.length && alt) || page.scene?.alt || doc.meta.name,
      ),
    });
  }
  if (!same.place)
    ops.push({
      op: 'update_theme',
      changes: {
        colors,
        ...(next.look !== now.look ? { typography: { ...TYPE[next.look] } } : {}),
      },
    });
  // Another look has another arrangement, and text beside 3D that follows it needs a column of its own
  const walks = (s: Sight) => s.show === 'scroll';
  for (const page of doc.pages) {
    const first = page === home;
    const anew = next.look !== now.look || (first && walks(next) !== walks(now));
    if (where === 'home' && !first) continue;
    const styles = anew
      ? lookStyles(
          first && walks(next) ? 'story' : next.look,
          page.sections.map((s) => s.type as Parameters<typeof lookStyles>[1][number]),
          { home: first, surface: colors.surface },
        )
      : [];
    page.sections.forEach((section, i) => {
      const old = section.style as Record<string, unknown> | undefined;
      if (anew) {
        const style = (styles[i] ?? {}) as Record<string, unknown>;
        const unset = Object.keys(old ?? {})
          .filter((k) => !(k in style) || k === 'mobile' || k === 'background')
          .map((k) => `style.${k}`);
        if (unset.length)
          ops.push({
            op: 'update_section',
            pageId: page.id,
            sectionId: section.id,
            changes: {},
            unset,
          });
        if (Object.keys(style).length)
          ops.push({
            op: 'update_section',
            pageId: page.id,
            sectionId: section.id,
            changes: { style },
          });
      } else if (
        !same.place &&
        section.style?.background?.kind === 'color' &&
        section.style.background.color === doc.theme.colors.surface
      )
        ops.push({
          op: 'update_section',
          pageId: page.id,
          sectionId: section.id,
          changes: { style: { background: { color: colors.surface } } },
        });
    });
  }
  const applied = applyOps(doc, ops);
  const changes = diffDocuments(doc, applied.document);
  return {
    outcome: {
      status: 'applied',
      ops,
      document: applied.document,
      changes,
      targets: applied.targets,
      summary:
        summaryOf(
          things,
          (['look', 'color', 'dark', 'show'] as const).filter((k) => next[k] !== now[k]),
          reply,
        ) ||
        localizedChanges(changes.slice(0, 1), reply)[0]?.label ||
        '',
      notes: [...new Set(notes)],
      totals,
    },
    totals,
  };
}

/** An edit in the conversation: the 3D and the look here, everything else by `edit`, both for what the request says. */
export async function runDesignEdit(
  opts: RestyleOptions,
  edit: (o: { doc: SiteDocument; instruction: string }) => Promise<Outcome>,
): Promise<Outcome> {
  const where = within(opts);
  const now = where && sightOf(opts.doc, opts.contentLocale);
  const things = now
    ? [
        ...now.subjects.flatMap((s) => [s.key, SUBJECT_MEANING[s.key].split('（')[0]!]),
        ...thingsAmong(opts.doc.pages[0]!.scene?.objects ?? [], sayIn(opts.contentLocale)).flatMap(
          (t) => t.names,
        ),
      ]
    : [];
  const wish = now ? asked(opts.instruction, things, where === 'site') : null;
  if (opts.brandLocked) for (const a of ['look', 'color', 'dark'] as const) wish?.aspects.delete(a);
  if (!where || !now || !wish?.aspects.size)
    return edit({ doc: opts.doc, instruction: opts.instruction });

  const { outcome: seen, totals } = await restyle(opts, wish, now, where);
  const sum = (o: Outcome): Outcome => ({
    ...o,
    totals: {
      calls: totals.calls + o.totals.calls,
      inputTokens: totals.inputTokens + o.totals.inputTokens,
      outputTokens: totals.outputTokens + o.totals.outputTokens,
      latencyMs: totals.latencyMs + o.totals.latencyMs,
    },
  });
  const others = async (o: { doc: SiteDocument; instruction: string }) => {
    try {
      return sum(await edit(o));
    } catch (err) {
      if (err instanceof AiError && err.usage)
        err.usage = {
          ...err.usage,
          inputTokens: totals.inputTokens + err.usage.inputTokens,
          outputTokens: totals.outputTokens + err.usage.outputTokens,
        };
      else if (err instanceof AiError) err.usage = totals;
      throw err;
    }
  };
  if (!seen) return others({ doc: opts.doc, instruction: opts.instruction });
  if (seen.status !== 'applied' || !wish.rest.length) return seen;

  const rest = wish.rest.join(opts.contentLocale === 'ja' ? '。' : '. ');
  const left = [...seen.notes, NOTE[opts.responseLocale].rest(rest)];
  let more: Outcome;
  try {
    more = await others({ doc: seen.document, instruction: rest });
  } catch (err) {
    if (!(err instanceof AiError) || opts.signal?.aborted) throw err;
    // What is done stays done
    return { ...seen, notes: left, totals: { ...totals, ...err.usage } };
  }
  if (more.status !== 'applied') return { ...seen, notes: left, totals: more.totals };
  return {
    ...more,
    ops: [...seen.ops, ...more.ops],
    changes: diffDocuments(opts.doc, more.document),
    targets: [...new Set([...seen.targets, ...more.targets])],
    summary: [seen.summary, more.summary].filter(Boolean).join(' '),
    notes: [...seen.notes, ...more.notes],
  };
}
