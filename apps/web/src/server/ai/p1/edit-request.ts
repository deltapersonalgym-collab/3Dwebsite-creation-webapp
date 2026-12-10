import type { SiteDocument } from '@mirai/site-schema';

/**
 * 部分修正の依頼の文を、決定的に「変える項目」「変えない項目」「読めない項目」「新しい文言」「対象を指す今の文言」
 * 「限定（だけ・only）」に分ける（P1-A-004 の 4 回目）。
 *
 * 3 回目までは、節の向きを決める手がかりがなければ「変える」とし（前・次の節の向きを引き継ぎ、文の最後は「変える」）、
 * 否定は動詞ごとの言い方（変更しないで・don't change など）を並べて読んでいた。そのため、並べていない言い方（「変更禁止」
 * 「must not be changed」「수정 금지」）や、区切りの決まらない置き換え（「to Design and Color」の Color）が、ほかの
 * 項目を変えてよい根拠になっていた（変えてよい範囲が広がる向きの誤り）。4 回目は向きを次の順で決める：
 *
 * 1. 新しい文言（かっこの中・かっこのない置き換え）を先に取り出す。中の言葉は項目・否定として読まない。区切りの決まらない
 *    置き換え（文言の後の「and + 項目の言葉」だけ）は、文言の候補を 2 つ持ち、後ろの項目は「読めない」にする
 * 2. 節に否定・保持・禁止の手がかり（not・never・no・without・keep・leave・prohibited、ない・ず・禁止・まま・維持、
 *    -지 마/않・금지・그대로・유지 など。動詞によらない形）があれば「変えない」。否定が優先する
 * 3. なければ、変える動詞・新しい文言があれば「変える」
 * 4. 項目の言葉と接続の言葉だけの節（「… and the button」「見出しと、」）は、隣の節の向きを引き継ぐ
 * 5. それ以外は「読めない」。読めない項目は、変える項目にも変えない項目にもしない（変えてよい根拠にしない）
 *
 * 結果は intent.ts・contract.ts の「編集の契約」（変えてよいパス・変えない項目・新しい文言）に使い、契約は推論の前に
 * 決めて、モデルの出力・直しで広げない。読み違えても、変える項目を狭める（確かめの質問・失敗になる）向きにしか
 * 働かない。開発用の固定のサイトと、ここで作った文だけで決めた（判定の集合の課題は開いていない）
 */

export type FieldKind =
  | 'heading'
  | 'subheading'
  | 'body'
  | 'ctaLabel'
  | 'ctaAction'
  | 'items'
  | 'image'
  | 'theme'
  | 'layout'
  | 'scene'
  | 'form'
  | 'price'
  | 'pageTitle'
  | 'navigation';

type SectionType = SiteDocument['pages'][number]['sections'][number]['type'];
export type SectionKind = Extract<
  SectionType,
  'hero' | 'features' | 'faq' | 'specs' | 'cases' | 'gallery'
>;
type Lang = 'ja' | 'en' | 'ko';

// 部品の種類の言い方（日本語・英語・韓国語）。ボタン・問い合わせ・本文は部品の種類を決めない（ページや項目の名前にも使う）ので含めない
export const SECTION_WORDS: [SectionKind, Record<Lang, string>, RegExp][] = [
  [
    'hero',
    { ja: 'メインビジュアル', en: 'hero', ko: '메인 비주얼' },
    /メインビジュアル|ヒーロー|\bhero\b|메인\s*비주얼|히어로/i,
  ],
  [
    'features',
    { ja: '特長', en: 'features', ko: '특징' },
    /特長|特徴|\bfeatures\b|\bfeature\s+section\b|특징|특장점/i,
  ],
  [
    'faq',
    { ja: 'よくある質問', en: 'FAQ', ko: '자주 묻는 질문' },
    /よくある質問|\bFAQs?\b|\bQ\s*&\s*A\b|frequently\s+asked|자주\s*묻는\s*질문/i,
  ],
  [
    'specs',
    { ja: '仕様', en: 'specs', ko: '사양' },
    /仕様|スペック|\bspec(?:s|ifications?)\b|사양|스펙/i,
  ],
  ['cases', { ja: '事例', en: 'case studies', ko: '사례' }, /事例|\bcase\s+stud(?:y|ies)\b|사례/i],
  ['gallery', { ja: 'ギャラリー', en: 'gallery', ko: '갤러리' }, /ギャラリー|\bgallery\b|갤러리/i],
];

/** 項目の名前（確認の質問・直しの依頼に使う） */
export const FIELD_LABEL: Record<FieldKind, Record<Lang, string>> = {
  heading: { ja: '見出し', en: 'heading', ko: '제목' },
  subheading: { ja: '小見出し', en: 'subheading', ko: '부제목' },
  body: { ja: '本文・説明', en: 'body text', ko: '본문' },
  ctaLabel: { ja: 'ボタンの文言', en: 'button label', ko: '버튼 문구' },
  ctaAction: { ja: 'ボタンのリンク先', en: 'button link', ko: '버튼 링크' },
  items: { ja: '項目', en: 'items', ko: '항목' },
  image: { ja: '画像', en: 'image', ko: '이미지' },
  theme: { ja: '色・フォント', en: 'colors and fonts', ko: '색상·글꼴' },
  layout: { ja: '並び・配置', en: 'layout', ko: '배치' },
  scene: { ja: '3D の演出', en: '3D scene', ko: '3D 연출' },
  form: { ja: 'フォーム', en: 'form', ko: '양식' },
  price: { ja: '価格', en: 'price', ko: '가격' },
  pageTitle: { ja: 'ページのタイトル', en: 'page title', ko: '페이지 제목' },
  navigation: { ja: 'メニュー', en: 'navigation', ko: '메뉴' },
};

/**
 * 印の種類。cta は「ボタン」「button」「버튼」だけの言い方（文言かリンク先か言っていない）：変えるときは文言（ボタンの
 * 文言の書き換え）、変えないときは文言とリンク先の両方（ボタン全体）として数える
 */
type Term = { k: 'F'; field: FieldKind | 'cta' } | { k: 'S'; type: SectionKind } | { k: 'B' };

/**
 * 項目・部品の種類・「全体」の言い方（日本語・英語・韓国語）。上から順に読み、読んだ所は印に置き換えるので、
 * 長い言い方（小見出し・ページのタイトル・ボタンのリンク先）を短い言い方（見出し・ボタン）より先に置く。
 * 「light」「ライト」だけは照明の会社の文言に多く、3D の照明の指示とは限らないので含めない（lighting・照明は含める）
 */
const VOCAB: [Term, RegExp][] = [
  [
    { k: 'F', field: 'pageTitle' },
    /(?:ページ|頁)の?\s*(?:名前|名|タイトル|題名)|(?:タブ|メニュー)の?\s*(?:名前|名|表示名|タイトル|項目)|\bpage\s+(?:title|name)s?\b|\b(?:tab|menu|navigation|nav)\s+(?:title|name|label|item)s?\b|페이지\s*(?:의\s*)?(?:이름|제목|명)|메뉴\s*(?:의\s*)?(?:이름|명|항목)|탭\s*(?:의\s*)?(?:이름|제목)/gi,
  ],
  [
    { k: 'F', field: 'ctaAction' },
    /\b(?:link|point|direct|send|route|redirect)\s+(?:the\s+|this\s+|our\s+|that\s+)?(?:primary\s+|main\s+|secondary\s+)?(?:buttons?|ctas?)\b|\b(?:buttons?|ctas?)\s+(?:should\s+)?(?:go|goes|link|links|point|points|lead|leads|navigate|navigates)\s+to\b|(?:ボタン|CTA)の?\s*(?:リンク先|リンク|行き先|遷移先|飛び先|URL)|リンク先|行き先|遷移先|\b(?:button|cta)(?:'s)?\s+(?:link|destination|target|url|href)s?\b|\blink\s+(?:target|destination)\b|\bdestination\b|\burl\b|\bhref\b|\blinks?\b|(?:버튼|CTA)\s*(?:의\s*)?(?:링크|이동\s*(?:할\s*)?(?:곳|페이지|위치)|연결\s*(?:페이지|대상)|URL)|링크|이동하는\s*곳|연결\s*페이지/gi,
  ],
  [
    { k: 'F', field: 'ctaLabel' },
    /(?:ボタン|CTA)の?\s*(?:文言|文字|テキスト|ラベル|表記|名前)|\b(?:primary\s+|secondary\s+|main\s+)?(?:buttons?|ctas?|call[\s-]to[\s-]actions?)(?:'s)?\s+(?:labels?|text|copy|wording|captions?)\b|(?:버튼|CTA)\s*(?:의\s*)?(?:문구|텍스트|글자|라벨|이름)/gi,
  ],
  [
    { k: 'F', field: 'cta' },
    /ボタン|CTA|行動喚起|\b(?:primary\s+|secondary\s+|main\s+)?(?:buttons?|ctas?|call[\s-]to[\s-]actions?)\b|버튼/gi,
  ],
  [
    { k: 'F', field: 'subheading' },
    /小見出し|サブ見出し|サブタイトル|副題|サブコピー|リード文|\bsub-?(?:headings?|headlines?|titles?)\b|\btaglines?\b|\bstraplines?\b|부제목|부제|소제목|서브\s*타이틀/gi,
  ],
  [
    { k: 'F', field: 'heading' },
    /見出し(?:の?\s*(?:文言|文字|テキスト|表記|言葉|コピー))?|ヘッドライン|キャッチコピー|\b(?:headings?|headlines?)(?:\s+(?:text|copy|wording))?\b|제목(?:\s*(?:의\s*)?(?:문구|텍스트|글자))?|헤드라인|표제/gi,
  ],
  [
    { k: 'F', field: 'body' },
    /本文|説明文?|文章|テキスト|コピー|\bbody(?:\s+(?:text|copy))?\b|\bdescriptions?\b|\bparagraphs?\b|\bblurbs?\b|\btext\b|\bcopy\b|본문|설명(?:\s*문구)?|텍스트|문구/gi,
  ],
  [
    { k: 'F', field: 'items' },
    /項目|箇条書き|リスト|\bitems?\b|\bbullets?(?:\s+points?)?\b|\blist\b|\bentries\b|\bcards?\b|항목|목록|리스트/gi,
  ],
  [
    { k: 'F', field: 'image' },
    /背景画像|画像|写真|イメージ|アイコン|動画|ロゴ|\bbackground\s+(?:image|photo|picture)s?\b|\bimages?\b|\bphotos?\b|\bpictures?\b|\bicons?\b|\blogos?\b|\bvideos?\b|배경\s*이미지|이미지|사진|아이콘|로고|동영상/gi,
  ],
  [
    { k: 'F', field: 'theme' },
    /配色|背景色?|色|カラー|フォント|書体|文字サイズ|サイズ|太字|余白|デザイン|\bbackground(?:\s+colou?r)?\b|\bcolou?rs?\b|\bfonts?\b|\btypefaces?\b|\btypography\b|\bsize\b|\bbold\b|\bspacing\b|\bpadding\b|\bmargins?\b|\bstyle\b|\btheme\b|\bdesign\b|배경색?|색상?|컬러|글꼴|폰트|크기|굵게|여백|디자인|스타일|테마/gi,
  ],
  [
    { k: 'F', field: 'layout' },
    /並び|順番|順序|位置|配置|レイアウト|\border\b|\bpositions?\b|\blayout\b|\barrangement\b|순서|위치|배치|레이아웃/gi,
  ],
  [
    { k: 'F', field: 'scene' },
    /3D|立体|回転|回(?=し|さ|す|せ|そ|っ)|速さ|速度|スピード|照明|ライティング|カメラ|演出|アニメーション|モーション|속도|\b3d\b|\bscenes?\b|\brotat\w*|\bspin\w*|\blighting\b|\bcamera\b|\banimations?\b|\bmotion\b|회전|조명|라이팅|카메라|연출|애니메이션|모션/gi,
  ],
  [
    { k: 'F', field: 'form' },
    /フォーム|入力欄|送信後の?\s*(?:文|メッセージ|表示)|完了(?:の)?\s*(?:メッセージ|文)|\bforms?\b|\binput\s+fields?\b|\b(?:success|thank[\s-]you|confirmation)\s+message\b|양식|입력란|폼|완료\s*메시지|감사\s*메시지/gi,
  ],
  [{ k: 'F', field: 'price' }, /価格|料金|値段|金額|\bprices?\b|\bpricing\b|가격|요금/gi],
  [
    { k: 'F', field: 'navigation' },
    /メニュー|ナビゲーション|ナビ|\bmenu\b|\bnavigation\b|\bnav\b|메뉴|내비게이션/gi,
  ],
  [
    { k: 'B' },
    /全体|全部|すべて|全て|ほか|他の|他は|他も|その他|それ以外|残り|\beverything(?:\s+else)?\b|\bnothing\s+else\b|\banything(?:\s+else)?\b|\bthe\s+rest\b|\b(?:all\s+(?:the\s+)?)?other\s+(?:parts?|fields?|sections?|elements?|content|text|things?)\b|\bwhole\s+(?:page|section|site)\b|전체|전부|모두|다른|나머지|그\s*외/gi,
  ],
  ...SECTION_WORDS.map(
    ([type, , re]) => [{ k: 'S', type }, new RegExp(re.source, 'gi')] as [Term, RegExp],
  ),
];
// 印：\uE000 + 種類 + 番号 + \uE001。F 項目・S 部品の種類・B 全体・R 新しい文言・T 対象を指す今の文言
// （「私たちについて」の本文・the "Shop now" button の、かっこの中）
const MARK = /\uE000([FSBRT])(\d+)\uE001/g;
const FS = '\uE000[FS]\\d+\uE001';
// 置き換えの文言は項目の言葉に付くものだけを読む（部品の種類「特長をメインビジュアルの上に」は置き換えではない）
const F = '\uE000F\\d+\uE001';
const R = '\uE000R\\d+\uE001';
const NOUN = '\uE000[FSBT]\\d+\uE001';
const mark = (k: string, i: number) => `\uE000${k}${i}\uE001`;

// かぎかっこ・二重かぎ・引用符の中（新しい文言）。単引用符は英語の語の中のアポストロフィ（don't）を除く（韓国語・日本語の
// 助詞は閉じの後に続いてよい：'새로운 빛'으로）
const QUOTED =
  /「([^」]*)」|『([^』]*)』|"([^"]*)"|“([^”]*)”|《([^》]*)》|〈([^〉]*)〉|‘([^’]*)’|(?<![A-Za-z0-9])'([^'\n]+?)'(?![A-Za-z0-9])/gu;

// ---- かっこのない置き換え ----
// 英語：置き換えの終わりは、句読点、または次の節の始まり（but・while・leaving など。and は後に指示・項目が続くときだけ）
const EN_STOP = `\\s+[—–]\\s*|\\s+-\\s+|\\s*[()（）]|\\s+(?:but|while|whereas|without|except|leaving|keeping|then|so\\s+that|because|please)\\b|\\s+and\\s+(?=(?:the|its|our|this|that|a|an|leave|keep|don'?t|do|never|make|change|set|update|also|please|move|add|remove|delete|then|use|put|replace|rename|${FS}))`;
const EN_REPLACE = new RegExp(
  `(${F}(?:\\s+(?:text|copy|wording|label|line))?\\s*(?:\\bto\\b|\\binto\\b|\\bas\\b|\\bwith\\b|:|=|→|->|\\bshould\\s+(?:be|say|read)\\b|\\b(?:to\\s+)?(?:say|read)s?\\b)\\s*)((?:(?!${EN_STOP})[^.;!?\\n,])+?)(?=${EN_STOP}|\\s*[.;!?\\n,]|\\s*$)`,
  'gi',
);
const EN_REPLACE_BEFORE = new RegExp(
  `(\\b(?:use|put)\\s+)([^.;!?\\n,]+?)(\\s+(?:as|for|in|into)\\s+(?:the\\s+|our\\s+|a\\s+)?(?:new\\s+)?${F})`,
  'gi',
);
// 「as is」「the same」のように、置き換えではなく「変えない」の言い方
const EN_NOT_REPLACEMENT =
  /^(?:is|it\s+is|it\s+was|they\s+are|before|the\s+same(?:\s+as\s+before)?|unchanged|untouched|intact|well|usual)\b/i;
// 置き換えの文言の後の「and + 項目の言葉」だけ（動詞・新しい文言が続かない）：文言の一部か別の項目か決まらない
// （「Change only the heading to Design and Color」）。文言の候補を 2 つ持ち、後ろの項目は変える項目にしない
const DET = '(?:(?:the|its|our|their|this|a|an)\\s+)?';
const AMBIGUOUS_TAIL = new RegExp(
  `(${R})(\\s+(?:and|&|plus)\\s+${DET}${FS}(?:\\s*(?:,|and|&|or)\\s*${DET}${FS})*)(?=\\s*(?:$|[.;!?\\n])|\\s+(?:and|&)\\s+\uE000B\\d+\uE001)`,
  'gi',
);
// 日本語・韓国語：「見出しを新しい光に変えて」「제목을 새로운 빛으로 바꿔」。新しい文言は、項目＋助詞（を・は・
// 을・는 など）をまたがない（「見出しを短くして、ボタンを…」の「ボタン」を文言にしない）。だけ・のみ・만 も項目に付く
const JA_PARTICLE = '(?:を|は|が|も|だけ(?:を|は)?|のみ(?:を|は)?)';
const KO_PARTICLE = '(?:을|를|은|는|이|가|도|만(?:을|를|은)?)';
// 新しい文言がまたがない、項目に付く助詞（目的・題目）。主語の助詞（が・이・가）は文言の中にもある（「照明が映える店」）
const JA_OBJECT = '(?:を|は|も)';
const KO_OBJECT = '(?:을|를|은|는|도)';
const SOV_REPLACE: Record<'ja' | 'ko', RegExp> = {
  ja: new RegExp(
    `(${F}(?:の?\\s*(?:文言|文字|テキスト|表記|言葉|ラベル))?\\s*${JA_PARTICLE}\\s*)((?:(?!${FS}\\s*${JA_OBJECT})[^。！？!?\\n、，,])+?)(\\s*(?:に|へ|と|で))(?=\\s*(?:変え|変更|書き換え|書きかえ|直し|直して|修正|差し替え|置き換え|して|する|します|お願い|なる|設定|[、，,。]|$))`,
    'g',
  ),
  ko: new RegExp(
    `(${F}(?:\\s*의)?(?:\\s*(?:문구|텍스트|글자|라벨))?\\s*${KO_PARTICLE}\\s*)((?:(?!${FS}\\s*${KO_OBJECT})[^.!?\\n,，、])+?)(\\s*(?:으로|로|라고))(?=\\s*(?:바꿔|바꾸|바뀌|변경|수정|고쳐|고치|교체|해|하|설정|[,，、.]|$))`,
    'g',
  ),
};
const SOV_COLON = new RegExp(`(${F}\\s*[:：]\\s*)([^、，,。.;\\n]+?)(?=[、，,。.;\\n]|$)`, 'g');
// 「そのまま」「그대로」のような「変えない」の言い方は、置き換えの文言ではない
const SOV_NOT_REPLACEMENT =
  /^(?:そのまま|今のまま|現状のまま|元のまま|もとのまま|このまま|現状|元通り|今まで通り|同じ|なし|そのままの状態|그대|이대|현재대|지금대|원래대|기존대|그대로|이대로|현재대로|지금대로|원래대로|기존대로)$/;
// 否定の述語で終わる値（「ボタンは変更しないで」の「変更しない」）は、置き換えの文言ではない。「変わらない光」のように
// 名詞で終わる文言は文言のまま
const NEGATED_PREDICATE =
  /(?:[ぁ-ん](?:ない|なく|ず|ません)|禁止|不要|不可|厳禁|NG|ダメ|だめ|まま|維持|固定|지\s*(?:마|말|않)\S*|않\S*|금지|불가|그대로|유지)$/;
// 新しい文言ではなく、対象を指す今の文言（「私たちについて」の本文・the "Shop now" button・'회사 소개' 섹션）
const REFERENCE = new RegExp(
  `(${R})(?=\\s*(?:の|'s|의)?\\s*${FS}|\\s*(?:の\\s*)?(?:部品|セクション|ブロック|部分|欄|カード)|\\s+(?:section|block|part|area|card)s?\\b|\\s*(?:의\\s*)?(?:섹션|블록|부분|영역))`,
  'g',
);
// 英語の「the body of "私たちについて"」「the heading in "Our story"」：項目の言葉の後の of・in の後のかっこは対象を指す
const REFERENCE_AFTER = new RegExp(
  `(${FS}\\s+(?:of|in|on|under|from)\\s+(?:the\\s+)?)(${R})`,
  'gi',
);

// ---- 節の向き：否定・保持の手がかりを先に読む（どの動詞の否定かによらない） ----
// 「変えない」の手がかりがあれば、節の項目は変えない（変えてよい根拠にしない）。英語：not・n't・never・no・without・
// unchanged・keep・leave・preserve・must not・prohibited・forbidden など
const EN_NEG =
  /\b(?:not|never|no|none|nothing|neither|nor|without|cannot)\b|n['’]t\b|\b(?:unchanged|untouched|intact|unaltered|unmodified|as[\s-]is|as\s+(?:it|they)\s+(?:is|are|was|were)|the\s+same|as\s+before|in\s+place|off[\s-]limits|hands[\s-]off)\b|\b(?:keep|keeps|keeping|kept|leave|leaves|leaving|preserve[sd]?|preserving|retain(?:s|ed|ing)?|maintain(?:s|ed|ing)?|stays?|stayed|staying|remains?|remained|remaining|lock(?:s|ed)?|freeze|frozen|prohibit\w*|forbid\w*|disallow\w*|avoid\w*|refrain\w*|exclud\w*|protect\w*)\b/i;
// 「keep it short」「keep the heading under 20 characters」は、短くする（変える）指示
const EN_KEEP_AS_CHANGE =
  /\bkeep(?:s|ing)?\s+(?:it|them|this|that|(?:the\s+)?\S+)\s+(?:short|shorter|brief|concise|simple|clear|tight|under|below|within)\b/i;
const EN_VERBS = [
  'change',
  'set',
  'update',
  'rename',
  'replace',
  'make',
  'made',
  'edit',
  'modify',
  'modified',
  'rewrite',
  'rewrote',
  'reword',
  'rephrase',
  'shorten',
  'lengthen',
  'translate',
  'fix',
  'correct',
  'adjust',
  'switch',
  'swap',
  'turn',
  'use',
  'tweak',
  'revise',
  'improve',
  'add',
  'insert',
  'append',
  'remove',
  'delete',
  'drop',
  'hide',
  'unhide',
  'show',
  'move',
  'put',
  'write',
  'refresh',
  'polish',
  'simplify',
  'simplified',
  'expand',
  'condense',
  'retitle',
  'say',
  'read',
  'point',
  'link',
  'direct',
  'send',
  'route',
  'redirect',
  'tighten',
  'soften',
  'brighten',
  'darken',
  'lighten',
  'stop',
  'pause',
  'slow',
  'speed',
  'raise',
  'lower',
  'increase',
  'decrease',
  'reduce',
  'enlarge',
  'trim',
  'cut',
  'reorder',
  'rearrange',
  'capitalize',
  'become',
  'create',
  'build',
  'built',
  'include',
  'introduce',
  'mention',
  'highlight',
  'emphasize',
  'emphasise',
  'redesign',
  'restyle',
  'recolor',
  'recolour',
  'rotate',
  'spin',
  'animate',
  'align',
  'center',
  'centre',
  'resize',
  'clean',
  'give',
];
const EN_CHANGE = new RegExp(
  `\\b(?:${EN_VERBS.join('|')})(?:s|d|ed|es|ing|n)?\\b|\\bshould\\s+(?:be|say|read)\\b|\\bneeds?\\s+to\\s+be\\b|\\bplease\\b|${R}`,
  'i',
);
// 限定（only・だけ・のみ・만・뿐）：この依頼で変えるのは名指しした項目・部品だけ
const EN_ONLY = /\b(?:only|just|solely|exclusively)\b/i;
const EN_EXCEPT = /^\s*(?:except(?:\s+for)?|apart\s+from|other\s+than|but\s+not)\b/i;
const EN_SPLIT =
  /\s*[,，()（）]\s*|\s+[—–]\s*|\s+-\s+|\s+(?=(?:and|but|while|whereas|however|though|although|without|except|apart\s+from|other\s+than|leaving|keeping|then|so\s+(?:that|it|they|the)|because|since|which)\b)|\s+(?=&\s)/i;
// 比べる相手（「…と同じに」「make the heading match the subheading」「… 처럼」）の項目は、変える項目ではない
const EN_COMPARE =
  /\b(?:like|than|match(?:es|ing)?|same\s+as|similar\s+to|consistent\s+with|in\s+line\s+with)\b/i;
// 英語の、項目の言葉と接続の言葉だけの節（「… and the button」）：前の節の向きを引き継ぐ
const EN_COORD = new RegExp(
  `^(?:\\s|,|/|&|\\b(?:and|or|plus|also|the|its|our|their|this|that|these|those|both|all|either|too|as\\s+well(?:\\s+as)?)\\b|${NOUN})*$`,
  'i',
);

// 日本語：動詞の否定（ない・ず・ません）と、禁止・保持の言葉。「少ない」「なくして（消す）」「まず」は含めない
const JA_NEG = new RegExp(
  [
    '(?<=[ぁ-ん])(?:ない|なかっ|ません)',
    '(?<=[ぁ-ん])なく(?![しす])',
    '(?<=[かがさざただなばまらわえけげせぜてでねべめれ])ず(?![つっ])',
    '禁止|不可|不要|厳禁|無用|ダメ|だめ|駄目|NG',
    'まま|維持|保持|固定|据え置|キープ|残し|残す|保っ|保つ|現状|元通り',
  ].join('|'),
);
const JA_CHANGE = new RegExp(
  [
    R,
    '変え|変更|書き換え|書きかえ|直し|直す|修正|差し替え|置き換え|入れ替え|取り替え|更新|編集|設定|調整|改善|整え',
    '翻訳|訳し|追加|足し|足す|加え|載せ|入れ|削除|消し|消す|なくし|無くし|外し|非表示|隠し|移動|並べ替え|表示|止め',
    '短く|長く|大きく|小さく|明るく|暗く|強く|弱く|速く|遅く|にして|くして|して|する|します|しよう|しましょう',
    'お願い|ください|下さい|したい|ほしい|欲しい|たい$|て(?:ね|よ)?$|んで$',
  ].join('|'),
);
// 韓国語：-지 마/말/않・안・못・금지・그대로・유지 など
const KO_NEG =
  /지\s*(?:마|말|않)|않[는아았을고게다]|(?:^|\s)안\s+|(?:^|\s)못\s+|못\s*하|금지|불가|불필요|필요\s*없|그대로|이대로|현재대로|지금대로|원래대로|기존대로|유지|보존|고정|두세요|둬|두고|둡니다|놔두|놔둬|남겨|남기|없이/;
const KO_CHANGE = new RegExp(
  [
    R,
    '바꿔|바꾸|바꿉|변경|수정|고쳐|고치|교체|업데이트|줄여|늘려|짧게|길게|크게|작게|밝게|어둡게|추가|삭제|없애|지워|숨겨|숨기|이동|옮겨|넣어|번역|설정|연결|멈춰',
    // 「해요」「해」は、単独・「…게/도록 해요」だけ（「중요해요」「필요해요」など、하다 の形容詞は変える言葉にしない）
    '해\\s*주|해줘|주세요|줘|하세요|(?:(?<![가-힣])|게\\s*|도록\\s*)해요|바랍니다|부탁|합시다|하자|(?:(?<![가-힣])|게\\s*|도록\\s*)해$',
  ].join('|'),
);
// 今ある文言を作り変える言葉（変えて・直して・短く・shorten・rewrite・줄여 など）。値を入れる言葉（set・make・use・
// 設定・と書いて・라고 해）は含めない。「ボタンの文言「資料を請求」を短くして」のかっこが今の文言を指すかの手がかり
// （置き換えの形でないかっこだけ。contract.ts で今の文言と同じときだけ、新しい文言として検査しない）
const TRANSFORM: Record<Lang, RegExp> = {
  en: new RegExp(
    `\\b(?:${EN_VERBS.filter((v) => !/^(?:set|make|use|put|call|name|rename|title|label|write|say|read|give|keep|leave)$/.test(v)).join('|')})(?:s|d|ed|es|ing|n)?\\b`,
    'i',
  ),
  ja: /変え|変更|書き換え|書きかえ|直し|直す|修正|差し替え|置き換え|入れ替え|取り替え|更新|編集|調整|改善|整え|翻訳|訳し|短く|長く|大きく|小さく|強く|弱く/,
  ko: /바꿔|바꾸|바꿉|변경|수정|고쳐|고치|교체|업데이트|줄여|늘려|짧게|길게|크게|작게|번역/,
};
const ASSIGN: Record<Lang, RegExp> = {
  en: /\b(?:set|make|use|put|call|name|rename|title|label|write|say|read)s?\b/i,
  ja: /設定|と書|として|という(?:文言|表記|名前)に/,
  ko: /설정|라고\s*(?:해|써|적)/,
};
// 「…を保ったまま」「…を変えずに」「…는 유지하면서」「…지 않고」：従属の節の終わり（「そのままにして」「変えずにおいて」は
// 述語なので含めない：後ろに、今ある文言を作り変える言葉が続くときだけ従属の節として分ける）
const SUB_END: Record<'ja' | 'ko', RegExp> = {
  ja: /(?:まま(?:で)?|ずに)(?![にでしすさ])/g,
  ko: /(?:면서|채로?|않고|두고)(?=\s|$|[,，、])/g,
};
const SUB_OBJECT: Record<'ja' | 'ko', RegExp> = {
  ja: /(?:を|は|も)(?=\s*[^をはも\s])/g,
  ko: /(?:을|를|은|는|도)(?=\s)/g,
};

// 「…以外」「except …」「… 말고」（「바꾸지 말고」の 말고 は否定）。빼고・제외하고・외에 は「ほかの全体」を含める
const SOV_EXCEPT = /以外|(?<!지\s*)말고|빼고|제외하고|이외에는|이외에|외에는|외에/;
const NOT_REST = /^말고$/;
const SOV_ONLY = new RegExp(`${NOUN}\\s*(?:の\\s*)?(?:だけ|のみ|만|뿐)`);
/**
 * 依頼の単位の限定の手がかり（P1-A-004 の 5 回目）：項目の言葉に付かなくても、限定の言葉（only・just・だけ・のみ・만・
 * 뿐）があれば、依頼は限定した依頼（変える項目が決まらなければ確かめる。範囲を狭めない契約にしない）。かっこの中は読まない。
 * 「not only」「できるだけ」「だけど」「だけでなく」「하지만」「뿐만 아니라」は限定でない
 */
const ONLY_CUE: RegExp[] = [
  /(?<!\bnot\s+)\b(?:only|just|solely|exclusively|merely)\b(?!\s+(?:like|as)\b)/i,
  /(?<!できる|出来る)(?:だけ|のみ)(?!ど|れど|でなく|じゃなく|ではなく|ならず)/,
  /(?<=[가-힯])(?<!지)만(?=$|[\s.,!?、。]|을|를|은|는|이|으로|요|해|하|바꿔|바꾸|변경|수정|고쳐|조정|좀|더)|뿐(?!\s*만\s*아니라)/,
];
const SOV_COMPARE =
  /^\s*(?:と同じ|のよう|みたい|に合わせ|と揃え|に揃え|と同様|처럼|같이|와\s*같|과\s*같|에\s*맞춰|에\s*맞게|와\s*동일|과\s*동일)/;
// 助詞・接続の言葉だけ（述語がない）：次の節の述語を引き継ぐ（「見出しと、ボタンを変えて」の「見出しと」）
const SOV_PARTICLES =
  /^(?:\s|を|は|が|も|に|へ|で|と|や|の|・|及び|および|ならびに|だけ|のみ|와|과|랑|이랑|하고|및|그리고|을|를|은|는|이|가|도|에|로|으로|의|만|뿐)*$/;
// 「なくても」「まず」のように否定の形でも否定でない言葉、「don't forget to」：手がかりにしない
const NEUTRAL = [
  /\b(?:don'?t|do\s+not|never)\s+forget\s+to\b/gi,
  /\bnot\s+only\b/gi,
  /\bno\s+matter\b/gi,
  /\bwhether\s+or\s+not\b/gi,
  /忘れずに|まず|必ず|少しずつ|いずれ|ずっと/g,
  /잊지\s*말고/g,
];

// 文言の書き換えでない変更（追加・削除・移動・非表示）
const STRUCTURE: [Structure, RegExp][] = [
  [
    'add',
    /追加|足し|足す|加え|載せ|\b(?:add|adds|added|adding|insert\w*|append\w*)\b|추가|넣어|넣고|더해/i,
  ],
  [
    'remove',
    /削除|消し|消す|なくし|無くし|外し|取り除|\b(?:remove\w*|delete\w*|drop\w*)\b|삭제|없애|지워|지우/i,
  ],
  [
    'move',
    /移動(?!先)|並べ替え|順番を|一番上|一番下|先頭|最後尾|\b(?:move\w*|reorder\w*|rearrange\w*)\b|\b(?:to|at)\s+the\s+(?:very\s+)?(?:top|bottom)\b|\bfirst(?=\s*(?:(?:on|in|for)\s+(?:mobile|smartphones|cell phones|small screens|desktops?|laptops|large screens|wide screens)\b|[.!?]?\s*$))|옮겨|순서|맨\s*위|맨\s*아래/i,
  ],
  ['hide', /非表示|隠し|見せない|\b(?:hide|hides|hidden|unhide\w*)\b|숨기|숨겨/i],
];
// ボタンの行き先の動詞（「ボタンを製品ページにつなげて」「point the button to …」）：ボタンだけの言い方を行き先として読む
const ACTION_CUE =
  /リンク|つなげ|繋げ|飛ば|遷移|行き先|飛び先|\b(?:link\w*|point\w*|go|goes|lead\w*|direct\w*|send\w*|route\w*|redirect\w*|navigat\w*)\b|연결|링크|이동하/i;

export type Structure = 'add' | 'remove' | 'move' | 'hide';

/**
 * 端末（P1-A-004 の 6 回目）。依頼が端末を名指ししたら、その端末だけの変更として読む（スマホの並び・表示、3D のスマホの
 * 設定）。端末ごとに分けられない項目（文言・色・部品の追加や削除）に端末を付けた依頼は、契約で確かめる。かっこの中・
 * 新しい文言の中は読まない。phone・computer は「phone number」と区別するため、「on my phone」「for the computer」の
 * ように前置詞の付いた形だけを端末として読む
 */
export type Device = 'mobile' | 'desktop';
const DEVICE_WORDS: [Device, RegExp][] = [
  [
    'mobile',
    /スマホ|スマートフォン|モバイル|携帯(?:電話)?(?!番号)|(?<![A-Za-z])(?:mobile|smartphones?|cell\s*phones?|small\s+screens?|(?:on|for)\s+(?:(?:my|a|the|your|their|our)\s+)?phones?)(?![A-Za-z])|모바일|스마트폰|휴대폰|핸드폰/gi,
  ],
  [
    'desktop',
    /パソコン|デスクトップ|(?<![A-Za-z])(?:PC|PCs|desktops?|laptops?|large\s+screens?|wide\s+screens?|(?:on|for)\s+(?:(?:my|a|the|your|their|our)\s+)?computers?)(?![A-Za-z])|데스크톱|데스크탑|컴퓨터|노트북/gi,
  ],
];
/** 端末の言い方と、続く助詞（「スマホでの」「모바일에서」）。日本語・韓国語の節の区切りでは、助詞と同じに読む */
const DEVICE_JOIN = new RegExp(
  `(?:${DEVICE_WORDS.map(([, re]) => re.source).join('|')})(?:\\s*(?:版|向け|の?表示|の?画面|용|화면))?(?:\\s*(?:で|では|での|にて|에서|에서는|에서의))?`,
  'gi',
);
export function devicesIn(text: string): Device[] {
  return DEVICE_WORDS.filter(([, re]) => new RegExp(re.source, re.flags).test(text)).map(
    ([d]) => d,
  );
}
/** 並び・表示（layout）のどの面か：順番（order）・表示（hidden）。配置・レイアウトだけの言い方は両方 */
export type LayoutAspect = 'order' | 'hidden';
const LAYOUT_ORDER =
  /並び|順番|順序|位置|先頭|一番上|一番下|最初|最後|\b(?:order|orders|ordering|position|positions|arrangement|sequence|top|bottom|first|last|above|below|before|after)\b|순서|위치|맨\s*위|맨\s*아래|처음|마지막|위로|아래로/i;
const LAYOUT_HIDE =
  /非表示|隠|見せない|表示しない|\b(?:hide|hides|hidden|unhide\w*|visible|visibility|invisible)\b|숨기|숨겨|안\s*보이|보이지\s*않/i;
const LAYOUT_GENERIC = /配置|レイアウト|\blayout\b|배치|레이아웃/i;
/**
 * ほかの項目すべて（「ほかの項目も」「all other fields」「나머지 항목」）。限定（だけ・only）と一緒に「変える」の節に
 * あれば、依頼は食い違う（P1-A-004 の 6 回目）。全体の広さ（ページ全体・すべての見出し）は含めない
 */
const OTHERS =
  /ほか|他の|他は|他も|その他|それ以外|残り|\beverything\b|\banything\b|\bthe\s+rest\b|\bother\s+(?:parts?|fields?|sections?|elements?|content|text|things?)\b|다른|나머지|그\s*외/i;

/** 新しい文言（置き換えの値）。候補が 2 つ以上のときは、区切りが決まらない（どれでもよい） */
export interface Literal {
  /** 文言を入れる項目（決まらないときは null） */
  field: FieldKind | null;
  values: string[];
  /** かぎかっこ・引用符の中（区切りがはっきりしている） */
  quoted: boolean;
  /**
   * 置き換えの形（「見出しを「…」に」「to "…"」「"…"로」・項目の後のコロン）で入れる項目が決まった文言。false は、
   * 節の変える項目が 1 つなので、その項目の文言とみなしたもの（「ボタンの文言「資料を請求」を短くして」の「資料を
   * 請求」は、今の文言を指していることがある）
   */
  placed?: boolean;
  /** 節に、文言のほかに変える言葉（変えて・短く・shorten・줄여 など）がある */
  verbal?: boolean;
}

export interface EditRequest {
  /** 変えるように頼まれた項目（「変える」の手がかりがある節の項目だけ） */
  modify: FieldKind[];
  /** 変えないように頼まれた項目（否定・保持・禁止の手がかりがある節の項目） */
  keep: FieldKind[];
  /** 名指ししたが、変えるのか変えないのか読めなかった項目（変えてよい根拠にしない） */
  unresolved: FieldKind[];
  /** 「変える」と「変えない」の両方を頼まれた項目（確かめる） */
  conflicts: FieldKind[];
  /** 限定（only・だけ・のみ・만）した項目（「…以外は変えないで」の項目を含む） */
  exclusive: FieldKind[];
  /** 限定した部品の種類（「特長だけ」） */
  exclusiveSections: SectionKind[];
  /** 「ほかは変えないで」「everything else unchanged」「以外は変えないで」 */
  protectRest: boolean;
  /**
   * 依頼の単位の限定（only・だけ・만 が、項目の言葉に付かなくても。「Only make it brighter」）。変える項目が決まらなければ
   * 確かめる（P1-A-004 の 5 回目）
   */
  exclusiveCue: boolean;
  /** 「変える」の節で名指しした部品の種類（場所の指定） */
  sections: SectionKind[];
  /** 変えないように頼まれた部品の種類（「特長はそのまま」） */
  keepSections: SectionKind[];
  /**
   * 変えるとも変えないとも読めない節で名指しした部品の種類（「The features section is sacred」）。変えてよい根拠にも
   * 守る根拠にもしない（契約で、その部品を変えてよい範囲に含めるなら確かめる。P1-A-004 の 5 回目）
   */
  unresolvedSections: SectionKind[];
  /** 対象を指す今の文言（「私たちについて」の本文の「私たちについて」） */
  references: string[];
  /** 新しい文言（かっこの中と、かっこのない置き換え。後方互換のため値だけ） */
  replacements: string[];
  /** 「変える」の節の新しい文言と、入れる項目 */
  literals: Literal[];
  /** 「全体」「ほか」「everything」など、範囲の広い変更 */
  broad: boolean;
  /** 追加・削除・移動・非表示など、項目の文言の書き換えでない変更 */
  structural: boolean;
  structure: Structure[];
  /** 「変える」の節の文（新しい文言を除く。ページの追加などの読み取りに使う） */
  changeText: string;
  /** かっこのない新しい文言（区切りを推し量ったもの）。確かめの質問で、かっこで囲むように頼む */
  inferredLiterals: string[];
  /** かっこで示した文言がある */
  hasQuoted: boolean;
  /** 変える（または向きの読めない）節で名指しした端末（P1-A-004 の 6 回目） */
  devices: Device[];
  /** 変えないように頼まれた端末（「PC はそのまま」） */
  keepDevices: Device[];
  /** 並び・表示の変更の面（順番・表示）。並び・表示の言葉がなければ空 */
  layoutAspects: LayoutAspect[];
  /**
   * 「変える」の節で名指しした項目ごとの、追加・削除・移動・非表示の言葉（同じ節のもの）。cta はボタンだけの言い方
   * （ボタンそのもの）で、ctaLabel・ctaAction はボタンの文言・リンク先の言い方（P1-A-004 の 6 回目：項目の削除と
   * ボタンそのものの削除を分ける）
   */
  fieldOps: Partial<Record<FieldKind | 'cta', Structure[]>>;
  /** 「変える」の節の、ほかの項目すべて（「ほかの項目も」「all other fields」） */
  broadOther: boolean;
}

interface Piece {
  term?: Term;
  text: string;
  /** 新しい文言を入れる項目（置き換えの形から決まったもの） */
  field?: FieldKind;
  /** 区切りの決まらない文言の候補（「Design and Color」と「Design」） */
  values?: string[];
  /** 区切りの決まらない文言に含めた、後ろの項目の言葉 */
  absorbed?: FieldKind[];
  quoted?: boolean;
}

type Pol = 'keep' | 'change' | null;
interface Unit {
  text: string;
  pol: Pol;
  lang?: Lang;
  /**
   * 「…を保ったまま」「…を変えずに」「…는 유지하면서」のような従属の節（日本語・韓国語）。この節の項目は節の向き
   * （変えない）だが、前の述語のない節には、後ろに主な述語の節があればそちらの向きを引き継がせる
   */
  sub?: boolean;
  /** 向きを引き継いだ節の文（述語の言葉を読む） */
  predText?: string;
  /**
   * 「変える」の手がかりがかっこの文言だけで、後ろに述語のない節（「主ボタンの文「…」を、」）。後ろの主な述語の節が
   * 項目を名指ししない述語だけ（「書き換えて」「変えないで」）なら、その向きと述語を引き継ぐ
   */
  weak?: boolean;
  /** 述語がなく、前（英語）・次（日本語・韓国語）の節の向きを引き継ぐ */
  inherit?: boolean;
  /** 限定の手がかり（only・だけ・のみ・만）がある */
  only?: boolean;
  /** 「…以外」「except …」：項目は逆の向き。rest は「ほかの全体」を含める */
  except?: boolean;
  rest?: boolean;
  /** 比べる相手の項目（変える項目ではない）の印 */
  compareFrom?: number;
}

/** 文の中に残った新しい文言の印か（置き換えて捨てた印は数えない） */
const isR = (s: string, i: number) => s.includes(mark('R', i));

const neutral = (text: string) => NEUTRAL.reduce((t, re) => t.replace(re, ' '), text);

const fieldOf = (t: Term | undefined): FieldKind | undefined =>
  t?.k === 'F' ? (t.field === 'cta' ? 'ctaLabel' : t.field) : undefined;

export function parseEditRequest(instruction: string): EditRequest {
  const pieces: Piece[] = [];
  const push = (k: string, p: Piece) => {
    pieces.push(p);
    return mark(k, pieces.length - 1);
  };
  const restore = (x: string): string =>
    x.replace(MARK, (_m, _k: string, i: string) => restore(pieces[Number(i)]!.text));
  // 1. かっこの中（新しい文言、または対象を指す今の文言）
  let s = instruction.normalize('NFKC').replace(QUOTED, (_m, ...g: unknown[]) =>
    push('R', {
      text: String(g.slice(0, 8).find((x) => x !== undefined) ?? ''),
      quoted: true,
    }),
  );
  // 2. 項目・部品の種類・全体の言葉
  for (const [term, re] of VOCAB) {
    re.lastIndex = 0;
    s = s.replace(re, (m) => push(term.k, { term, text: m }));
  }
  // 3. 対象を指す今の文言（「私たちについて」の本文）は、新しい文言ではない
  s = s
    .replace(REFERENCE, (_m, r: string) => r.replace('\uE000R', '\uE000T'))
    .replace(
      REFERENCE_AFTER,
      (_m, head: string, r: string) => head + r.replace('\uE000R', '\uE000T'),
    );
  // 4. かっこのない置き換え（項目の言葉の後・前の新しい文言）。中の項目の言葉は読まない
  const lastField = (head: string): FieldKind | undefined => {
    const ms = [...head.matchAll(MARK)].filter((m) => m[1] === 'F');
    return ms.length ? fieldOf(pieces[Number(ms.at(-1)![2])]!.term) : undefined;
  };
  const replaceWith =
    (bad: RegExp, fieldHead: 'head' | 'tail') =>
    (m: string, head: string, body: string, tail?: string): string => {
      const value = body.replace(/^[\s:：=→-]+/, '').trim();
      const field = lastField(fieldHead === 'head' ? head : (tail ?? ''));
      // かっこの中の文言で始まる値：区切りは利用者の示したかっこ。入れる項目だけを記録し、かっこの後ろ（「and nothing
      // else」など）は文言に含めず、節の読み取りに残す（P1-A-004 の 4 回目）
      const only = new RegExp(`^${R}`).exec(value);
      if (only && pieces[Number(/\d+/.exec(only[0])![0])]!.quoted) {
        // かっこの中の文言：入れる項目だけを記録する
        const p = pieces[Number(/\d+/.exec(only[0])![0])]!;
        if (field && !p.field) p.field = field;
        return m;
      }
      if (!value || bad.test(value)) return m;
      return `${head}${push('R', { text: restore(value), field })}${typeof tail === 'string' ? tail : ''}`;
    };
  s = s
    .replace(EN_REPLACE_BEFORE, (m, head: string, body: string, tail: string) =>
      replaceWith(EN_NOT_REPLACEMENT, 'tail')(m, head, body, tail),
    )
    .replace(EN_REPLACE, (m, head: string, body: string) => {
      // 「to New Light and nothing else」：否定の全体の言葉（nothing else・no other …）の前で文言を切る（切った後ろは
      // 「ほかは変えない」の節。限定が増えるだけで、変えてよい範囲は広がらない）。否定でない全体の言葉（and everything
      // else）では切らない（切ると「全体を変える」になり、区切りの推し量りで範囲が広がる）
      const cut = new RegExp(`^(.*?)(\\s+(?:and|&)\\s+\uE000B(\\d+)\uE001.*)$`).exec(body);
      if (cut && EN_NEG.test(restore(pieces[Number(cut[3])]!.text))) {
        const kept = cut[1]!;
        return replaceWith(EN_NOT_REPLACEMENT, 'head')(head + kept, head, kept) + cut[2]!;
      }
      return replaceWith(EN_NOT_REPLACEMENT, 'head')(m, head, body);
    });
  for (const re of [SOV_REPLACE.ja, SOV_REPLACE.ko])
    s = s.replace(re, (m, head: string, body: string, tail: string) => {
      const value = body.trim();
      if (
        SOV_NOT_REPLACEMENT.test(value) ||
        SOV_NOT_REPLACEMENT.test(value + tail.trim()) ||
        NEGATED_PREDICATE.test(value)
      )
        return m;
      return replaceWith(/^$/, 'head')(m, head, body, tail);
    });
  s = s.replace(SOV_COLON, (m, head: string, body: string) =>
    replaceWith(/^$/, 'head')(m, head, body),
  );
  // 5. 区切りの決まらない置き換え（「to Design and Color」）：文言の候補を 2 つにし、後ろの項目の言葉は変える項目にしない
  s = s.replace(AMBIGUOUS_TAIL, (m, r: string, tail: string, at: number, all: string) => {
    const p = pieces[Number(/\d+/.exec(r)![0])]!;
    if (p.quoted) return m;
    // 後ろに全体の言葉が続くのは、否定（「and nothing else」）のときだけ（否定でなければ従来どおり読む）
    const next = /^\s+(?:and|&)\s+\uE000B(\d+)\uE001/.exec(all.slice(at + m.length));
    if (next && !EN_NEG.test(restore(pieces[Number(next[1])]!.text))) return m;
    const absorbed = [...tail.matchAll(MARK)]
      .map((x) => fieldOf(pieces[Number(x[2])]!.term))
      .filter((f): f is FieldKind => !!f);
    return push('R', {
      text: `${p.text}${restore(tail)}`,
      values: [`${p.text}${restore(tail)}`, p.text],
      field: p.field,
      absorbed,
    });
  });

  // 6. 「nothing but X」は限定（新しい文言を取り出した後なので、文言は変えない）
  s = s.replace(/\bnothing\s+(?:but|except|other\s+than|else\s+but)\b/gi, ' only ');
  // 7. 文・節に分けて、節ごとに「変える」「変えない」「読めない」を決める。否定・保持の手がかりは、印にした言葉の中も
  //    読む（P1-A-004 の 4 回目）：かっこのない新しい文言は区切りを推し量って取り出したもの（「サブタイトルは変更されない
  //    ようにして」の「変更されないよう」）、全体の言葉は数量の言葉を含む（「nothing else」）。手がかりを隠すのは、
  //    利用者が区切りを示したかっこの中だけ
  const cueSource = (x: string): string =>
    x.replace(MARK, (m, k: string, i: string) => {
      const p = pieces[Number(i)]!;
      return (k === 'R' && !p.quoted) || k === 'B' ? ` ${restore(p.text)} ` : m;
    });
  const units: Unit[] = [];
  for (const sentence of s.split(/[。．！？!?;；\n]+|\.(?=\s|$)/)) {
    if (!sentence.trim()) continue;
    const plain = sentence.replace(MARK, ' ');
    const lang: Lang = /[가-힯ᄀ-ᇿ]/.test(plain) ? 'ko' : /[぀-ヿ㐀-鿿]/.test(plain) ? 'ja' : 'en';
    units.push(
      ...resolveUnits(
        lang === 'en' ? englishUnits(sentence, cueSource) : sovUnits(sentence, lang, cueSource),
        lang,
      ).map((u) => ({ ...u, lang })),
    );
  }

  // 8. 項目ごとにまとめる
  const modify = new Set<FieldKind>();
  const keep = new Set<FieldKind>();
  const unresolved = new Set<FieldKind>();
  const exclusive = new Set<FieldKind>();
  const exclusiveSections = new Set<SectionKind>();
  const sections = new Set<SectionKind>();
  const keepSections = new Set<SectionKind>();
  const changeSections = new Set<SectionKind>();
  const unresolvedSections = new Set<SectionKind>();
  const references: string[] = [];
  const literals: Literal[] = [];
  const structure = new Set<Structure>();
  let broad = false;
  let protectRest = false;
  let broadOther = false;
  const changeText: string[] = [];
  const devices = new Set<Device>();
  const keepDevices = new Set<Device>();
  const fieldOps: Partial<Record<FieldKind | 'cta', Set<Structure>>> = {};
  for (const u of units) {
    // 端末：新しい文言・対象を指す今の文言の中は読まない（項目の言葉は元に戻して読む）
    const plain = u.text.replace(MARK, (_m, k: string, i: string) =>
      k === 'R' || k === 'T' ? ' ' : restore(pieces[Number(i)]!.text),
    );
    for (const d of devicesIn(plain)) (u.pol === 'keep' ? keepDevices : devices).add(d);
    const all = [...u.text.matchAll(MARK)];
    for (const m of all) {
      const p = pieces[Number(m[2])]!;
      if (m[1] === 'T') references.push(p.text);
      if (m[1] === 'R' && p.absorbed) for (const f of p.absorbed) unresolved.add(f);
    }
    const terms = termsIn(u.text, pieces, u.compareFrom);
    const action = ACTION_CUE.test(u.text.replace(MARK, ' '));
    const add = (set: Set<FieldKind>, t: Term, pol: Pol) => {
      if (t.k !== 'F') return;
      if (t.field !== 'cta') set.add(t.field);
      else if (pol === 'keep') set.add('ctaLabel').add('ctaAction');
      else set.add(action ? 'ctaAction' : 'ctaLabel');
    };
    if (u.rest && u.pol === 'change') broad = broadOther = true;
    if (u.rest && u.pol === 'keep') protectRest = true;
    for (const t of terms) {
      if (u.pol === 'change') {
        add(modify, t, 'change');
        if (u.only) add(exclusive, t, 'change');
        if (t.k === 'S') {
          sections.add(t.type);
          changeSections.add(t.type);
          if (u.only) exclusiveSections.add(t.type);
        }
        if (t.k === 'B') {
          broad = true;
          if (all.some((m) => m[1] === 'B' && OTHERS.test(restore(pieces[Number(m[2])]!.text))))
            broadOther = true;
        }
      } else if (u.pol === 'keep') {
        add(keep, t, 'keep');
        if (t.k === 'S') keepSections.add(t.type);
        if (t.k === 'B') protectRest = true;
      } else {
        add(unresolved, t, null);
        if (t.k === 'S') {
          sections.add(t.type);
          unresolvedSections.add(t.type);
        }
      }
    }
    if (u.pol === 'change') {
      const text = u.text.replace(MARK, (_m, k: string, i: string) =>
        k === 'R' ? ' ' : restore(pieces[Number(i)]!.text),
      );
      changeText.push(text);
      const kinds = STRUCTURE.filter(([, re]) => re.test(text)).map(([kind]) => kind);
      for (const kind of kinds) structure.add(kind);
      for (const t of terms)
        if (t.k === 'F') {
          const set = (fieldOps[t.field] ??= new Set<Structure>());
          for (const kind of kinds) set.add(kind);
        }
      // 新しい文言：入れる項目が置き換えの形で決まったもの。決まらなければ、節の変える項目が 1 つのときはその項目
      const unitFields = new Set<FieldKind>();
      for (const t of terms) add(unitFields, t, 'change');
      // 文言のほかに、今ある文言を作り変える言葉があるか（文言・項目の印を除いて読む。値を入れる言葉があれば数えない）
      const plainText = `${u.text} ${u.predText ?? ''}`.replace(MARK, ' ');
      const lang = u.lang ?? 'ja';
      const verbal = TRANSFORM[lang].test(plainText) && !ASSIGN[lang].test(plainText);
      for (const m of all.filter((x) => x[1] === 'R')) {
        const p = pieces[Number(m[2])]!;
        const field = p.field ?? (unitFields.size === 1 ? [...unitFields][0]! : null);
        literals.push({
          field,
          values: p.values ?? [p.text],
          quoted: !!p.quoted,
          placed: !!p.field,
          verbal,
        });
      }
    }
  }
  // ほかの項目すべて：「変える」の節の広い言葉に加えて、読めない節の「다른 것도」「the other parts too」も数える（広い
  // 変更を頼んだ依頼だけ。変えない節の「ほかはそのまま」は数えない）
  if (
    broad &&
    units.some(
      (u) =>
        u.pol !== 'keep' &&
        [...u.text.matchAll(MARK)].some(
          (m) => m[1] === 'B' && OTHERS.test(restore(pieces[Number(m[2])]!.text)),
        ),
    )
  )
    broadOther = true;
  for (const f of [...modify, ...keep]) unresolved.delete(f);
  for (const t of [...changeSections, ...keepSections]) unresolvedSections.delete(t);
  // 依頼の単位の限定：かっこの中を除いた文（項目の言葉・かっこのない文言は元の文字に戻す）で読む
  const cueText = s.replace(MARK, (_m, _k: string, i: string) => {
    const p = pieces[Number(i)]!;
    return p.quoted ? ' ' : restore(p.text);
  });
  const exclusiveCue = units.some((u) => u.only) || ONLY_CUE.some((re) => re.test(cueText));
  return {
    modify: [...modify],
    keep: [...keep],
    unresolved: [...unresolved],
    conflicts: [...modify].filter((f) => keep.has(f)),
    exclusive: [...exclusive],
    exclusiveSections: [...exclusiveSections],
    protectRest,
    exclusiveCue,
    sections: SECTION_WORDS.map(([t]) => t).filter((t) => sections.has(t)),
    keepSections: SECTION_WORDS.map(([t]) => t).filter((t) => keepSections.has(t)),
    unresolvedSections: SECTION_WORDS.map(([t]) => t).filter((t) => unresolvedSections.has(t)),
    references,
    replacements: [...s.matchAll(MARK)]
      .filter((m) => m[1] === 'R')
      .map((m) => restore(pieces[Number(m[2])]!.text)),
    literals,
    broad,
    structural: structure.size > 0,
    structure: [...structure],
    changeText: changeText.join('\n'),
    inferredLiterals: pieces.filter((p, i) => !p.quoted && isR(s, i)).map((p) => p.text),
    hasQuoted: pieces.some((p) => p.quoted),
    devices: [...devices],
    keepDevices: [...keepDevices],
    layoutAspects: layoutAspects(changeText.join('\n'), structure),
    fieldOps: Object.fromEntries(Object.entries(fieldOps).map(([k, v]) => [k, [...v]])),
    broadOther,
  };
}

/** 並び・表示の変更の面（順番・表示）。配置・レイアウトの言葉は両方、移動は順番、非表示は表示 */
function layoutAspects(text: string, structure: Set<Structure>): LayoutAspect[] {
  if (LAYOUT_GENERIC.test(text)) return ['order', 'hidden'];
  const out = new Set<LayoutAspect>();
  if (structure.has('move') || LAYOUT_ORDER.test(text)) out.add('order');
  if (structure.has('hide') || LAYOUT_HIDE.test(text)) out.add('hidden');
  return [...out];
}

/**
 * 節の中の項目・部品の種類・全体の印。「ボタンの色」「button color」「제목 색상」のように、項目の言葉の直後に別の
 * 項目の言葉が続くときは、前の言葉は場所の指定（変えるのは後の項目）として数えない。比べる相手（compareFrom の後）は
 * 数えない
 */
function termsIn(text: string, pieces: Piece[], compareFrom?: number): Term[] {
  const found = [...text.matchAll(MARK)].filter(
    (m) => m[1] !== 'R' && m[1] !== 'T' && (compareFrom === undefined || m.index! < compareFrom),
  );
  return found
    .filter((m, i) => {
      const next = found[i + 1];
      if (!next || m[1] !== 'F' || next[1] !== 'F') return true;
      const between = text.slice(m.index! + m[0].length, next.index!);
      return !/^\s*(?:'s|の|의)?\s*$/.test(between);
    })
    .map((m) => pieces[Number(m[2])]!.term!);
}

/**
 * 英語：節（読点・and・but・without・except など）に分ける。否定・保持の手がかりがあれば「変えない」、なければ変える
 * 動詞・新しい文言があれば「変える」、項目の言葉と接続の言葉だけの節は前の節を引き継ぎ、それ以外は「読めない」
 */
function englishUnits(sentence: string, expand: (x: string) => string): Unit[] {
  const out: Unit[] = [];
  for (const text of sentence.split(EN_SPLIT)) {
    if (!text?.trim()) continue;
    const cue = neutral(expand(text).replace(MARK, (_m, k: string) => (k === 'R' ? ' ' : ' x ')));
    const except = EN_EXCEPT.test(text);
    const neg = EN_NEG.test(cue) && !EN_KEEP_AS_CHANGE.test(cue);
    const pol: Pol = except ? null : neg ? 'keep' : EN_CHANGE.test(text) ? 'change' : null;
    const cmp = EN_COMPARE.exec(text);
    out.push({
      text,
      pol,
      inherit: !except && pol === null && EN_COORD.test(text),
      only: EN_ONLY.test(cue),
      except,
      rest: false,
      ...(cmp ? { compareFrom: cmp.index } : {}),
    });
  }
  return out;
}

/**
 * 日本語・韓国語：項目の言葉（と接続の言葉）の後の述語までを 1 つの節にする。述語に否定・保持の手がかりがあれば
 * 「変えない」、変える言葉・新しい文言があれば「変える」、助詞だけなら次の節の述語を引き継ぎ、それ以外は「読めない」。
 * 「…以外」「… 말고」の節は、その項目を述語の逆の向きにする（「見出し以外は変えないで」→ 見出しは変える・ほかは変えない）
 */
function sovUnits(sentence: string, lang: 'ja' | 'ko', expand: (x: string) => string): Unit[] {
  const neg = lang === 'ja' ? JA_NEG : KO_NEG;
  const change = lang === 'ja' ? JA_CHANGE : KO_CHANGE;
  const out: Unit[] = [];
  const nounRe = new RegExp(`^${NOUN}$`);
  for (const chunk of sentence.split(/[、，,()（）]/)) {
    let cur = '';
    let afterMark = false;
    const units: string[] = [];
    for (const part of chunk.split(new RegExp(`(${NOUN})`))) {
      if (!part) continue;
      if (nounRe.test(part)) {
        // 前の項目の後に述語（助詞・接続の言葉でない文字）があれば、そこで節を切る
        // 端末の言い方（「メインビジュアルのスマホでの配置」の「スマホでの」）は助詞と同じに読む（P1-A-004 の 6 回目）
        const pred = afterMark
          ? cur.slice(cur.lastIndexOf('\uE001') + 1).replace(DEVICE_JOIN, '')
          : '';
        if (
          afterMark &&
          !/^(?:\s|と|や|・|及び|および|ならびに|の|も|와|과|랑|이랑|하고|및|그리고|의|도)*$/.test(
            pred,
          )
        ) {
          units.push(cur);
          cur = '';
        }
        cur += part;
        afterMark = true;
      } else cur += part;
    }
    if (cur) units.push(cur);
    const evalUnit = (text: string): Unit => {
      const first = text.search(new RegExp(NOUN));
      const lastEnd = text.lastIndexOf('\uE001') + 1;
      // 述語：最初の項目の言葉より後（「すみませんが」のような前置きは読まない）
      const body = first >= 0 ? text.slice(first) : text;
      const cue = neutral(expand(body).replace(MARK, ' '));
      const pred = text.slice(lastEnd);
      const exceptAt = SOV_EXCEPT.exec(body.replace(MARK, (m) => ' '.repeat(m.length)));
      const marked = body.replace(new RegExp(NOUN, 'g'), ' ');
      let pol: Pol = neg.test(cue) ? 'keep' : change.test(marked) ? 'change' : null;
      let except = false;
      let rest = false;
      if (exceptAt && !(lang === 'ko' && /지\s*말고/.test(cue))) {
        except = true;
        rest = !NOT_REST.test(exceptAt[0]);
        // 以外の後ろの述語の向き（なければ次の節の向き）
        const after = body.slice(exceptAt.index + exceptAt[0].length);
        pol = neg.test(neutral(expand(after).replace(MARK, ' ')))
          ? 'keep'
          : change.test(after.replace(new RegExp(NOUN, 'g'), ' '))
            ? 'change'
            : null;
      }
      // 比べる相手の節（「…と同じに」）：項目は数えないが、述語の向きは前の節が引き継ぐ
      const cmp = SOV_COMPARE.test(pred);
      const bare = SOV_PARTICLES.test(pred.replace(MARK, ' ').replace(DEVICE_JOIN, ''));
      return {
        text,
        pol,
        weak:
          pol === 'change' &&
          !except &&
          bare &&
          !change.test(marked.replace(new RegExp(R, 'g'), ' ')),
        inherit: pol === null && !except && bare,
        only: SOV_ONLY.test(text),
        except,
        rest,
        ...(cmp ? { compareFrom: 0 } : {}),
      };
    };
    for (const text of units) {
      // 「事実を保ったまま半分に短くして」：従属の節（変えない・その目的語だけ）と、主な述語の節に分ける
      const split = splitSub(text, lang, neg, expand);
      if (split) {
        out.push({ ...evalUnit(split.sub), sub: true }, evalUnit(split.main));
        continue;
      }
      const u = evalUnit(text);
      // 「ボタンはそのままで、」「제목은 그대로 두고,」：従属の節で終わる
      if (SUB_TAIL[lang].test(text.replace(MARK, ' '))) u.sub = true;
      out.push(u);
    }
  }
  return out;
}

const SUB_TAIL: Record<'ja' | 'ko', RegExp> = {
  ja: /(?:まま(?:で)?|ずに)\s*$/,
  ko: /(?:면서|채로?|않고|두고)\s*$/,
};

/**
 * 節の中の従属の節（「…を保ったまま」「…を変えずに」「…는 유지하면서」）の後に、今ある文言を作り変える主な述語が続く
 * とき（否定・保持の手がかりなし）、従属の節（手がかりの前の最後の目的語の句から終わりまで）と、主な述語の節（それより
 * 前の目的語と、後ろの述語）に分ける。従属の節の項目だけが「変えない」（「説明文を事実を保ったまま短く」の説明文は変える）
 */
function splitSub(
  text: string,
  lang: 'ja' | 'ko',
  neg: RegExp,
  expand: (x: string) => string,
): { sub: string; main: string } | null {
  for (const m of text.matchAll(SUB_END[lang])) {
    const end = m.index! + m[0].length;
    const tail = text.slice(end);
    const tailPlain = tail.replace(MARK, ' ');
    if (!TRANSFORM[lang].test(tailPlain) || neg.test(neutral(expand(tail).replace(MARK, ' '))))
      continue;
    const pre = text.slice(0, end);
    const blank = pre.replace(MARK, (x) => ' '.repeat(x.length));
    const cueAt = neg.exec(neutral(blank))?.index;
    if (cueAt === undefined) continue;
    const objects = [...blank.slice(0, cueAt).matchAll(SUB_OBJECT[lang])].map(
      (x) => x.index! + x[0].length,
    );
    const start = objects.length >= 2 ? objects[objects.length - 2]! : 0;
    return { sub: pre.slice(start), main: pre.slice(0, start) + tail };
  }
  return null;
}

/**
 * 節の向きを決める。英語は前の節、日本語・韓国語は次の節の向きを引き継ぐ（述語のない節だけ）。「以外」の節は、項目を
 * 逆の向き（except）にし、ほかの全体（rest）を述語の向きにする。引き継げない節は「読めない」のまま
 */
function resolveUnits(units: Unit[], lang: Lang): Unit[] {
  const out = units.map((u) => ({ ...u }));
  if (lang === 'en') {
    let prev = null as Unit | null;
    for (const u of out) {
      if (u.except) {
        // 「except …」：前の節の逆の向き。前の節の「ほか」が変えないなら、この項目は変える（限定）
        if (prev?.pol) {
          u.pol = prev.pol === 'keep' ? 'change' : 'keep';
          u.only = prev.pol === 'keep';
        }
        continue;
      }
      if (u.inherit && prev?.pol) {
        u.pol = prev.pol;
        u.only = u.only || !!prev.only;
        u.predText = prev.predText ?? prev.text;
      }
      if (u.pol) prev = u;
    }
    return out;
  }
  // 述語のない節は、後ろの主な述語の節（従属の節「…を保ったまま」を飛ばす）の向きを引き継ぐ。主な述語の節がなければ、
  // 後ろの従属の節の向き（「見出しは、そのままで。」の見出しは変えない）
  let next = null as Unit | null;
  let nextAny = null as Unit | null;
  for (let i = out.length - 1; i >= 0; i--) {
    const u = out[i]!;
    const from = next ?? nextAny;
    if (u.weak && next?.pol && !/\uE000[FSB]\d+\uE001/.test(next.text)) {
      u.pol = next.pol;
      u.only = u.only || !!next.only;
      u.predText = next.predText ?? next.text;
    }
    if (u.except) {
      const pol: Pol = u.pol ?? from?.pol ?? null;
      // 項目は逆の向き、ほかの全体は述語の向き
      u.pol = pol === 'keep' ? 'change' : pol === 'change' ? 'keep' : null;
      if (u.rest && pol) {
        out.splice(i + 1, 0, { text: '', pol, rest: true });
        if (pol === 'keep') u.only = true;
      }
      u.rest = false;
      if (pol) next = nextAny = { text: '', pol };
      continue;
    }
    if (u.inherit && from?.pol) {
      u.pol = from.pol;
      u.only = u.only || !!from.only;
      u.predText = from.predText ?? from.text;
    }
    if (u.pol) {
      nextAny = u;
      if (!u.sub) next = u;
    }
  }
  return out;
}

// ---- 文言でない項目の中の、具体的な項目（P1-A-004 の 5 回目） ----

/** 項目の中の具体的な項目（基点からの相対のパス） */
export type FamilyWithDetail = 'scene' | 'theme' | 'form' | 'items' | 'image';

/**
 * 項目の中の具体的な項目の言い方と、そのパス（3D は `pages[P].scene` から、色・フォントは `theme` から、フォームは
 * `…props` から）。上から順に読み、読んだ所は消す（「回転の速さ」は速さだけで、回転のオン・オフは含めない）。
 * 開発用の固定のサイトの 3D・テーマ・フォームの項目（document.ts の Scene・Theme・contact_form）から決めた
 */
const FAMILY_PARTS: Record<'scene' | 'theme' | 'form', [RegExp, string[], 'general'?][]> = {
  scene: [
    [
      /(?:回転|回し|回る)(?:の|する)?\s*(?:速さ|速度|スピード)|\b(?:rotation|rotating|spin(?:ning)?|turning)\s+speed\b|\bspeed\s+of\s+(?:the\s+)?(?:rotation|spin)\b|회전\s*(?:의\s*)?속도/gi,
      ['motion.rotateSpeed'],
    ],
    [
      /速さ|速度|スピード|速く|遅く|ゆっくり|\bspeed\b|\bfaster\b|\bslower\b|\bslowly\b|\bquickly\b|속도|빠르게|느리게|천천히/gi,
      ['motion.rotateSpeed'],
    ],
    [/スクロール|\bscroll\w*|스크롤/gi, ['motion.scrollLinked', 'steps']],
    [
      /回転|回(?=し|さ|す|せ|そ|っ)|\brotat\w*|\bspin\w*|\bturntable\b|회전/gi,
      ['motion.autoRotate', 'motion.rotateSpeed'],
      'general',
    ],
    [/(?:カメラ|視点)の?\s*高さ|\bcamera\s+height\b|카메라\s*(?:의\s*)?높이/gi, ['camera.height']],
    [
      /ズーム|距離|寄せ|寄って|近づけ|遠ざけ|引いて|\bzoom\w*|\bdistance\b|\bcloser\b|\bfarther\b|\bfurther\s+away\b|줌|거리|가깝게|멀리/gi,
      ['camera.distance', 'mobile.distance'],
    ],
    [/画角|視野|\bfov\b|\bfield\s+of\s+view\b|화각|시야/gi, ['camera.fov']],
    [
      /カメラ|アングル|角度|\bcamera\b|\bangle\b|카메라|각도/gi,
      ['camera', 'mobile.distance'],
      'general',
    ],
    [
      /明るさ|明るく|暗く|\bbright\w*|\bdark\w*|\bdimmer\b|\bintensity\b|밝기|밝게|어둡/gi,
      ['lighting.intensity'],
    ],
    [/照明|ライティング|\blighting\b|조명|라이팅/gi, ['lighting'], 'general'],
    [
      /背景(?!画像)|\bbackground\b(?!\s+(?:image|photo|picture))|배경(?!\s*이미지)/gi,
      ['background'],
    ],
    [
      /アニメーション|モーション|動き|\banimations?\b|\bmotion\b|\bmovement\b|애니메이션|모션|움직임/gi,
      ['motion', 'model.animation'],
      'general',
    ],
    [/代替画像|代わりの画像|\bfallback\b|대체\s*이미지/gi, ['fallbackImage']],
    [/ホットスポット|注釈|\bhotspots?\b|\bannotations?\b|핫스팟/gi, ['hotspots']],
    [/モデル|\bmodel\b|모델/gi, ['model']],
  ],
  theme: [
    [
      /見出し(?:の)?\s*(?:フォント|書体)|\bheading\s+(?:font|typeface)s?\b|제목\s*(?:의\s*)?(?:글꼴|폰트)/gi,
      ['typography.headingFont'],
    ],
    [
      /本文(?:の)?\s*(?:フォント|書体)|\bbody\s+(?:font|typeface)s?\b|본문\s*(?:의\s*)?(?:글꼴|폰트)/gi,
      ['typography.bodyFont'],
    ],
    [
      /文字(?:の)?\s*(?:サイズ|大きさ)|フォントサイズ|\b(?:font|text)\s+size\b|글자\s*(?:의\s*)?크기|폰트\s*크기/gi,
      ['typography.baseSize'],
    ],
    [
      /フォント|書体|\bfonts?\b|\btypefaces?\b|\btypography\b|글꼴|폰트/gi,
      ['typography.headingFont', 'typography.bodyFont'],
      'general',
    ],
    [/背景色|背景の色|\bbackground\s+colou?r\b|배경\s*색상?/gi, ['colors.background']],
    [
      /メインカラー|メインの色|ブランドカラー|アクセントカラー|\b(?:primary|main|brand|accent)\s+colou?r\b|메인\s*(?:컬러|색상?)|기본\s*색상?|브랜드\s*(?:컬러|색상?)/gi,
      ['colors.primary'],
    ],
    [/サブカラー|\bsecondary\s+colou?r\b|보조\s*(?:컬러|색상?)/gi, ['colors.secondary']],
    [/文字色|文字の色|\btext\s+colou?r\b|글자\s*색상?/gi, ['colors.text', 'colors.mutedText']],
    [/配色|色|カラー|\bcolou?rs?\b|\bpalette\b|색상?|컬러/gi, ['colors'], 'general'],
    [
      /背景(?!画像)|\bbackground\b(?!\s+(?:image|photo|picture))|배경(?!\s*이미지)/gi,
      ['colors.background'],
    ],
    [/余白|間隔|\bspacing\b|\bpadding\b|\bmargins?\b|\bwhitespace\b|여백|간격/gi, ['spacing']],
    [/角丸|角の丸み|\bradius\b|\brounded\b|\bcorners?\b|모서리/gi, ['radius']],
  ],
  form: [
    [
      /送信後の?\s*(?:文|メッセージ|表示)|完了(?:の)?\s*(?:メッセージ|文)|お礼の?\s*(?:文|メッセージ)|\b(?:success|thank[\s-]you|confirmation)\s+message\b|완료\s*메시지|감사\s*메시지/gi,
      ['successMessage'],
    ],
    [/送信ボタン|\bsubmit\s+(?:button|label)\b|(?:제출|전송)\s*버튼/gi, ['submitLabel']],
    [/入力欄|入力項目|\binput\s+fields?\b|\bfields?\b|입력란|입력\s*항목|필드/gi, ['fields']],
    [/目的|\bpurpose\b|목적/gi, ['purpose']],
  ],
};

/** 項目そのもの（具体的な項目を名指ししない言い方。「3D」「演出」「デザイン」「フォーム」） */
const FAMILY_HEADS: Record<FamilyWithDetail, RegExp> = {
  scene: /3D|立体|演出|シーン|\b3d\b|\bscenes?\b|연출|장면|입체/gi,
  theme: /デザイン|スタイル|テーマ|\bdesign\b|\bstyle\b|\btheme\b|디자인|스타일|테마/gi,
  form: /フォーム|\bforms?\b|양식|폼/gi,
  items:
    /項目|箇条書き|リスト|\bitems?\b|\bbullets?(?:\s+points?)?\b|\blist\b|\bentries\b|\bcards?\b|항목|목록|리스트/gi,
  image:
    /背景画像|画像|写真|イメージ|アイコン|動画|ロゴ|\bbackground\s+(?:image|photo|picture)s?\b|\bimages?\b|\bphotos?\b|\bpictures?\b|\bicons?\b|\blogos?\b|\bvideos?\b|배경\s*이미지|이미지|사진|아이콘|로고|동영상/gi,
};

/** 具体的な項目でない、項目の後の言葉（英語）。これ以外の言葉が続けば、読めない具体的な項目（「the 3D glow」） */
const EN_PLAIN_AFTER = new Set(
  (
    'to so and or but only just please more less much a an the bit slightly little now into with for on in at of ' +
    'look looks feel be is are was should must will would can could it its this that as than too very way again back ' +
    'section sections part parts area here there page site settings setting scene scenes view display presentation ' +
    'effect effects experience appearance overall whole entire completely entirely fully all everything nothing ' +
    'unchanged untouched same different new while without except instead then also both either'
  ).split(' '),
);
const JA_PLAIN_AFTER =
  /^(?:演出|表示|シーン|全体|部分|部品|見た目|雰囲気|印象|感じ|設定|デザイン|スタイル|テーマ|フォーム|項目|画像|写真)$/;
const KO_PLAIN_AFTER =
  /^(?:연출|표시|장면|전체|부분|섹션|느낌|분위기|설정|디자인|스타일|테마|양식|폼|항목|이미지|사진)$/;

export interface FamilyDetail {
  /** 名指しした具体的な項目（基点からの相対のパス）。空なら項目そのもの */
  parts: string[];
  /** 項目の言葉に付いた、読めない具体的な項目の言葉（「the 3D glow」の glow） */
  unmapped: string[];
}

/**
 * 依頼の「変える」の節の文から、文言でない項目（3D・色・フォーム・項目・画像）の中の具体的な項目を読む。具体的な項目が
 * あれば、契約はその項目だけにする（「3D の回転の速さだけ」は回転の速さだけで、3D 全体ではない）。項目の言葉に読めない
 * 言葉が付いていれば（「3D の光り方だけ」）、限定した依頼では確かめる（親の項目全体で代えない）
 */
export function familyDetail(field: FamilyWithDetail, changeText: string): FamilyDetail {
  let text = changeText.normalize('NFKC');
  const parts: string[] = [];
  const group = (p: string) => p.split('.')[0]!;
  for (const [re, paths, general] of field in FAMILY_PARTS
    ? FAMILY_PARTS[field as keyof typeof FAMILY_PARTS]
    : []) {
    re.lastIndex = 0;
    if (!re.test(text)) continue;
    re.lastIndex = 0;
    text = text.replace(re, (m) => ' '.repeat(m.length));
    // 総称の言葉（回転・カメラ・照明・フォント・色）は、同じまとまりの具体的な項目（回転の速さ・距離・明るさ）を
    // 名指ししていれば、それに含める（「回転を遅く」は速さだけ、「カメラの距離」は距離だけ）
    if (general && paths.some((p) => parts.some((x) => group(x) === group(p)))) continue;
    for (const p of paths) if (!parts.includes(p)) parts.push(p);
  }
  const unmapped: string[] = [];
  const head = FAMILY_HEADS[field];
  head.lastIndex = 0;
  for (const m of text.matchAll(head)) {
    const after = text.slice(m.index! + m[0].length);
    const before = text.slice(0, m.index!);
    // 英語：項目の言葉の後の語（「3D glow」）・前の「X of the」（「the glow of the 3D」）
    const en = /^\s+([a-z][a-z'-]{2,})\b/i.exec(after)?.[1]?.toLowerCase();
    if (en && !EN_PLAIN_AFTER.has(en)) unmapped.push(en);
    const enBefore = /\b([a-z][a-z'-]{2,})\s+(?:of|for|on|in)\s+(?:the\s+|this\s+|our\s+|its\s+)?$/i
      .exec(before)?.[1]
      ?.toLowerCase();
    if (enBefore && !EN_PLAIN_AFTER.has(enBefore)) unmapped.push(enBefore);
    // 日本語：「3Dの光り方」（の の後、助詞・だけ・のみまで）
    const ja = /^\s*の\s*([^\s、。,.!?！？]+)/
      .exec(after)?.[1]
      ?.split(/を|は|が|も|に|で|と|へ|だけ|のみ|や/)[0];
    if (ja && !JA_PLAIN_AFTER.test(ja) && !JA_CHANGE.test(ja)) unmapped.push(ja);
    // 韓国語：「3D 빛만」「3D의 빛」（助詞を除いた語）
    const ko = /^\s*(?:의\s*)?([가-힯]+)/
      .exec(after)?.[1]
      ?.replace(/(?:만을|만은|만|을|를|은|는|이|가|도|의|에|으로|로)$/, '');
    if (ko && !KO_PLAIN_AFTER.test(ko) && !KO_CHANGE.test(ko) && !KO_NEG.test(ko))
      unmapped.push(ko);
  }
  return { parts, unmapped: [...new Set(unmapped)] };
}
