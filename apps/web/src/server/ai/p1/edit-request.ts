import { oneLine, type SiteDocument } from '@mirai/site-schema';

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
  | 'navigation'
  | 'slug'
  | 'seo';

type SectionType = SiteDocument['pages'][number]['sections'][number]['type'];
export type SectionKind = Extract<
  SectionType,
  'hero' | 'features' | 'faq' | 'specs' | 'cases' | 'gallery' | 'text' | 'cta' | 'contact_form'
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
  // 部品の言葉の付いた言い方だけ（「本文の部品」「text section」「CTA 섹션」）。「本文」「ボタン」「フォーム」だけは項目の
  // 名前なので、部品の種類にしない（P1-A-004 の 7 回目：位置の基準・追加する部品の種類に使う）
  [
    'text',
    { ja: '本文の部品', en: 'text section', ko: '본문 섹션' },
    /(?:本文|テキスト)\s*の?\s*(?:部品|セクション|ブロック)|\btext\s+(?:sections?|blocks?)\b|(?:본문|텍스트)\s*섹션/i,
  ],
  [
    'cta',
    { ja: 'CTA の部品', en: 'CTA section', ko: 'CTA 섹션' },
    /(?:CTA|行動喚起)\s*の?\s*(?:部品|セクション|ブロック)|\b(?:cta|call[\s-]to[\s-]action)\s+(?:sections?|blocks?|banners?)\b|CTA\s*섹션/i,
  ],
  [
    'contact_form',
    { ja: 'フォームの部品', en: 'form section', ko: '양식 섹션' },
    /(?:お?問い合わせ)?フォーム\s*の?\s*(?:部品|セクション|ブロック)|\b(?:contact\s+)?form\s+(?:sections?|blocks?)\b|(?:문의\s*)?(?:양식|폼)\s*섹션/i,
  ],
];
/** 部品の言葉の付いた言い方の部品の種類（項目の言葉より先に読む） */
const COMPOUND_SECTIONS: SectionKind[] = ['text', 'cta', 'contact_form'];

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
  form: { ja: 'フォーム', en: 'form', ko: '폼' },
  price: { ja: '価格', en: 'price', ko: '가격' },
  pageTitle: { ja: 'ページのタイトル', en: 'page title', ko: '페이지 제목' },
  navigation: { ja: 'メニュー', en: 'menu', ko: '메뉴' },
  slug: { ja: 'ページの URL', en: 'page URL', ko: '페이지 주소' },
  seo: { ja: 'SEO（検索の表示）', en: 'SEO settings', ko: 'SEO(검색 표시)' },
};

/**
 * 印の種類。cta は「ボタン」「button」「버튼」だけの言い方（文言かリンク先か言っていない）：変えるときは文言（ボタンの
 * 文言の書き換え）、変えないときは文言とリンク先の両方（ボタン全体）として数える
 */
type Term =
  | { k: 'F'; field: FieldKind | 'cta' | 'url' }
  /** `name`: the heading of a section of the site stands for its type */
  | { k: 'S'; type: SectionKind; name?: string }
  | { k: 'B' };

/**
 * 項目・部品の種類・「全体」の言い方（日本語・英語・韓国語）。上から順に読み、読んだ所は印に置き換えるので、
 * 長い言い方（小見出し・ページのタイトル・ボタンのリンク先）を短い言い方（見出し・ボタン）より先に置く。
 * 「light」「ライト」だけは照明の会社の文言に多く、3D の照明の指示とは限らないので含めない（lighting・照明は含める）
 */
const VOCAB: [Term, RegExp][] = [
  ...SECTION_WORDS.filter(([type]) => COMPOUND_SECTIONS.includes(type)).map(
    ([type, , re]) => [{ k: 'S', type }, new RegExp(re.source, 'gi')] as [Term, RegExp],
  ),
  [
    { k: 'F', field: 'slug' },
    /\bslugs?\b|\bpermalinks?\b|\bpage\s+(?:urls?|address(?:es)?|paths?)\b|(?:ページ|頁)の?\s*(?:URL|アドレス|パス)|スラッグ|페이지\s*(?:의\s*)?(?:주소|URL|경로)|슬러그/gi,
  ],
  [
    { k: 'F', field: 'seo' },
    /\bSEO\b|\bmeta\s+(?:descriptions?|titles?|tags?)\b|\bsearch\s+(?:engine\s+)?(?:titles?|descriptions?|snippets?|results?)\b|\bnoindex\b|検索(?:エンジン|結果)?(?:用)?の?\s*(?:タイトル|説明)|メタ(?:ディスクリプション|タグ|情報|説明)|ディスクリプション|검색\s*(?:엔진\s*)?(?:결과\s*)?(?:제목|설명)|메타\s*(?:설명|태그|정보)/gi,
  ],
  // メニューの項目（メニューの中の 1 つ 1 つ）：メニューの言葉として読む（ページのタイトル・一覧の項目にしない。
  // P1-A-004 の 7 回目の行列で見つけた読み違い）
  [
    { k: 'F', field: 'navigation' },
    /メニュー(?:の|に)?\s*(?:項目|リンク)|\b(?:menu|nav(?:igation)?)\s+(?:items?|entr(?:y|ies)|links?)\b|메뉴\s*(?:의\s*)?(?:항목|링크)/gi,
  ],
  [
    { k: 'F', field: 'pageTitle' },
    /(?:ページ|頁)(?:の|に)?\s*(?:名前|名|タイトル|題名)|\b(?:title|name)s?(?=\s+(?:to|for|of|on)\s+(?:the\s+|this\s+|our\s+|its\s+)?(?:[\w-]+\s+){0,2}?pages?\b)|(?:タブ|メニュー)の?\s*(?:名前|名|表示名|タイトル)|\bpage\s+(?:title|name)s?\b|\b(?:tab|menu|navigation|nav)\s+(?:title|name|label)s?\b|페이지\s*(?:의\s*|에\s*)?(?:이름|제목|명)|메뉴\s*(?:의\s*)?(?:이름|명)|탭\s*(?:의\s*)?(?:이름|제목)/gi,
  ],
  // "Add a link button": the button itself, not the link of the current one
  [{ k: 'F', field: 'cta' }, /(?<=\b(?:a|an|another|one|two|three|\d+|new)\s)link\s+buttons?\b/gi],
  [
    { k: 'F', field: 'ctaAction' },
    /\b(?:link|point|direct|send|route|redirect)\s+(?:the\s+|this\s+|our\s+|that\s+)?(?:primary\s+|main\s+|secondary\s+)?(?:buttons?|ctas?)\b|(?<!(?:\band|\bplus|&|,)\s+(?:also\s+)?(?:the|its|our|your)\s+(?:[\w-]+\s+){0,2})\b(?:buttons?|ctas?)\s+link\s+to\b|\b(?:buttons?|ctas?)\s+(?:(?:should\s+)?(?:go|goes|links|point|points|lead|leads|navigate|navigates)|should\s+link)\s+to\b|(?:ボタン|CTA)の?\s*(?:リンク先|リンク|行き先|遷移先|飛び先|URL)|リンク先|行き先|遷移先|\b(?:button|cta)(?:'s)?\s+(?:link|destination|target|url|href)s?\b|\blink\s+(?:target|destination)\b|\bdestination\b|\blinks?\b|(?:버튼|CTA)\s*(?:의\s*)?(?:링크|이동\s*(?:할\s*)?(?:곳|페이지|위치)|연결\s*(?:페이지|대상)|URL)|링크|이동하는\s*곳|연결\s*페이지/gi,
  ],
  [
    { k: 'F', field: 'ctaLabel' },
    // 「ボタンに文言を追加」「Add a label to the button」：足す先のボタンと、足す文言（P1-A-004 の 7 回目の行列）
    /(?:ボタン|CTA)(?:の|に)?\s*(?:文言|文字|テキスト|ラベル|表記|名前)|\b(?:primary\s+|secondary\s+|main\s+)?(?:buttons?|ctas?|call[\s-]to[\s-]actions?)(?:'s)?\s+(?:labels?|text|copy|wording|captions?)\b|\b(?:labels?|captions?|wording)(?=\s+(?:to|on|for)\s+(?:the\s+|this\s+|our\s+|its\s+)?(?:[\w-]+\s+){0,2}?(?:buttons?|ctas?)\b)|(?:버튼|CTA)\s*(?:의\s*|에\s*)?(?:문구|텍스트|글자|라벨|이름)/gi,
  ],
  // URL だけの言い方：ページの URL か、ボタンのリンク先か決まらない（変えない指示では両方を守り、変える指示では確かめる）
  [
    { k: 'F', field: 'url' },
    /\bURLs?\b|\bhrefs?\b|\bweb\s+address(?:es)?\b|(?<!メール)アドレス|(?<!이메일\s?)주소/gi,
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
    /配色|テーマ|背景色?|色|カラー|フォント|書体|文字サイズ|サイズ|太字|余白|デザイン|\bbackground(?:\s+colou?r)?\b|\bcolou?rs?\b|\bfonts?\b|\btypefaces?\b|\btypography\b|\bsize\b|\bbold\b|\bspacing\b|\bpadding\b|\bmargins?\b|\bstyle\b|\btheme\b|\bdesign\b|배경색?|색상?|컬러|글꼴|폰트|크기|굵게|여백|디자인|스타일|테마/gi,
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
    /全体|全部|すべて|全て|(?<!(?<![そこ])の)ほか|ほか(?!は)|他の|(?<!(?<![そこ])の)他は|他も|その他|それ以外|残り|\beverything(?:\s+else)?\b|\bnothing\s+else\b|\banything(?:\s+else)?\b|\bthe\s+rest\b|\b(?:all\s+(?:the\s+)?)?other\s+(?:parts?|fields?|sections?|elements?|content|text|things?)\b|\bwhole\s+(?:page|section|site)\b|전체|전부|모두|다른|나머지|그\s*외/gi,
  ],
  ...SECTION_WORDS.filter(([type]) => !COMPOUND_SECTIONS.includes(type)).map(
    ([type, , re]) => [{ k: 'S', type }, new RegExp(re.source, 'gi')] as [Term, RegExp],
  ),
];
// 印：\uE000 + 種類 + 番号 + \uE001。F 項目・S 部品の種類・B 全体・R 新しい文言・T 対象を指す今の文言
// （「私たちについて」の本文・the "Shop now" button の、かっこの中）
const MARK = /\uE000([FSBRTP])(\d+)\uE001/g;
const FS = '\uE000[FS]\\d+\uE001';
// 置き換えの文言は項目の言葉に付くものだけを読む（部品の種類「特長をメインビジュアルの上に」は置き換えではない）
const F = '\uE000F\\d+\uE001';
const R = '\uE000R\\d+\uE001';
const NOUN = '\uE000[FSBT]\\d+\uE001';
const ANY_MARK = '\uE000[FSBRTP]\\d+\uE001';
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
// 追加の動詞（節の始まりから項目の言葉まで）。「Add an image to …」の to の後ろは足す先
const ADD_VERB_LEAD = /\b(?:add|insert|attach|append|place|put)\b/i;
/** The start of one more thing in a list ("and a button"), and whether the last verb before it is an add verb */
const EN_LISTED =
  /^\s*(?:(?:also|plus)\s+)?(?:a|an|another|one|two|three|\d+|some|new|more|extra)\b/i;
const addsLast = (before: string): boolean => {
  const clause = /[^.;!?\n]*$/.exec(before.replace(MARK, ' '))![0];
  const verb = [...clause.matchAll(EN_ANY_VERB)].at(-1)?.[0];
  return !!verb && ADD_VERB_LEAD.test(verb);
};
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
/** "見出しを短くして「A」を「B」に変えて": the quoted text is the object of the second verb, so the value can't go across it either */
const OBJECT = '\uE000[FSRT]\\d+\uE001';
const SOV_REPLACE: Record<'ja' | 'ko', RegExp> = {
  ja: new RegExp(
    `(${F}(?:の?\\s*(?:文言|文字|テキスト|表記|言葉|ラベル))?\\s*${JA_PARTICLE}\\s*)((?:(?!${OBJECT}\\s*${JA_OBJECT})[^。！？!?\\n、，,])+?)(\\s*(?:に|へ|と|で))(?=\\s*(?:変え|変更|書き換え|書きかえ|直し|直して|修正|差し替え|置き換え|して|する|します|お願い|なる|設定|[、，,。]|$))`,
    'g',
  ),
  ko: new RegExp(
    `(${F}(?:\\s*의)?(?:\\s*(?:문구|텍스트|글자|라벨))?\\s*${KO_PARTICLE}\\s*)((?:(?!${OBJECT}\\s*${KO_OBJECT})[^.!?\\n,，、])+?)(\\s*(?:으로|로|라고))(?=\\s*(?:바꿔|바꾸|바뀌|변경|수정|고쳐|고치|교체|해|하|설정|[,，、.]|$))`,
    'g',
  ),
};
const SOV_COLON = new RegExp(`(${F}\\s*[:：]\\s*)([^、，,。.;\\n]+?)(?=[、，,。.;\\n]|$)`, 'g');
// 「そのまま」「그대로」のような「変えない」の言い方は、置き換えの文言ではない
const SOV_NOT_REPLACEMENT =
  /^(?:そのまま|今のまま|現状のまま|元のまま|もとのまま|このまま|現状|元通り|今まで通り|同じ|別|なし|そのままの状態|그대|이대|현재대|지금대|원래대|기존대|그대로|이대로|현재대로|지금대로|원래대로|기존대로)$/;
/** Nouns that say the same ("見出しは変更なしで", "제목은 변경 없음"). A bare "なし" is not one of them: "ボタンなしで" can mean to take it away */
const JA_UNTOUCHED =
  '(?:(?:変更|修正|編集)\\s*(?:は|も)?\\s*(?:なし|無し)|ノータッチ|対象外|不変|(?:今|元|現状|これまで|従来)の?(?:通り|とおり))(?!の)';
const KO_UNTOUCHED = '(?:(?:변경|수정|편집)\\s*(?:은|는)?\\s*없(?!는)|대상\\s*외|노터치)';
// 状態・操作・倍率の言い方（「見出しを非表示にして」「回転を半分にして」）は、置き換えの文言ではない（操作・倍率として
// 読む。P1-A-004 の 7 回目の行列で見つけた読み違い：「非表示」を新しい見出しの文言にしていた）
const STATE_VALUE =
  /^(?:非表示|表示|再表示|見えない状態|隠した状態|半分|半減|倍|二倍|三倍|\d+(?:\.\d+)?\s*倍|숨김|표시|절반|반|두\s*배|세\s*배|\d+(?:\.\d+)?\s*배)$/;
// 数だけの値：3D・並び・テーマの項目では数値として読む（「回転の速さを3にして」）。文言の項目（見出しを「2026」に）は文言
const NUMERIC_VALUE = /^-?\d+(?:\.\d+)?$/;
const NUMERIC_FIELDS: readonly string[] = ['scene', 'layout', 'theme'];
// ボタンのリンク先の値：URL・メール・電話のときだけ文言として持つ。ページの名前（「製品のページに」）は、行き先のページの
// 名指しとして読む（文言にすると、行き先の検査ができない）
const ACTION_VALUE = /https?:\/\/|^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$|^\+?[\d\s()-]{6,}$/;
/** An unquoted value after a button that says where it leads. A label starts with a capital letter ("Go to the shop") */
const LEADS_VALUE =
  /^(?:link|go|point|lead|navigate|redirect|jump|direct|send|take|bring)\s(?:.*\s)?(?:to|at|towards?)\s|^open\s+(?:the|our|your|a|an)\s|(?:リンク|つなが|繋が|飛|遷移|ジャンプ|移動|開|行|進)\S*よう$/;
/** "ボタンを押すと…", "버튼을 누르면 …": what follows is where the button leads */
const SOV_PRESSED =
  /押(?:すと|したら|せば|した(?:とき|時|際|後))|(?:クリック|タップ)(?:すると|したら|すれば|した(?:とき|時|際|後))|누르면|눌렀을\s*때|(?:클릭|탭)(?:하면|했을\s*때)/;
/** "リンク先は…", "링크는 …" right before a name */
const SOV_LINK_TOPIC =
  /(?:リンク先?|行き先|飛び先|遷移先|링크|연결\s*(?:대상|페이지)|이동\s*페이지)\s*(?:は|が|:|는|은|가|이)\s*$/;
const SOV_OPENS = /^\s*(?:が|を|가|이|를|을)\s*(?:開|ひら|表示|出|열|표시|뜨|나오)/;
/** 英語の命令の文頭のリンクの動詞（「Link …」「Point …」） */
const LINK_VERB =
  /^\s*(?:(?:please|now|also|and|then)\s+)*(?:link|point|direct|send|route|redirect)\b/i;
// 否定の述語で終わる値（「ボタンは変更しないで」の「変更しない」）は、置き換えの文言ではない。「変わらない光」のように
// 名詞で終わる文言は文言のまま
const NEGATED_PREDICATE = new RegExp(
  `(?:[ぁ-ん](?:ない|なく|ず|ません)|禁止|不要|不可|厳禁|NG|ダメ|だめ|まま|維持|固定|${JA_UNTOUCHED}|지\\s*(?:마|말|않)\\S*|않\\S*|금지|불가|그대로|유지|(?:${KO_UNTOUCHED})\\S*)$`,
);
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
// 「「資料請求」の名前を「Request」に」「"資料請求" to "Request"」：今の文言から新しい文言への書き換えの、前のかっこは対象を
// 指す今の文言（新しい文言を 2 つにしない。間に項目の言葉・並べる言葉があれば読まない。P1-A-004 の 7 回目の行列）
const REFERENCE_PAIR = new RegExp(
  `(${R})(?=[^\uE000、,，と]{0,12}?${R}\\s*(?:に|へ|로|으로)|\\s+(?:to|into|with)\\s+${R})`,
  'g',
);

// ---- 節の向き：否定・保持の手がかりを先に読む（どの動詞の否定かによらない） ----
// 「変えない」の手がかりがあれば、節の項目は変えない（変えてよい根拠にしない）。英語：not・n't・never・no・without・
// unchanged・keep・leave・preserve・must not・prohibited・forbidden など
const EN_NEG =
  /\b(?:not|never|no|none|nothing|neither|nor|without|cannot)\b|n['’]t\b|\b(?:unchanged|untouched|intact|unaltered|unmodified|as[\s-]is|as\s+(?:it|they)\s+(?:is|are|was|were)|the\s+same|as\s+before|in\s+place|off[\s-]limits|hands[\s-]off)\b|^\W*same\b|\b(?:keep|keeps|keeping|kept|leave|leaves|leaving|preserve[sd]?|preserving|retain(?:s|ed|ing)?|maintain(?:s|ed|ing)?|stays?|stayed|staying|remains?|remained|remaining|lock(?:s|ed)?|freeze|frozen|prohibit\w*|forbid\w*|disallow\w*|avoid\w*|refrain\w*|exclud\w*|protect\w*)\b/i;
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
  'reveal',
  'halve',
  'double',
  'triple',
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
const EN_ANY_VERB = new RegExp(`\\b(?:${EN_VERBS.join('|')})(?:s|d|ed|es|ing|n)?\\b`, 'gi');
const EN_CHANGE = new RegExp(
  // 値・倍率への変更（「rotation speed to 3」「rotation in half」）。述語を省いた依頼でも変える言葉として読む
  `\\b(?:${EN_VERBS.join('|')})(?:s|d|ed|es|ing|n)?\\b|\\bshould\\s+(?:be|say|read)\\b|\\bneeds?\\s+to\\s+be\\b|\\bplease\\b|${R}|\\b(?:in|by)\\s+half\\b|\\btwice\\b|\\b(?:to|into)\\s+-?\\d+(?:\\.\\d+)?\\b`,
  'i',
);
// 限定（only・だけ・のみ・만・뿐）：この依頼で変えるのは名指しした項目・部品だけ
const EN_ONLY = /\b(?:only|just|solely|exclusively)\b/i;
/** "minus" only in front of a name: "minus 3" is a number */
const EN_EXCEPTION = `(?:except(?:\\s+for)?|apart\\s+from|other\\s+than|besides|aside\\s+from|save\\s+for|excluding|outside\\s+of|with\\s+the\\s+exception\\s+of|minus(?=\\s+(?:(?:the|our|your|its)\\s|${NOUN})))`;
const EN_EXCEPT = new RegExp(`^\\s*(?:${EN_EXCEPTION}|but\\s+not)(?!\\w)`, 'i');
const EN_SPLIT = new RegExp(
  `\\s*[,，()（）]\\s*|\\s+[—–]\\s*|\\s+-\\s+|\\s+(?=(?:and|but|while|whereas|however|though|although|without|${EN_EXCEPTION}|leaving|keeping|then|so\\s+(?:that|it|they|the)|because|since|which)(?!\\w))|\\s+(?=&\\s)`,
  'i',
);
/** "Shorten the body besides the heading" can also mean both of them */
const EN_BESIDES = /^\s*besides\b/i;
// 比べる相手（「…と同じに」「make the heading match the subheading」「… 처럼」）の項目は、変える項目ではない
const EN_COMPARE =
  /(?<!\bwould\s|['’]d\s)\blike\b(?!\s+to\b)|\b(?:than|match(?:es|ing)?|same\s+as|similar\s+to|consistent\s+with|in\s+line\s+with)\b/i;
const EN_MATCHES = /^\s*(?:(?:please|also|and|then|now)\s+)*match\b/i;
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
    JA_UNTOUCHED,
  ].join('|'),
);
const JA_CHANGE = new RegExp(
  [
    R,
    '変え|変更|書き換え|書きかえ|直し|直す|修正|差し替え|置き換え|入れ替え|取り替え|更新|編集|設定|調整|改善|整え',
    '翻訳|訳し|追加|足し|足す|加え|載せ|入れ|削除|消し|消す|なくし|無くし|外し|非表示|隠し|移動|並べ替え|表示|止め',
    '短く|長く|大きく|小さく|明るく|暗く|強く|弱く|速く|遅く|にして|くして|して|する|します|しよう|しましょう',
    // 値・倍率・状態への変更（「回転だけ半分に」「回転の速さを3に」「照明を暖かく」）。部品の AI の提案のように述語を
    // 省いた依頼でも、変える言葉として読む（置き換えの文言にはしない。STATE_VALUE・NUMERIC_VALUE）
    '半分|半減|二倍|三倍|\\d+(?:\\.\\d+)?\\s*倍|\\d+(?:\\.\\d+)?\\s*[にへ]$|暖かく|温かく|あたたかく|涼しく|冷たく|柔らかく|やわらかく',
    'お願い|ください|下さい|したい|ほしい|欲しい|たい$|て(?:ね|よ)?$|んで$',
  ].join('|'),
);
// 韓国語：-지 마/말/않・안・못・금지・그대로・유지 など
const KO_NEG = new RegExp(
  `지\\s*(?:마|말|않)|않[는아았을고게다]|(?:^|\\s)안\\s+|(?:^|\\s)못\\s+|못\\s*하|금지|불가|불필요|필요\\s*없|그대로|이대로|현재대로|지금대로|원래대로|기존대로|유지|보존|고정|두세요|둬|두고|둡니다|놔두|놔둬|남겨|남기|없이|${KO_UNTOUCHED}`,
);
const KO_CHANGE = new RegExp(
  [
    R,
    '바꿔|바꾸|바꿉|변경|수정|고쳐|고치|교체|업데이트|줄여|늘려|짧게|길게|크게|작게|밝게|어둡게|추가|삭제|없애|지워|숨겨|숨기|이동|옮겨|넣어|번역|설정|연결|멈춰',
    // 値・倍率・状態への変更（「회전만 절반으로」「회전 속도를 3으로」「조명을 따뜻하게」）。述語を省いた依頼でも変える言葉
    '줄이고|늘리고|옮기고|지우고|(?:다듬|정리하|개선하)고|절반|반으로|두\\s*배|세\\s*배|\\d+(?:\\.\\d+)?\\s*배|\\d+(?:\\.\\d+)?\\s*(?:으로|로)$|따뜻하게|차갑게|부드럽게',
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
/** The text is reworked as a whole ("短くして", "Make … friendlier") */
export const reworks = (text: string): boolean =>
  Object.values(TRANSFORM).some((re) => re.test(text)) ||
  /\bmake\b.*\b(?:\w+er|more|less)\b/is.test(text);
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
const SOV_EXCEPT =
  /以外|(?<![そこ])の(?:ほか|他)は|は\s*別(?:として|にして)|(?<!取り?)除(?:い[てた]|き(?:ます)?|く|外(?:し[てた]|する)?)|(?<!지\s*)말고|빼고|제외(?!\s*하지)(?:하고|한|해)?|이외에는|이외에|외에는|외에/;
const NOT_REST = /^말고$/;
/** These can also end a clause of their own ("見出しは除いて", "제목은 제외해 주세요"). Then the field stays, whatever comes before */
const SOV_LEFT_OUT = /除|別|제외(?!하고)/;
// 「特長の部品だけ」「특장점 섹션만」：部品の言葉を挟んだ限定も、名指しした部品の限定（P1-A-004 の 7 回目の行列）
const SOV_ONLY = new RegExp(
  `${NOUN}\\s*(?:の\\s*)?(?:(?:部品|セクション|ブロック|部分|섹션|블록|부분|영역)\\s*)?(?:の\\s*)?(?:だけ|のみ|만|뿐)`,
);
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
  /^(?:\s|を|は|が|も|に|へ|で|と|や|の|・|及び|および|ならびに|だけ|のみ|와|과|랑|하고|및|그리고|을|를|은|는|이|가|도|에|로|으로|의|만|뿐)*$/;
// 名指しした部品の種類の後の、部品の言葉（「特長の部品に」「특징 섹션에」）
const SECTION_TAIL = /^\s*(?:の\s*)?(?:部品|セクション|ブロック|섹션|블록)/;
// 「なくても」「まず」のように否定の形でも否定でない言葉、「don't forget to」：手がかりにしない
const NEUTRAL = [
  /\b(?:don'?t|do\s+not|never)\s+forget\s+to\b/gi,
  /\bnot\s+only\b/gi,
  /\bno\s+matter\b/gi,
  /\bwhether\s+or\s+not\b/gi,
  /忘れずに|まず|必ず|少しずつ|いずれ|ずっと/g,
  /잊지\s*말고/g,
];

// Moving something that exists. A place alone ("一番上に", "at the top") is where to move it, or, in an add clause, where the
// new element goes: adding at the top never moves an existing section (P1-C-006)
const MOVE_VERB =
  /移動(?!先|(?:する|できる)\s*(?:新しい\s*)?(?:ボタン|CTA|リンク))|並べ替え|順番を|\b(?:mov(?:e|es|ed|ing)|reorder\w*|rearrang\w*)\b|옮[겨기]|순서/i;
const MOVE_PLACE =
  /一番上|一番下|先頭|最後尾|\b(?:to|at)\s+the\s+(?:very\s+)?(?:top|bottom)\b|\bfirst(?=\s*(?:(?:on|in|for)\s+(?:mobile|smartphones|cell phones|small screens|desktops?|laptops|large screens|wide screens)\b|[.!?]?\s*$))|맨\s*위|맨\s*아래/i;
// 文言の書き換えでない変更（追加・削除・移動・非表示）
const STRUCTURE: [Structure, RegExp][] = [
  [
    'add',
    /追加|(?<![補満不充])足[しすさ]|加え|載せ|\b(?:add|adds|added|adding|insert\w*|append\w*)\b|추가|넣어|넣고|더해/i,
  ],
  [
    'remove',
    /削除|消[しさ]|消す|(?<=^|[^ぁ-ん少]|[をもはがと]|すべて|もう)なくし|無くし|外し|取り除|\b(?:remov\w*|delet\w*|drop\w*)\b|삭제|없애|지워|지우/i,
  ],
  ['move', new RegExp(`${MOVE_VERB.source}|${MOVE_PLACE.source}|動かさ`, 'i')],
  [
    'hide',
    /非表示|隠[しさ]|隠す|見せない|見えなく|表示しない|\b(?:hide|hides|hiding|hidden)\b|숨기|숨겨|안\s*보이게/i,
  ],
  // 表示に戻す（P1-A-004 の 7 回目：隠すと向きを分ける）。「一番上に表示して」の表示は移動の言い方なので、同じ節に移動の
  // 言葉があれば数えない（下の節ごとのまとめで外す）
  [
    'show',
    /再表示|表示に戻|表示される(?:よう|ように)|見えるよう|(?<!非)表示(?:して(?!ない)|する(?!な)|させ)|見せて|\b(?:show|shows|showing|shown|unhid\w*|reveal\w*)\b|\bmake\s+(?:\S+\s+){0,3}visible\b|\bvisible\s+again\b|다시\s*(?:보이|표시)|보이게|표시해|표시되게/i,
  ],
];
// ボタンの行き先の動詞（「ボタンを製品ページにつなげて」「point the button to …」）：ボタンだけの言い方を行き先として読む
const ACTION_CUE =
  /リンク|つなげ|繋げ|つなが|繋が|飛ば|飛ぶ|飛べ|遷移|行き先|飛び先|\b(?:link\w*|point\w*|go|goes|lead\w*|direct\w*|send\w*|route\w*|redirect\w*|navigat\w*)\b|연결|링크|이동하/i;

export type Structure = 'add' | 'remove' | 'move' | 'hide' | 'show';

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

/** All of something, as what changes. "on all pages", ページ全体で and すべてのページで say where, and "all of them" what was named before */
const EVERY = [
  /(?<!\b(?:in|on|at|to|for|from|across|throughout|over)\s+)(?:\b(?:all|every)\b(?!\s+(?:of\s+)?(?:them|these|those)\b)|\uE000B\d+\uE001(?=\s*(?:$|[a-z,.])))/i,
  /(?:\uE000B\d+\uE001|すべて|全て|全部|모든|모두)(?!\s*(?:の?\s*(?:ページ|画面|部品|セクション|페이지|화면|섹션|블록))?\s*(?:で|に|へ|から|에))/,
];
/** The end of a clause that keeps something, with another one right behind it ("…지 말고 모든 글을 짧게 해 주세요") */
const KEPT_AND = /(?:ないで|まま(?:で)?|ずに|지\s*(?:말고|않고)|두고)(?=.)/;
/** The clause changes everything, and names no field and no section */
const changesAll = (u: Unit): boolean => {
  if (u.pol !== 'change') return false;
  const said =
    u.only || u.except || u.excepted ? u.text.split(KEPT_AND).slice(1).join(' ') : u.text;
  return !new RegExp(FS).test(said) && EVERY[u.lang === 'en' ? 0 : 1]!.test(said);
};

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
  /** The clause says that these are words ("Rename … to Shop", "Make … say Welcome", "환영합니다라고"), also when it is only one */
  named?: boolean;
}

/** One object of an add verb, and how many are asked for */
export type Addition = { count: number } & (
  | { kind: 'field'; field: FieldKind | 'cta' }
  | { kind: 'section'; type: SectionKind }
  | { kind: 'page' }
);

/** The name of an existing section that receives something */
export interface OwnerName {
  name: string;
  /** The text of the clause up to the end of the name: a heading can have a particle in it ("私たちについて") */
  said: string;
  /** false: the words can also mean something else ("最後に", "調光の項目"). They only count when a section has them as its heading */
  sure: boolean;
  /** Not sure, and more words can follow: the heading has to be the first words of `name` ("in our story if possible") */
  first?: boolean;
  /** It is the thing to change itself, without the word "section" ("調光を削除して"): a word inside a section is not enough */
  bare?: boolean;
  /** It stands in front of a button, without the word "section": what the button says, or the page it leads to ("資料請求のボタン") */
  button?: boolean;
}

export interface EditRequest {
  /** 変えるように頼まれた項目（「変える」の手がかりがある節の項目だけ） */
  modify: FieldKind[];
  /** 変えないように頼まれた項目（否定・保持・禁止の手がかりがある節の項目） */
  keep: FieldKind[];
  /** The kept fields in the words of the customer: "spacing" and "colors" are one field, but not the same places of a site */
  keepWords: string[];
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
  /**
   * 名指しした部品の種類のうち、足すもの（「よくある質問の部品を追加」「Add a FAQ section with heading …」）。項目の足し先・
   * 持ち主として名指しした種類（「特長に項目を追加」「Add a heading to the features」）は含めない（P1-C-001：画面で部品を
   * 選んだときに、足す部品の種類と、選んだ部品と比べる対象の種類を分ける）
   */
  createdSections: SectionKind[];
  /**
   * Named sections that receive what an "add" clause adds ("Add an item to the features section"). An owner is never a
   * section to create (P1-C-001)
   */
  ownerSections: SectionKind[];
  /**
   * A section named without its type in an "add" clause: the thing to add ("Add a section"), or the owner ("Add … to this
   * section"). null when no such word is used
   */
  plainSection: SectionRole | null;
  /**
   * Owners named by another word than a section type ("お客様の声に項目を追加して", "Add a button to the footer"). Each one is looked up
   * among the sections of the site, or asked about (P1-C-001)
   */
  ownerNames: OwnerName[];
  /**
   * The section that a clause changes, moves, hides or removes, when it is no section type ("お客様の声の見出しを", "delete our services"; `sure:
   * false`: "the main heading"). It is looked up like an owner: no other section takes its place
   */
  targetNames: OwnerName[];
  /**
   * Named types that are said to have or to get what only a page or the site has: colors, the menu, the 3D scene ("特長の背景色を",
   * "Add a menu item to the features section"). null: a section that is named in another way ("この部品の下の余白を")
   */
  siteOwners: (SectionKind | null)[];
  /** A section of the site is named where nothing says that it is the one to change ("お客様の声が長いので、見出しを短くして"): asked about */
  unreadName: string | null;
  /** A clause that names a section and doesn't say in known words what happens to it. Nothing else of the request goes on without it */
  unreadClause: UnreadClause | null;
  /** Something is added to an item that is already there ("Add a description to each item"): no new item is asked for (P1-C-001) */
  intoItem: boolean;
  /** Sections that a button being added links to ("a button linking to the features section"): neither added nor an owner */
  linkSections: SectionKind[];
  /**
   * What a button leads to when it is named without the word "page", a section or quotes ("linking to Instagram",
   * "お問い合わせへのボタン"). It is looked up on this site, or asked about
   */
  linkNames: string[];
  /**
   * An add word that was not read together with the section or the part next to it ("Added: …"): something is to be added, but it isn't
   * known what
   */
  unreadAdd: boolean;
  /** A part, or a quoted text, that goes to a named place by a verb that wasn't read ("…にボタンを仕込んで"): to be added, or a change? */
  unclearPut: PutPart | null;
  /** The request points to a part by saying that it was added before ("the section I just added"). Which one that is isn't recorded */
  addedBefore: boolean;
  /**
   * A part that gets a value right after a new section, without a section of its own ("Add a features section. The heading should
   * be …"): it can belong to the new section or to an existing one
   */
  unclearOwner: { field: FieldKind | 'cta'; type: SectionKind } | null;
  /**
   * The things listed as the objects of one add verb ("an item and a button", "よくある質問の部品とボタンを追加"), when there are two or
   * more. Each of them has to be in the contract: an addition is never dropped from the request
   */
  additions: Addition[];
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
  /** The page or the site itself is what changes ("特長が伝わるようにページを整えて"). A section named next to it isn't the only target */
  wholePage: boolean;
  /**
   * ほかの部品を基準にした位置（P1-A-004 の 7 回目：「CTA の下へ」の CTA は動かす対象・変える項目ではなく、位置の基準）
   */
  positions: PositionRef[];
  /** The destination, first or last ("一番上へ", "to the bottom", "맨 위로"). In an add clause: where the new element goes (P1-C-006) */
  destination: Destination | null;
  /** The place counted from the top of the page, from 2 ("2番目に", "as the third section") */
  ordinal: number | null;
  /** The place that a clause of its own gives to what is added ("…, and place it second"), counted from the top of its list */
  newPlace: number | 'last' | null;
  /** The words of a place for what is added that can't be read as one place ("in the middle", "at the top and at the bottom") */
  unclearPlace: string | null;
  /** 変える節の数値（「回転の速さを 3 に」「to 3」「3으로」。かっこの文言の中は読まない） */
  numbers: number[];
  /** 倍率（半分・2 倍・halve・double・절반） */
  factor: number | null;
  /** 数値の向き（速く・遅く・明るく・暗く・近づけ・遠ざけ） */
  trends: Trend[];
  /** 追加する数（「1 つ」「a」「one」「하나」。数のない複数形は上限なし。書いていなければ 1） */
  quantity: Quantity;
  /** 明示した禁止（「URL は変えない」「部品を足さない・消さない」「見出しを足さない」） */
  prohibit: Prohibition[];
  /** 変えないように頼まれたが、項目として読めなかったもの（範囲を狭めない契約にはせず確かめる） */
  keepUnknown: string[];
  /** A thing in a section that is to be removed, hidden or moved, and that isn't read ("the last question in the FAQ") */
  partActedOn: string | null;
  /** Exceptions with a part that isn't read ("except the opening hours") */
  unreadExceptions: string[];
  /** A section is left out by an exception ("…, but not the FAQ") */
  exceptsSection: boolean;
  /** Words that are read as a new wording, but stand where they only describe the text ("about …", 「…」を軸に) */
  described: { said: string; field: (typeof TEXT_FIELDS)[number] }[];
  /** Bans that no check comes out of ("Do not delete anything"). `layout`: only of moving, hiding and showing, which texts can't do */
  unguarded: { said: string; layout: boolean }[];
  /** 名指ししたページ（「トップの」「product page」「제품 페이지」）と、その役割 */
  pageRefs: PageRef[];
  /** 「URL を変えて」：ページの URL かボタンのリンク先か決まらない（確かめる） */
  urlAmbiguous: boolean;
  /**
   * 節ごとの依頼（P1-A-004 の 7 回目：対象・項目・端末・操作を節ごとに結び付ける）。変える節が 2 つ以上で、端末・操作・
   * 位置・同じ項目の繰り返しがあるときだけ。節ごとの依頼の clauses は空
   */
  clauses: EditRequest[];
}

/** 位置の基準との関係（後ろ＝下、前＝上、横＝決まらない） */
export type Relation = 'after' | 'before' | 'adjacent';
export interface PositionRef {
  relation: Relation;
  /**
   * The reference: a section type, a field word or the current wording in quotes. selected: "this section" (the one selected on
   * screen); id: once known
   */
  ref: {
    type?: SectionKind;
    field?: FieldKind | 'cta' | 'url';
    text?: string;
    /** The heading of a section of the site */
    name?: string;
    selected?: true;
    id?: string;
  };
  /** 基準の言葉（確かめの質問に使う） */
  raw: string;
}
export type Destination = 'first' | 'last';
export type Trend = 'faster' | 'slower' | 'brighter' | 'darker' | 'closer' | 'farther';
export interface Quantity {
  /** 数（null は上限なし） */
  max: number | null;
  min: number;
  /** 数を書いた（a・one・1 つ・하나を含む） */
  explicit: boolean;
}
/** 禁止の対象：項目・部品の種類・部品（種類なし）・ページ */
export type ProhibitTarget =
  | { k: 'field'; field: FieldKind }
  | { k: 'type'; type: SectionKind }
  | { k: 'sections' }
  | { k: 'pages' };
export interface Prohibition {
  target: ProhibitTarget;
  ops: Structure[];
}
/** ページの名指しの役割：場所（そのページの中を変える）・行き先（リンク先）・作るページ・変えないページ */
export type PageRole = 'locator' | 'destination' | 'created' | 'keep';
export type PageKindWord = 'home' | 'product' | 'service' | 'case' | 'about' | 'contact';
export interface PageRef {
  text: string;
  kind: PageKindWord | null;
  role: PageRole;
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
  /**
   * リンク先を名指しする言葉（「to the product page」「製品のページに」）：節を「変える」にするが、文言ではない（入れる
   * 値はページの名指しから決める。P1-A-004 の 7 回目）
   */
  destination?: boolean;
  /** 位置の基準（P 印）にした言葉の、基準との関係 */
  relation?: Relation;
  /** The reference of the position is the section selected on screen ("below this section") */
  selected?: boolean;
  /** The quote that this mark was made from (its index). The text is read again from the quotes */
  quote?: number;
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
  /** 「…以外」「except …」：項目は逆の向き。rest は「ほかの全体」を含める。left can end a clause of its own ("見出しは除いて") */
  except?: boolean;
  /** One more part of the exception before it (English) or behind it: ", the features and the FAQ" */
  excepted?: boolean;
  rest?: boolean;
  left?: boolean;
  /** 比べる相手の項目（変える項目ではない）の印 */
  compareFrom?: number;
  /** Japanese and Korean: the rest of the sentence after this unit (the verb that governs a noun comes later) */
  follow?: string;
  /** Japanese and Korean: the text of the same phrase before this unit ("見出しが" before "「A」の特長を") */
  lead?: string;
  /** Only says where something is added ("In the features section, …"): it belongs to the add clause next to it */
  where?: boolean;
  /** The units next to this one that only say a place ("At the top, …", "特長の下に、…") */
  place?: string;
  /** "…, and place it second": the place of what this unit adds, in the list it goes to (0: a number that isn't known) */
  newPlace?: number | 'last';
  /** One more section of the list that an add clause names ("… and FAQ sections"): the plural is the list, not a number */
  listed?: boolean;
  /** Added next to a section ("… and a button to the hero"): a change of its own, not a part of that section */
  own?: boolean;
}

// ---- 位置・移動先・数・倍率・向き・ページ（P1-A-004 の 7 回目） ----

// ほかの部品を基準にした位置（「CTA の下へ」「below the text section」「본문 섹션 아래로」）。基準の言葉（F・S・T 印）は
// 位置の基準（P 印）にして、変える項目・動かす対象として数えない
const POS_MARK = '([FST]\\d+)';
const POS_EN = new RegExp(
  `\\b((?:right|directly|immediately|just)\\s+(?:below|under|after|above|before)|below|under(?:neath)?|beneath|after|following|above|over|before|ahead\\s+of|in\\s+front\\s+of|on\\s+top\\s+of|next\\s+to|beside|alongside|near)\\s+(?:(?:the|our|this|that|its)\\s+)?${POS_MARK}`,
  'gi',
);
const POS_JA = new RegExp(
  `${POS_MARK}\\s*(?:の\\s*)?(?:(?:部品|セクション|ブロック|部分)\\s*)?(?:の|より)\\s*(真下|すぐ下|下|真上|すぐ上|上|後ろ|後|あと|前|次|手前|横|隣|そば)(?!さい|げ|が|手|記|位|幅|回|半|述|ほど)`,
  'g',
);
const POS_KO = new RegExp(
  `${POS_MARK}\\s*(?:섹션\\s*)?(?:의|보다)?\\s*(?:바로\\s*)?(아래|밑|위(?!치)|뒤|앞|다음|옆)`,
  'g',
);
// 'below "Our story"', "「私たちについて」の下に": the quoted wording is the reference of the position, not new wording. Only in a
// clause that adds or moves something, where the wording can't be the text to put in (P1-C-006)
const POS_QUOTED: RegExp[] = [
  /\b((?:(?:right|directly|immediately|just)\s+)?(?:below|under(?:neath)?|beneath|after|above|before|on\s+top\s+of|next\s+to|beside))\s+(?:(?:the|our|this|that)\s+)?(\uE000R\d+\uE001)/gi,
  // "The background behind the hero" is its own background
  /\b(behind)\s+(?:(?:the|our|this|that)\s+)?(\uE000[SR]\d+\uE001)/gi,
  /(\uE000R\d+\uE001)\s*(?:の\s*)?(?:(?:部品|セクション|ブロック|部分|項目)\s*)?(?:の|より)\s*(真下|すぐ下|下|真上|すぐ上|上|後ろ|後|あと|前|次|手前|横|隣)(?=\s*(?:に|へ))/g,
  /(\uE000R\d+\uE001)\s*(?:(?:섹션|항목)\s*)?(?:(?:의|보다)\s*)?(?:바로\s*)?(아래|밑|위|뒤|앞|다음|옆)(?=쪽?\s*(?:에|으로|로))/g,
];
// "below this section", "この部品の下に", "이 섹션 아래에": relative to the section selected on screen
const POS_THIS: [RegExp, Lang][] = [
  [
    /\b((?:right|directly|immediately|just)\s+(?:below|under|after|above|before)|below|under(?:neath)?|beneath|after|above|over|before|on\s+top\s+of|next\s+to|beside)\s+(?:this|the\s+(?:current|selected))\s+(?:section|block|component|one)\b(?!\s*['’])/gi,
    'en',
  ],
  [
    /\b((?:right|directly|immediately|just)\s+(?:below|under|above)|below|under(?:neath)?|beneath|above|on\s+top\s+of|next\s+to|beside)\s+this(?=\s*(?:$|[,.;:!?)]|\s(?:and|but|with|named|called|titled|for|on)\b))/gi,
    'en',
  ],
  [
    /(?:この|選んだ|選択した|選択中の|選択している|今の|現在の)\s*(?:部品|セクション|ブロック)\s*(?:の|より)\s*(真下|すぐ下|下|真上|すぐ上|上|後ろ|後|あと|前|次|手前|横|隣)(?=\s*(?:に|へ))/g,
    'ja',
  ],
  [/この\s*(真下|すぐ下|下|真上|すぐ上|上|後ろ|横|隣)(?=\s*(?:に|へ))/g, 'ja'],
  [
    /(?<![가-힣\uE001])(?:이|선택한|현재)\s*(?:섹션|블록)\s*(?:의|보다)?\s*(?:바로\s*)?(아래|밑|위|뒤|앞|다음|옆)(?=쪽?\s*(?:에|으로|로))/g,
    'ko',
  ],
  [/(?<![가-힣\uE001])이\s*(?:바로\s*)?(아래|밑|위|옆)(?=쪽?\s*(?:에|으로|로))/g, 'ko'],
];
function relationOf(word: string): Relation {
  if (/below|under|beneath|after|following|下|後|あと|次|아래|밑|뒤|다음/i.test(word))
    return 'after';
  if (/above|over|before|ahead|front|on\s+top|上|前|手前|위|앞/i.test(word)) return 'before';
  return 'adjacent';
}
// 移動先（先頭・末尾）。「トップ」はページの名前にも使うので含めない
const DEST_FIRST =
  /\b(?:to|at|on)\s+(?:the\s+)?(?:very\s+)?(?:top|beginning|start|front)\b|\bfirst\b|一番上|いちばん上|最上部|先頭|最初|맨\s*위|맨\s*앞|처음|첫\s*번째/i;
const DEST_LAST =
  /\b(?:to|at|on)\s+(?:the\s+)?(?:very\s+)?(?:bottom|end)\b|\blast\b|一番下|いちばん下|最下部|最後|末尾|맨\s*아래|맨\s*뒤|마지막|끝으로/i;
// 数値（「to 3」「3 に」「3으로」）。数・個数・倍率・単位の付いた数は除く
const NUMBER: RegExp[] = [
  /\b(?:to|at|into|=)\s*(-?\d+(?:\.\d+)?)(?![\dA-Za-z_]|\.\d)(?!\s*(?:%|px|em|rem|x\b|times\b|倍|items?\b|sections?\b|pages?\b|fields?\b))/gi,
  // 述語を省いた依頼（「回転の速さを3に」「회전 속도를 3으로」）も、節・文の終わりなら数値として読む（変える言葉として読むのと
  // 同じ形。値を読まずに変えてよい範囲だけを作らない）
  /(-?\d+(?:\.\d+)?)\s*(?:に|へ)(?=\s*(?:変え|変更|設定|して|する|上げ|下げ|直し|調整|そろえ|揃え|[、，,。.!！?？]|$))/g,
  /(-?\d+(?:\.\d+)?)\s*(?:으로|로)(?=\s*(?:바꿔|바꾸|변경|설정|해|하|올려|내려|맞춰|조정|[、，,。.!！?？]|$))/g,
];
// 倍率
const FACTOR: [RegExp, number | null][] = [
  [/\bhalve[sd]?\b|\bhalving\b|\bin\s+half\b|\bby\s+half\b|\bhalf\b|半分|半減|절반|반으로/i, 0.5],
  [/\bdouble[sd]?\b|\bdoubling\b|\btwice\b|二倍|두\s*배/i, 2],
  [/\btriple[sd]?\b|\btripling\b|三倍|세\s*배/i, 3],
  [/\b(\d+(?:\.\d+)?)\s*(?:x|times)\b|(\d+(?:\.\d+)?)\s*倍|(\d+(?:\.\d+)?)\s*배/i, null],
];
// 数値の向き
const TRENDS: [Trend, RegExp][] = [
  ['faster', /\bfaster\b|\bquicker\b|\bspeed\s+up\b|速く|早く|빠르게/i],
  ['slower', /\bslower\b|\bslow\s+down\b|遅く|ゆっくり|느리게|천천히/i],
  ['brighter', /\bbrighter\b|\bbrighten\w*|明るく|밝게/i],
  ['darker', /\bdarker\b|\bdarken\w*|\bdimmer\b|暗く|어둡게/i],
  ['closer', /\bcloser\b|\bzoom\s+in\b|近づけ|寄せ|寄って|ズームイン|가깝게|확대/i],
  [
    'farther',
    /\bfarther\b|\bfurther\s+away\b|\bzoom\s+out\b|遠ざけ|引いて|離して|ズームアウト|멀리|축소/i,
  ],
];
// 追加する数
const QTY_WORDS: [RegExp, number][] = [
  [
    /\b(?:a|an|one|single|another)\b|(?:1\s*つ|一つ|ひとつ|1\s*件|一件|1\s*個|一個)(?!\s*目)|하나|한\s*개|1\s*개/i,
    1,
  ],
  [/\btwo\b|\bpair\s+of\b|(?:2\s*つ|二つ|ふたつ|2\s*件|2\s*個)(?!\s*目)|두\s*개|2\s*개/i, 2],
  [/\bthree\b|(?:3\s*つ|三つ|みっつ|3\s*件|3\s*個)(?!\s*目)|세\s*개|3\s*개/i, 3],
];
const QTY_DIGIT =
  /\b(\d{1,2})\s+(?:new\s+)?(?:[a-z]+\s+){0,2}(?:sections?|pages?|items?|fields?|buttons?|questions?|entries|cards?|rows?|images?|photos?)\b|(\d{1,2})\s*(?:つ|件|個|ページ|개|페이지)(?!\s*目)/i;
const QTY_MANY =
  /\b(?:some|several|multiple|few|many|more)\b|\b(?:sections|pages|items|fields|buttons|questions|entries|cards|rows|images|photos)\b|いくつか|複数|数件|여러|몇\s*개/i;
// 部品・ページそのものの言葉（禁止の対象）
const SECTION_NOUN = /\bsections?\b|\bblocks?\b|部品|セクション|ブロック|섹션|블록/i;
const PAGE_NOUN = /\bpages?\b|ページ|頁|페이지/i;

const CONTACT_PAGE = 'お?問い?合わ?せ';
const ABOUT_PAGE = '(?:私|わたし|当社|弊社|会社)(?:たち)?について';
// ページの名指し
const PAGE_KIND_WORDS: [PageKindWord, RegExp][] = [
  ['home', /^(?:home|top|front|main|index|トップ|ホーム|홈|메인|첫)$/i],
  ['product', /^(?:products?|製品|商品|プロダクト|제품|상품)$/i],
  ['service', /^(?:services?|サービス|서비스)$/i],
  ['case', /^(?:cases?|case\s+stud(?:y|ies)|事例|導入事例|施工事例|実績|사례|도입\s*사례)$/i],
  [
    'about',
    new RegExp(
      `^(?:about(?:\\s+us)?|company|会社概要|会社案内|${ABOUT_PAGE}|회사\\s*소개|소개)$`,
      'i',
    ),
  ],
  [
    'contact',
    new RegExp(`^(?:contact(?:\\s+us)?|inquiry|${CONTACT_PAGE}|資料請求|문의|연락처?)$`, 'i'),
  ],
];
const PAGE_REF_RE: RegExp[] = [
  /\b((?:home|top|front|main|index)\s*page)\b/gi,
  // 「the product page title」「the product page URL」も、そのページの名指し（項目の言葉は名前に入れない）
  /\b((?:[a-z][\w'-]*\s+){0,2}[a-z][\w'-]*)\s+page\b/gi,
  // 並べた名指し（「トップと製品ページの…」）も読む（8 回目：並べたページの片方を落として、もう片方だけの契約にしない）
  // ("ページのトップに" is the top of the page, not the homepage)
  /(?<!(?:ページ|画面)の\s?)(トップ|ホーム)(?:ページ)?(?=\s*(?:の|で|に|を|は|へ|から|も|と|や|・|、))/g,
  // The next pattern reads kanji and katakana, because the kana before "ページ" are mostly an adjective or a verb ("見やすいページ").
  // So the usual names with kana are listed
  new RegExp(
    `(${CONTACT_PAGE}|${ABOUT_PAGE}|お?知らせ|お?申し?込み|お?見積も?り|取り?組み|お客様の声|よくあるご?質問)の?\\s*(?:ページ|頁)`,
    'g',
  ),
  /([一-龯ァ-ヶーA-Za-z0-9]{1,12})の?\s*(?:ページ|頁)/g,
  /(홈\s*페이지|홈페이지|메인\s*페이지|첫\s*페이지)/g,
  // "섹션을 페이지에": an object, and no name
  /([가-힣A-Za-z0-9]+)(?<![을를])\s*페이지/g,
];
const PAGE_STOP =
  /^(?:the|this|that|a|an|one|new|another|whole|entire|same|each|every|current|selected|single|other|my|our|your|their|its|any|all|full|separate|landing\s+page|この|その|あの|同じ|全|各|新しい|新規|新|別|次|前|全体|どの|すべての|全ての|이|그|저|같은|모든|각|새|새로운|다른|전체|어느|해당)$/i;
// ページの名前にならない英語の語（動詞・副詞・前置詞・限定の言葉）
const PAGE_NOT_NAME =
  /^(?:only|just|solely|change|update|edit|modify|redesign|rewrite|make|move|add|create|build|remove|delete|hide|show|replace|set|put|keep|leave|do|don't|not|never|to|of|on|in|into|onto|for|from|at|by|with|and|or|but|without|please|its|it|is|are|be)$/i;
export function pageKind(word: string): PageKindWord | null {
  const w = word.replace(/\s*(?:page|ページ|頁|페이지)$/i, '').trim();
  return PAGE_KIND_WORDS.find(([, re]) => re.test(w))?.[0] ?? null;
}
/** Any name before "ページ". The particles that follow a known word (\uE002) don't belong to it */
const SOV_ANY_PAGE =
  /(?:\uE002[はがもにでとへの]*)?([^\s、。．，,.！？!?：:「」『』（）()\uE000-\uE002を]{1,12})(?:ページ|頁)/g;
/** A page named by quoted wording ("「製品」にリンク", 'linking to "Products"'), read like the words before "page" */
export const quotedPage = (text: string): { text: string; kind: PageKindWord | null } => ({
  text: text.replace(/\s*(?:page|ページ|頁|페이지)$/i, '').trim(),
  kind: pageKind(text),
});
/**
 * 依頼の文の中のページの名指し（ページの言葉の前の語。「the product page」→ product）
 *
 * titles: the titles of the pages of this site. leads: the text with a filler in place of the known words, and whether the clause
 * is about a link. Where a button leads, every name counts, because a page that isn't found has to be asked about
 */
export function pageRefsIn(
  text: string,
  titles: readonly string[] = [],
  leads?: { masked: string; link: boolean },
): { text: string; kind: PageKindWord | null; at: number; end: number }[] {
  const out: { text: string; kind: PageKindWord | null; at: number; end: number }[] = [];
  for (const title of titles) {
    if (title.length < 2 || pageKind(title)) continue;
    const name = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const m of text.matchAll(
      new RegExp(`${name}(?:\\s*の?\\s*(?:ページ|頁|페이지)|\\s+page\\b)`, 'gi'),
    ))
      out.push({ text: title, kind: null, at: m.index!, end: m.index! + m[0].length });
  }
  for (const re of PAGE_REF_RE) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      // ページの言葉の直前の、名前らしい語だけ（後ろから、冠詞・指示の語・動詞・副詞の前まで。最大 3 語。
      // 「Change only the product page」→ product、「Redesign the whole page」→ なし）
      const parts = m[1]!.trim().split(/\s+/);
      const name: string[] = [];
      for (let k = parts.length - 1; k >= 0 && name.length < 3; k--) {
        if (PAGE_STOP.test(parts[k]!) || PAGE_NOT_NAME.test(parts[k]!)) break;
        name.unshift(parts[k]!);
      }
      const word = name.join(' ');
      if (!word || PAGE_STOP.test(word)) continue;
      // 名指しの位置は名前の始まり（「link to the product page」の to ではなく product。前の語で行き先を読む）
      const at = m.index! + Math.max(0, m[0].lastIndexOf(name[0]!, m[1]!.length));
      if (out.some((o) => at < o.end && o.at < at + m[0].length)) continue;
      out.push({ text: word, kind: pageKind(word), at, end: at + m[0].length });
    }
  }
  for (const m of leads?.masked.matchAll(SOV_ANY_PAGE) ?? []) {
    const end = m.index! + m[0].length;
    const at = m.index! + m[0].lastIndexOf(m[1]!);
    if (!leads!.link && !SOV_LINKED.test(text.slice(end)) && !SOV_BUTTON_TO.test(text.slice(end)))
      continue;
    const word = m[1]!.replace(/の$/, '');
    if (/^[はがもにでとへの]*$/.test(word) || [m[1]!, word].some((x) => PAGE_STOP.test(x)))
      continue;
    if (out.some((o) => at < o.end && o.at < end)) continue;
    out.push({ text: word, kind: pageKind(word), at, end });
  }
  return out.sort((a, b) => a.at - b.at);
}

// URL・メールアドレス（かっこのない値も、利用者の示した値として扱う）
// A URL ends before a Japanese or Korean particle that directly follows it ("https://example.comへのボタン")
const URL_CHAR = `(?!(?<=[!-~])(?:に|へ|を|の|が|は|も|で|と|から|まで|という|として|으로|로|에|을|를|은|는|이|가|의|와|과|라는))[^\\s"'」』）)<>、。]`;
const BARE_VALUE = new RegExp(
  `https?:\\/\\/(?:${URL_CHAR})*(?:${URL_CHAR})(?<![.,!?])|(?<![\\w.+-])[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+`,
  'g',
);

/** 文の中に残った新しい文言の印か（置き換えて捨てた印は数えない） */
const isR = (s: string, i: number) => s.includes(mark('R', i));

const neutral = (text: string) => NEUTRAL.reduce((t, re) => t.replace(re, ' '), text);

const fieldOf = (t: Term | undefined): FieldKind | undefined =>
  t?.k === 'F'
    ? t.field === 'cta'
      ? 'ctaLabel'
      : t.field === 'url'
        ? undefined
        : t.field
    : undefined;

/**
 * Steps 1b to 3c of the reading: marks the words that have a meaning in a text whose quotes are marked, and gives every verb of adding
 * the form of the add verb
 */
function markWords(
  text: string,
  { pieces, push, restore, headings }: Marks,
): { s: string; addedBefore: boolean; laid: boolean } {
  let s = text
    // "add … at the top position": the position is part of the place, not the layout field
    .replace(
      PLACE_POSITION,
      (m: string, sov: string | undefined, en: string | undefined, at: number, all: string) => {
        const clause = sentenceAt(all, at);
        if (!CREATES.test(clause) || MOVE_VERB.test(clause)) return m;
        return sov ?? (/^(?:top|first)$/i.test(en!) ? 'at the top' : 'at the bottom');
      },
    )
    .replace(COUNTED_POSITION, (m: string, ...g: unknown[]) => {
      const [at, all] = g.slice(-2) as [number, string];
      const clause = sentenceAt(all, at);
      if (!CREATES.test(clause) && !MOVE_VERB.test(clause)) return m;
      const [sov, , , en, digits] = g as (string | undefined)[];
      return sov ?? `in ${en ?? `${digits}th`} place`;
    })
    .replace(AS_ITEM, (m: string, ...g: unknown[]) => {
      const [at, all] = g.slice(-2) as [number, string];
      const clause = sentenceAt(all, at);
      if (!CREATES.test(clause)) return m;
      const [first, last, nth, ja, ko] = g as (string | undefined)[];
      // 'Add "Warranty" as the last item': the noun also says what is added
      const named = ITEM_NOUN.test(clause.replace(m, ' '));
      if (ja) return named ? `${ja}に` : `項目として${ja}に`;
      if (ko) return named ? `${ko}에` : `항목으로 ${ko}에`;
      return `${named ? '' : 'as an item '}${first ? 'at the top' : last ? 'at the bottom' : `in ${nth} place`}`;
    });
  // 1b. The heading of a section of the site is read like the word for its type. Clauses that add something have their own reading of names
  const reads: ReadsNames = ADD_VERB.test(words(s)) ? changesHere : () => true;
  // "フッターにあるボタン": the same as "フッターのボタン"
  s = s.replace(SOV_LOCATED, (m: string, ja: string | undefined, at: number, all: string) =>
    reads(all, at, at + m.length) ? (ja ? 'の' : '의 ') : m,
  );
  s = markHeadings(s, headings, push, reads);
  // 2. 項目・部品の種類・全体の言葉
  for (const [term, re] of VOCAB) {
    re.lastIndex = 0;
    s = s.replace(re, (m) => push(term.k, { term, text: m }));
  }
  s = plainNames(markQuotedNames(s, headings, pieces, push, reads), pieces, restore, reads);
  // 3. 対象を指す今の文言（「私たちについて」の本文）は、新しい文言ではない
  s = s
    .replace(REFERENCE_PAIR, (_m, r: string) => r.replace('\uE000R', '\uE000T'))
    .replace(REFERENCE, (_m, r: string) => r.replace('\uE000R', '\uE000T'))
    .replace(
      REFERENCE_AFTER,
      (_m, head: string, r: string) => head + r.replace('\uE000R', '\uE000T'),
    );
  // 3b. 位置の基準（「CTA の下へ」の CTA・「below the text section」の text section）：変える項目・動かす対象ではない
  //     （P1-A-004 の 7 回目）。印を P にし、基準との関係を記録する
  const toP = (m: string, rel: string) => {
    const [, k, i] = /\uE000([FSTR])(\d+)\uE001/.exec(m)!;
    const p = pieces[Number(i)]!;
    if (k === 'T' || k === 'R') p.term = undefined;
    p.relation = relationOf(rel);
    return m.replace(`\uE000${k}`, '\uE000P');
  };
  s = s
    .replace(POS_EN, (m, rel: string, mk: string) => m.replace(mk, toP(mk, rel)))
    .replace(POS_JA, (m, mk: string, rel: string) => m.replace(mk, toP(mk, rel)))
    .replace(POS_KO, (m, mk: string, rel: string) => m.replace(mk, toP(mk, rel)));
  for (const re of POS_QUOTED)
    s = s.replace(re, (m: string, a: string, b: string, at: number, all: string) => {
      const [mk, rel] = a.startsWith('\uE000') ? [a, b] : [b, a];
      const clause = sentenceAt(all, at);
      const places = [CREATES, MOVE_VERB, MOVE_PLACE].some((re) => re.test(words(clause)));
      if (!places && !LAYS.test(restore(clause))) return m;
      return m.replace(mk, toP(mk, rel));
    });
  for (const [re] of POS_THIS)
    s = s.replace(re, (m, rel: string) =>
      push('P', { text: m, relation: relationOf(rel), selected: true }),
    );
  // 3c. "Create a FAQ section", "特長の部品を作って", "특징 섹션을 만들어": creating a section is adding one (P1-C-006: with a place
  //     it was read as a move of the existing section)
  let addedBefore = false;
  for (const re of ADDED_BEFORE)
    s = s.replace(re, () => {
      addedBefore = true;
      return ' ';
    });
  s = s.replace(EN_CREATE_SECTION, 'add ').replace(EN_WANT_SECTION, ' add ');
  for (const [re, verb] of SOV_CREATE_SECTION)
    s = s.replace(re, (_m, object: string) => `${object}${verb}`);
  // Putting a part or a quoted wording somewhere is adding it ("特長に項目を入れて", 'Put "…" in the features section')
  s = putsAsAdds(s, pieces);
  // "画像をサービスのリストに追加して": the list is the place, not the thing to add. In the order of "サービスのリストに画像を追加して" it is read so
  s = s.replace(SOV_INTO_LIST, (m: string, object: string, place: string, list: string) =>
    LIST_WORD.test(pieces[Number(/\d+/.exec(list)![0])]!.text) ? `${place} ${object}` : m,
  );
  // With "ほしい" and "置いて" a place alone is where to move an existing section, so a new one has to be said ("もう1つ", "新しい", "1つ").
  // Without a place, "部品を置いて" can mean both
  s = s.replace(SOV_LAID_SECTION, (m: string, mark: string) => {
    const { text } = pieces[Number(/\d+/.exec(mark)![0])]!;
    return /^(?:配置|배치)$/.test(text) ? m.slice(0, -mark.length) + text : m;
  });
  const hasPlace = (text: string, lang: Lang) => {
    const at = placeOf(text, lang);
    return !!(at.place || at.nth || at.unclear) || /\uE000P\d+\uE001/.test(text);
  };
  const put = EN_LAID_SECTION.exec(s);
  let laid = !!put && !hasPlace(enRest(s, put.index).split(/\b(?:and|then)\b/i)[0]!, 'en');
  for (const [re, verb, kind] of SOV_WANT_SECTION)
    s = s.replace(
      re,
      (m: string, before: string | undefined, object: string, at: number, all: string) => {
        const counted = SOV_COUNTED.test(object);
        const isNew =
          SOV_ANOTHER.test(`${before ?? ''} ${words(object)}`) || (kind === 'lay' && counted);
        const clause = sovClause(all.slice(0, at)) + object;
        const plain =
          kind === 'want' &&
          !SOV_PLACE_WORD.test(object) &&
          !SOV_NEAR_WORD.test(object) &&
          SOV_OBJECT_START.test(all.slice(0, at));
        if (isNew || plain) return `${before ?? ''}${object}${verb}`;
        const asks = kind === 'lay' || (kind === 'write' && (counted || !SOV_WRITING.test(m)));
        const placed = hasPlace(clause, /[가-힣]/.test(verb) ? 'ko' : 'ja');
        if (asks && !placed && !SOV_NOT.test(all.slice(at + m.length))) laid = true;
        return m;
      },
    );
  // "追加してほしいのは …です", "追加：…": the thing to add stands after the verb
  for (const [re, lang, verb] of SOV_VERB_FIRST)
    s = s.replace(re, (m: string, before: string, object: string) =>
      VERB[lang].test(words(object)) || /な[くい]|以外|しか|아니|말고/.test(words(object))
        ? m
        : `${before}${object}${verb}`,
    );
  for (const [re, link] of SOV_LINK_BEFORE)
    s = s.replace(
      re,
      (m: string, first: string, target: string, button: string, at: number, all: string) =>
        fieldNames(first, pieces)[0] === 'ctaAction' &&
        fieldNames(button, pieces)[0] === 'cta' &&
        ADD_VERB.test(words(sentenceAt(all, at)))
          ? `${target}${link}`
          : m,
    );
  for (const [having, place, join] of SOV_HAVING)
    s = s.replace(having, (m: string, said: string, section: string, at: number, all: string) => {
      const t = pieces[Number(/(\d+)\uE001$/.exec(said)![1])]!.term;
      const described = t?.k === 'F' && ['cta', 'ctaLabel', 'ctaAction', 'image'].includes(t.field);
      if (!described || !ADD_VERB.test(words(sentenceAt(all, at)))) return m;
      // "一番上に、特長の下に": the place stays in front
      const cut = placeEnd(said, place);
      return `${said.slice(0, cut)}${section}${join(said.slice(cut))}`;
    });
  // "CTAの部品を製品ページへのボタン付きで追加": a comma keeps the description apart from the section, and in one piece
  for (const [having, place] of SOV_WITH)
    s = s.replace(having, (m: string, section: string, said: string, at: number, all: string) => {
      if (!ADD_VERB.test(words(sentenceAt(all, at)))) return m;
      const cut = placeEnd(said, place);
      return /^\s*\uE000F\d+\uE001$/.test(said.slice(cut))
        ? m
        : `${section}${said.slice(0, cut)}、${said.slice(cut)}`;
    });
  // "よくある質問を全部書き直して", "Rewrite everything in the FAQ": all of the section, and not of the page
  const isAll = (i: string) =>
    /^(?:全体|全部|すべて|全て|everything|전체|전부|모두)$/i.test(pieces[Number(i)]!.text);
  s = s.replace(SOV_ALL_OF, (m, section: string, before: string, i: string, after = '') =>
    isAll(i) ? `${section}${/[の의]/.test(before) ? '' : before}${after}` : m,
  );
  if (!ACTS.some(([, re]) => re.test(words(s))))
    s = s.replace(EN_ALL_OF, (m, i: string, section: string) => (isAll(i) ? section : m));
  return { s, addedBefore, laid };
}

/** pageTitles: the titles of the pages of this site, so that a page can be named by any title */
export function parseEditRequest(
  instruction: string,
  pageTitles: readonly string[] = [],
  sections: readonly SiteSection[] = [],
): EditRequest {
  const titles = pageTitles.map((x) => x.normalize('NFKC').trim());
  const pieces: Piece[] = [];
  const push = (k: string, p: Piece) => {
    pieces.push(p);
    return mark(k, pieces.length - 1);
  };
  const restore = (x: string): string =>
    x.replace(MARK, (_m, _k: string, i: string) => restore(pieces[Number(i)]!.text));
  // 1. かっこの中（新しい文言、または対象を指す今の文言）。かっこのない URL・メールアドレスも、利用者の示した値として
  //    かっこと同じに扱う（中の「.」「/」で文・節を分けない。P1-A-004 の 7 回目）
  const quote = (text: string) => push('R', { text, quoted: true, quote: pieces.length });
  const said = instruction
    .normalize('NFKC')
    // The characters that delimit the marks below mean nothing in a request, and must not be read as marks
    .replace(/[\uE000\uE001]/g, '')
    .replace(QUOTED, (_m, ...g: unknown[]) =>
      quote(String(g.slice(0, 8).find((x) => x !== undefined) ?? '')),
    )
    .replace(BARE_VALUE, (m) => quote(m))
    // Runs of spaces and blank lines have no meaning outside the quotes, and would make the patterns below slow
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[ \n]*/g, '\n');
  const marks: Marks = { pieces, push, restore, headings: nameHeadings(sections, titles) };
  const { headings } = marks;
  const quotes = pieces.map((p) => ({ ...p }));
  let { s, addedBefore, laid } = markWords(said, marks);
  // Next to a verb of adding the names of sections are read in another way than next to a change. When the verb was another one than
  // "add" ("Put a button in …", "…にボタンを入れて"), that is only known now: the text is read again as the same request with "add"
  if (!ADD_VERB.test(words(said)) && ADD_VERB.test(words(s))) {
    const again = (x: string): string =>
      x.replace(MARK, (_m, _k: string, i: string) => {
        const p = pieces[Number(i)]!;
        return p.quote === undefined ? again(p.text) : mark('R', p.quote);
      });
    const text = again(s);
    pieces.splice(0, pieces.length, ...quotes);
    const next = markWords(text, marks);
    s = next.s;
    addedBefore ||= next.addedBefore;
    laid ||= next.laid;
  }
  const unclearPut = unreadPut(s, pieces) ?? (laid ? 'section' : null);
  // 3d. 'a button with the text "…"', "文言が「…」のボタン": the word next to the quoted wording means the label of the new button, not
  //     the body text of a section
  for (const re of LABEL_NOUN)
    s = s.replace(re, (m: string, at: number, all: string) => {
      if (!ADD_VERB.test(words(sentenceAt(all, at)))) return m;
      return m.replace(/\uE000F(\d+)\uE001/g, (x: string, i: string) => {
        const p = pieces[Number(i)]!;
        return p.term?.k === 'F' && p.term.field === 'body' && LABEL_WORD.test(p.text) ? p.text : x;
      });
    });
  // 3e. "a button linking to the price list", "料金表へのボタン": the words of a destination are its name, not parts of the page to change
  s = plainTargets(s, pieces, restore);
  // 3f. "料金に項目を追加して", "Add an item to the pricing section": the same for the name of the section that receives something
  s = plainOwners(s, pieces, restore);
  // 4. かっこのない置き換え（項目の言葉の後・前の新しい文言）。中の項目の言葉は読まない
  // 最後の項目の言葉が、文言かリンク先かを決めないボタンの言葉（button・ボタン・버튼）か
  const genericCta = (head: string): boolean => {
    const ms = [...head.matchAll(MARK)].filter((m) => m[1] === 'F');
    const t = ms.length ? pieces[Number(ms.at(-1)![2])]!.term : undefined;
    return t?.k === 'F' && t.field === 'cta';
  };
  const lastField = (head: string): FieldKind | undefined => {
    const ms = [...head.matchAll(MARK)].filter((m) => m[1] === 'F');
    return ms.length ? fieldOf(pieces[Number(ms.at(-1)![2])]!.term) : undefined;
  };
  const replaceWith =
    (bad: RegExp, fieldHead: 'head' | 'tail') =>
    (m: string, head: string, body: string, tail?: string, lead = ''): string => {
      const value = body.replace(/^[\s:：=→-]+/, '').trim();
      let field = lastField(fieldHead === 'head' ? head : (tail ?? ''));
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
      if (STATE_VALUE.test(value)) return m;
      if (field && NUMERIC_FIELDS.includes(field) && NUMERIC_VALUE.test(value)) return m;
      // リンクの動詞で始まる置き換え（「Link the hero button to the product page」）：ボタン（文言かリンク先か決めない
      // 言葉）の置き換えの値は、リンク先（P1-A-004 の 8 回目の受け入れの表：行き先をボタンの文言の候補にして、リンク先
      // の決まりを落とし、文言を変える許可を残していた）
      if (field === 'ctaLabel' && genericCta(head) && LINK_VERB.test(restore(lead)))
        field = 'ctaAction';
      // "Change the button to link to …", "ボタンを押したら…に飛ぶようにして": where the button leads, not its wording
      if (field === 'ctaLabel' && genericCta(head) && LEADS_VALUE.test(restore(value))) return m;
      const destination = field === 'ctaAction' && !ACTION_VALUE.test(restore(value));
      return `${head}${push('R', { text: restore(value), field, ...(destination ? { destination } : {}) })}${typeof tail === 'string' ? tail : ''}`;
    };
  s = s
    .replace(EN_REPLACE_BEFORE, (m, head: string, body: string, tail: string) =>
      replaceWith(EN_NOT_REPLACEMENT, 'tail')(m, head, body, tail),
    )
    .replace(EN_REPLACE, (m, head: string, body: string, at: number, whole: string) => {
      // 置き換えの節の始まり（文・節の区切りの後）から項目の言葉までの文（リンクの動詞を読む）
      const before = whole.slice(0, at);
      const lead = before.slice(
        Math.max(
          0,
          ...[...before.matchAll(/[.;!?\n,]|\band\b|\bthen\b/gi)].map(
            (x) => x.index! + x[0].length,
          ),
        ),
      );
      // 「to New Light and nothing else」：否定の全体の言葉（nothing else・no other …）の前で文言を切る（切った後ろは
      // 「ほかは変えない」の節。限定が増えるだけで、変えてよい範囲は広がらない）。否定でない全体の言葉（and everything
      // else）では切らない（切ると「全体を変える」になり、区切りの推し量りで範囲が広がる）
      // 追加の動詞の節の「<項目> to <部品>」（「Add an image to the homepage hero」）は、置き場所（足す先）で、新しい文言
      // ではない（P1-A-004 の 9 回目の表：名指ししたページを文言として読み捨て、対象の特定の推論の結果の別のページの部品に
      // 結び付けていた）。置き換えにせず、ページ・部品の名指しとして読む
      const adding =
        ADD_VERB_LEAD.test(restore(lead)) || (EN_LISTED.test(restore(lead)) && addsLast(before));
      if (adding && /\b(?:to|into|onto)\s*$/i.test(head)) return m;
      // 'Add a button with the label "…"': the quotes mark the wording, not the words around them
      if (
        adding &&
        [...body.matchAll(new RegExp(R, 'g'))].some(
          (x) => x.index! > 0 && pieces[Number(/\d+/.exec(x[0])![0])]!.quoted,
        )
      )
        return m;
      // "Add a button with a link to …": where it leads
      if (adding && /^(?:(?:an?|the|its)\s+)?(?:link|destination)\b/i.test(restore(body))) return m;
      const cut = new RegExp(`^(.*?)(\\s+(?:and|&)\\s+\uE000B(\\d+)\uE001.*)$`).exec(body);
      if (cut && EN_NEG.test(restore(pieces[Number(cut[3])]!.text))) {
        const kept = cut[1]!;
        return (
          replaceWith(EN_NOT_REPLACEMENT, 'head')(head + kept, head, kept, undefined, lead) +
          cut[2]!
        );
      }
      return replaceWith(EN_NOT_REPLACEMENT, 'head')(m, head, body, undefined, lead);
    });
  // "見出しを「A」から「B」に": the heading "A" gets the wording "B"
  s = s.replace(
    new RegExp(
      `(${F}\\s*(?:を|[을를])\\s*)(\uE000[ST]\\d+\uE001)\\s*(?:から|에서)\\s*(?=${R})`,
      'g',
    ),
    '$2の$1',
  );
  for (const re of [SOV_REPLACE.ja, SOV_REPLACE.ko])
    s = s.replace(re, (m, head: string, body: string, tail: string) => {
      const value = body.trim();
      if (
        SOV_IN_SECTION.test(value) ||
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
  const additions: Addition[] = [];
  const excepted: string[] = [];
  for (const text of s.split(/[。．！？!?;；\n]+|\.(?=\s|$)/)) {
    if (!text.trim()) continue;
    const lang = langOf(text);
    const sentence = pageNames(text, lang, restore);
    const read = resolveUnits(
      lang === 'en'
        ? englishUnits(sentence, cueSource)
        : sovUnits(sentence, lang, cueSource, restore),
      lang,
    ).map((u) => ({ ...u, lang }));
    excepted.push(
      ...unreadExceptions(read, sentence, lang, (x) =>
        pageRefsIn(
          x.replace(MARK, (m) => ' '.repeat(m.length)),
          titles,
        )
          .reduceRight((left, r) => `${left.slice(0, r.at)}\uE000${left.slice(r.end)}`, x)
          .replace(DEVICE_JOIN, '\uE000'),
      ),
    );
    const listed = lang === 'en' ? joinListedParts(read, pieces, restore) : read;
    units.push(...joinPlaces(joinAddClause(listed, marks), lang));
    additions.push(...addedObjects(sentence, lang, pieces));
  }
  dropSteps(units);
  joinButtonClauses(units, pieces, restore);
  excepted.push(...doubtNextToAll(units, pieces).map((u) => u.text));

  // 8. 項目ごとにまとめる。変える節が 2 つ以上で、端末・操作・位置・同じ項目の繰り返しがあるときは、節ごとにもまとめる
  //    （P1-A-004 の 7 回目：対象・項目・端末・操作を節ごとに結び付け、節をまたいだ掛け合わせで許可を広げない）
  const ctx: Ctx = {
    pieces,
    restore,
    s,
    titles,
    headings,
    addedBefore,
    adds: ADD_VERB.test(words(s)),
  };
  ctx.lone =
    !ctx.adds &&
    units.some(
      (u) =>
        u.pol === 'change' &&
        WHOLE.test(words(u.text)) &&
        !new RegExp(`\uE000[SFB]|${SOV_SECTION_NOUN}|${EN_SECTION_NOUN}`, 'i').test(u.text) &&
        !namedTargets(u, ctx, () => false).length,
    );
  /** The reading of one unit alone */
  const alone = new Map<Unit, Omit<EditRequest, 'clauses'>>();
  const readAlone = (u: Unit) => {
    const known = alone.get(u) ?? aggregate([u], ctx);
    alone.set(u, known);
    return known;
  };
  // 節の対象（名指ししたページと部品の種類）。同じ述語を引き継ぐ節でも、別の対象を名指しすれば別の節にする（「Change the
  // homepage hero heading to … and the product page hero subheading to …」。P1-A-004 の 8 回目：ページ・部品と項目・値の
  // 結び付けを節ごとに保ち、名指ししたページを、対象の特定の推論の結果で置き換えない）
  const targetOf = (u: Unit): string => {
    const a = readAlone(u);
    const pages = a.pageRefs
      .filter((r) => r.role === 'locator')
      .map((r) => r.kind ?? r.text.toLowerCase())
      .sort();
    return pages.length || a.sections.length
      ? `${pages.join(',')}|${[...a.sections].sort().join(',')}`
      : '';
  };
  const groups = new Map<string, Unit[]>();
  const latest = new Map<string, { key: string; target: string }>();
  const verbOf = (u: Unit) => (u.own ? u.text : (u.predText ?? u.text));
  for (const u of units) {
    if (u.pol !== 'change') continue;
    const base = verbOf(u);
    const target = targetOf(u);
    let cur = latest.get(base);
    if (!cur) cur = { key: base, target };
    else if (target && cur.target && target !== cur.target)
      cur = { key: `${base}\u0000${groups.size}`, target };
    else if (target && !cur.target) cur = { ...cur, target };
    latest.set(base, cur);
    groups.set(cur.key, [...(groups.get(cur.key) ?? []), u]);
  }
  let clauses: EditRequest[] = [];
  // 変える項目も操作もない節（「제품 페이지로 연결되는」のような修飾の節・部品の名指しだけの節）は、節として数えず、
  // 後ろ（なければ前）の、変える項目か操作のある節に付ける
  const together = new Map<Unit[], Omit<EditRequest, 'clauses'>>();
  const readGroup = (g: Unit[]) => {
    const known = together.get(g) ?? aggregate(g, ctx);
    together.set(g, known);
    return known;
  };
  const active = (g: Unit[]) => {
    const a = readGroup(g);
    return a.modify.length > 0 || a.structure.length > 0 || a.broad;
  };
  const sectionsOf = (g: Unit[]): string[] =>
    g
      .map(readAlone)
      .flatMap((a) => [
        ...a.sections,
        ...[...a.ownerNames, ...a.targetNames].filter((o) => o.sure).map((o) => nameKey(o.name)),
      ]);
  /**
   * "Improve the hero and hide the FAQ": a clause with a verb of its own and another section than the clause that it would join stays a
   * clause. "特長の部品、よくある質問の部品を隠して" is a list, and in "よくある質問で紹介している製品の説明を…" the section owns the part
   */
  const standsAlone = (p: Unit[], g: Unit[], after: boolean): boolean => {
    if (p.some((u) => !hasVerb(verbOf(u), u.lang) || g.some((x) => verbOf(x) === verbOf(u))))
      return false;
    // 'Rename "About us" to "Our story"': the wording that is there tells the place
    if (p.some((u) => readAlone(u).references.length)) return true;
    const [ours, theirs] = [sectionsOf(p), sectionsOf(g)];
    if (theirs.length) return ours.some((x) => !theirs.includes(x));
    // "메인 비주얼에 제품 페이지로 연결되는 버튼을 추가해 주세요": the verb is about the button, and the section is where it goes
    if (p.every((u) => describes(u) && new RegExp(`^\\s*${F}`).test(u.follow!))) return false;
    // "Improve the FAQ and add an item" adds no FAQ. In "Shorten the FAQ heading, hide it and improve the hero", the FAQ is hidden
    const { modify, structure } = aggregate(g, ctx);
    return ours.length > 0 && (structure.includes('add') || (after && !modify.length));
  };
  const merged: Unit[][] = [];
  let pending: Unit[][] = [];
  const settle = (g: Unit[], after = false) => {
    const own = pending.filter((p) => standsAlone(p, g, after));
    // "Since we changed the hero, hide the FAQ": it isn't an order, so nobody knows what is to happen to the hero
    for (const u of own.flat()) if (!isOrder(u)) u.pol = null;
    const clause = [...pending.filter((p) => !own.includes(p)).flat(), ...g];
    merged.push(...(after ? [clause, ...own] : [...own, clause]));
    pending = [];
  };
  for (const g of groups.values()) {
    if (active(g)) settle(g);
    else pending.push(g);
  }
  if (pending.length && merged.length) settle(merged.pop()!, true);
  const whole = aggregate(units, ctx);
  if (merged.length >= 2) {
    const subs = merged.map((g) => aggregate(g, ctx));
    const seen = new Map<FieldKind, number>();
    for (const c of subs) for (const f of new Set(c.modify)) seen.set(f, (seen.get(f) ?? 0) + 1);
    const repeated = [...seen.values()].some((n) => n > 1);
    const dims = subs.some(
      (c) =>
        c.devices.length || c.structure.length || c.positions.length || c.destination || c.ordinal,
    );
    // 節ごとに別の対象（ページ・部品）を名指ししていれば、節に分ける（項目・値を、名指しした対象に結び付ける。8 回目）
    const named = merged.map((g) => g.map(targetOf).find(Boolean) ?? '').filter(Boolean);
    const targets = new Set(named).size >= 2;
    const quotes = subs.some((c) => c.references.length && !c.modify.length);
    if (repeated || dims || targets || quotes) clauses = subs.map((c) => ({ ...c, clauses: [] }));
  }
  /**
   * A clause that names a section and isn't understood ("Get rid of the FAQ", "よくある質問をやめて", "특징을 정리하고"). Dropped, the person would
   * never learn of it, and read as a change it would open the texts of the section
   */
  const unreadClause = (): UnreadClause | null => {
    const named = (u: Unit, a: Omit<EditRequest, 'clauses'>): UnreadClause | null => {
      const said = restore(u.text).trim();
      const type = [...a.sections, ...a.unresolvedSections, ...a.keepSections][0] ?? null;
      const name =
        [...a.ownerNames, ...a.targetNames].find((o) => o.sure)?.name ??
        headings.find((x) => hasName(nameKey(said), nameKey(x.heading)))?.heading ??
        null;
      // "Get rid of the button", 見出しは無視して. "The button is sacred" and "Nobody reads the heading" are no orders
      const fields = fieldNames(u.text, pieces).map((f) => (f === 'cta' ? 'ctaLabel' : f));
      const only = TEXT_FIELDS.find((f) => fields.length && fields.every((x) => x === f));
      const field = (u.pol !== 'keep' && !(u.lang === 'en' && EN_TELLS.test(said)) && only) || null;
      return type || name || field ? { said, type, name, field } : null;
    };
    for (const u of units) {
      const unsaid = u.pol === 'keep' ? !u.predText && !keepsSection(withSections(u.text)) : !u.pol;
      if (!unsaid || u.except || u.excepted || u.only || !says(u)) continue;
      const found = named(u, aggregate([u], ctx));
      if (found) return found;
    }
    for (const g of groups.values()) {
      const a = readGroup(g);
      // "Don't change anything except the FAQ" lets the FAQ change
      if (!g.some((u) => u.pol && !u.except && !u.excepted)) continue;
      if (a.structure.length || a.literals.length) continue;
      if (a.modify.length) {
        // "見出しは飛ばして、本文を短くして", "제목은 건너뛰고 …": next to another clause a verb that isn't known can mean that the text stays. Alone,
        // it can only be about the text itself (見出しをひねって). A button is more than its text (ボタンをやめて, "버튼을 빼 주세요"). In
        // English the verb of a change is known
        const [first] = g;
        const button = fieldNames(first!.text, pieces).join() === 'cta';
        const u = g.length === 1 && first!.lang !== 'en' && !first!.only ? first! : null;
        const said = (u?.text ?? '').replace(MARK, '項目');
        const topic = button
          ? said.replace(/項目\s*を/, '項目は').replace(/項目\s*[을를]/, '項目은')
          : said;
        const done = u && (button || groups.size > 1) && shortOrder({ ...u, text: topic });
        const found = done && !reworks(done) && named(u, readAlone(u));
        if (found) return found;
        continue;
      }
      const said = g.map((u) => `${u.text} ${u.predText ?? ''}`).join(' ');
      if (g.every(describes) || STATES.test(said) || reworksSection(withSections(said))) continue;
      // A unit with the verb of another one is a place or a part of a list ("In the testimonials section, …")
      const found = g
        .filter((u) => !u.predText)
        .map((u) => named(u, readAlone(u)))
        .find(Boolean);
      if (found) return found;
    }
    return null;
  };
  const withSections = (text: string) =>
    text.replace(MARK, (m, k: string, i: string) =>
      k === 'S' ? m : restore(pieces[Number(i)]!.text),
    );
  // "Do not delete anything", "部品の数は変えないで": a ban that no check comes out of
  const unguarded: EditRequest['unguarded'] = [];
  for (const u of units) {
    const plain = words(u.text);
    // The Korean word for a URL is also the one for a street address, and only the URLs are protected
    const address = /(?<!(?:페이지|웹|링크|버튼)\s?)주소/.exec(restore(u.text))?.[0];
    if (u.pol === 'keep' && address) unguarded.push({ said: address, layout: false });
    // "No other changes" says it of what the request doesn't name. "Don't use jargon" is about the wording, not about a part of the site
    if (u.pol !== 'keep' || u.except || u.excepted || u.rest || ANY_OTHER.test(restore(u.text)))
      continue;
    if (
      ![ANY_PART, SECTION_NOUN, PAGE_NOUN].some((re) => re.test(u.text)) &&
      !keepsSection(withSections(u.text))
    )
      continue;
    const a = readAlone(u);
    const guards = [a.keep, a.keepSections, a.keepDevices, a.prohibit, a.keepUnknown, a.pageRefs];
    if (guards.some((x) => x.length) || a.unreadName || OF_QUALITY.test(plain)) continue;
    const ops = STRUCTURE.filter(([, re]) => re.test(plain)).map(([k]) => k);
    // "Don't change anything (except the FAQ)" limits the whole contract
    if (a.protectRest && !ops.length) continue;
    unguarded.push({
      said: restore(u.text).trim(),
      layout: ops.length > 0 && ops.every((k) => k !== 'add' && k !== 'remove'),
    });
  }
  // "Add a FAQ section. Place it at the top.", "フォームの一番上に入力欄を追加して": a place in a clause that isn't read would be lost
  const lostPlace = units.find((u) => {
    if (u.pol === 'change' || u.where || !whole.structure.includes('add')) return false;
    // "Keep the hero at the top" is about the hero
    if (u.pol === 'keep' && new RegExp(S_MARK).test(u.text)) return false;
    const at = placeOf(words(u.text), u.lang ?? 'ja');
    return !!(at.place || at.nth);
  });
  const placed = whole.destination || whole.ordinal || whole.newPlace || whole.positions.length;
  const unreadAdd =
    !whole.structure.includes('add') &&
    whole.unresolved.length + whole.unresolvedSections.length > 0 &&
    units.some((u) => u.pol !== 'keep' && ADD_VERB.test(words(u.text)));
  return {
    ...whole,
    additions,
    unclearPlace:
      whole.unclearPlace ?? (lostPlace && !placed ? restore(lostPlace.text).trim() : null),
    unreadClause: unreadClause(),
    partActedOn: restore(units.map(partActedOn).find(Boolean) ?? '').trim() || null,
    unreadExceptions: excepted.map((x) => restore(x).trim()),
    exceptsSection: units.some(
      (u) => (u.except || u.excepted) && u.pol === 'keep' && new RegExp(S_MARK).test(u.text),
    ),
    unguarded,
    unreadAdd,
    unclearPut,
    addedBefore,
    unclearOwner: ownerAfterNew(units, readAlone, restore),
    clauses,
  };
}

export interface UnreadClause {
  /** The words of the clause, as they are in the request */
  said: string;
  /** The section that it names: by its type, or by its heading */
  type: SectionKind | null;
  name: string | null;
  /** The text that it names ("Get rid of the button") */
  field: (typeof TEXT_FIELDS)[number] | null;
}

interface Ctx {
  pieces: Piece[];
  restore: (x: string) => string;
  s: string;
  /** The titles of the pages of this site */
  titles: readonly string[];
  /** The headings of its sections */
  headings: readonly SiteSection[];
  /** "the section I just added": the words around it are no name */
  addedBefore: boolean;
  /** Something is added */
  adds: boolean;
  /** What is moved, hidden or removed is not in that clause ("Don't delete the partners, hide them") */
  lone?: boolean;
}

/** 依頼の単位（または 1 つの節）の節をまとめる */
function aggregate(units: Unit[], ctx: Ctx): Omit<EditRequest, 'clauses'> {
  const { pieces, restore, s, titles } = ctx;
  const modify = new Set<FieldKind>();
  const keep = new Set<FieldKind>();
  const keepWords = new Set<string>();
  const ofScene = new Set<FieldKind>();
  const unresolved = new Set<FieldKind>();
  const exclusive = new Set<FieldKind>();
  const exclusiveSections = new Set<SectionKind>();
  const sections = new Set<SectionKind>();
  const keepSections = new Set<SectionKind>();
  const changeSections = new Set<SectionKind>();
  const createdSections = new Set<SectionKind>();
  const ownerSections = new Set<SectionKind>();
  /** Sections, by their type, that own something in a clause of a change ("特長の背景色を"), and that something goes into ("特長にメニューを") */
  const havingSections = new Set<SectionKind | null>();
  const placeSections = new Set<SectionKind | null>();
  /** "サイトの色": the whole site is meant, whatever else the clause names */
  let siteWide = false;
  /** Sections that are not the thing to add in some clause (an add-only request must not create them) */
  const notCreated = new Set<SectionKind>();
  let plainSection: SectionRole | null = null;
  const ownerNames: OwnerName[] = [];
  const targetNames: OwnerName[] = [];
  let unreadName: string | null = null;
  let nameAlone: string | null = null;
  let intoItem = false;
  const unresolvedSections = new Set<SectionKind>();
  const linkSections = new Set<SectionKind>();
  const linkNames = new Set<string>();
  const references: string[] = [];
  const literals: Literal[] = [];
  const structure = new Set<Structure>();
  let broad = false;
  let protectRest = false;
  let broadOther = false;
  let wholePage = false;
  const changeText: string[] = [];
  const devices = new Set<Device>();
  const keepDevices = new Set<Device>();
  const fieldOps: Partial<Record<FieldKind | 'cta', Set<Structure>>> = {};
  const positions: PositionRef[] = [];
  let destination: Destination | null = null;
  let ordinal: number | null = null;
  let newPlace: number | 'last' | null = null;
  let unclearPlace: string | null = null;
  const numbers: number[] = [];
  let factor: number | null = null;
  const trends = new Set<Trend>();
  let quantity: Quantity = { min: 1, max: 1, explicit: false };
  const prohibit: Prohibition[] = [];
  const keepUnknown: string[] = [];
  const described: EditRequest['described'] = [];
  const pageRefs: PageRef[] = [];
  let urlAmbiguous = false;
  for (const u of units) {
    // 端末：新しい文言・対象を指す今の文言の中は読まない（項目の言葉は元に戻して読む）。リンク先の名指し（destination）
    // は文言ではないので戻す（ページの名指しとして読む）
    const blank = (k: string, i: string) =>
      (k === 'R' && !pieces[Number(i)]!.destination) || k === 'T';
    const plain = u.text.replace(MARK, (_m, k: string, i: string) =>
      blank(k, i) ? ' ' : restore(pieces[Number(i)]!.text),
    );
    // For page names, quoted wording is not a gap: '버튼을 추가하고 "Docs" 페이지로' names no page called "추가하고"
    const forPages = (text: string) =>
      text.replace(MARK, (_m, k: string, i: string) =>
        blank(k, i) ? '\uE002' : restore(pieces[Number(i)]!.text),
      );
    const pageText = forPages(u.text);
    for (const d of devicesIn(plain)) (u.pol === 'keep' ? keepDevices : devices).add(d);
    const all = [...u.text.matchAll(MARK)];
    const predPlain = u.predText
      ? u.predText.replace(MARK, (_m, k: string, i: string) =>
          k === 'R' || k === 'T' ? ' ' : restore(pieces[Number(i)]!.text),
        )
      : '';
    // The sections named in this clause: the thing to add, its owner, or only mentioned (P1-C-001)
    const adding = u.pol !== 'keep' && ADD_VERB.test(`${plain} ${predPlain}`);
    const named = clauseSections(u, pieces, restore);
    // An item of the menu that leads to the section, not a new section
    const menuItems = adding ? inMenu(`${u.lead ?? ''}${u.text}${u.follow ?? ''}`, pieces) : [];
    for (const i of menuItems) named.byMark.set(i, role('mentioned'));
    const mentioned = new Set(
      adding ? [...named.byMark].filter(([, r]) => r.role === 'mentioned').map(([i]) => i) : [],
    );
    // The section that a new button links to
    const linked = linkedMarks(u, pieces, restore);
    for (const i of linked) {
      const t = pieces[i]!.term;
      if (t?.k !== 'S') continue;
      mentioned.add(i);
      named.byMark.delete(i);
      linkSections.add(t.type);
    }
    for (const m of all)
      if (m[1] === 'R') for (const f of pieces[Number(m[2])]!.absorbed ?? []) unresolved.add(f);
    const reorder = new Set<FieldKind>();
    const terms = termsIn(
      u.text,
      pieces,
      u.compareFrom,
      reorder,
      mentioned,
      u.pol === 'change' ? { lead: leadOf(units, u), ofScene } : undefined,
    );
    // リンクの言葉（項目の言葉として読んだ文頭のリンクの動詞「Link the hero button to …」も含める。8 回目）
    const pressed =
      SOV_PRESSED.test(`${plain} ${predPlain}`) &&
      fieldNames(`${u.text} ${u.predText ?? ''}`, pieces).includes('cta');
    const action =
      pressed || ACTION_CUE.test(u.text.replace(MARK, ' ')) || LINK_VERB.test(restore(u.text));
    // 追加・削除・移動・非表示・表示の言葉（述語を引き継いだ節は、述語の節の言葉も読む）。移動の節の「表示」は移動の言い方
    let kinds = STRUCTURE.filter(([, re]) => re.test(`${plain} ${predPlain}`)).map(([k]) => k);
    // 「項目の順番を入れ替えて」「입력란 순서만 바꿔」：持ち主の中の並べ替え
    if (reorder.size && !kinds.includes('move')) kinds.push('move');
    // "一番上に追加", "add … at the top": the place of what is added, not a move of what exists (P1-C-006)
    if (
      u.pol === 'change' &&
      kinds.includes('add') &&
      !reorder.size &&
      !MOVE_VERB.test(`${plain} ${predPlain}`)
    )
      kinds = kinds.filter((k) => k !== 'move');
    // "ボタンを押すと製品ページに移動するように": the visitor moves, not the button
    if (pressed) kinds = kinds.filter((k) => k !== 'move' && k !== 'show');
    if (kinds.includes('move')) kinds = kinds.filter((k) => k !== 'show');
    // "2番目に置いて", "Put the features section below the hero", "Show it second": a section and its place, and no other change, is a move,
    // whatever the verb is
    if (
      u.pol === 'change' &&
      kinds.every((k) => k === 'show') &&
      terms.every((t) => t.k === 'S') &&
      goesToPlace(u, plain, terms.length > 0)
    )
      kinds = ['move'];
    // Words that go into a text are read like "add". Next to a verb that changes the text, or when they leave it, they only say how the
    // text changes
    const part = u.pol === 'change' ? partOfText(u, pieces) : null;
    const reworded = part === 'out' || (part === 'in' && rewords(u));
    if (part && !kinds.includes('add')) kinds = reworded ? [] : ['add'];
    // "without creating a new section", "新しいページは作らないで": what must not be made must not be added
    if (u.pol === 'keep' && !kinds.length && MAKES_NEW[u.lang ?? 'en'].test(u.text))
      kinds = ['add'];
    // 足す先のボタン（「ボタンに文言を追加」「Add a link to the hero button」）：同じ節に足すもの（ボタンの文言・
    // リンク先など）の言葉があれば、ボタンそのものは足すものではない（ボタンを足す依頼にしない。P1-A-004 の 7 回目の行列）
    // 足すものの言葉は、この節か、述語を引き継いだ節（「버튼에 / 링크를 추가해서」）にある
    const objectTerm = (t: Term | undefined) =>
      t?.k === 'F' && t.field !== 'cta' && t.field !== 'url';
    const ctaIsTarget =
      kinds.includes('add') &&
      (terms.some(objectTerm) ||
        [...(u.predText ?? '').matchAll(MARK)].some(
          (m) => m[1] === 'F' && objectTerm(pieces[Number(m[2])]!.term),
        )) &&
      [...u.text.matchAll(MARK)].some((m) => {
        const t = pieces[Number(m[2])]!.term;
        if (m[1] !== 'F' || t?.k !== 'F' || t.field !== 'cta') return false;
        const after = u.text.slice(m.index! + m[0].length);
        const before = u.text.slice(0, m.index!);
        return (
          /^\s*(?:に|へ|에|에게)/.test(after) ||
          /\b(?:to|on|onto|in|into|inside)\s+(?:the\s+|this\s+|our\s+|its\s+)?(?:\S+\s+){0,2}$/i.test(
            before,
          )
        );
      });
    const add = (set: Set<FieldKind>, t: Term, pol: Pol) => {
      if (t.k !== 'F') return;
      if (t.field === 'url') {
        // URL だけの言い方：変えない指示ではページの URL とボタンのリンク先の両方を守る。変える指示は決まらない
        if (pol === 'keep') set.add('slug').add('ctaAction');
        else if (pol === 'change') urlAmbiguous = true;
        else set.add('slug').add('ctaAction');
        return;
      }
      if (t.field !== 'cta') set.add(t.field);
      else if (pol === 'keep') set.add('ctaLabel').add('ctaAction');
      else set.add(action ? 'ctaAction' : 'ctaLabel');
    };
    // ページの名指しと、その役割
    const refsBefore = pageRefs.length;
    const next = forPages(u.follow ?? '');
    const masked = u.text.replace(MARK, (_m, k: string, i: string) =>
      '\uE002'.repeat(blank(k, i) ? 1 : restore(pieces[Number(i)]!.text).length),
    );
    const aboutLink = terms.some((t) => t.k === 'F' && t.field === 'ctaAction');
    const refs = pageRefsIn(
      pageText,
      titles,
      u.lang === 'ja' && u.pol === 'change' ? { masked, link: aboutLink } : undefined,
    );
    /** The text ends with the name of a page (`ahead`: it begins before this clause) */
    const isPage = (said: string, ahead: boolean) => {
      const text = forPages(said).trimEnd();
      const found = ahead ? pageRefsIn(text, titles) : refs;
      return found.some((r) => r.at < text.length && text.length <= r.end);
    };
    // The existing sections and items that receive something. A quoted name of an owner is no wording of the new part
    const owners =
      u.pol === 'change' && (adding || addsAhead(u))
        ? namedOwners(u, pieces, restore, named, linked, isPage)
        : NO_OWNERS;
    ownerNames.push(...owners.names);
    if (!adding) {
      const { names, unread } = namesIn(u, ctx, isPage);
      targetNames.push(...names);
      unreadName ??= unread;
      // "お客様の声を活かして、見出しを変えて": the part is in another clause than the name. "…の / 見出しを" and "…は / 見出しを" lead to it
      const parts =
        NAME_PLACE.test(u.text) ||
        terms.some((t) => t.k === 'F') ||
        /(?:[の의は、,:：]|[은는])\s*$/.test(u.text);
      if (names.some((o) => o.sure) && !parts && !kinds.length) nameAlone ??= names[0]!.name;
    }
    // 'No changes to "Testimonials"', 'in the "About us" section, …': the quoted name of a section is not passed over
    for (const m of all) {
      const { text, quoted } = pieces[Number(m[2])]!;
      if (m[1] !== 'R' || !quoted || owners.marks.has(Number(m[2]))) continue;
      if (!ctx.headings.some((x) => nameKey(x.heading) === nameKey(text))) continue;
      const added = ADD_VERB.test(words(`${u.text} ${u.predText ?? ''}`)) || addsAhead(u);
      const wording =
        new RegExp(F).test(u.text) ||
        QUOTED_WORDING[0]!.test(u.text.slice(m.index + m[0].length)) ||
        QUOTED_WORDING[1]!.test(u.text.slice(0, m.index));
      if (u.pol === 'keep' || (!added && !wording)) unreadName ??= text;
    }
    if (owners.item) intoItem = true;
    for (const m of all)
      if (m[1] === 'T' && !owners.marks.has(Number(m[2])))
        references.push(pieces[Number(m[2])]!.text);
    for (const name of namedLinks(
      u,
      pieces,
      restore,
      titles,
      { text: pageText, masked, next },
      refs,
      adding,
      linkSections,
    ))
      linkNames.add(name);
    for (const r of refs) {
      const before = plain.slice(0, r.at);
      const after = plain.slice(r.end);
      const created =
        (kinds.includes('add') &&
          (/\b(?:add|create|make|build|insert)\w*\s+(?:(?:a|an|one|another|new|two|three|\d+|only|just)\s+)*$/i.test(
            before,
          ) ||
            /新しい\s*$|새\s*(?:로운\s*)?$/.test(before))) ||
        // Verbs that create say it alone ("製品ページを作って", "Create a contact page"): the page doesn't have to exist
        /\b(?:create|build)\s+(?:(?:a|an|one|another|new|two|three|\d+|only|just)\s+)*$|\bmake\s+(?:(?:one|two|three|\d+|only|just)\s+)*(?:a|an|another|new)\s+(?:new\s+)?$/i.test(
          before,
        ) ||
        // Each optional word takes the space behind it. With "\s*" on both sides, a long gap would take minutes
        /^\s*(?:(?:を|를|을|も|도)\s*)?(?:(?:だけ|のみ|만)\s*)?(?:(?:を|를|을)\s*)?(?:(?:\d+\s*つ|ひとつ|一つ|하나)\s*)?(?:(?:新しく|新規に?|새로)\s*)?(?:追加|作成|作[っりる]|つく[っりる]|用意|新設|増やして|足して|추가|만들|생성)/.test(
          after,
        );
      // "a button that takes visitors to the product page", "製品ページを開くボタン": the words of the link are in the clause of the button
      const leads =
        adding &&
        fieldNames(`${u.text} ${u.predText ?? ''}`, pieces).includes('cta') &&
        (linksTo(u.lang ?? 'en', before, after + next) ||
          (u.lang === 'ja' && SOV_BUTTON_TO.test(after + next)));
      const destination =
        leads ||
        ((terms.some((t) => t.k === 'F' && t.field === 'ctaAction') ||
          action ||
          // 「製品ページへのボタン」：リンクの言葉がなくても、ボタンの行き先（F26）
          (terms.some((t) => t.k === 'F' && t.field === 'cta') && /^\s*へ\s*の/.test(after))) &&
          (/\b(?:to|towards?|into)\s+(?:the\s+|our\s+)?$/i.test(before) ||
            /^\s*(?:へ|に|の?\s*リンク)/.test(after) ||
            (pressed && SOV_OPENS.test(after)) ||
            (adding && SOV_LINK_TOPIC.test(before)) ||
            /^\s*(?:으로|로|(?:의\s*)?링크)/.test(after)));
      const role =
        u.pol === 'keep' ? 'keep' : created ? 'created' : destination ? 'destination' : 'locator';
      if (role === 'destination' && OPEN_TARGET[u.lang === 'en' ? 'en' : 'sov'].test(r.text))
        continue;
      pageRefs.push({ text: r.text, kind: r.kind, role });
    }
    if (u.rest && u.pol === 'change') broad = broadOther = true;
    if (u.pol === 'change' && WHOLE_PAGE.test(u.text)) wholePage = true;
    // "部品を並べ替えて", "Rearrange the sections": the order of all of them, like "Change the order of the sections"
    if (u.pol === 'change' && !terms.length && REORDERS.test(plain)) modify.add('layout');
    if (u.rest && u.pol === 'keep') protectRest = true;
    if (u.pol === 'keep')
      for (const m of all) if (m[1] === 'F') keepWords.add(restore(pieces[Number(m[2])]!.text));
    if (u.pol === 'keep' && kinds.length) {
      // 明示した禁止（P1-A-004 の 7 回目）：「見出しを足さない」は新しい見出しを作らせない（今ある見出しは守る対象に
      // しない）。消さない・動かさない・隠さないは、今ある値も守る
      const preserve = kinds.some((k) => k !== 'add');
      let named = false;
      for (const t of terms) {
        if (t.k === 'F') {
          named = true;
          const fs = new Set<FieldKind>();
          add(fs, t, 'keep');
          for (const f of fs) {
            prohibit.push({ target: { k: 'field', field: f }, ops: kinds });
            if (preserve) keep.add(f);
          }
        } else if (t.k === 'S') {
          named = true;
          prohibit.push({ target: { k: 'type', type: t.type }, ops: kinds });
          if (preserve) keepSections.add(t.type);
        } else if (t.k === 'B') {
          named = true;
          protectRest = true;
        }
      }
      const bare = plain.replace(/\s+/g, ' ');
      if (!named) {
        if (SECTION_NOUN.test(bare)) prohibit.push({ target: { k: 'sections' }, ops: kinds });
        else if (PAGE_NOUN.test(bare) && !pageRefsIn(plain).length)
          prohibit.push({ target: { k: 'pages' }, ops: kinds });
        // "Do not delete anything" names no part. It is a ban without a check (`unguarded`)
        else if (!ANY_PART.test(u.text)) keepUnknown.push(bare.trim());
      }
      continue;
    }
    if (u.pol === 'keep' && !terms.length) {
      const what = protectedNoun(plain, u.lang ?? 'en');
      if (what && !pageRefsIn(plain).length) keepUnknown.push(what);
    }
    for (const t of terms) {
      // 足す先のボタンは、変える項目にしない（足すものの項目だけ）
      if (ctaIsTarget && t.k === 'F' && t.field === 'cta') continue;
      if (u.pol === 'change') {
        add(modify, t, 'change');
        if (u.only) add(exclusive, t, 'change');
        if (t.k === 'S' && !t.name) {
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
        if (t.k === 'S' && !t.name) {
          sections.add(t.type);
          unresolvedSections.add(t.type);
        }
      }
    }
    for (const m of all) {
      const t = pieces[Number(m[2])]!.term;
      if (m[1] !== 'S' || t?.k !== 'S' || t.name) continue;
      const r = named.byMark.get(Number(m[2]));
      if (adding ? r?.role === 'owner' : isTarget(u, m.index, m.index + m[0].length))
        havingSections.add(t.type);
    }
    if (u.pol === 'change') {
      const said = `${u.lead ?? ''}${u.text}`;
      if (OF_THIS_SECTION.test(said)) havingSections.add(null);
      if (adding && (INTO_THIS_SECTION.test(said) || intoField(`${said}${u.follow ?? ''}`, pieces)))
        placeSections.add(null);
      // "特長の下の余白を", "the space between the hero and the features": one place of the site, not all of them
      if (!adding && terms.some((t) => t.k === 'F' && t.field === 'theme'))
        for (const m of said.matchAll(BESIDE_OR_BETWEEN)) {
          const t = pieces[Number(/\d+/.exec(m[0])![0])]!.term;
          havingSections.add(t?.k === 'S' && !t.name ? t.type : null);
        }
    }
    if (u.pol === 'change') {
      const text = u.text.replace(MARK, (_m, k: string, i: string) =>
        k === 'R' && !pieces[Number(i)]!.destination ? ' ' : restore(pieces[Number(i)]!.text),
      );
      changeText.push(text);
      for (const kind of kinds) structure.add(kind);
      const receives = kinds.includes('add') || addsAhead(u);
      for (const [i, r] of named.byMark) {
        const t = pieces[i]!.term;
        if (t?.k !== 'S') continue;
        if (r.role !== 'created') notCreated.add(t.type);
        if (r.role === 'owner' && receives) ownerSections.add(t.type);
        if (r.role === 'created' && kinds.includes('add')) createdSections.add(t.type);
        if (r.place && receives) placeSections.add(t.type);
      }
      if (OF_THE_SITE.test(u.text)) siteWide = true;
      if (receives && named.plain && plainSection !== 'owner')
        plainSection = named.plain.role as SectionRole;
      for (const t of terms)
        if (t.k === 'F' && t.field !== 'url' && !(ctaIsTarget && t.field === 'cta')) {
          const set = (fieldOps[t.field] ??= new Set<Structure>());
          for (const kind of kinds) set.add(kind);
        }
      // 位置の基準（P 印）
      for (const m of [...all, ...(u.place ?? '').matchAll(MARK)].filter((x) => x[1] === 'P')) {
        const p = pieces[Number(m[2])]!;
        const t = p.term;
        positions.push({
          relation: p.relation ?? 'adjacent',
          ref: p.selected
            ? { selected: true }
            : t?.k === 'S'
              ? { type: t.type, ...(t.name ? { name: t.name } : {}) }
              : t?.k === 'F'
                ? { field: t.field }
                : { text: p.text },
          raw: p.text,
        });
      }
      // 移動先・数値・倍率・向き・数（かっこの中・対象を指す今の文言は読まない）
      if (kinds.includes('move')) {
        const strong = (re: RegExp) => re.test(`${plain} ${words(u.place ?? '')}`);
        const first = strong(DEST_FIRST);
        const last = strong(DEST_LAST);
        const at = placeOf(`${u.place ?? ''} ${u.text}`, u.lang ?? 'ja');
        // "イベントの後に一番上に": the top is said, whatever stands next to it, but not in "最後から2番目に". "show it first" says the top
        // as well, although the word is a number. "上に" alone is a direction
        const unclear = at.unclear ?? '';
        const top = first !== last && (/^first$/i.test(unclear) || !SOME_ORDINAL.test(unclear));
        if (at.unclear && !top && !/^[\s、,をはも]*[上下]/.test(at.unclear))
          unclearPlace ??= at.unclear;
        else if (first !== last) destination = first ? 'first' : 'last';
        else if (at.place) destination = at.place;
        else ordinal = at.nth ?? ordinal;
      } else if (kinds.includes('add')) {
        // A part of a section can't go to the top or the bottom of the page
        const part = terms.some((t) => t.k === 'F') && !createdSections.size;
        if (u.newPlace === 0) unclearPlace ??= words(u.place ?? '').trim();
        else if (part) newPlace = u.newPlace ?? newPlace;
        else if (u.newPlace === 1) destination = 'first';
        else if (u.newPlace === 'last') destination = 'last';
        else ordinal = u.newPlace ?? ordinal;
        const at = placeOf(`${u.place ?? ''} ${u.text}`, u.lang ?? 'ja', part);
        if (at.unclear) unclearPlace ??= at.unclear;
        else if (at.place && destination && destination !== at.place) unclearPlace ??= plain.trim();
        else if (at.place) destination = at.place;
        else ordinal = at.nth ?? ordinal;
      }
      for (const re of NUMBER) {
        re.lastIndex = 0;
        for (const m of plain.matchAll(re)) numbers.push(Number(m[1]));
      }
      for (const [re, n] of FACTOR) {
        const m = re.exec(plain);
        if (!m) continue;
        factor = n ?? Number(m[1] ?? m[2] ?? m[3]);
        break;
      }
      for (const [trend, re] of TRENDS) if (re.test(plain)) trends.add(trend);
      if (kinds.includes('add') && !u.where)
        quantity = quantityOf(
          u.listed ? plain.replace(/\b(sections|blocks|components)\b/gi, ' ') : plain,
        );
      if (menuItems.length > 1)
        quantity = { min: menuItems.length, max: menuItems.length, explicit: true };
      // 新しい文言：入れる項目が置き換えの形で決まったもの。決まらなければ、節の変える項目が 1 つのときはその項目
      const unitFields = new Set<FieldKind>();
      for (const t of terms) add(unitFields, t, 'change');
      // 文言のほかに、今ある文言を作り変える言葉があるか（文言・項目の印を除いて読む。値を入れる言葉があれば数えない）
      const plainText = `${u.text} ${u.predText ?? ''}`.replace(MARK, ' ');
      const lang = u.lang ?? 'ja';
      const verbal = TRANSFORM[lang].test(plainText) && !ASSIGN[lang].test(plainText);
      // A new button has a label and a destination: where the wording stands decides which of them it is (feedback 3)
      const button =
        kinds.includes('add') &&
        !ctaIsTarget &&
        terms.some((t) => t.k === 'F' && t.field === 'cta') &&
        [...unitFields].every(isCtaField);
      const wording = all.filter((x) => x[1] === 'R').map((x) => pieces[Number(x[2])]!);
      // "ボタンの文言とリンク先も「製品を見る」と製品ページに": the link is given next to the wording, so the wording is the label
      const linkGiven =
        unitFields.has('ctaLabel') &&
        (pageRefs.slice(refsBefore).some((r) => r.role === 'destination') ||
          wording.some((p) => p.destination || ACTION_VALUE.test(p.text)));
      for (const m of all.filter((x) => x[1] === 'R')) {
        const i = Number(m[2]);
        const p = pieces[i]!;
        if (p.destination || owners.marks.has(i) || reworded) continue;
        const only = unitFields.size === 1 ? [...unitFields][0]! : null;
        const part = linked.has(i) || ACTION_VALUE.test(p.text) ? 'ctaAction' : 'ctaLabel';
        const isLabel = p.field === 'ctaAction' && linkGiven && !ACTION_VALUE.test(p.text);
        const field = isLabel ? 'ctaLabel' : (p.field ?? (button ? part : only));
        const [before, after] = [u.text.slice(0, m.index), u.text.slice(m.index! + m[0].length)];
        const text = kinds.includes('add') ? null : TEXT_FIELDS.find((f) => f === field);
        if (text && !isNewWording(before, after, lang))
          described.push({ said: p.text, field: text });
        literals.push({
          field,
          values: p.values ?? [p.text],
          quoted: !!p.quoted,
          placed: !!p.field,
          verbal,
          named: SAYS_WORDS.test(plainText),
        });
      }
    }
  }
  if (nameAlone && modify.size) unreadName ??= nameAlone;
  // "Delete the testimonials and our partners": the second one is not read
  if (units.some((u) => u.pol === null && u.lang === 'en' && EN_ONE_MORE.test(u.text)))
    unreadName ??= targetNames.find((o) => o.sure)?.name ?? null;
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
  // "Change nothing but the heading, and make all the texts shorter", "제목 이외에는 그대로 두고 모든 글을 …": the second clause is about what
  // the first one keeps. "Shorten only the headings on all pages" says where
  if (units.some((u) => u.pol === 'change' && u.only) && units.some(changesAll)) broadOther = true;
  // 足し先の項目（「メニューに製品のページの項目を追加」「양식에 항목을 추가」）：足す節の一般の「項目」は、前の節で
  // 名指しした持ち主（メニュー・フォーム）の項目（一覧を持つ部品の項目にしない。P1-A-004 の 7 回目の行列）
  if (modify.has('items') && structure.has('add') && !sections.size) {
    const owner = (['navigation', 'form'] as const).find((f) => unresolved.has(f) || modify.has(f));
    if (owner) {
      modify.delete('items');
      modify.add(owner);
      if (exclusive.delete('items')) exclusive.add(owner);
      const ops = fieldOps.items ?? new Set<Structure>();
      delete fieldOps.items;
      const set = (fieldOps[owner] ??= new Set<Structure>());
      for (const k of ops) set.add(k);
    }
  }
  // In a request that only adds, a type in a clause that doesn't repeat the add verb ("Add a FAQ section … and a features section
  // …") is added too. An owner is never promoted to a section to create: when no part to add is named, the contract asks (P1-C-001)
  if (
    structure.size === 1 &&
    structure.has('add') &&
    Object.values(fieldOps).every((ops) => ops.has('add'))
  )
    for (const t of changeSections) if (!notCreated.has(t)) createdSections.add(t);
  for (const f of [...modify, ...keep]) unresolved.delete(f);
  for (const t of [...changeSections, ...keepSections]) unresolvedSections.delete(t);
  // 依頼の単位の限定：かっこの中を除いた文（項目の言葉・かっこのない文言は元の文字に戻す）で読む
  const unitMarks = new Set(units.flatMap((u) => [...u.text.matchAll(MARK)].map((m) => m[0])));
  const cueText = units
    .map((u) => u.text)
    .join(' ')
    .replace(MARK, (m, _k: string, i: string) => {
      const p = pieces[Number(i)]!;
      return p.quoted || !unitMarks.has(m) ? ' ' : restore(p.text);
    });
  const exclusiveCue = units.some((u) => u.only) || ONLY_CUE.some((re) => re.test(cueText));
  const inUnits = (i: number) => units.some((u) => u.text.includes(mark('R', i)));
  return {
    modify: [...modify],
    keep: [...keep],
    keepWords: [...keepWords],
    unresolved: [...unresolved],
    // "配色は変えないで、3Dのモデルの色を赤に": the color of the model is one of the colors that stay
    conflicts: [...new Set([...modify, ...ofScene])].filter((f) => keep.has(f)),
    exclusive: [...exclusive],
    exclusiveSections: [...exclusiveSections],
    protectRest,
    exclusiveCue,
    sections: SECTION_WORDS.map(([t]) => t).filter((t) => sections.has(t)),
    createdSections: SECTION_WORDS.map(([t]) => t).filter((t) => createdSections.has(t)),
    ownerSections: SECTION_WORDS.map(([t]) => t).filter((t) => ownerSections.has(t)),
    plainSection,
    ownerNames,
    targetNames,
    siteOwners: siteOwners(modify, siteWide ? new Set() : havingSections, placeSections),
    unreadName,
    unreadClause: null,
    intoItem,
    linkSections: [...linkSections],
    linkNames: [...linkNames],
    additions: [],
    unreadAdd: false,
    unclearPut: null,
    addedBefore: false,
    unclearOwner: null,
    keepSections: SECTION_WORDS.map(([t]) => t).filter((t) => keepSections.has(t)),
    unresolvedSections: SECTION_WORDS.map(([t]) => t).filter((t) => unresolvedSections.has(t)),
    references,
    replacements: [...s.matchAll(MARK)]
      .filter((m) => m[1] === 'R' && !pieces[Number(m[2])]!.destination)
      .map((m) => restore(pieces[Number(m[2])]!.text)),
    literals,
    broad,
    structural: structure.size > 0,
    structure: [...structure],
    changeText: changeText.join('\n'),
    inferredLiterals: pieces
      .filter((p, i) => !p.term && !p.quoted && !p.destination && isR(s, i) && inUnits(i))
      .map((p) => p.text),
    hasQuoted: pieces.some((p) => p.quoted),
    devices: [...devices],
    keepDevices: [...keepDevices],
    layoutAspects: layoutAspects(changeText.join('\n'), structure),
    fieldOps: Object.fromEntries(Object.entries(fieldOps).map(([k, v]) => [k, [...v]])),
    broadOther,
    wholePage,
    positions,
    destination,
    ordinal,
    newPlace,
    unclearPlace,
    numbers: [...new Set(numbers)],
    factor,
    trends: [...trends],
    quantity,
    prohibit,
    keepUnknown,
    partActedOn: null,
    unreadExceptions: [],
    exceptsSection: false,
    described,
    unguarded: [],
    pageRefs,
    urlAmbiguous,
  };
}

// ---- The role of a section named in an "add" clause (P1-C-001) ----
//
// Only the direct object of the add verb is created. Every other section named in the clause is its owner (the existing
// section that receives something), or is only mentioned. The role comes from the grammar of the sentence, never from what
// the page contains or what is selected on screen. When both readings are possible the role is "owner": an owner without a
// named part makes the contract ask, while a wrong "created" adds a section that nobody asked for.

/** created: the thing to add. owner: the existing section that receives it */
export type SectionRole = 'created' | 'owner';
interface Role {
  /** mentioned: a page name, a topic, a comparison or "in addition to …" (neither added nor changed) */
  role: SectionRole | 'mentioned';
  /** A particle, preposition or possessive ties the section to something else (false: only the default reading) */
  bound: boolean;
  /** An owner that is the place where the thing goes ("特長に", "to the features"), not a topic or a possessor */
  place?: boolean;
}
const role = (r: Role['role'], bound = true): Role => ({ role: r, bound });

const ADD_VERB = STRUCTURE.find(([k]) => k === 'add')![1];
const REMOVE_VERB = STRUCTURE.find(([k]) => k === 'remove')![1];
/** "この部品の背景を", "the colors of this section": with nothing selected nobody knows which section that is, and it isn't the site */
const THIS_SECTION =
  '(?:この|選んだ|選択した|選択中の|選択している|今の|現在の)\\s*(?:部品|セクション|ブロック)|(?:^|[^가-힣])(?:이|선택한|현재)\\s*(?:섹션|블록)';
const EN_THIS_SECTION = '(?:this|the\\s+(?:current|selected))\\s+(?:section|block|component)\\b';
const OF_THIS_SECTION = new RegExp(
  `(?:${THIS_SECTION})\\s*(?:の|に|へ(?!の)|だけ|의|에(?!의)|만|(?=\uE000F))|\\b${EN_THIS_SECTION}`,
  'i',
);
const INTO_THIS_SECTION = new RegExp(
  `(?:${THIS_SECTION})\\s*(?:に|へ(?!の)|에(?!의))|\\b(?:to|into|in|on|onto|inside|within)\\s+${EN_THIS_SECTION}|\\bgive\\s+${EN_THIS_SECTION}`,
  'i',
);
const OF_THE_SITE = new RegExp(
  `(?:サイト|ホームページ|全体|사이트|전체)\\s*(?:の|의)?\\s*${F}|\\b(?:site|website|overall|global)(?:['’]s)?\\s+(?:[a-z]+\\s+)?${F}|${F}\\s+(?:of|on|for|in|across)\\s+(?:(?:the|our|my|whole|entire|full)\\s+)*(?:site|website)\\b`,
  'i',
);
/**
 * The colors of the site are the ones of a section neither as its own ("特長の背景色") nor as something to add to it. The menu and the 3D
 * scene can be about a section ("a menu item for the features"), so only a place counts. The 3D scene of a page is shown at its main visual
 */
const siteOwners = (
  modify: ReadonlySet<FieldKind>,
  having: ReadonlySet<SectionKind | null>,
  places: ReadonlySet<SectionKind | null>,
): (SectionKind | null)[] => {
  if (modify.has('theme')) return [...new Set([...having, ...places])];
  const parts = SITE_FIELDS.filter((f) => modify.has(f));
  if (!parts.length) return [];
  return [...places].filter((t) => (t && t !== 'hero') || parts.some((f) => f !== 'scene'));
};
/** Section types whose members go by the same name ("three FAQs", "a feature called …"): the bare name may mean a member */
const MEMBER_NAMED: readonly SectionKind[] = ['features', 'faq', 'specs', 'cases'];
const S_MARK = '\uE000S\\d+\uE001';
const NAME_MARK = '\uE000[RT]\\d+\uE001';
const PART_MARK = `(?:${F}|${NAME_MARK})`;

// Japanese and Korean. Inside a repeated group a space or a word may match in one way only: two ways double the time of a match
// that fails with every repetition (the request is text from the user)
const SOV_NEW = '(?:新しい|新たな|新規の|別の|もう\\s*(?:1|一|ひと)\\s*つの?|새로운|새|또\\s*다른)';
const SOV_SECTION_NOUN = '(?:部品|セクション|ブロック|コーナー|パート|섹션|블록|코너)';
const SOV_AREA_NOUN =
  '(?:エリア|欄|枠|部分|一覧|紹介|集|表|テーブル|バナー|パネル|영역|부분|파트|소개|모음|표|테이블|배너|패널)(?=$|[\\s\uE000をもはがにへでとやの、,，だ을를도은는이가에의와과로으만])';
const SOV_LIMIT = '(?:だけ|のみ|만(?!들))';
/** "見出しを<特長の部品で「A」>に": the wording is only what is quoted */
const SOV_IN_SECTION = new RegExp(
  `(?:${SOV_SECTION_NOUN}\\s*(?:の|의|で|에서)|${S_MARK}\\s*(?:で|에서))(?:は|는)?[\\s、,]*${R}$`,
);
/** Between a section name and "加えて" ("in addition to the features section") */
const SOV_BESIDES = new RegExp(`^\\s*(?:(?:の\\s*)?${SOV_SECTION_NOUN}\\s*)?(?:に|에)\\s*$`);
/** The noun that belongs to a section name ("特長の部品", "특징 섹션"), and a restriction on it ("…だけ") */
const SOV_NAME_TAIL = new RegExp(
  `^\\s*(?:(?:の|의)\\s*)?(?:${SOV_NEW}\\s*)?(?:${SOV_SECTION_NOUN}|${SOV_AREA_NOUN})\\s*${SOV_LIMIT}?`,
);
const SOV_LIMIT_TAIL = new RegExp(`^\\s*${SOV_LIMIT}`);
const SOV_PAGE_NAME = /^\s*(?:(?:の|의)\s*)?(?:ページ|頁|페이지)/;
const SOV_AND_SECTION = new RegExp(
  `^\\s*(?:(?:(?:も|を|は|도|을|를|은|는)\\s*)?[、,，]\\s*|(?:と|や|・|及び|および|ならびに|そして|와|과|랑|이랑|하고|및|그리고)\\s*)+(${S_MARK})`,
);
const SOV_AND_PART = new RegExp(
  `^\\s*(?:と|や|・|及び|および|ならびに|そして|와|과|랑|이랑|하고|및|그리고)[\\s、,，]*(?:${NAME_MARK}\\s*(?:という|の|이?라는)?\\s*)?${F}(?!\\s*(?:に|へ|에))`,
);
/** What a section is about ("よくある質問に答える部品", "특징에 대한 섹션"): the noun that follows decides the role */
const SOV_TOPIC =
  /^\s*(?:に\s*(?:答え|応え|応じ|回答|ついて|関する|関し|関連|対する|対し|対応|まつわる|特化|絞|相当|似|基づ|当た|合[うわ])|の\s*ため|用の?|向けの?|에\s*(?:대한|대해|관한|관련|답하|답변|답을|맞는|맞춘|필요한|해당하|어울리는)|(?:을|를)\s*위한|용\s)/;
const SOV_POSSESSIVE = /^\s*(?:の|의)\s*(?!追加|新規|新設|作成|추가|신규|생성)\S/;
/** A place inside something, and the particle of a destination ("の中に", " 안에", "へ") */
const SOV_INTO =
  /^\s*(?:(?:の|의)\s*)?(?:(?:中|なか|内側|内部|内|方|ほう|ところ|所|場所|안|내부|내|속|쪽)\s*)*(?:に|へ|で|에)/;
const SOV_AS = /^\s*(?:として|으로서?|로서?)/;
const SOV_REASON =
  /^\s*(?:が|は|も|이|가|은|는|도)[^、,，]*?(?:ので|から|ため|のに|けど|けれど|니까|므로|지만|는데|서)(?=\s|[、,，]|$)/;
const SOV_COUNT =
  '(?:(?:(?:あと|もう)\\s*)?(?:\\d+|[一二三四五六七八九十]|ひと|ふた|みっ|よっ)\\s*(?:つ|個|件|枚|本|点|行|種類)(?!\\s*目)|いくつか|複数|数件|하나|둘|셋|(?:\\d+|한|두|세|네|다섯|여섯|여러|몇)\\s*(?:개|건|가지|장))(?:\\s*(?:ずつ|だけ|のみ|씩|만|를|을|を))?';
const SOV_ADVERB =
  '(?:新しく|新たに|新規に?|さらに|もう(?!\\s*(?:\\d|[一二三四五六七八九十]|ひと|ふた|みっ|よっ))|また|一緒に|同時に|追加で|ここに|そこに|새로|더|또|추가로|함께|같이|여기에|좀|다시)';
/** A place on the page used as an adverb ("一番上に", "맨 끝에") */
const SOV_PLACE =
  '(?:(?:一番|いちばん)[上下]|最上部|最下部|先頭|最後尾?|末尾|最初|(?:上から\\s*)?(?:\\d+|[一二三四五六七八九十])\\s*(?:番目|つ目|個目)|(?:맨|가장|제일)\\s*(?:위|앞|처음|아래|밑|뒤|끝|마지막)|처음|마지막|끝|(?:위에서\\s*)?(?:\\d+|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*번째)(?:\\s*(?:の\\s*(?:位置|所|ところ)|쪽|부분))?\\s*(?:に|へ|で|에|으로|로)';
const SOV_FILL = `(?:(?:${SOV_COUNT}|${SOV_ADVERB}|${SOV_PLACE}|[、,，])\\s*)*`;
/** The last object marker before the verb ("項目を1つ", "설명을 새로") */
const SOV_OBJECT = new RegExp(`^([\\s\\S]*)(?:を|も|을|를)\\s*${SOV_FILL}$`);
const SOV_MARK_OBJECT = new RegExp(
  `${PART_MARK}\\s*(?:(?:を|も|は|が|だけ|のみ|을|를|도|은|는|이|가|만)\\s*)*${SOV_FILL}$`,
);
/** "「A」という特長", '"A"라는 특징': the wording names the section itself, unless a field stands before the wording */
const SOV_NAMED_BEFORE = new RegExp(
  `(${F}\\s*(?:が|は|を|이|가|은|는|:|：)?\\s*)?${NAME_MARK}\\s*(?:という|っていう|と(?:呼ぶ|題した)|の|이?라는|이?란|인)?\\s*(?:${SOV_NEW}\\s*)?$`,
);
const SOV_MANY =
  /(?:^|[^\d])(?:[2-9]|[1-9]\d+|[二三四五六七八九十]|ふた|みっ|よっ|두|세|네|다섯|여섯)\s*(?:つ|個|件|点|種類|개|건|가지)/;

/**
 * Japanese and Korean: the role of the section named between `before` and `after`. `after` runs to the end of the sentence,
 * because the verb comes last. type is null for a section named without its type ("この部品", "섹션")
 */
function sovRole(
  type: SectionKind | null,
  before: string,
  after: string,
  /** The name itself has a section noun ("本文の部品") */
  withNoun = type === null,
): Role {
  // "事例のページに…": the name of a page, unless that page is the thing to add
  const page = SOV_PAGE_NAME.exec(after);
  if (page) {
    const added = sovRole(null, '', after.slice(page[0].length)).role === 'created';
    return role(added ? 'created' : 'mentioned');
  }
  // "特長と…", "특징과 …": the role of the section it is listed with. Before the search for the verb, which would make a long list slow
  const name = (SOV_NAME_TAIL.exec(after) ?? SOV_LIMIT_TAIL.exec(after))?.[0].length ?? 0;
  const and = SOV_AND_SECTION.exec(after.slice(name));
  if (and) {
    const end = name + and[0].length;
    if (!ADD_VERB.test(after.slice(0, end))) return sovRole(null, '', after.slice(end));
  }
  const verb = ADD_VERB.exec(after);
  const mid = verb ? after.slice(0, verb.index) : after;
  // "特長に加えて、よくある質問も追加" (in addition to): the verb of "add to", followed by another add verb
  if (
    verb &&
    /^(?:加え|더해)$/.test(verb[0]) &&
    SOV_BESIDES.test(mid) &&
    ADD_VERB.test(after.slice(verb.index + verb[0].length))
  )
    return role('mentioned');
  const tail = SOV_NAME_TAIL.exec(mid);
  const noun = !!tail || withNoun;
  const rest = mid.slice((tail ?? SOV_LIMIT_TAIL.exec(mid))?.[0].length ?? 0);
  if (SOV_COMPARE.test(rest)) return role('mentioned');
  // "特長の部品とボタンを追加": both are added. "特長とボタンに…" would be a place
  if (SOV_AND_PART.test(rest)) return role('created', false);
  const topic = SOV_TOPIC.exec(rest);
  if (topic) {
    const about = rest.slice(topic[0].length);
    if (new RegExp(S_MARK).test(about)) return role('mentioned');
    const at = new RegExp(SOV_SECTION_NOUN).exec(about);
    if (at) return sovRole(null, '', about.slice(at.index + at[0].length));
  }
  // "特長へのリンク" is no place
  if (SOV_INTO.test(rest) && !/^\s*(?:へ|에)\s*(?:の|의)/.test(rest))
    return { ...role('owner'), place: true };
  if (SOV_POSSESSIVE.test(rest) || SOV_INTO.test(rest)) return role('owner');
  if (new RegExp(`^\\s*${F}`).test(rest)) return role('owner');
  // "特長が少ないので…" (a reason): not the object of the add verb
  if (SOV_REASON.test(rest)) return role('owner', false);
  // "特長の部品「A」を": the wording is the name of the new section
  if (noun && new RegExp(`^\\s*${NAME_MARK}`).test(rest)) return role('created');
  if (SOV_AS.test(rest))
    return noun || !new RegExp(PART_MARK).test(before + rest) ? role('created') : role('owner');
  // Another direct object: a section ("特長を紹介する部品を") is the section to add, anything else belongs to this section
  const object = SOV_OBJECT.exec(rest)?.[1]!.trim();
  if (object)
    return new RegExp(`${SOV_SECTION_NOUN}$`).test(object) ? role('created') : role('owner');
  if (SOV_MARK_OBJECT.test(rest)) return role('owner');
  if (!noun && type && MEMBER_NAMED.includes(type)) {
    const named = SOV_NAMED_BEFORE.exec(before);
    if ((named && !named[1]) || SOV_MANY.test(rest) || SOV_MANY.test(before.slice(-8)))
      return role('owner', false);
  }
  return role('created', false);
}

// English
const EN_SECTION_NOUN = '(?:sections?|blocks?|components?)';
/** Other nouns that make a section name ("a specs table", "a hero banner") */
const EN_AREA_NOUN =
  '(?:areas?|parts?|banners?|panels?|modules?|widgets?|units?|tables?|grids?|carousels?|sliders?|accordions?|overviews?)';
const EN_PREP =
  '(?:to|onto|on|into|inside|within|in|under|for|of|from|about|at|with|between|among|near|around)';
/** Words that end the search for the preposition before a noun: "I want to add a …" is not "to a …" */
const EN_NOT_IN_NOUN = `(?:${EN_PREP}|${EN_VERBS.join('|')}|have|get|see|want|need|like|bring|place|provide|offer|be|is|are|and|or|but|then|that|which|who)`;
const EN_GOVERNOR = new RegExp(
  `\\b(${EN_PREP})\\s+((?:(?!${EN_NOT_IN_NOUN}\\b)[A-Za-z][\\w'’-]*\\s+){0,4})$`,
  'i',
);
/** 'to the "Testimonials" section' */
const EN_TO_QUOTED = new RegExp(
  `\\b(to|onto|into|inside|within|in|on)\\s+((?:(?:the|our|your|its|my|their|this|that)\\s+)?${NAME_MARK}\\s+)$`,
  'i',
);
const EN_DEFINITE = /\b(?:the|this|that|these|those|our|your|its|my|their)\b/i;
/** "this section", "the selected section": an existing section, whatever the verb */
const EN_THIS = /\b(?:this|that|these|those|the\s+(?:current|selected|existing|same))\s+$/i;
const EN_INDEFINITE = /\b(?:a|an|another|one|two|three|new|more)\s+(?:[\w'’-]+\s+){0,2}$/i;
const EN_TOPIC_PREP = /^(?:for|about|on|of|with)$/i;
const EN_AS =
  /\bas\s+(?:(?:a|an|another|one)\s+)?(?:(?:new|separate|second|third|additional|extra|own|standalone)\s+)*$/i;
/** The direct object right after the add verb is a section ("a small section about …") */
const EN_SECTION_OBJECT = new RegExp(
  `^\\s*(?:(?!(?:${EN_PREP}|and|or|that|which)\\b)[\\w'’-]+\\s+){0,5}${EN_SECTION_NOUN}\\b`,
  'i',
);
const EN_LIST_OBJECT =
  /^\s*(?:(?!(?:to|in|into|on|onto|under)\b)[\w'’-]+\s+){0,4}(?:lists?|groups?|sets?|collection|series)\s+of\s/i;
/** Words that make a later noun a description of the object, not the object ("an item describing our features") */
const EN_DESCRIBES =
  /\b(?:that|which|describing|explaining|listing|showing|highlighting|covering|comparing|summari[sz]ing|introducing|presenting|outlining|answering|containing|including|featuring|using|mentioning)\b/i;
/** A description of the section itself ('with the heading "A"', 'titled "A"') */
const EN_DESCRIPTION = new RegExp(
  `\\b(?:with|titled|named|called|label+ed|headed|saying|reading)\\s+(?:(?:a|an|the)\\s+)?(?:${F}\\s*)?(?:(?:titled|saying|reading|of|:)\\s*)?(?:${NAME_MARK})?`,
  'gi',
);
const EN_PART_AFTER = new RegExp(
  `^\\s+(?:(?:next|new|first|last|second|third|additional|extra|more|main|primary|secondary|own|big|small|short|long|bold|single)\\s+){0,2}(?:${NAME_MARK}\\s+)?${F}`,
  'i',
);
/** Words that can follow the name of the thing to add. Any other word is the noun that the name describes ("a FAQ question") */
const EN_AFTER_NAME = new RegExp(
  `^(?:${EN_PREP}|${EN_VERBS.join('|')}|the|this|that|these|those|our|your|its|my|their|a|an|and|or|but|so|as|like|by|than|if|when|where|while|which|who|whose|because|since|then|via|without|including|below|above|under|underneath|beneath|after|before|over|behind|beside|beyond|along|alongside|next|right|just|directly|immediately|also|too|again|back|here|there|somewhere|anywhere|now|soon|today|first|second|third|last|only|once|twice|instead|together|please|pls|plz|thanks|thank|asap|is|are|was|were|be|been|being|will|would|should|could|can|may|must|might|has|have|had|needs?|wants?|to|up|down|out|off|all|both|each|every|more|not|no)$`,
  'i',
);
const EN_NAMED_AFTER = new RegExp(
  `^\\s*[,:]?\\s*(?:(?:titled|named|called|label+ed|saying)\\s+)?${NAME_MARK}`,
  'i',
);
const EN_MANY =
  /\b(?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|eight|nine|ten|several|multiple)\s+(?:(?:new|more|extra|additional)\s+)?$/i;

/**
 * English: the role of the section named between `before` and `after` in one clause. `plain` turns the marks back into the
 * words of the request
 */
function enRole(
  type: SectionKind | null,
  before: string,
  after: string,
  plain: (x: string) => string,
  /** The name itself has a section noun ("feature section") */
  withNoun = type === null,
): Role {
  // "to the features page": the name of a page, unless that page is the thing to add
  const page = /^\s*(?:['’]s\s+)?(?:landing\s+)?pages?\b/i.exec(after);
  if (page) {
    const added = enRole(null, before, after.slice(page[0].length), plain).role === 'created';
    return role(added ? 'created' : 'mentioned');
  }
  if (/\b(?:in\s+addition\s+to|besides)\s+(?:(?:the|our|your|its|a|an)\s+)?$/i.test(before))
    return role('mentioned');
  const tail = new RegExp(`^\\s+(?:${EN_SECTION_NOUN}|${EN_AREA_NOUN})\\b`, 'i').exec(after);
  const noun = !!tail || withNoun;
  const rest = after.slice(tail?.[0].length ?? 0);
  // "the features section's …", "a features section item"
  if (/^\s*['’](?:s\b|\s|$)/i.test(rest) || EN_PART_AFTER.test(rest)) return role('owner');
  // "a FAQ question", "a features section entry": the name describes another noun
  const next = /^\s+([a-z][\w-]*)/i.exec(rest)?.[1];
  if (next && !EN_AFTER_NAME.test(next) && !/(?:ing|ed)$/i.test(next)) return role('owner');
  const added = [...before.matchAll(new RegExp(ADD_VERB.source, 'gi'))].at(-1);
  // The words between the add verb and this section (all of them when the verb comes later)
  const lead = before.slice(added ? added.index! + added[0].length : 0);
  const sectionObject = EN_SECTION_OBJECT.test(plain(lead));
  const by = EN_GOVERNOR.exec(before) ?? EN_TO_QUOTED.exec(before);
  if (by) {
    if (/\bnew\b/i.test(by[2]!) && !EN_DEFINITE.test(by[2]!)) return role('created');
    if (EN_TOPIC_PREP.test(by[1]!) && !noun) {
      // "a FAQ about features": the topic of another section
      if (new RegExp(S_MARK).test(lead)) return role('mentioned');
      if (sectionObject || EN_LIST_OBJECT.test(plain(lead))) return role('created');
    }
    return { ...role('owner'), place: /^(?:to|onto|on|into|inside|within|in|at)$/i.test(by[1]!) };
  }
  // 'Add "A" as a new features section'
  if (noun && EN_AS.test(before)) return role('created');
  const verb = added ? null : ADD_VERB.exec(rest);
  if (verb) {
    // "The features section needs an item added", "Features section: add an item"
    const said = rest.replace(EN_DESCRIPTION, ' ');
    const object = new RegExp(`${PART_MARK}|\\b${EN_SECTION_NOUN}\\b`, 'i').test(said);
    return object || EN_THIS.test(before) ? role('owner') : role('created', false);
  }
  if (added && !sectionObject) {
    // Another direct object stands between the verb and this section ("an item describing our features")
    const parts = [...lead.matchAll(new RegExp(PART_MARK, 'g'))];
    const last = parts.at(-1);
    const joined = parts.length === 1 && !lead.slice(last!.index! + last![0].length).trim();
    if ((parts.length && !joined) || EN_DESCRIBES.test(lead)) return role('owner');
  }
  if (type === null && EN_THIS.test(before)) return role('owner');
  if (!noun && type && MEMBER_NAMED.includes(type)) {
    const named = EN_NAMED_AFTER.test(rest) || new RegExp(`${NAME_MARK}\\s+$`).test(before);
    if (named || EN_MANY.test(before)) return role('owner', false);
  }
  return role('created', false);
}

/** A section named without its type ("部品", "section", "섹션") */
const PLAIN_SECTION: Record<'en' | 'sov', RegExp> = {
  en: new RegExp(`\\b${EN_SECTION_NOUN}\\b`, 'gi'),
  sov: /部品|セクション|ブロック|섹션|블록|구성\s*요소/g,
};
/** The words before a plain section noun that make it part of a longer name ("特長の部品", "an image section") */
const PLAIN_ATTACHED: Record<'en' | 'sov', RegExp> = {
  en: /\uE000[SPF]\d+\uE001\s+$/,
  sov: new RegExp(`\uE000[SPF]\\d+\uE001\\s*(?:(?:の|의)\\s*)?(?:${SOV_NEW}\\s*)?$`),
};
const SOV_THIS =
  /(?:この|その|あの|選んだ|選択した|選択中の|選択している|今の|現在の|(?:^|[^가-힣])(?:이|그|저)|선택한|현재)\s*$/;

/** The roles of the sections named in one clause: by mark, and of a section named without its type (an owner wins) */
function clauseSections(
  u: Unit,
  pieces: Piece[],
  restore: (x: string) => string,
): { byMark: Map<number, Role>; plain: Role | null; owners: string[] } {
  const en = u.lang === 'en';
  const roleAt = (type: SectionKind | null, before: string, after: string, name = '') => {
    const withNoun = type === null || SECTION_NOUN.test(name);
    return en
      ? enRole(type, before, after, restore, withNoun)
      : sovRole(
          type,
          (u.lead ?? '') + before,
          // Where a button leads says nothing about what receives it ("CTAの部品を、特長にリンクするボタン付きで追加")
          (after + (u.follow ?? '')).replace(SOV_LINK_PHRASE, ''),
          withNoun,
        );
  };
  const byMark = new Map<number, Role>();
  for (const m of u.text.matchAll(new RegExp(S_MARK, 'g'))) {
    const i = Number(/\d+/.exec(m[0])![0]);
    const t = pieces[i]!.term;
    if (t?.k !== 'S') continue;
    if (u.compareFrom !== undefined && m.index! >= u.compareFrom) {
      byMark.set(i, role('mentioned'));
      continue;
    }
    const before = u.text.slice(0, m.index!);
    let r = roleAt(t.type, before, u.text.slice(m.index! + m[0].length), pieces[i]!.text);
    // "… and the FAQ": a clause without a verb continues the previous one, and takes the role of its last section. "… and a
    // FAQ section" is a new one, whatever the previous one is
    if (en && !r.bound && u.predText && !ADD_VERB.test(u.text) && !EN_INDEFINITE.test(before)) {
      const last = [...u.predText.matchAll(new RegExp(S_MARK, 'g'))].at(-1);
      const p = last && pieces[Number(/\d+/.exec(last[0])![0])]!;
      if (last && p?.term?.k === 'S')
        r = enRole(
          p.term.type,
          u.predText.slice(0, last.index!),
          u.predText.slice(last.index! + last[0].length),
          restore,
          SECTION_NOUN.test(p.text),
        );
    }
    byMark.set(i, r);
  }
  let plain: Role | null = null;
  /** What stands before the noun of each owner (its name, if it has one) */
  const owners: string[] = [];
  const k = en ? 'en' : 'sov';
  for (const m of u.text.matchAll(PLAIN_SECTION[k])) {
    const said = u.text.slice(0, m.index!);
    if (PLAIN_ATTACHED[k].test(said)) continue;
    const here = !en && SOV_THIS.test(said);
    const r = here ? role('owner') : roleAt(null, said, u.text.slice(m.index! + m[0].length));
    if (r.role === 'owner' && !here) owners.push(said);
    if (r.role !== 'mentioned' && (!plain || r.role === 'owner')) plain = r;
  }
  return { byMark, plain, owners };
}

// ---- An owner named by another word than a section type (P1-C-001) ----
//
// "お客様の声に項目を追加して", "Add a button to the footer", "후기 섹션에 항목을 추가해 주세요". The name was ignored, and the part went to another
// section of the page. Here it is only read: whether the site has such a section is decided by the contract

/** Other usual names of the section types, for an owner that no heading of the site has */
const OWNER_WORDS: [SectionKind, RegExp][] = [
  [
    'hero',
    /^(?:(?:top|main|hero)\s+)?(?:banner|visual)$|^key\s+visual$|^first\s+view$|^(?:メイン|トップ|キー)?(?:バナー|ビジュアル)$|^ファーストビュー$|^[FK]V$|^(?:(?:메인|상단|키)\s*)?(?:배너|비주얼)$/i,
  ],
  [
    'features',
    /^(?:(?:key|main|product)\s+)*(?:feature|benefits?|advantages?|strengths?|highlights?)$|^(?:強み|メリット|魅力|ポイント)$|^(?:강점|장점|매력|포인트)$/i,
  ],
  ['faq', /^(?:common\s+)?questions?(?:\s+and\s+answers)?$|^ご?質問$|^질문$/i],
  ['specs', /^(?:tech(?:nical)?\s+)?spec$|^technical\s+details$|^(?:性能|諸元)$|^(?:성능|제원)$/i],
  ['cases', /^(?:cases?|projects?|portfolio)$|^(?:導入|施工|制作)?実績$|^(?:실적|포트폴리오)$/i],
  [
    'contact_form',
    new RegExp(
      `^contact(?:\\s+us)?$|^${CONTACT_PAGE}$|^문의$|^(?:(?:contact|inquiry|enquiry)\\s+)?forms?$|^(?:${CONTACT_PAGE}の?)?フォーム$|^(?:문의\\s*)?(?:양식|폼)$`,
      'i',
    ),
  ],
];
/**
 * Usual names of sections that are no type of their own. An unknown word after a verb can be anything ("Make the mood brighter"), but
 * these mean a section ("Shorten the testimonials", "会社概要を短くして")
 */
const USUAL_NAME = new RegExp(
  `^(?:${[
    "(?:(?:customer|client|user|guest|patient|student)s?['’]?\\s+)(?:testimonials?|reviews?|voices?)",
    'testimonials?|reviews?|voices',
    'about\\s+us|company\\s+(?:profile|overview|history)',
    '(?:お?客(?:様|さま|さん)?|(?:利用|体験|受講|購入|導入)者|ユーザー)の声|口コミ|クチコミ|レビュー',
    '会社(?:概要|案内)|事業内容|サービス(?:内容|一覧|案内)|(?:スタッフ|店舗)紹介|お知らせ',
    '(?:(?:고객|이용자?|사용자|구매)\\s*)?(?:후기|리뷰)|회사\\s*(?:소개|개요)|사업\\s*내용|서비스\\s*안내|(?:직원|매장)\\s*소개|오시는\\s*길|공지\\s*사항',
  ].join('|')})$`,
  'i',
);
const USUAL_NAMES = new RegExp(
  `${USUAL_NAME.source.slice(1, -1)}(?!\\s*の?\\s*(?:ページ|頁|pages?\\b|페이지))`,
  'gi',
);
/** The section type that a name means */
export const ownerType = (name: string): SectionKind | null =>
  sectionNamed(name) ?? OWNER_WORDS.find(([, re]) => re.test(name.trim()))?.[0] ?? null;

/** The parts that a section can receive. A link next to a name is more often the target of a button */
const OWNED_PARTS: readonly (FieldKind | 'cta' | 'url')[] = [
  'items',
  'cta',
  'image',
  'heading',
  'subheading',
  'body',
];
/** What belongs to a page or to the whole site, not to a section */
export const SITE_FIELDS: readonly FieldKind[] = [
  'theme',
  'navigation',
  'scene',
  'pageTitle',
  'slug',
  'seo',
];
/** "ロゴに色を付けて", "Add a dark background to the image": the colors, the menu and the 3D scene belong to no text, picture or item either */
const SITE_INTO_FIELD = [
  new RegExp(
    `(?<to>${F})\\s*(?:(?:の|의)?\\s*(?:中|内|上|後ろ|裏|안|속|위|뒤)\\s*)?(?:に|へ|에)(?:は|も|는|도)?(?!\\s*(?:合|あ[うっわ]|似|揃|そろ|調和|近|맞|어울|비슷|가까))[^とや、。\uE000]{0,16}(?<what>${F})`,
    'g',
  ),
  new RegExp(
    `(?<what>${F})\\s+(?:to|on|onto|in|into|inside|behind|under)\\s+(?:(?:the|our|its|this|each|every|all)\\s+){0,2}(?:[a-z]+\\s+)?(?<to>${F})`,
    'gi',
  ),
];
/** A button has the colors of the site ("ボタンに色を付けて") */
const COLORED: readonly string[] = ['cta', 'ctaLabel', 'theme', 'scene'];
const intoField = (text: string, pieces: Piece[]): boolean => {
  const field = (m: string) => {
    const t = pieces[Number(/\d+/.exec(m)![0])]!.term;
    return t?.k === 'F' ? t.field : '';
  };
  return SITE_INTO_FIELD.some((re) =>
    [...text.matchAll(re)].some(
      ({ groups }) =>
        SITE_FIELDS.includes(field(groups!.what!) as FieldKind) &&
        !COLORED.includes(field(groups!.to!)),
    ),
  );
};
/** Known words that can also name a section: a price always, the others only before a section noun ("画像の部品") */
const OWNER_FIELDS: readonly (FieldKind | 'cta' | 'url')[] = ['price', 'image', 'body', 'scene'];

const SOV_NAME_STOP = '\\s、。，．,.！？!?：:「」『』（）()\uE000-\uE003をにはがもへでと';
const SOV_OWNER: Record<'ja' | 'ko', RegExp> = {
  // Latin names can have spaces in them ("About us")
  ja: new RegExp(`(?:[A-Za-z0-9&'’.-]+ ){0,3}[^${SOV_NAME_STOP}]+$`),
  ko: /(?:[가-힣A-Za-z0-9&·'’.-]+ )?[가-힣A-Za-z0-9&·'’.-]+$/,
};
/** "보증에 관해", "출시에 맞춰", "눈에 띄게": the particle belongs to a verb or an adjective */
const KO_GOVERNED =
  '(?:관[해하한련]|대[해하한]|따[라른르]|의[해하한]|비[해하추춰]|맞[추춰춘는게도아은]|근거[해하한로]|기[반초][해하한]|어울|알맞|걸맞|띄|나[온와오]|있|없|적[힌혀히]|쓰[인여이]|실[린려리]|담[긴겨기]|들어|드는|앞서|걸쳐|위치[한하해]|속[한하해]|좋|도움[이을]|부담|신경|자신\\s*있|필요[한하]|적합|유용|유익|초점|[가-힣]{2}(?:한|된|하는|되는)\\s)';
const SOV_TO = new RegExp(
  `(?:に|へ(?!\\s*の))(?:は|も)?|에(?:다가?|는|도)?(?=[\\s,、\uE000]|$)(?!\\s*(?:(?:잘|더|덜|꼭|좀|확|가장|매우|아주|훨씬)\\s+)?${KO_GOVERNED})|마다(?=\\s)`,
  'g',
);
/** The things that can be added: a part, quoted wording, a section. A field word can also be a verb ("説明しやすい", "설명하는") */
const SOV_OBJECT_MARK = `(?:${F}(?!し[やなたてまつよ]|する|でき|さ[れせ]|[하할한해되된될])|${NAME_MARK}|${S_MARK}(?!\\s*(?:の|의)?\\s*${F})|${SOV_SECTION_NOUN})`;
/** What follows a destination: the thing to add, also with a quoted name before it, or the verb */
const SOV_TO_NEXT = new RegExp(
  `^[\\s、,]*${SOV_FILL}(?:${SOV_NEW}\\s*)?(?:(${NAME_MARK})\\s*(?:という|っていう|と題した|の|이?라는|이?란)?\\s*)?(${SOV_OBJECT_MARK})?`,
);
/**
 * The same with a noun before the thing to add ("サービスに設置工事の項目を", "서비스에 설치 공사 항목을"). Before an adjective or a verb,
 * "…に" can belong to that word ("お客様にわかりやすい項目を", "생활에 필요한 항목을")
 */
const SOV_TO_TOPIC = new RegExp(
  `^[\\s、,]*${SOV_FILL}(?:(?:(?!(?:安心|安全|人気|好評|最適|最高|必須|必要|共通|特有|限定)の)[^${SOV_NAME_STOP}ぁ-ん]+の\\s*){1,3}|(?:(?![가-힣]*(?:적인|[은는한된될할운른])\\s)[가-힣A-Za-z0-9-]+\\s+){1,3})(${SOV_OBJECT_MARK})`,
);
const ADD_FIRST = new RegExp(`^(?:${ADD_VERB.source})`, 'i');
/** The thing to add, and a list that it goes into, right before the add verb */
const SOV_INTO_LIST = new RegExp(
  `((?:${NAME_MARK}\\s*(?:という|の|이?라는)?\\s*)?(?:${F}|${NAME_MARK})\\s*(?:を|も|을|를|도)\\s*(?:${SOV_COUNT}\\s*)?)((?:[^。．.、,，;；！!？?\\n\uE000\uE001を을를]|${S_MARK}|${NAME_MARK}){0,40}?(${F})\\s*(?:(?:の|의)?\\s*(?:中|なか|内|안|속)\\s*)?(?:に|へ|에다가?|에))\\s*(?=(?:${ADD_VERB.source}))`,
  'gi',
);
const SOV_AND_BEFORE = /\s*(?:と|や|・|及び|および|와|과|이?랑|하고|및|그리고)\s*$/;
/** The section noun after a name, and what joins them */
const SOV_OWNER_NOUN =
  /\s*(?:(?:という|っていう|の|의|이?라는)\s*)?(?:部品|セクション|ブロック|섹션|블록|구성\s*요소)?\s*$/;
const SOV_NOUN_END = /(?:部品|セクション|ブロック|섹션|블록|구성\s*요소)\s*$/;
/** Words before a name that don't belong to it: a verb ("見やすくして最後に"), the page, "our", a count ("も" ends a name, so "もう1つ" starts with "う") */
const SOV_OWNER_LEAD =
  /^(?:いう|.*[しいっえけせねべめれきんり]て(?:から)?(?!の)|.*(?:ページ|頁|サイト|トップ|ホーム|画面)の|(?:私たち|わたしたち|当社|弊社|自社|うち|既存|現在|今)の|(?:う|あと)?\s*(?:\d+|[一二三四五六七八九十]|ひと|ふた)(?:つ|個|件|枚|点)(?!目)(?:ほど|くらい|ぐらい|だけ|ずつ)?|.*(?:[을를은는에의도만고면서로]|하나|둘|셋|더|새로|또|함께|같이|좀|다시|[한두세네]|\d+|개|우리|저희|이|그|저|주세요) )(?=.)/;
/** Words after a name that stay in the same section ("サービス一覧", "후기 영역") */
const SOV_OWNER_TAIL =
  /(?:の(?:なか|中|内|ところ|所)|の?(?:一覧|箇所|欄|枠|部分|内容|コーナー|エリア|スペース)|(?:^| )(?:표|부분|영역|코너|안|속|란|쪽|내용))$/;
/** "お客様の声の最後に", "고객 후기의 마지막에": a place in the section that is named before it. "…の下に" is next to it, and stays a place */
const SOV_PLACE_IN =
  /(?:の|의)\s*(?:(?:一番|いちばん)[上下]|最後|最初|先頭|末尾|冒頭|(?:(?:맨|제일|가장)\s*(?:위|아래|앞|뒤|끝|처음|마지막)|끝|처음|마지막))\s*$/;
/** Words before "に" and "에" that say where on the page, when or how, and name no section */
const SOV_NO_NAME = new RegExp(
  `^(?:${[
    // pages and things
    'トップ|ホーム|LP|表|文|文言|文章|文字|テキスト|それ|これ|あれ|ここ|そこ|こちら|どこか?|全体|全部|全て|両方|左右|上下|前後|同じ|各|空|該当|既存|現在|メイン|サブ|私|僕|俺',
    // places, also with "画面" in front
    '(?:画面|一番|いちばん)?(?:[右左上下前後横隣脇端角奥間中内外方]|後ろ|手前|先頭|末尾|最後尾?|最初|冒頭|途中|真ん中|中央|中間|中ほど|最上部|最下部|上部|下部|近く|付近|辺り|直前|直後)(?:側|[上下端隣横])?',
    '第?(?:\\d+|[一二三四五六七八九十])(?:番目|つ目|個目|枚目|行目|列目|つ|個|件|枚|行|列)?',
    // times and manners
    '新た|新しい|新規|一緒|同時|別々?|次|先|特|常|他|逆|試し|手始め|仕上げ|締め|締めくくり|今すぐ|正式|気軽|手軽|主な?|単|元|基|参考|中心|対象|目的|目標|例|代わり|順番|交互|追加|別途|一度|一気|早急|至急|早め|多め|少なめ|控えめ|長め|短め|大きめ|小さめ|今|今回|今度|今日|明日|後日|事前|最終|最低限?|合計',
    '簡単|簡潔|丁寧|自然|自由|適当|適切|個別|大幅|手短|端的|明確|正確|詳細|無理|確実|完全|完璧|均等|等間隔|随時|適宜|必要|十分|上手|綺麗|奇麗|素敵|豪華|派手|地味|上品|大胆|柔らか|華やか|爽やか|シンプル|モダン|コンパクト|スマート|カジュアル|ポップ|クール|リアル|スタイリッシュ|エレガント|ナチュラル|フォーマル|ランダム|セット|プラス|デフォルト|標準',
    '페이지|사이트|홈|홈페이지|화면|여기|거기|저기|이곳|그곳|어디|위|아래|밑|앞|뒤|옆|밖|사이|중간|가운데|끝|처음|마지막|상단|하단|좌측|우측|양쪽|다음|나중|동시|한번|한꺼번|이번|지금|오늘|내일|전|후|때|중|이후|이전|덕분|대신|전체|모두|전부|각각|각|둘|곳|자리|글|문장|첫|하나|이|그|저|같은|새|새로운|현재|메인|해당|다른|모든|내|한눈|다음번|위치|추가|저|나|[이그저][것거]',
  ].join('|')})$` +
    '|(?:(?:ページ|頁|サイト|画面)[内上中下]?|全体|位置|まで|感じ|雰囲気|形|かたち|的|よう|ため|たび|ごと|毎|とき|時|場合|際|以内|以上|以下|以外|以降|まま|通り|とおり|向け|専用|(?<![採費利使活適応引信登運])用|(?<!手)順|別|風|語|版|番目|[日週月年前後業催]中|ところ|場所|余白|페이지|사이트|버전|번째|쪽|때)$|^[ぁ-んー]+$',
);

const EN_OWNER_DET = '(?:the|our|your|its|my|their)';
/** The words of a name end before these */
const EN_NAME_STOP = new RegExp(
  `^(?:${EN_PREP}|${EN_OWNER_DET}|this|that|these|those|a|an|and|or|but|which|who|whose|without|as|so|if|then|please|now|too|also|again|called|named|titled|label+ed|saying|reading|showing|describing|linking|leading|pointing|below|above|before|after|behind|beside|by|via|using|instead|when|where|while|because|since)$`,
  'i',
);
/** Pages, places, times, manners and other words that name no section. At the start of a name they are left out ("our main services") */
const EN_NO_NAME =
  /^(?:pages?|sites?|website|web|homepage|home|landing|screens?|views?|versions?|mobile|desktop|phone|tablet|app|ends?|start|beginning|top|bottom|upper|lower|front|back|left|right|sides?|middle|center|centre|corners?|edges?|background|foreground|meantime|future|past|time|moment|process|steps?|way|styles?|tones?|manner|order|format|colou?rs?|fonts?|size|language|words?|case|mix|addition|general|total|design|layout|draft|document|template|it|them|these|those|this|that|here|there|rest|contents?|existing|current|selected|same|others?|another|new|main|primary|whole|entire|very|actual|correct|relevant|appropriate|respective|following|next|previous|ones?|two|three|first|second|third|fourth|fifth|last|final|each|every|all|both|any|certain|specific|particular|empty|thanks|cheers|regards)$/i;
/** Nouns after a name that stay in the same section ("the pricing table") */
const EN_NAME_TAIL =
  /^(?:tables?|grids?|areas?|parts?|blocks?|carousels?|sliders?|groups?|sets?|collections?|line-?ups?|columns?|rows?|box(?:es)?|panels?|tabs?)$/i;
/** "to the footer", "to the list of partners", "at the end of the testimonials". Behind it stands the name */
const EN_TO = new RegExp(
  `\\b(to|onto|into|inside|within|in|on|at|for|under|below|above|beside|behind)\\s+(${EN_OWNER_DET}\\s+)?(?:(?:${F}|end|start|beginning|top|bottom)\\s+of\\s+(?:${EN_OWNER_DET}\\s+)?)?`,
  'gi',
);
/** One word that is a name without an article ("to services", "to Partners") */
const EN_BARE_NAME = /^[A-Z]|[^sui]s$|^pricing$/;
/** The same after "in" ("in Testimonials"), where these say how something is written ("in English", "in brackets") */
const EN_MANNER =
  /^(?:english|japanese|korean|chinese|french|german|spanish|italian|portuguese|dutch|russian|thai|vietnamese|quotes|quotation|brackets|parentheses|italics|caps|capitals|uppercase|lowercase|letters|characters|numbers|digits|sentences|lines|bullets|pairs|groups|rows|columns|minutes|hours|days|weeks|months|years|details|terms|languages|colou?rs|places|spots|ways|cases)$/i;
/** Names that need no article: the usual ones ("to about us"), and the parts of a page that are no section ("in footer") */
const EN_KNOWN_NAME = new RegExp(
  `^(?:${USUAL_NAME.source.slice(1, -1)}|footer|header|sidebar|navbar)(?=\\s*(?:$|[^\\s\\w]|(?:${EN_PREP}|and|or|please|${EN_SECTION_NOUN})\\b))`,
  'i',
);
/** What stands before it: the thing to add, and its name or its topic ('an item called "A" …', "an item about the warranty …") */
const EN_BEFORE_TO = new RegExp(
  `(?:(${F}|${NAME_MARK}|${S_MARK})(?:\\s+${EN_SECTION_NOUN})?|\\b${EN_SECTION_NOUN}|\\b(add|insert|include)(?=\\s+$))((?:\\s+[\\w'’-]+){0,8})\\s+$`,
  'i',
);
const EN_OWNED_BY = new RegExp(`^${EN_SECTION_NOUN}(?:['’]s\\b|\\s+${F})`, 'i');
const EN_NAMING = /^\s*(?:(?:called|named|titled|label+ed|saying)\b|$)/i;
const EN_TOPIC = /^\s*(?:about|on|for|with|describing|explaining|covering|regarding)\b/i;
/** A clause that only says where ("In the footer, add a button"), or one more owner of a list ("… and the testimonials section") */
const EN_ONLY_OWNER = new RegExp(
  `^\\s*(?:(?:and|&|plus|as\\s+well\\s+as)\\s+)?(?:(in|into|inside|within|to|under)\\s+)?(${EN_OWNER_DET}\\s+)?((?:[\\w'’&.-]+\\s+){0,3}[\\w'’&.-]+?)(?:\\s+${EN_SECTION_NOUN})?\\s*$`,
  'i',
);

/** An item that receives something ("各項目に", "to each item"). A list ("リストに", "to the list") receives an item */
const LIST_WORD = /リスト|箇条書き|\blist\b|\bbullets?\b|목록|리스트/i;
const SOV_ITEM_END = new RegExp(
  `(?:(${NAME_MARK})\\s*(?:の|という|의|이?라는)?\\s*|([各全]|それぞれの|すべての|[こそあ]の|(?:一番)?[上下]の|(?:\\d+|[一二三四五六七八九十])(?:つ|番|個|件)目の|最[初後]の|각|모든|첫\\s*번째|두\\s*번째|세\\s*번째|마지막)\\s*)?(${F})\\s*(?:(?:の|의)?\\s*(?:中|なか|内|안|속)\\s*|(ごと|毎|それぞれ)\\s*)?$`,
);
/** "サービスのリストに" */
const LIST_END = new RegExp(`\\s*(?:の|의)?\\s*(${F})\\s*$`);
const EN_CERTAIN_ITEM = new RegExp(
  `\\b(?:each|every|this|that|first|second|third|fourth|fifth|last|\\d+(?:st|nd|rd|th))\\b|${NAME_MARK}`,
  'i',
);
const EN_TO_ITEM = new RegExp(
  `^(?:(each|every|all|both|this|that|these|those)\\s+(?:of\\s+)?(?:${EN_OWNER_DET}\\s+)?)?((?:(?!an?\\s)(?:${NAME_MARK}|${S_MARK}|[\\w'’-]+)\\s+){0,3})(${F})`,
  'i',
);

/** The name in a list of English words, or null when they only say which page, place or time is meant */
function enOwner(list: string[]): string | null {
  const words = [...list];
  while (words.length && EN_NAME_TAIL.test(words.at(-1)!)) words.pop();
  while (words.length && EN_NO_NAME.test(words[0]!)) words.shift();
  const last = words.at(-1);
  return !last || words.length > 4 || EN_NO_NAME.test(last) || devicesIn(last).length
    ? null
    : words.join(' ');
}

const EN_WHERE =
  '^\\s*(?:(?:and|but|then|also)\\s+)?(in|into|inside|within|to|under|for|on|at)\\s+';
/** 'In "Testimonials", add …', "In Testimonials, add …" */
const EN_IN_QUOTED = new RegExp(`${EN_WHERE}(?:the\\s+)?${NAME_MARK}\\s*$`, 'i');
const EN_IN_NAMED = new RegExp(`${EN_WHERE}((?:[\\w'’&.-]+\\s+){0,5}[\\w'’&.-]+)\\s*$`, 'i');
/** A place without an article that is a name for certain ("footer", "Testimonials") */
const isEnName = (words: string) =>
  EN_KNOWN_NAME.test(words) ||
  (!/\s/.test(words) && EN_BARE_NAME.test(words) && !EN_MANNER.test(words));

/** The name of a clause that is nothing but an owner. `place`: only with a preposition */
function enOnlyOwner(text: string, place: boolean): string | null {
  const m = EN_ONLY_OWNER.exec(text);
  const words = m?.[3]!.split(/\s+/) ?? [];
  if (!m || (place && !m[1]) || words.some((w) => EN_NAME_STOP.test(w))) return null;
  const listed =
    !place &&
    words.length === 1 &&
    EN_BARE_NAME.test(words[0]!) &&
    /^\W*(?:and|&|plus|as)\b/i.test(text);
  return m[2] || listed ? enOwner(words) : null;
}

/**
 * The name at the end of a Japanese or Korean text ("項目を1つお客様の声" → "お客様の声"). It isn't sure when it can say a place, a time or a
 * manner: then it only counts as the heading of a section
 */
function sovOwner(head: string, lang: 'ja' | 'ko'): { name: string; sure: boolean } | null {
  const run = SOV_OWNER[lang].exec(head)?.[0].replace(/^(?:과|와|이?랑|하고|및) /, '');
  // "特長の下部に", "事例紹介に": a part of the section that is named before
  if (!run || new RegExp(`${S_MARK}\\s*(?:(?:の|의)\\s*)?$`).test(head.slice(0, -run.length)))
    return null;
  let name = run.replace(SOV_OWNER_LEAD, '');
  for (let x = ''; x !== name; ) [x, name] = [name, name.replace(SOV_OWNER_TAIL, '').trim()];
  const last = name.split(/の|\s+/).at(-1)!;
  const sure =
    !!name && !SOV_NO_NAME.test(name) && !SOV_NO_NAME.test(last) && !devicesIn(name).length;
  return { name: name || run, sure };
}

/** What follows the verb of a clause: "…に変えてサービスに", "…바꾸고 서비스에 " */
const SOV_AHEAD: Record<'ja' | 'ko', RegExp> = {
  ja: /[しえけせめべげれっいん][てで](?:から)?([^\s、。]{1,40})$/,
  ko: /(?:^|[고며서뒤후]\s+)((?:(?!\S*[고며서]\s)\S+\s+){1,4})$/,
};

/** Where the menu, the colors and the 3D scene of the site stand, and what a color can be for: no section ("ヘッダーにメニューを") */
const SITE_AREA =
  /^(?:header|nav(?:bar|igation)?|sidebar|theme|palette|brand|accents?|highlights?|emphasis|contrast)$|(?:ヘッダー?|ナビ(?:ゲーション|バー)?|サイドバー|テーマ|ブランド|アクセント|ポイント|差し色|基調|헤더|내비(?:게이션|바)?|사이드바|테마|브랜드|포인트|강조)$/i;

interface Owners {
  names: OwnerName[];
  /** The marks of the quoted names: they are no wording of the new part */
  marks: Set<number>;
  /** An item that is already there receives something ("Add a description to each item") */
  item: boolean;
}
const NO_OWNERS: Owners = { names: [], marks: new Set(), item: false };

/**
 * The owners in a clause that adds something. `roles`: those of its sections. `linked`: the marks that say where a button leads.
 * `isPage`: whether the text ends with the name of a page
 */
function namedOwners(
  u: Unit,
  pieces: Piece[],
  restore: (x: string) => string,
  roles: ReturnType<typeof clauseSections>,
  linked: ReadonlySet<number> = new Set(),
  isPage: (head: string, ahead: boolean) => boolean = () => false,
): Owners {
  const names: OwnerName[] = [];
  const marks = new Set<number>();
  let item = false;
  /** The words between the verb of the clause before and a clause that begins at its field ("…に変えてサービスに / 項目を追加して") */
  const ahead =
    (u.lang !== 'en' &&
      /^\s*\uE000F/.test(u.text) &&
      SOV_AHEAD[u.lang ?? 'ja'].exec(u.lead ?? '')?.[1]) ||
    '';
  const push = (name: string | null, said: string, sure = true, first = false) => {
    if (name !== null && !isPage(said, !!ahead))
      names.push({ name, said: restore(said).trim(), sure, ...(first ? { first } : {}) });
  };
  /** Words that only count when a section has them as its heading. A mark at the end is read elsewhere */
  const maybe = (head: string) => {
    if (/[^\s\uE001]$/.test(head) && !SOV_NOUN_END.test(head)) push('', head, false);
  };
  const at = (m: string | undefined) => Number(/\d+/.exec(m ?? '')?.[0] ?? -1);
  /** A name in quotes at the end of the text. "見出しを「…」に" is a new wording, not a place */
  const quoted = (head: string): boolean => {
    const i = at(new RegExp(`${NAME_MARK}\\s*$`).exec(head)?.[0]);
    const p = pieces[i];
    if (!p || p.field || linked.has(i)) return false;
    marks.add(i);
    push(p.text, head);
    return true;
  };
  const { byMark, plain, owners } = roles;
  /** The thing to add: a part of a section, its wording, or a new section */
  const isObject = (m: string | undefined): boolean => {
    const t = pieces[at(m)]?.term;
    if (!m) return false;
    if (!m.startsWith('\uE000')) return plain?.role === 'created';
    return t?.k === 'F'
      ? OWNED_PARTS.includes(t.field)
      : t?.k === 'S'
        ? byMark.get(at(m))?.role === 'created'
        : !t && !linked.has(at(m));
  };
  const field = (m: string | undefined) => {
    const t = pieces[at(m)]?.term;
    return t?.k === 'F' ? t.field : null;
  };
  /** Colors, the menu, the 3D scene */
  const isSite = (m: string | undefined) => SITE_FIELDS.includes(field(m) as FieldKind);
  const isAdded = (m: string | undefined) => isObject(m) || isSite(m);
  const isList = (m: string | undefined) =>
    field(m) === 'items' && LIST_WORD.test(pieces[at(m)]!.text);
  const isItem = (m: string | undefined) => field(m) === 'items' && !isList(m);
  /** A part goes into an item, or quoted wording into one certain item ("「調光」の項目に「…」を"). `object`: the mark of what is added */
  const intoItem = (object: string | undefined, certain: boolean) => {
    if (object && (field(object) ? field(object) !== 'items' : certain)) item = true;
  };

  if (u.lang === 'en') {
    for (const said of owners) {
      if (quoted(said)) continue;
      const words = (/(?:[\w'’&.-]+\s+)+$/.exec(said.slice(-100))?.[0] ?? '').trim().split(/\s+/);
      const det = words.findLastIndex((w) => new RegExp(`^${EN_OWNER_DET}$`, 'i').test(w));
      // "the about us section": after an article only the words of the name are left
      const from = det >= 0 ? det : words.findLastIndex((w) => EN_NAME_STOP.test(w));
      const name = words.slice(from + 1).filter((w) => w && !EN_SAME.test(w));
      // "the second section's item": the contract asks which section is meant
      const owned = name.length && EN_OWNED_BY.test(u.text.slice(said.length));
      push(enOwner(name) ?? (owned ? `${name.join(' ')} section` : null), said);
    }
    for (const m of u.text.matchAll(EN_TO)) {
      const b = EN_BEFORE_TO.exec(u.text.slice(Math.max(0, m.index - 160), m.index));
      if (!b) continue;
      const rest = u.text.slice(m.index + m[0].length);
      const object = b[1] ?? (b[2] ? new RegExp(PART_MARK).exec(rest)?.[0] : b[0]);
      const site = isSite(object);
      if (!isAdded(object)) continue;
      const by = m[1]!.toLowerCase();
      const to = /^(?:to|onto|into|inside|within)$/.test(by);
      // "an item on the environment" says what it is about, "at your convenience" how
      const inside =
        to ||
        by === 'in' ||
        // "a gray background behind the testimonials"
        (by === 'behind' && site) ||
        (/^(?:on|at)$/.test(by) && /\bof\b/i.test(m[0])) ||
        (by === 'on' && ['cta', 'image'].includes(field(object)!));
      const direct = EN_NAMING.test(b[3]!);
      const each = EN_TO_ITEM.exec(rest);
      if (each && isItem(each[3])) {
        const certain = EN_CERTAIN_ITEM.test(`${each[1] ?? ''} ${each[2]}`);
        // "Add three items with a description for each item": the items are new
        const added = [...u.text.slice(0, m.index).matchAll(new RegExp(F, 'g'))].some((x) =>
          isItem(x[0]),
        );
        if (!added && (certain || (inside && (m[2] || each[1])))) intoItem(object, certain);
        continue;
      }
      const topic = to && EN_TOPIC.test(b[3]!) && field(object) !== 'cta';
      if (!direct && !topic) continue;
      const said = u.text.slice(0, m.index) + m[0];
      const known = EN_KNOWN_NAME.exec(rest)?.[0];
      if (known && direct && (inside || by === 'at')) {
        push(known, said + known, !(site && SITE_AREA.test(known)));
        continue;
      }
      // "for the testimonials" can also say what the part is about
      if (!inside && (site || !/^(?:for|on)$/.test(by) || field(object) === 'cta')) continue;
      const q = new RegExp(`^${NAME_MARK}(?!\\s*(?:pages?|${EN_SECTION_NOUN})\\b)`, 'i').exec(rest);
      if (q && inside && direct) {
        if (site) push('', said + q[0], false);
        else quoted(said + q[0]);
        continue;
      }
      const run = /^(?:[\w'’&.-]+\s*)*/.exec(rest)![0];
      const all = run.trim().split(/\s+/).filter(Boolean);
      const stop = all.findIndex((w) => EN_NAME_STOP.test(w));
      const words = stop < 0 ? all : all.slice(0, stop);
      // "the team list" is a name, "the hero image" is not. A section noun is read above
      const after =
        stop < 0 ? new RegExp(`^${ANY_MARK}`).exec(rest.slice(run.length))?.[0] : undefined;
      if ((after && !isList(after)) || words.some((w) => SECTION_NOUN.test(w))) continue;
      // Without an article one word is a name ("to services"). For a button it can be a purpose ("a button to subscribe")
      const bare =
        inside &&
        words.length === 1 &&
        stop < 0 &&
        ((to && field(object) !== 'cta') || EN_BARE_NAME.test(words[0]!)) &&
        (to || !EN_MANNER.test(words[0]!));
      const titled = words.filter((w) => /^[A-Z]/.test(w)).length > 1;
      if (m[2] || bare || (titled && inside && direct))
        push(
          enOwner(words),
          said + words.join(' '),
          direct && inside && !(site && SITE_AREA.test(words.at(-1)!)),
        );
      // "to About us", "in our story": more words without an article are a name when a section has it. "a button to book a table"
      // says what the button is for
      else if (
        inside &&
        direct &&
        run &&
        (by !== 'to' || field(object) !== 'cta' || /^[A-Z]/.test(run))
      )
        push(run.trim(), said + run, false, true);
    }
    if (!owners.length && EN_IN_QUOTED.test(u.text)) quoted(u.text);
    else if (!owners.length && !u.text.includes('\uE000')) {
      const only = enOnlyOwner(u.text, !u.listed);
      const [, by, words] = EN_IN_NAMED.exec(u.text) ?? [];
      if (only) push(only, u.text);
      // "In Testimonials, …": more words without an article have to be the heading of a section ("In our spare time, …")
      else if (words) {
        const sure = !/^(?:for|on|at)$/i.test(by!) && isEnName(words);
        push(sure ? enOwner(words.split(/\s+/)) : words, u.text, sure, !sure);
      }
    }
  } else {
    const lang = u.lang === 'ko' ? 'ko' : 'ja';
    const read = new Set<string>();
    /** Every name of the list that ends here ("サービスとチームの部品"), each of them once */
    const list = (head: string, sure = true) => {
      for (let x = head; x; ) {
        const said = x.replace(SOV_OWNER_NOUN, '');
        const key = `${said.length}${sure}`;
        if (read.has(key) || SOV_THIS.test(x.slice(0, said.length + 1))) return;
        read.add(key);
        const o = quoted(said) ? null : sovOwner(said, lang);
        if (o) push(o.name, said, sure && o.sure);
        const from = o ? said.lastIndexOf(o.name) : said.lastIndexOf('\uE000');
        const and = SOV_AND_BEFORE.exec(said.slice(0, Math.max(from, 0)));
        x = and ? said.slice(0, and.index) : '';
      }
    };
    for (const said of owners.toReversed()) list(said);
    const marked = new RegExp(SOV_OBJECT_MARK, 'g');
    const text = ahead + u.text;
    for (const m of text.matchAll(SOV_TO)) {
      const head = text.slice(0, m.index);
      const tail = text.slice(m.index + m[0].length) + (u.follow ?? '');
      const next = SOV_TO_NEXT.exec(tail)!;
      const before = ((u.lead ?? '') + head).match(marked) ?? [];
      const each = SOV_ITEM_END.exec(head);
      const item = isItem(each?.[3]);
      // "項目をサービスに追加して": the verb follows, and the thing to add stands before
      const object =
        next[2] ??
        next[1] ??
        (ADD_FIRST.test(tail.slice(next[0].length))
          ? before.slice(0, item ? -1 : undefined).findLast(isAdded)
          : SOV_TO_TOPIC.exec(tail)?.[1]);
      if (item) {
        if (isObject(object)) intoItem(object, !!(each![1] ?? each![2] ?? each![4]));
      } else if (!SOV_NOUN_END.test(head)) {
        // "お客様によくある質問": the words before it can belong to the name of the section
        const often = /^よく/.test(pieces[at(next[2])]?.text ?? '');
        const place = head.replace(SOV_PLACE_IN, '');
        if (isObject(object) || (isSite(object) && !SITE_AREA.test(place)))
          list(
            place.replace(LIST_END, (x, f) => (isList(f) ? '' : x)),
            !often,
          );
        else if (isSite(object)) push('', head, false);
        else if (!object && tail.match(marked)?.some(isAdded)) maybe(head);
      }
    }
  }
  // "サービスの項目を", "a testimonials item": what the part belongs to, or what it is about
  for (const m of u.text.matchAll(new RegExp(F, 'g')))
    if (isObject(m[0]) || field(m[0]) === 'theme')
      maybe(u.text.slice(0, m.index).replace(/\s*(?:の|의)?\s*$/, ''));
  return { names, marks, item };
}

/** A word of a name in an English request: it can be written in another script */
const EN_NAME_WORD = "[\\w\\u3040-\\u30ff\\u4e00-\\u9fff\\uac00-\\ud7af'’&.-]+";
/** "the heading of our services" */
const EN_OF_OWNER = new RegExp(
  `^\\s+(?:of|in|on|for|from)\\s+(?:${EN_OWNER_DET}\\s+)?(?=((?:${EN_NAME_WORD}\\s*){1,6}))`,
  'i',
);
/** "our services heading" */
const EN_OWNER_BEFORE = new RegExp(`\\b${EN_OWNER_DET}\\s+((?:${EN_NAME_WORD}\\s+){1,4})$`, 'i');
/** What is moved, removed, hidden or shown ("お客様の声の部品を削除して", "delete our services") */
const SOV_CHANGED = new RegExp(
  `^(.*?\\S)\\s*(?:を|は|も|だけ|のみ|(?:[을를은도만]|(?<![하되있없])는)(?=\\s)|(?<=${SOV_SECTION_NOUN})\\s*(?=削除|非表示|移動|삭제|이동|숨))`,
);
const EN_CHANGED = new RegExp(
  `\\b(?:${EN_VERBS.join('|')}|unhide|get\\s+rid\\s+of)\\s+(?:${EN_OWNER_DET}\\s+)?(?=((?:${EN_NAME_WORD}\\s*){1,6}))`,
  'i',
);
/** "The partners should be hidden" */
const EN_PASSIVE = new RegExp(
  `^\\W*${EN_OWNER_DET}\\s+((?:${EN_NAME_WORD}\\s+){1,4}?)(?:should|must|can|could|needs?\\s+to|ha(?:s|ve)\\s+to)\\s+be\\b`,
  'i',
);
/** "無料相談の予約ボタン": the word between an owner and its part */
const SOV_OWNED_WORD = /([の의])\s*[^の의\s、。をはがにへでとも]{1,8}\s*$/;
/** In front of a section noun these name no section: the page, all of them, or some ("このページの部品", "each section", "두 섹션") */
const ANY_SECTIONS =
  /^(?:(?:web|home)?(?:page|site)s?|all|each|every|both|some|several|various|different|many|multiple|few|two|three|four|five|\d+)$|(?:ページ|頁|サイト|画面|トップ|ホーム|페이지|사이트|화면|홈)\s*(?:全体|[内上中]|전체|내|안)?$|^(?:全体|全部|全て|すべて|各|それぞれ|一部|複数|いくつか|上下|左右|前後|両方|(?:\d+|[一二三四五六七八九十])[つ個]|전체|모든|모두|각각?|여러|몇|두|세|네|다섯)(?:\s*개)?$/i;
const EN_ONE_OF =
  /^(?:one|another|each|any|first|second|third|last|next|previous|\d+(?:st|nd|rd|th))$/i;
/** A statement about a section: "The partners section is outdated.", "パートナーの部品が古いです" */
const EN_STATED = new RegExp(
  `\\b${EN_OWNER_DET}\\s+((?:${EN_NAME_WORD}\\s+){1,4}?${EN_SECTION_NOUN})\\b`,
  'i',
);
const SOV_STATED = new RegExp(
  `^(.*?${SOV_SECTION_NOUN})\\s*(?:が|は|も|を|で|에서|[이가은는도을를](?=\\s))`,
);
/** The section that was named before: "同じ部品の見出し", "its current heading" */
const SOV_SAME = /(?:同じ|同一の|上記の|前述の|新しい|같은|동일한|새(?:로운)?)\s*$/;
const EN_SAME =
  /^(?:it|them|only|just|up|down|back|away|off|out|over|more|all|every|old|outdated|unused|unnecessary|unneeded|redundant|current|existing|same|new|selected|own|whole|entire)$/i;

/** The parts that only a section has. An unknown word in front of an image says what it shows ("人物の写真") */
const SECTION_PARTS: readonly (FieldKind | 'cta' | 'url')[] = [
  'heading',
  'subheading',
  'items',
  'cta',
  'ctaLabel',
  'ctaAction',
];
const MOVES = STRUCTURE.find(([k]) => k === 'move')![1];
/** The section as a whole is moved, hidden or removed */
const WHOLE = new RegExp(
  STRUCTURE.filter(([k]) => k !== 'add' && k !== 'show')
    .map(([, re]) => `(?:${re.source})`)
    .join('|'),
  'i',
);

/** A section of the site */
export interface SiteSection {
  heading: string;
  type: SectionKind;
}

export const norm = (v: unknown) =>
  String(v ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .replace(/^[\s「『"“'‘]+|[\s」』"”'’]+$/g, '')
    .trim();
/** A text of the site as somebody quotes it: a line break set by hand is no part of the wording (T-122) */
export const quoted = (v: unknown) => norm(oneLine(String(v ?? '')));
/** Two letters of the same script: no edge of a word between them ("新製品", "restart"). A Latin plural counts as the same word */
const SAME_SCRIPT =
  /^(?:[\p{Script=Han}々〆]{2}|[\p{Script=Katakana}ー]{2}|\p{Script=Hangul}{2}|[\p{Script=Latin}\d]{2})$/u;
export const nameKey = (v: string) =>
  quoted(v)
    .toLowerCase()
    .replace(/(?<=[a-z]{3})s\b/g, '');
const isWord = (text: string, at: number, end: number) =>
  // A Korean particle is attached to the name
  !(/[가-힣]/.test(text[end - 1] ?? '') ? [at] : [at, end]).some((i) =>
    SAME_SCRIPT.test(text.slice(Math.max(0, i - 1), i + 1)),
  );
export function hasName(text: string, name: string, atEnd = false): boolean {
  if (!name || (atEnd && !text.endsWith(name))) return false;
  for (let i = atEnd ? text.length - name.length : text.indexOf(name); i >= 0; ) {
    if (isWord(text, i, i + name.length)) return true;
    i = atEnd ? -1 : text.indexOf(name, i + 1);
  }
  return false;
}

/** The headings that name a section: no word for a type ("特長") and no title of a page. The longest one first */
const nameHeadings = (sections: readonly SiteSection[], titles: readonly string[]) =>
  sections
    .map((x) => ({ ...x, heading: quoted(x.heading) }))
    .filter((x) => x.heading.length > 1 && !sectionNamed(x.heading))
    .filter((x) => !titles.some((t) => nameKey(t) === nameKey(x.heading)))
    .sort((a, b) => b.heading.length - a.heading.length);
type PushPiece = (k: string, p: Piece) => string;
interface Marks {
  pieces: Piece[];
  push: PushPiece;
  restore: (x: string) => string;
  headings: readonly SiteSection[];
}
/** Whether the names of sections are read at this place. Next to a verb of adding they can be what is added, or where */
type ReadsNames = (all: string, at: number, end: number) => boolean;
/** The clause around a place. Its verb is the last one before the place in English, and the first one after it in Japanese and Korean */
const clauseAt = (all: string, at: number, end: number) => {
  const before = /[^。.!?;\n]*$/.exec(all.slice(0, at))![0];
  const after = /^[^。.!?;\n]*/.exec(all.slice(end))![0];
  if (langOf(before + after) !== 'en') {
    const next = [...after.matchAll(SOV_CLAUSE_END)][0];
    const rest = next ? after.slice(0, next.index + next[0].length) : after;
    return { en: false, before: sovClause(before), after: rest };
  }
  const plain = before.replace(MARK, (m) => ' '.repeat(m.length));
  const verb = [...plain.matchAll(EN_CHANGES_OR_KEEPS)].at(-1);
  return { en: true, before: before.slice(verb?.index ?? 0), after: after.replace(EN_NEXT, '') };
};
/** "Add an item to the FAQ and hide the "About us" section": this clause changes something that is there, or leaves it alone */
const changesHere: ReadsNames = (all, at, end) => {
  const { en, before, after } = clauseAt(all, at, end);
  if (!en) {
    const clause = words(after);
    return (
      !ADD_VERB.test(clause) && (SOV_NAMED_OBJECT.test(after) || SOV_KNOWN_CHANGE.test(clause))
    );
  }
  const own = words(`${before} ${after}`).match(EN_CHANGES_OR_KEEPS)?.[0] ?? '';
  return (
    EN_CHANGES_WHOLE.test(own) ||
    EN_KEEPS.test(own) ||
    /\bmak(?:e|ing)\s+(?:the|our|your|this)\s+$/i.test(before)
  );
};
const markHeadings = (
  s: string,
  headings: readonly SiteSection[],
  push: PushPiece,
  reads: ReadsNames,
) =>
  headings.reduce(
    (text, { heading: name, type }) =>
      text.replace(
        new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
        (m: string, at: number, all: string) =>
          isWord(all, at, at + m.length) && reads(all, at, at + m.length)
            ? push('S', { term: { k: 'S', type, name }, text: m })
            : m,
      ),
    s,
  );
/** The noun after a name */
const SOV_NAME_NOUN = `\\s*(?:(?:の|という|의|이?라는)?\\s*${SOV_SECTION_NOUN})`;
/** The name is what the clause is about, whatever its verb is */
const SOV_NAMED_OBJECT = new RegExp(`^(?:${SOV_NAME_NOUN})?\\s*(?:を|は|も|[을를은는도])`);
const QUOTED_SECTION: RegExp[] = [
  new RegExp(`^(?:${SOV_NAME_NOUN}|\\s+${EN_SECTION_NOUN}\\b)`, 'i'),
  new RegExp(`\\b${EN_SECTION_NOUN}\\s+(?:(?:called|named|titled)\\s+)?$`, 'i'),
];
const QUOTED_WHOLE: RegExp[] = [
  /^\s*(?:[をは、,]|[을를은는])\s*[^、。]{0,12}(?:削除|消|隠|非表示|移動|삭제|숨|옮)/,
  /\b(?:delete|remove|hide|move)\s+(?:the\s+)?$/i,
];
/** The quoted text is what to write ("「A」に", 'to "A"'), or the wording to replace ("「A」を「B」に") */
const QUOTED_WORDING: RegExp[] = [
  new RegExp(
    `^\\s*(?:に|へ|と|って|로|으로|라고|이?라는|(?:を|[을를])[^、。]{0,6}${R}|(?:to|into|with)\\b)`,
  ),
  /(?:\b(?:to|as|into|with|says?|saying|reads?|reading)|[:：=])\s*$/i,
];
/**
 * Next to a section noun, or when the whole is moved, hidden or removed, a quoted text names a section ("「お客様の声」の部品", 'Delete
 * "Testimonials"'). The heading of a section does so everywhere, unless it is a wording to write or to replace
 */
const markQuotedNames = (
  s: string,
  headings: readonly SiteSection[],
  pieces: Piece[],
  push: PushPiece,
  reads: ReadsNames,
) =>
  s.replace(new RegExp(R, 'g'), (m: string, at: number, all: string) => {
    if (!reads(all, at, at + m.length)) return m;
    const { text, quote } = pieces[Number(/\d+/.exec(m)![0])]!;
    const hit = headings.find((x) => nameKey(x.heading) === nameKey(text));
    const is = ([after, before]: RegExp[]) =>
      after!.test(all.slice(at + m.length)) || before!.test(all.slice(0, at));
    const clause = clauseAt(all, at, at + m.length);
    const whole = is(QUOTED_WHOLE) && !new RegExp(F).test(clause.before + clause.after);
    const known = hit || USUAL_NAME.test(text);
    if (!is(QUOTED_SECTION) && !whole && !(known && !is(QUOTED_WORDING))) return m;
    const [name, type] = [hit?.heading ?? text, hit?.type ?? 'text'];
    return push('S', { term: { k: 'S', type, name }, text, quote });
  });
/** "フォームの見出し", "the menu heading": these own no heading, button or image, so they stand for a section */
const OWNS_NO_PART: readonly (FieldKind | 'cta' | 'url')[] = [
  'price',
  'form',
  'navigation',
  'scene',
];
function plainNames(
  s: string,
  pieces: Piece[],
  restore: (x: string) => string,
  reads: ReadsNames,
): string {
  const field = (m: string) => {
    const t = pieces[Number(/\d+/.exec(m)![0])]!.term;
    return t?.k === 'F' ? t.field : null;
  };
  const owner = (m: string, part: string) =>
    OWNS_NO_PART.includes(field(m)!) &&
    field(part) !== 'items' &&
    SECTION_PARTS.includes(field(part)!)
      ? restore(m)
      : m;
  return s
    .replace(
      new RegExp(`${F}(?=${SOV_NAME_NOUN}|\\s+${EN_SECTION_NOUN}\\b)`, 'gi'),
      (m: string, at: number, all: string) =>
        ['price', 'image', 'body'].includes(field(m)!) && reads(all, at, at + m.length)
          ? restore(m)
          : m,
    )
    .replace(
      new RegExp(`(${F})(\\s*(?:の|의)\\s*[^\\s、。\uE000]{0,6}|\\s+(?:[a-z]+\\s+)?)(${F})`, 'gi'),
      (m: string, f: string, by: string, part: string, at: number, all: string) =>
        reads(all, at, at + m.length) ? owner(f, part) + by + part : m,
    )
    .replace(
      new RegExp(`(${F})(\\s+(?:of|in|on)\\s+(?:${EN_OWNER_DET}\\s+)?)(${F})`, 'gi'),
      (m: string, part: string, by: string, f: string, at: number, all: string) =>
        reads(all, at, at + m.length) ? part + by + owner(f, part) : m,
    );
}

/** What makes a name the owner of a part or the object of the change */
const SOV_OWNS = new RegExp(
  `^(?:${SOV_NAME_NOUN})?\\s*(?:(?:の|의)?\\s*${F}|(?:の|의)\\s*${NAME_MARK})`,
);
const SOV_ACTED = new RegExp(
  `^(?:${SOV_NAME_NOUN})?\\s*(?:[をはも、,:：]|[을를은는도만](?=[\\s,]|$)|だけ|のみ|$|削除|非表示|移動|삭제|이동)`,
);
/** Another verb before the last one: what stands in front of it is its object ("商品名を入れて削除して", "세일을 위해 삭제해") */
const SOV_VERB_BEFORE =
  /(?:[しっいえけめべれせねげきびちりじみ]て|[んい]で(?!す)|위해|통해|[^에]서|[고며])[\s、]*(?=[^\s、くほ下欲い싶])/;
const SOV_LISTED = /(?:と|や|および|及び|または|・|、|[와과,]|이?랑|하고|및)\s*$/;
/** "最後のお客様の声", "두 번째 고객 후기": one of the things in the section */
const SOV_ONE_OF = /(?:(?:最[初後]|目|前|次)の|번째|첫|마지막|다음)\s*$/;
const EN_OWNS = new RegExp(`^(?:['’]s?)?(?:\\s+${EN_SECTION_NOUN}(?:['’]s)?)?\\s+${F}`, 'i');
const EN_OF = new RegExp(
  `${F}\\s+(?:of|in|on|for|from|behind)\\s+(?:${EN_OWNER_DET}\\s+)?(?:${EN_SECTION_NOUN}\\s+)?$`,
  'i',
);
const EN_ACTED = new RegExp(
  `\\b(?!us(?:e|es|ing)\\b)(?:${EN_VERBS.join('|')})\\s+(?:(?:${EN_OWNER_DET}|whole|entire|${EN_SECTION_NOUN})\\s+)*$`,
  'i',
);
/** A clause that is only a place: "In the testimonials section, change …", "お客様の声の部品で、…" */
const NAME_PLACE = new RegExp(
  `^\\W*(?:(?:in|on|for)\\s+(?:${EN_OWNER_DET}\\s+)?(?:${EN_SECTION_NOUN}\\s+)?${S_MARK}(?:\\s+${EN_SECTION_NOUN})?|${S_MARK}${SOV_NAME_NOUN}\\s*(?:で|에서)(?:は|는)?)[\\s、,:：]*$`,
  'i',
);
const EN_ONE_MORE = new RegExp(
  `^\\W*(?:and|or|plus|&)\\s+${EN_OWNER_DET}\\s+(?:[\\w'’-]+\\s*){1,4}$`,
  'i',
);
const EN_LISTED_NAME = /^(?:\s+(?:sections?|blocks?))?\s*(?:,(?!\s*please)|(?:and|or|&)\b|&)/i;

/** The clause changes the section with the name at this place, or a part of it */
function isTarget(u: Unit, at: number, end: number): boolean {
  const [before, after] = [u.text.slice(0, at), u.text.slice(end)];
  if (NAME_PLACE.test(u.text)) return true;
  if (u.pol !== 'change' || u.except || u.where) return false;
  const field = new RegExp(F).test(u.text);
  if (u.lang === 'en')
    return (
      !EN_LISTED_NAME.test(after) &&
      (EN_OWNS.test(after) || EN_OF.test(before) || (!field && EN_ACTED.test(before)))
    );
  if (SOV_LISTED.test(before) || SOV_ONE_OF.test(before)) return false;
  // "고객 후기 섹션의 / 제목을": the part can begin the next clause
  if (SOV_OWNS.test(/[の의]\s*$/.test(after) ? after + (u.follow ?? '') : after)) return true;
  return !field && SOV_ACTED.test(after) && !SOV_VERB_BEFORE.test(after);
}

/** "メニューによくある質問を追加して", "Add the features to the menu": the sections that go into the menu */
const SOV_IN_MENU = `(?<menu>${F})\\s*(?:(?:の|의)?\\s*(?:中|なか|内|안|속)\\s*)?(?:に|へ|에)(?:は|も|는|도)?`;
const SOV_TYPED = `(?:${S_MARK}|${F})(?:\\s*(?:の\\s*)?${SOV_SECTION_NOUN})?`;
const SOV_TYPED_NEXT = `${SOV_TYPED}\\s*(?:と|や|・|、|および|와|과|하고|및)\\s*`;
// Read from its first part only. From every part again, a list of hundreds would take seconds
const SOV_TYPED_LIST = `(?=\uE000)(?<!${SOV_TYPED_NEXT})(?<list>(?:${SOV_TYPED_NEXT})*${SOV_TYPED})\\s*(?:を|も|을|를|도)`;
const SOV_MENU_ITEMS = [
  `${SOV_IN_MENU}\\s*${SOV_FILL}${SOV_TYPED_LIST}`,
  `${SOV_TYPED_LIST}\\s*${SOV_FILL}${SOV_IN_MENU}`,
];
const EN_TYPED = `(?:${S_MARK}|${F})(?:\\s+${EN_SECTION_NOUN})?`;
const INTO_MENU = [
  ...SOV_MENU_ITEMS,
  `(?<list>(?:${EN_TYPED}\\s*(?:,|and\\b|&)\\s*(?:${EN_OWNER_DET}\\s+)?)*${EN_TYPED})\\s+(?:to|into|in|on|onto)\\s+(?:${EN_OWNER_DET}\\s+)?(?:[a-z]+\\s+)?(?<menu>${F})`,
].map((re) => new RegExp(re, 'gi'));
/** The sections in a match of the patterns above. A form is a section too. None when anything else is in the list ("メニューに項目を") */
function menuSections(m: { list?: string; menu?: string }, pieces: Piece[]): number[] {
  const at = (x: string) => Number(/\d+/.exec(x)![0]);
  const is = (i: number, field: FieldKind) => {
    const t = pieces[i]!.term;
    return t?.k === 'F' && t.field === field;
  };
  if (!is(at(m.menu!), 'navigation')) return [];
  const list = [...m.list!.matchAll(MARK)].map((x) => at(x[0]));
  return list.every((i) => pieces[i]!.term?.k === 'S' || is(i, 'form')) ? list : [];
}
const inMenu = (text: string, pieces: Piece[]): number[] =>
  INTO_MENU.flatMap((re) =>
    [...text.matchAll(re)].flatMap(({ groups }) => menuSections(groups!, pieces)),
  );

/** The sections that a clause names by another word than a type: what it changes, and a name in any other place */
function namesIn(
  u: Unit,
  ctx: Ctx,
  isPage: (head: string, ahead: boolean) => boolean,
): { names: OwnerName[]; unread: string | null } {
  const { pieces, headings, adds, restore } = ctx;
  const verbs = words(ctx.s);
  // A part can't be laid next to a section (見出し「速い」を「私たちについて」の上に置いて)
  const laysSection = LAYS.test(verbs) && !new RegExp(F).test(u.text);
  const own = [...u.text.matchAll(MARK)].flatMap((m) => {
    const { term, text } = pieces[Number(m[2])]!;
    const place = m[1] === 'P';
    // A place only counts for a move or an addition ('Change the heading above "Testimonials"')
    if (place && (adds || MOVES.test(verbs) || laysSection)) return [];
    const name = term?.k === 'S' ? term.name : place && !term ? text : undefined;
    return name ? [{ name, at: m.index, end: m.index + m[0].length, place }] : [];
  });
  const names: OwnerName[] = own
    .filter((x) => !x.place && isTarget(u, x.at, x.end))
    .map(({ name, at, end }) => {
      const [before, after] = [u.text.slice(0, at), u.text.slice(end)];
      const noun = QUOTED_SECTION[0]!.test(after) || QUOTED_SECTION[1]!.test(before);
      return { name, said: name, sure: true, ...(noun ? {} : { bare: true }) };
    });
  const keep = u.pol === 'keep';
  const plainNames = !own.length && !ctx.addedBefore && (!keep || ctx.lone);
  if (plainNames && u.pol === 'change') names.push(...namedTargets(u, ctx, isPage));
  /** "The partners section is outdated. Delete it." */
  const stated = plainNames ? namedTargets(u, ctx, isPage, !keep).filter((o) => o.sure) : [];
  // Every name has to be read: a heading, or a usual name of a section. Next to an addition the headings are marked only in the clauses that
  // change something, and only those count
  if (adds && (keep || (!u.pol && !own.length))) return { names, unread: null };
  const said = names.filter((o) => o.sure).map((o) => nameKey(o.said));
  const plain = u.text.replace(MARK, (_m, k: string, i: string) =>
    /[RTP]/.test(k) ? ' ' : restore(pieces[Number(i)]!.text),
  );
  const known = [
    ...own.map((x) => x.name),
    ...stated.map((o) => o.name),
    ...(adds ? headings.map((x) => x.heading) : []).filter((x) =>
      hasName(nameKey(plain), nameKey(x)),
    ),
    ...(plain.match(USUAL_NAMES) ?? []),
  ];
  const unread = known.find((x) => !said.some((o) => hasName(o, nameKey(x))));
  return { names, unread: unread ?? null };
}

/** The names of what a clause changes ("お客様の声の見出しを", "the heading of our services", "후기 제목을") */
function namedTargets(
  u: Unit,
  { pieces, restore, headings }: Ctx,
  isPage: (head: string, ahead: boolean) => boolean,
  /** Only a section that the clause says something about */
  stated = false,
): OwnerName[] {
  const names: OwnerName[] = [];
  const partOf = (field?: string) => {
    const t = field ? pieces[Number(/\d+/.exec(field)![0])]!.term : undefined;
    return t?.k === 'F' ? t.field : null;
  };
  /**
   * An unknown word is a name with a section noun, as the owner of a part that only a section has, or when the whole is moved, hidden or
   * removed. "製品の画像" and "商品の説明" are about the content. `loose`: it only stands next to the part ("the big button", "비슷하게 제목을")
   */
  const isName = (name: string, noun: boolean, field?: string, loose = false) => {
    const part = partOf(field);
    const type = ownerType(name);
    // "the order of the feature items": the word describes the items
    const own = !!type && part !== 'layout' && !(loose && part === 'items');
    if (noun || own || USUAL_NAME.test(name)) return true;
    if (headings.some((x) => hasName(nameKey(x.heading), nameKey(name)))) return true;
    if (loose && !(u.lang === 'en' && EN_BARE_NAME.test(name))) return false;
    return part
      ? SECTION_PARTS.includes(part) && !['home', 'product'].includes(pageKind(name) ?? '')
      : WHOLE.test(words(u.text));
  };
  const push = (
    name: string | null,
    said: string,
    noun = false,
    field?: string,
    ahead = false,
    loose = false,
  ) => {
    if (isPage(said, ahead)) return;
    const sure = !!name && isName(name, noun, field, loose);
    const bare = !noun && !field;
    const button = !noun && !!partOf(field)?.startsWith('cta');
    names.push({
      name: name ?? '',
      said: restore(said).trim(),
      sure,
      ...(bare && { bare }),
      ...(button && { button }),
    });
  };
  const fields = stated ? [] : [...u.text.matchAll(new RegExp(F, 'g'))];
  if (u.lang === 'en') {
    /** With a section noun a place or a number is a name too ("the second section"): the contract asks which one is meant */
    const read = (list: string, head: string, field?: string, before = false) => {
      const all = list.trim().split(/\s+/);
      const stops = all.map((w) => EN_NAME_STOP.test(w));
      const said = before
        ? all.slice(stops.lastIndexOf(true) + 1)
        : all.slice(0, stops.includes(true) ? stops.indexOf(true) : undefined);
      const words = said.map((w) => w.replace(/['’]s?$/, '')).filter((w) => !EN_SAME.test(w));
      // "the first testimonial" is one of the things in the section
      if (EN_ONE_OF.test(words[0] ?? '') && !SECTION_NOUN.test(words.at(-1)!)) return;
      // "Make the sections shorter": the name stands in front of the noun
      const at = words.findIndex((w) => SECTION_NOUN.test(w));
      const noun = at > 0;
      const name = noun ? words.slice(0, at) : words.filter((w) => !SECTION_NOUN.test(w));
      if (!name.every((w) => ANY_SECTIONS.test(w)))
        push(
          enOwner(name) ?? (noun ? words.join(' ') : null),
          head + said.join(' '),
          noun,
          field,
          false,
          before && !/['’]s?\s*$/.test(list),
        );
    };
    for (const m of fields) {
      const before = EN_OWNER_BEFORE.exec(u.text.slice(0, m.index));
      if (before) read(before[1]!, u.text.slice(0, m.index - before[1]!.length), m[0], true);
      const end = m.index + m[0].length;
      const of = EN_OF_OWNER.exec(u.text.slice(end));
      if (of) read(of[1]!, u.text.slice(0, end) + of[0], m[0]);
    }
    const object = fields.length
      ? null
      : stated
        ? EN_STATED.exec(u.text)
        : (EN_CHANGED.exec(u.text) ?? EN_PASSIVE.exec(u.text));
    if (object) read(object[1]!, u.text.slice(0, object.index) + object[0]);
    return names;
  }
  /** The text up to the field or the verb. "無料相談の予約ボタン": what stands between the owner and the part is left out */
  const read = (all: string, field?: string, ahead = false) => {
    const text = field ? all.replace(SOV_OWNED_WORD, '$1') : all;
    const owned = text.replace(/\s*(?:の|의)?\s*$/, '');
    const bare = owned.replace(SOV_NOUN_END, '');
    const said = bare.replace(SOV_OWNER_NOUN, '');
    if (!said.trim() || SOV_THIS.test(text.slice(0, said.length + 1)) || SOV_SAME.test(bare))
      return;
    // "古い部品", "選んだ部品", "큰 제목": an adjective or a verb. In Korean it ends in ㄴ
    const last = bare.trimEnd().at(-1)!;
    const modifies =
      u.lang === 'ko'
        ? (last.charCodeAt(0) - 0xac00) % 28 === 4
        : bare !== owned && /[いなただるうくすつむぐぶ]/.test(last);
    if (modifies && !USUAL_NAME.test(said.trim())) return push(null, said);
    const o = sovOwner(said, u.lang === 'ko' ? 'ko' : 'ja');
    if (!o || ANY_SECTIONS.test(said.trim())) return;
    const place = bare === owned ? null : o.name + text.slice(said.length, owned.length);
    const loose = !!field && !/[の의]\s*$/.test(text);
    push(o.sure ? o.name : place, said, !!place, field, ahead, loose);
  };
  for (const m of fields) {
    const head = u.text.slice(0, m.index);
    // A new clause can begin at the field ("…추가하고 고객 후기의 / 제목을")
    const ahead = !head.trim();
    const text = ahead ? (u.lead ?? '') + head : head;
    // "…추가하고 제목을": a verb or a particle stands before the field, not a name
    if (
      /[の의]\s*$/.test(text) ||
      SOV_OWNED_WORD.test(text) ||
      (/\s$/.test(text) && !/[을를은는에도만며면서고해로]\s+$/.test(text))
    )
      read(text, m[0], ahead);
  }
  const object = fields.length ? null : (stated ? SOV_STATED : SOV_CHANGED).exec(u.text);
  if (object && (stated || !SOV_VERB_BEFORE.test(u.text.slice(object[0].length)))) read(object[1]!);
  return names;
}

/** "料金の部品の項目を", "the pricing section's item", "Pricing section: …": a section noun stands between the name and the part */
const OWNING_FIELD = new RegExp(
  `${F}(?=(?:\\s*(?:の|의))?\\s*${SOV_SECTION_NOUN}\\s*(?:(?:の|의)\\s*)?(?:(?:${SOV_NEW}|${NAME_MARK}\\s*(?:の|という|이?라는)?)\\s*)?${F}|\\s+${EN_SECTION_NOUN}(?:(?:['’]s)?\\s+(?:(?:next|new|other|another|first|last)\\s+)?${F}|\\s*[:：]))`,
  'gi',
);

/**
 * A known word in the name of an owner becomes plain text again ("料金に項目を追加して", "Add an item to the pricing section"): it isn't a
 * field to change
 */
function plainOwners(s: string, pieces: Piece[], restore: (x: string) => string): string {
  const name = (m: string, noun: boolean): string => {
    const t = pieces[Number(/\d+/.exec(m)![0])]!.term;
    return t?.k === 'F' && OWNER_FIELDS.includes(t.field) && (noun || t.field === 'price')
      ? restore(m)
      : m;
  };
  const adds = (at: number, all: string) => ADD_VERB.test(words(sentenceAt(all, at)));
  return s
    .replace(
      new RegExp(
        `(${F})([^${SOV_NAME_STOP}]{0,12}?(?:\\s*${SOV_SECTION_NOUN})?\\s*)(?=に|へ(?!\\s*の)|에(?![가-힣]))`,
        'g',
      ),
      (m: string, f: string, rest: string, at: number, all: string) =>
        adds(at, all) ? name(f, new RegExp(`${SOV_SECTION_NOUN}\\s*$`).test(rest)) + rest : m,
    )
    .replace(
      new RegExp(
        `(\\b(to|into|in|inside|within|on|for)\\s+(?:${EN_OWNER_DET}\\s+)?)(${F})(\\s+${EN_SECTION_NOUN}\\b)?`,
        'gi',
      ),
      (m: string, lead: string, by: string, f: string, noun = '', at: number, all: string) =>
        adds(at, all) && (noun || /to$/i.test(by)) ? lead + name(f, !!noun) + noun : m,
    )
    .replace(OWNING_FIELD, (f: string, at: number, all: string) =>
      adds(at, all) ? name(f, true) : f,
    );
}

const VERB: Record<Lang, RegExp> = { en: EN_CHANGE, ja: JA_CHANGE, ko: KO_CHANGE };
/** The clause without its marks (a quoted wording or a field name is not a verb) */
const words = (x: string) => x.replace(MARK, ' ');
/** "Delete 特長": the verb tells the language, a name can be in another one */
const langOf = (text: string): Lang => {
  const plain = words(text);
  const script = /[가-힯ᄀ-ᇿ]/.test(plain) ? 'ko' : /[぀-ヿ㐀-鿿]/.test(plain) ? 'ja' : 'en';
  return !VERB[script].test(plain) && EN_CHANGE.test(plain) ? 'en' : script;
};

/** Japanese and Korean: the first verb after this unit is an add verb ("特長に「A」という" + "項目を追加して") */
function addsAhead(u: Unit): boolean {
  if (!u.follow || !u.lang || VERB[u.lang].test(words(u.text))) return false;
  const verb = VERB[u.lang].exec(words(u.follow));
  const add = ADD_VERB.exec(words(u.follow));
  return !!verb && !!add && add.index <= verb.index;
}

/** English: a list item that names a section with an article or a section noun ("and a features section", "and FAQ sections") */
const EN_COORD_SECTION = new RegExp(
  `^(?:\\s|,|/|&|\\b(?:and|or|plus|also|the|its|our|this|that|a|an|another|one|two|three|new|both|as\\s+well(?:\\s+as)?|too|${EN_SECTION_NOUN})\\b|${S_MARK})*$`,
  'i',
);

/**
 * A section word in the name of the page that receives something ("事例のページに特長を追加", "Add a FAQ to the case studies
 * page") is not a section: put the word back, so that only the page is read
 */
function pageNames(sentence: string, lang: Lang, restore: (x: string) => string): string {
  return sentence.replace(new RegExp(S_MARK, 'g'), (m: string, at: number) => {
    const before = sentence.slice(0, at);
    const after = sentence.slice(at + m.length);
    const first = (x: string, re: RegExp) => re.exec(words(x))?.index ?? -1;
    if (lang !== 'en') {
      if (!SOV_PAGE_NAME.test(after) || sovRole(null, '', after).role === 'created') return m;
      const add = first(after, ADD_VERB);
      return add >= 0 && add <= first(after, VERB[lang]) ? restore(m) : m;
    }
    if (!/^\s*(?:landing\s+)?pages?\b/i.test(after)) return m;
    if (!/\b(?:to|on|onto|in|into|of|from)\s+(?:(?:the|our|your|this|its)\s+)?$/i.test(before))
      return m;
    // The verb that this page belongs to: the last one before it, or the first one after it
    const all = [...words(before).matchAll(new RegExp(EN_CHANGE.source, 'gi'))].at(-1)?.[0];
    const verb = all ?? EN_CHANGE.exec(words(after))?.[0];
    return verb && ADD_VERB.test(verb) ? restore(m) : m;
  });
}

/**
 * A unit without a verb that only says where something is added ("In the features section, add …", "特長に並べる項目を追加")
 * belongs to the add clause next to it: its section is the owner (P1-C-001). A unit that only mentions a section ("In
 * addition to the features section, …") asks for nothing: its section words are put back
 */
function joinAddClause(
  units: Unit[],
  { pieces, restore, headings }: Pick<Marks, 'pieces' | 'restore' | 'headings'>,
): Unit[] {
  const said = (u: Unit) => u.predText ?? u.text;
  const hasVerb = (u: Unit) => u.pol !== null && VERB[u.lang ?? 'en'].test(words(said(u)));
  const isOwner = (o: OwnerName) =>
    o.sure || headings.some((x) => hasName(nameKey(o.said), nameKey(x.heading), true));
  return units.map((u, i): Unit => {
    const place = u.lang === 'en' && EN_IN_QUOTED.test(u.text);
    if (u.except || u.pol === 'keep' || (!place && /\uE000[FBR]\d+\uE001/.test(u.text))) return u;
    const besides = u.pol === 'change' && /加えて?\s*$/.test(u.text);
    if (u.pol !== null && !besides && !place) return u;
    // "고객 후기 섹션을 정리하고 …에 이미지를 추가해 주세요": a verb of its own, so the section receives nothing
    if (u.lang === 'ko' && /[을를]\s*[가-힣\s]+고\s*$/.test(words(u.text))) return u;
    // The same for "Get rid of the FAQ and add …"
    if (u.lang === 'en' && says(u) && !EN_COORD_SECTION.test(u.text) && !enOnlyOwner(u.text, false))
      return u;
    const later = units.slice(i + 1).find(hasVerb);
    const earlier = u.lang === 'en' ? units.slice(0, i).reverse().find(hasVerb) : undefined;
    const host = earlier ?? later;
    if (!host || host.pol !== 'change' || !ADD_VERB.test(words(said(host)))) return u;
    // "Add an item to the features and FAQ sections": the list goes on with one more owner (or a new section). After a
    // section to add ("Add a FAQ section and a features section") the second one stays unread, and the contract asks
    if (earlier && (EN_COORD_SECTION.test(u.text) || enOnlyOwner(u.text, false))) {
      const first = { ...earlier, text: said(earlier) };
      const roles = clauseSections(first, pieces, restore);
      const owned =
        [...roles.byMark].at(-1)?.[1].role === 'owner' ||
        namedOwners(first, pieces, restore, roles).names.some((o) => o.sure);
      return owned ? { ...u, pol: 'change', predText: said(host), listed: true } : u;
    }
    const named = clauseSections(u, pieces, restore);
    const { byMark, plain } = named;
    const roles = [...byMark.values(), ...(plain ? [plain] : [])];
    if (byMark.size && roles.every((r) => r.role === 'mentioned'))
      return { ...u, pol: null, text: u.text.replace(new RegExp(S_MARK, 'g'), restore) };
    const owner =
      roles.some((r) => r.role === 'owner' && r.bound) ||
      namedOwners(u, pieces, restore, named).names.some(isOwner);
    if (besides || !owner) return u;
    return { ...u, pol: 'change', predText: said(host), where: true };
  });
}

// ---- What a new button says and where it leads ----

const isCtaField = (x: FieldKind) => x === 'ctaLabel' || x === 'ctaAction';
/** The word for the label of a button, next to the quoted wording ('with the text "…"', "文言が「…」", "문구가 "…"") */
const LABEL_WORD = /^(?:text|copy|文章|テキスト|コピー|説明文?|텍스트|문구)$/i;
const LABEL_NOUN: RegExp[] = [
  new RegExp(
    `${F}[^.;!?\\n\uE000]*\\b(?:with|has|having|bearing)\\s+(?:the\\s+|a\\s+)?${F}\\s*(?::|=|of|saying|reading)?\\s*${NAME_MARK}`,
    'gi',
  ),
  new RegExp(
    `${F}\\s*(?:が|は|:)\\s*${NAME_MARK}\\s*(?:の|で|と(?:いう|書|なって)?)[^。、,\uE000]*${F}`,
    'g',
  ),
  new RegExp(
    `${NAME_MARK}\\s*(?:という|の|と(?:書|入)[^\uE000]{0,6})\\s*${F}\\s*(?:の|が(?:ある|入った|付いた))?\\s*${F}`,
    'g',
  ),
  new RegExp(
    `${F}\\s*(?:가|이|는|은|:)\\s*${NAME_MARK}\\s*(?:인|이고|라고\\s*(?:된|적힌|쓰인)|로\\s*된)[^.,\uE000]*${F}`,
    'g',
  ),
  new RegExp(
    `${NAME_MARK}\\s*(?:이?라는|이?란)?\\s*${F}\\s*(?:의|가\\s*(?:있는|적힌|들어간))?\\s*${F}`,
    'g',
  ),
];
/** The words before a name that make it the target of a link ("a link to" is a noun: what follows can receive it) */
const EN_LINK_WORDS =
  "(?:(?<!\\b(?:a|an|the|another|new|one)\\s)\\b(?:link\\w*|point\\w*|go(?:es|ing)?|lead\\w*|direct\\w*|send\\w*|rout\\w*|redirect\\w*|navigat\\w*|jump\\w*|scroll\\w*|tak(?:e|es|ing)|bring\\w*|connect\\w*)\\s+(?:(?!(?:and|or|that|which|with|button|buttons|cta)\\b)[\\w'’-]+\\s+){0,2}?(?:to|towards?|into)\\s+(?:(?:the|our|your|its|this|a|an)\\s+)?|\\bopen(?:s|ing)?\\s+(?:(?:the|our|your|its|this|a|an)\\s+)?)";
const EN_LINK_TO = new RegExp(`${EN_LINK_WORDS}$`, 'i');
const EN_CHANGED_LINK =
  /\b(?:button|cta)(?:'s)?\s+(?:link|links?\s+target|destination|target|go|point|lead)\s+to\s+(?:the\s+|our\s+)?$|\b(?:link|point|connect)\s+(?:it|this|that)\s+(?:to|at)\s+(?:the\s+|our\s+)?$/i;
/** The words after a name that make it the target of a link (each optional word takes the space behind it, so that a long gap stays fast) */
const SOV_LINKED =
  /^\s*(?:(?:(?:の\s*)?(?:ページ|頁|部品|セクション|ブロック)|페이지|섹션|블록)\s*)?(?:(?:に|へ)\s*(?:リンク(?=\s*(?:す|し|さ|で|可|$|[、。]))|つなが|つなげ|繋|飛|遷移|ジャンプ|誘導|(?:移動(?:する|できる)|行(?:く|ける)|い(?:く|ける)|進(?:む|める)|案内する)\s*(?:新しい\s*)?(?:ボタン|CTA|リンク))|へ\s*の\s*リンク|(?:を|が)\s*(?:開く|ひらく)|(?:으로|로)\s*(?:바로\s*)?(?:연결|링크|이동|가는|넘어가)|(?:으로|로)의\s*(?:링크|버튼)|(?:을|를)\s*여는)/;
/** The words between the name of a section and the button that leads to it ("特長<にリンクする>ボタン", "특징<으로 연결되는> 버튼") */
const SOV_LINK_WORDS = `\\s*(?:(?:(?:の\\s*)?(?:部品|セクション|ブロック)|섹션|블록)\\s*)?(?:(?:に|へ)\\s*(?:リンク(?:する|した|している|できる)|つなが(?:る|った|っている)|繋が(?:る|った|っている)|飛(?:ぶ|べる)|(?:遷移|ジャンプ|誘導|移動)(?:する|できる)|行(?:く|ける)|進(?:む|める))|へ\\s*の|(?:으로|로)\\s*(?:바로\\s*)?(?:(?:연결|링크)(?:되는|된|하는)|이동(?:하는|되는)|가는|넘어가는))\\s*(?:${NAME_MARK}\\s*(?:(?:という|の|이?라는)\\s*)?)?`;
const SOV_LINK_MODIFIER = new RegExp(`^${SOV_LINK_WORDS}$`);
/** "Instagramにリンクしている青いボタン": the link tells which button is meant */
const SOV_LINKED_BUTTON = new RegExp(`^${SOV_LINK_WORDS}[^、。，．,.]{0,12}?(?:ボタン|CTA|버튼)`);
const SOV_LINK_PHRASE = new RegExp(`${S_MARK}${SOV_LINK_WORDS}(?=${F})`, 'g');
/** "「製品」へのボタン": what the button leads to, unless the name can hold the button itself ("メインビジュアルへのボタンを追加") */
const SOV_BUTTON_TO =
  /^\s*(?:(?:の\s*)?(?:ページ|頁|部品|セクション|ブロック)\s*)?へ\s*の\s*[^。．、,，！？!?\n]{0,12}?(?:ボタン|CTA)/;
const linksTo = (lang: Lang, before: string, after: string) =>
  lang === 'en' ? EN_LINK_TO.test(before) : SOV_LINKED.test(after);

/** The names of the fields marked in a text */
const fieldNames = (x: string, pieces: Piece[]) =>
  [...x.matchAll(MARK)].flatMap((m) => {
    const t = pieces[Number(m[2])]!.term;
    return m[1] === 'F' && t?.k === 'F' ? [t.field] : [];
  });

// The name of a destination in English: up to four words, up to a word that starts something else
const EN_NAME_END =
  '(?:and|or|but|that|which|who|where|when|so|with|without|in|on|at|from|for|by|as|if|then|instead|now|please|too|also|label(?:l?ed)?|called|named|saying|titled|reading|below|above|under|over|before|after|inside|to|via|using)\\b';
const EN_NAME = `((?!${EN_NAME_END})[A-Za-z0-9+][\\w'’&.+-]*(?:\\s+(?!${EN_NAME_END})[\\w'’&.+-]+){0,3})`;
const EN_LINK_NAMES: RegExp[] = [
  new RegExp(`${EN_LINK_WORDS}${EN_NAME}`, 'gi'),
  // "button link to Instagram", "Point the button at Instagram": the words of the link are a known word (\uE003)
  new RegExp(
    `\\uE003\\s*(?:(?:it|this|that|them)\\s+)?(?:to|at|towards?)\\s+(?:(?:the|our|your|its|this|a|an)\\s+)?${EN_NAME}`,
    'gi',
  ),
];
// Two patterns, because the words of the link can be plain text ("linking to") or a known word ("button link to")
const EN_TARGETS = [
  EN_LINK_WORDS,
  `${F}\\s*(?:(?:it|this|that|them)\\s+)?(?:(?:to|at|towards?)\\s+)?(?:(?:the|our|your|its|this|a|an)\\s+)?`,
].map(
  (lead) => new RegExp(`(${lead})((?:(?!${EN_NAME_END})(?:[\\w'’&.+-]+|${F})\\s*){1,5})`, 'gi'),
);
const SOV_NAME_CHAR = '[^\\s、。．，,.！？!?：:「」『』（）()\uE000-\uE002をにはがで]';
const SOV_TARGET = new RegExp(
  `((?:${SOV_NAME_CHAR}{0,8}${F}){1,3}${SOV_NAME_CHAR}{0,6})(?=\\s*(?:に|へ|으로|로))`,
  'g',
);

const FORM_TARGET =
  /^(?:(?:contact|inquiry|enquiry)\s+|お?問い?合わ?せの?\s*|문의\s*)?\uE000F(\d+)\uE001\s*$/i;

/** Known words in the name of a destination become plain text again. A name with a button in it is no destination */
function plainTargets(s: string, pieces: Piece[], restore: (x: string) => string): string {
  const plain = (name: string) => {
    // "the contact form": the section with the form
    const form = FORM_TARGET.exec(name)?.[1];
    const t = form && pieces[Number(form)]!.term;
    if (t && t.k === 'F' && t.field === 'form') {
      const section: Piece = { term: { k: 'S', type: 'contact_form' }, text: name.trim() };
      return `${mark('S', pieces.push(section) - 1)}${/\s*$/.exec(name)![0]}`;
    }
    return name.replace(MARK, (_m, _k, i: string) => restore(pieces[Number(i)]!.text));
  };
  const button = (x: string) =>
    fieldNames(x, pieces).some((f) => f === 'cta' || isCtaField(f as FieldKind));
  for (const re of EN_TARGETS)
    s = s.replace(re, (m: string, lead: string, name: string, at: number, all: string) => {
      if (!new RegExp(F).test(name) || button(name)) return m;
      const before = `${/[^.!?;\n]*$/.exec(all.slice(0, at))![0]}${lead}`;
      return button(before) && EN_LINK_TO.test(restore(before)) ? `${lead}${plain(name)}` : m;
    });
  return s.replace(SOV_TARGET, (m: string, name: string, at: number, all: string) => {
    if (button(name) || !button(sentenceAt(all, at))) return m;
    const tail = restore(all.slice(at + m.length).replace(/\uE000[RT]\d+\uE001/g, '\uE002'));
    return SOV_LINKED.test(tail) || SOV_BUTTON_TO.test(tail) ? plain(name) : m;
  });
}

/** The type of the section that a text names, and nothing else */
const sectionNamed = (text: string): SectionKind | null => {
  const name = text.trim();
  const bare = name.replace(
    /\s*(?:の?\s*(?:部品|セクション|ブロック)|sections?|blocks?|섹션|블록)$/i,
    '',
  );
  for (const [t, re] of VOCAB) {
    if (t.k !== 'S') continue;
    re.lastIndex = 0;
    const said = re.exec(name)?.[0].trim();
    if (said && (said === name || said === bare)) return t.type;
  }
  return null;
};
/** Destinations that leave the choice open ("another page", "ほかのところ"): there is no name to look up */
const OPEN_TARGET: Record<'en' | 'sov', RegExp> = {
  en: /^(?:(?:something|somewhere|anything|anywhere|where\w*|what\w*|it|them|there|here|this|that|these|those|ones?|others?|another|else|different|right|correct|proper|appropriate|better|best|more|relevant|suitable|new|same|current|first|last|next|previous|top|bottom|left|end|start|of|the|a|an|pages?|places?|spots?|destinations?|targets?|locations?|be|open|go|point|lead|link|take|send|match|use|show|work|have|look|get|read|say)(?:\s+|$))+$/i,
  sov: /^(?:(?:この|その|あの|有効|無効|正常|最新|詳しい|適切|最適|適当|正しい|違う|別|他|ほか|同じ|新しい|新た|(?:(?:より|もっと)\s*)?(?:良い|よい|いい)|関連|該当|そこ|ここ|どこか?|それ|これ|あそこ|上|下|先頭|最後|次|前|一番上|一番下|다른|알맞은|적절한|적당한|올바른|맞는|(?:더\s*)?(?:나은|좋은)|새로운|새|같은|이|그|저|여기|거기|저기|어디|맨\s*위|맨\s*아래|위|아래|처음|마지막|다음|이전)(?:な|の|する|した)?\s*)*(?:ページ|頁|部品|セクション|ブロック|もの|ところ|所|場所|先|方|画面|部分|페이지|섹션|블록|곳|데|것|쪽|위치|부분|대상)?$/,
};
const SOV_LINK_VALUE = new RegExp(
  `(?:リンク先?|行き先|飛び先|遷移先|링크|연결\\s*대상)\\s*(?:は|が|:|는|은|가|이)\\s*(${SOV_NAME_CHAR}{1,20}(?:\\s[가-힣A-Za-z0-9]{1,20}){0,2}?)(?=\\s*(?:です|입니다|이에요|예요)?\\s*(?:$|[、,，]))`,
  'g',
);
const SOV_GIVEN =
  /^\s*(?:に|へ|으로|로)\s*(?:変|替|換|差し替|直|修正|設定|更新|し|す|向け|바꾸|바꿔|변경|수정|설정|고쳐|교체|해|하)/;
/** What stands between the name of a destination and the words before it */
const SOV_NAME_LEAD =
  /^(?:(?:という|っていう|と(?:書(?:いた|かれた)|表示(?:する|される))|이?라는|이?라고\s*(?:쓴|적힌)|(?:もう|あと)\s*(?:\d+|[一二三])\s*(?:つ|個)|(?:\d+|[一二三])\s*(?:つ|個)|新しく|新しい|하나\s*더|새로운?|[はがもにでとへのを、]|에서?|에는|을|를|은|는|이|가|도|와|과)\s*)+/;

/**
 * What a button leads to when it is named without the word "page", a section or quotes ("linking to Instagram",
 * "お問い合わせへのボタン", "문의로 연결되는 버튼"). `text` is the clause with its known words, `masked` has a filler of the same length
 * in their place, and `next` is what follows the clause
 */
function namedLinks(
  u: Unit,
  pieces: Piece[],
  restore: (x: string) => string,
  titles: readonly string[],
  { text, masked, next }: { text: string; masked: string; next: string },
  refs: readonly { at: number; end: number }[],
  adding: boolean,
  /** Gets the sections that are named as the new destination of an existing button */
  sections: Set<SectionKind>,
): string[] {
  const fields = fieldNames(`${u.text} ${u.predText ?? ''}`, pieces);
  if (u.pol !== 'change' || !fields.some((f) => f === 'cta' || isCtaField(f as FieldKind)))
    return [];
  const en = u.lang === 'en';
  const out: string[] = [];
  const take = (name: string) => {
    const x = name.trim();
    if (x && !x.includes('\uE002') && !OPEN_TARGET[en ? 'en' : 'sov'].test(x)) out.push(x);
  };
  const free = (at: number, end: number) => !refs.some((r) => at < r.end && r.at < end);
  // "ボタンのリンク先を<Instagram>に変えて": the value is the destination
  for (const m of u.text.matchAll(MARK)) {
    const p = pieces[Number(m[2])]!;
    if (m[1] !== 'R' || !p.destination || pageRefsIn(p.text, titles).length) continue;
    const name = en ? p.text.replace(/^(?:the|our|your|its|this|a|an)\s+/i, '') : p.text;
    const type = sectionNamed(name);
    if (type) sections.add(type);
    else if (!/よう$/.test(name)) take(name);
  }
  if (en) {
    // The known words about the link have their own filler, and their "to" stays ("button link to")
    const link = u.text.replace(MARK, (_m, k: string, i: string) => {
      const p = pieces[Number(i)]!;
      if (k === 'T' || (k === 'R' && !p.destination)) return '\uE002';
      const x = restore(p.text);
      if (p.term?.k !== 'F' || p.term.field !== 'ctaAction') return '\uE002'.repeat(x.length);
      return x.replace(/^.*?(?=(?:\s+to)?$)/s, (y) => '\uE003'.repeat(y.length));
    });
    for (const re of EN_LINK_NAMES)
      for (const m of link.matchAll(re)) {
        const end = m.index + m[0].length;
        const at = end - m[1]!.length;
        const before = link.slice(0, m.index);
        // "the button that links to Instagram": which button to change, not where it should lead
        const describes =
          !adding &&
          /[\uE002\uE003]\s*(?:(?:that|which)\s+(?:\w+\s+)?)?$/.test(before) &&
          /^\w+(?:s|ing)\b/i.test(text.slice(m.index));
        const title = titles.find((t) => link.slice(at).toLowerCase().startsWith(t.toLowerCase()));
        if (describes || /^\s*[\uE002\uE003]/.test(link.slice(end)) || !free(at, end)) continue;
        take(title ?? m[1]!);
      }
    return [...new Set(out)];
  }
  const said = text + next;
  // "リンク先は<お問い合わせ>": the name stands alone after the word for the link
  if (adding)
    for (const m of text.matchAll(SOV_LINK_VALUE)) {
      const end = m.index + m[0].length;
      const at = end - m[1]!.length;
      const title = titles.find((t) => text.startsWith(t, at));
      if (free(at, end)) take(title ?? m[1]!);
    }
  for (const m of masked.matchAll(/に|へ|으로|로/g)) {
    const tail = said.slice(m.index);
    const leads = SOV_LINKED.test(tail) || SOV_BUTTON_TO.test(tail);
    if (!leads && !(fields.includes('ctaAction') && SOV_GIVEN.test(tail))) continue;
    if (!adding && SOV_LINKED_BUTTON.test(tail)) continue;
    const head = masked.slice(0, m.index).trimEnd();
    if (/よう$/.test(head)) continue;
    const title = titles.find((t) => head.endsWith(t));
    const run =
      title ??
      (u.lang === 'ja'
        ? /[^\s、。．，,.！？!?：:「」『』（）()\uE000-\uE002をにはがで]{1,20}$/
        : /(?:[가-힣A-Za-z0-9.&'’-]+\s+){0,2}[가-힣A-Za-z0-9.&'’-]+$/
      ).exec(head)?.[0] ??
      '';
    let name = run.replace(SOV_NAME_LEAD, '');
    // Korean: words before the last particle are no part of the name ("버튼을 누르면 인스타그램으로")
    if (!title && u.lang === 'ko')
      name = name.replace(/^.*(?:에|에서|을|를|은|는|도|면|고|서|라는)\s+/, '');
    let at = head.length - name.length;
    // "料金<表>へのボタン": a known word is the first part of the name
    if (name && name === run) while (masked[at - 1] === '\uE002') at--;
    if (name && free(at, head.length)) take(text.slice(at, head.length));
  }
  return [...new Set(out)];
}

/** The quoted wording and the sections in the clause of a new button that say where it leads */
function linkedMarks(u: Unit, pieces: Piece[], restore: (x: string) => string): Set<number> {
  const out = new Set<number>();
  const clause = `${u.text} ${u.predText ?? ''} ${u.follow ?? ''}`;
  const adds = ADD_VERB.test(words(clause));
  if (u.pol === 'keep' || (!adds && u.lang !== 'en')) return out;
  if (!fieldNames(clause, pieces).includes(adds ? 'cta' : 'ctaAction')) return out;
  // The field words count ("links" can be one), quoted wording doesn't
  const read = (x: string) =>
    x.replace(MARK, (m, k: string) => (k === 'R' || k === 'T' ? ' ' : restore(m)));
  for (const m of u.text.matchAll(MARK)) {
    if (m[1] !== 'R' && m[1] !== 'S') continue;
    const before = u.text.slice(0, m.index!);
    const after = u.text.slice(m.index! + m[0].length) + (u.follow ?? '');
    // English: the button comes first ("a button that links to …"). "Add links to the hero button" names a receiver
    if (u.lang === 'en' && !fieldNames(before, pieces).includes(adds ? 'cta' : 'ctaAction'))
      continue;
    // "Change the button link to the features section". Not "the label of the button that links to the features section"
    if (!adds && (m[1] !== 'S' || !EN_CHANGED_LINK.test(read(before)))) continue;
    const t = pieces[Number(m[2])]!.term;
    const holds = t?.k === 'S' && PART_SECTIONS.ctaAction!.includes(t.type);
    if (
      linksTo(u.lang ?? 'en', read(before), read(after)) ||
      (adds && SOV_LINK_TOPIC.test(read(before))) ||
      (u.lang === 'ja' && !holds && SOV_BUTTON_TO.test(read(after)))
    )
      out.add(Number(m[2]));
  }
  return out;
}

/** "and links to …", "and link it to …", "linking to …": says where a button leads, without naming another button */
const EN_LEADS =
  /^[\s,]*(?:(?:and|then|also|which|that|it|should|must|will|please)\s+)*(?:links|goes|leads|points|navigates|redirects|linking|leading|pointing|going|(?:link|point|connect|direct|send)\s+(?:it|this|that|the\s+(?:new\s+)?button))\b/i;
/** "and make it link to …". Next to a change of a button nobody knows which button "it" is */
const EN_MADE_LEAD =
  /^[\s,]*(?:(?:and|then|also|please)\s+)*(?:make|have|let|get)\s+(?:it|this|that|the\s+(?:new\s+)?button)\s+(?:to\s+)?(?:link|lead|go|point|navigate|redirect)\b/i;
const SOV_LEADS =
  /リンク(?!先)|つなげ|つながる|繋|飛ば|飛ぶ|遷移|연결|링크|(?:페이지|섹션|블록|\uE001)\s*(?:으로|로)\s*(?:바로\s*)?이동/;
// "The label is …", "文言は「…」": what the button just named says, and nothing else
const LABEL_LEAD =
  "^[\\s、,，]*(?:and\\s+)?(?:(?:the|its|その|그)\\s*)?(?:(?:button|ボタン|버튼)(?:'s|の|의)?\\s*)?";
const LABEL_QUOTED = `${LABEL_LEAD}(?:label|text|wording|copy|文言|文字|表記|ラベル|テキスト|문구|텍스트|글자|라벨)\\s*(?:は|が|を|:|=|\\bis\\b|\\bshould\\s+(?:be|say|read)\\b|은|는|이|가|을|를)?\\s*${NAME_MARK}`;
const LABEL_FIRST = new RegExp(LABEL_QUOTED, 'i');
const LABEL_CLAUSE: RegExp[] = [
  new RegExp(
    `${LABEL_QUOTED}\\s*(?:です|に?して(?:ください)?|で|に|입니다|이에요|예요|로\\s*해\\s*(?:주세요|줘)?|이고|으로|로)?[\\s、,，]*$`,
    'i',
  ),
  // Without quotes the wording isn't checked, but the clause is about the same button
  new RegExp(
    `${LABEL_LEAD}(?:label|文言|ラベル|라벨)\\s*(?::|は|는|은|\\bis\\b|\\bshould\\s+(?:be|say|read)\\b)\\s*[^\\s\uE000][^\uE000]{0,60}$`,
    'i',
  ),
];
/** "リンク先は製品ページ", "링크는 제품 페이지로": the link of the button just named. "変えて" is about a button that exists */
const SOV_LINK_IS = new RegExp(
  `^[\\s、,，]*(?:その|それの|그)?\\s*${F}\\s*(?:は|を|が|는|은|를|을)`,
);
/** "the link is …", "link: …": the same as "link to …" */
const EN_LINK_IS = new RegExp(
  `^([\\s,]*(?:and\\s+)?)(?:(?:the|its)\\s+)?(${F})\\s*(?::|=|\\bis\\b|\\bshould\\s+be\\b)\\s*(?:to\\s+)?`,
  'i',
);
const SOV_CHANGES = /変え|変更|替え|換え|差し替|直し|更新|修正|바꾸|바꿔|변경|수정|고쳐/;

/**
 * A unit that only says where a button leads ("… and links to the product page", "、製品ページにリンクして") or what it says ("The
 * label is …") describes the button of the clause before it. After an added button it is a part of that clause, never a change
 * of another button (feedback 3). After a change of a button it changes the same button
 */
function joinButtonClauses(units: Unit[], pieces: Piece[], restore: (x: string) => string): void {
  const fields = (x: string) => fieldNames(x, pieces);
  const known = (field: 'ctaLabel' | 'ctaAction') =>
    mark('F', pieces.push({ term: { k: 'F', field }, text: '' }) - 1);
  for (let i = 1; i < units.length; i++) {
    const [host, u] = [units[i - 1]!, units[i]!];
    if (host.pol !== 'change' || u.pol === 'keep' || u.except || u.only || u.lang !== host.lang)
      continue;
    const said = `${host.text} ${host.predText ?? ''}`;
    const adds = ADD_VERB.test(words(said));
    const named = fields(adds ? said : host.text);
    if (!named.includes('cta') && (adds || !named.includes('ctaLabel'))) continue;
    if (named.some((x) => x !== 'cta' && !isCtaField(x as FieldKind))) continue;
    if (ADD_VERB.test(words(u.text))) continue;
    // The noun of the clause can be a known word ("テキスト", "ボタンの文言")
    const noun = u.text.replace(MARK, (m, k: string) => (k === 'F' ? restore(m) : m));
    const label = LABEL_CLAUSE.some((re) => re.test(noun));
    // '문구는 "…"이고 문의 페이지로 연결해': the label and the link in one clause
    const text = adds && LABEL_FIRST.test(noun) ? noun : u.text;
    const own = fields(text);
    const leads =
      u.lang === 'en'
        ? (EN_LEADS.test(restore(text)) ||
            (adds && (EN_MADE_LEAD.test(restore(text)) || EN_LINK_IS.test(text)))) &&
          own.every((x) => x === 'ctaAction')
        : own.length
          ? adds &&
            own.length === 1 &&
            own[0] === 'ctaAction' &&
            SOV_LINK_IS.test(text) &&
            !SOV_CHANGES.test(words(text))
          : SOV_LEADS.test(text) || SOV_PRESSED.test(text);
    if (!leads && !label) continue;
    if (adds) {
      const before = host.text;
      const part = label ? noun : text.replace(EN_LINK_IS, '$1$2 to ');
      // The comma keeps "button" and "Link" apart ("the button link" is a part of a button that exists)
      host.text = `${before}${u.lang === 'ja' ? '、' : ', '}${part}`;
      // The units that took over this predicate stay in one clause with it
      for (const x of units) if (x.predText === before) x.predText = host.text;
      units.splice(i--, 1);
    } else if (!own.length || (u.pol === null && !label)) {
      if (label && !/\uE000[RT]/.test(noun)) continue;
      const word = own.length ? '' : known(label ? 'ctaLabel' : 'ctaAction');
      units[i] = { ...u, pol: 'change', text: `${word}${u.text}` };
    }
  }
}

// ---- A part named right after a new section ----

/** The section types that can hold these parts (the site schema). A part that isn't listed is not checked */
export const PART_SECTIONS: Partial<Record<FieldKind, readonly SectionKind[]>> = {
  subheading: ['hero'],
  body: ['text', 'cta', 'contact_form'],
  image: ['hero', 'gallery', 'cases'],
  ctaLabel: ['hero', 'cta', 'contact_form'],
  ctaAction: ['hero', 'cta'],
};
/** English verbs that give a value to something. The other verbs ("change", "replace", …) are about something that exists */
const EN_GIVES =
  /\b(?:set|make|use|put|call|name|title|label|write|say|read|give|link|point|direct|send|route|redirect)(?:s|ing|ed)?\b/gi;

/**
 * "Add a features section. The heading should be …": the heading of the new section, or of the page? Both are natural, so the
 * request is asked about. "… and change the heading to …" is about what exists, and "the hero heading" names its section
 */
function ownerAfterNew(
  units: Unit[],
  read: (u: Unit) => Omit<EditRequest, 'clauses'>,
  restore: (x: string) => string,
): EditRequest['unclearOwner'] {
  let made: SectionKind | null = null;
  for (const u of units) {
    if (u.pol !== 'change') continue;
    const a = read(u);
    if (a.createdSections.length) {
      made = a.createdSections.length === 1 ? a.createdSections[0]! : null;
      continue;
    }
    const type = made;
    // "The label is …" names no part of the page, so the clause after it can still be about the new section
    if (type && !a.modify.length && !a.structure.length && !a.sections.length && !a.broad) continue;
    made = null;
    if (!type || a.structure.length || a.sections.length || a.references.length || a.broad)
      continue;
    if (a.exclusive.length || a.pageRefs.some((r) => r.role === 'locator')) continue;
    const lang = u.lang ?? 'ja';
    const said = words(u.text);
    if (TRANSFORM[lang].test(lang === 'en' ? said.replace(EN_GIVES, ' ') : said)) continue;
    const field = a.modify.find((x) => x === 'heading' || PART_SECTIONS[x]?.includes(type));
    if (!field || a.modify.some((x) => x !== field && !isCtaField(x))) continue;
    // "제목이 "…"인 / 자주 묻는 질문 섹션을 추가해": a modifier belongs to the section after it
    if (SOV_THIS_PART.test(restore(u.text)) || KO_MODIFIER_END.test(said)) continue;
    return { field: isCtaField(field) ? 'cta' : field, type };
  }
  return null;
}
/** Korean: a clause that ends in an adnominal form ("제목이 "…"인", "버튼이 있는") modifies what follows */
const KO_MODIFIER_END = /(?:인|있는|없는|달린|붙은|적힌|된|한)\s*$/;
/** "このページの見出し", "the current button": something that exists */
const SOV_THIS_PART = /今の|現在の|既存の|元の|\b(?:current|existing)\b|현재|기존/i;

// ---- Several things added by one verb ----

/** English: one more part in the list of an add clause ("… and a button to the hero", ", an image") */
const EN_LISTED_PART = new RegExp(
  `^[\\s,&]*(?:(?:and|or|plus|also|as\\s+well\\s+as)\\s+)*(?:(?:a|an|another|one|two|three|\\d+|some|new|more|extra)\\s+)+(?:(?!${EN_PREP}\\b)[\\w'’-]+\\s+){0,2}(?:${NAME_MARK}\\s+)?${F}(?!.*\\b(?:should|must|needs?|is|are)\\b)`,
  'i',
);

/**
 * English: a part listed after an add clause has no verb, so it was left unread, or its quoted wording was read as a change of
 * an existing part. It is added too. Next to a section to add, or with a section of its own, it is a clause of its own ("Add a
 * FAQ section and a button to the hero"). Else it shares the clause: the place at the end is the place of the whole list ("Add
 * an item and a button to the features section")
 */
function joinListedParts(units: Unit[], pieces: Piece[], restore: (x: string) => string): Unit[] {
  const out: Unit[] = [];
  for (const u of units) {
    const host = out.at(-1);
    const said = host && (host.predText ?? host.text);
    if (
      !host ||
      !said ||
      host.pol !== 'change' ||
      u.pol === 'keep' ||
      u.except ||
      !EN_LISTED_PART.test(u.text) ||
      !ADD_VERB.test(words(said))
    ) {
      out.push(u);
      continue;
    }
    const roles = [...clauseSections(host, pieces, restore).byMark.values()];
    // "a CTA section with the heading "A" and a button": the list is the description of the new section
    const described = new RegExp(
      `${S_MARK}[^\uE000]*\\b(?:with|having|containing|including)\\b`,
      'i',
    );
    if (
      (roles.some((r) => r.role === 'created') && !described.test(host.text)) ||
      (roles.length && new RegExp(S_MARK).test(u.text))
    )
      out.push({ ...u, pol: 'change', predText: said, inherit: false, listed: true, own: true });
    else out[out.length - 1] = { ...host, text: `${host.text} ${u.text}` };
  }
  return out;
}

const EN_OBJECT_WORDS =
  '(?:a|an|another|one|two|three|four|five|\\d+|some|several|new|more|extra|the|its|our)';
/** English: one object of an add verb, with the place that can follow it ("an item to the features section") */
const EN_OBJECT = new RegExp(
  `^[\\s,]*(?:(?:and|or|&|plus|also|as\\s+well\\s+as)\\s+)*((?:${EN_OBJECT_WORDS}\\s+)*(?:(?!(?:${EN_PREP}|${EN_OBJECT_WORDS}|${EN_VERBS.join('|')}|and|or|that|which|it|them)\\b)[\\w'’-]+\\s+){0,3}(?:${NAME_MARK}\\s+)?)(?:\uE000([FS])(\\d+)\uE001|pages?\\b)(?=\\s*(?:$|[,.&(]|${NAME_MARK})|\\s+(?:and|or|plus|as\\s+well|that|which|with|titled|named|called|labell?ed|saying|link\\w*|below|above|under|after|before|${EN_PREP}|${EN_SECTION_NOUN})\\b)(?:\\s+${EN_SECTION_NOUN}\\b)?(?:\\s+(?:(?:titled|named|called|labell?ed|saying)\\s+)?${NAME_MARK})?(?:\\s+(?:to|in|into|on|onto|inside|within|at)\\s+(?:${EN_OBJECT_WORDS}\\s+)?(?:[\\w'’-]+\\s+){0,2}(?:\uE000[FS]\\d+\uE001|page|top|bottom|end)(?:\\s+(?:${EN_SECTION_NOUN}|page)\\b)?)?`,
  'i',
);
const EN_LIST_SEPARATOR = /^\s*(?:,|&|and\b|plus\b|as\s+well\s+as\b)/i;
const SOV_LIST_SEPARATOR =
  '(?:と|や|・|及び|および|ならびに|そして|와|과|랑|이랑|하고|및|그리고|[、,，])';
/** Japanese and Korean: one object of an add verb, with its count ("項目を2つ") */
const SOV_ADDED = `(?:${NAME_MARK}\\s*(?:という|の|이?라는|이?란)?\\s*)?(?:\uE000[FS]\\d+\uE001|ページ|頁|페이지)(?:\\s*(?:(?:の|의)\\s*)?${SOV_SECTION_NOUN})?(?:\\s*(?:を|も|が|을|를|도|이(?!랑)|가))?(?:\\s*${SOV_COUNT})?`;
const SOV_LIST = new RegExp(
  `(?:${SOV_ADDED}\\s*${SOV_LIST_SEPARATOR}+\\s*)+${SOV_ADDED}\\s*(?:を|も|が|을|를|도|이|가)?\\s*${SOV_FILL}$`,
);

/** The objects of the add verbs in one sentence, when a verb has two or more */
function addedObjects(sentence: string, lang: Lang, pieces: Piece[]): Addition[] {
  const object = (
    kind: string | undefined,
    i: string | undefined,
    said: string,
  ): Addition | null => {
    const q = quantityOf(said);
    const count = q.explicit ? q.min : 1;
    if (!kind) return { kind: 'page', count };
    const t = pieces[Number(i)]!.term;
    if (t?.k === 'S') return { kind: 'section', type: t.type, count };
    return t?.k === 'F' && t.field !== 'url' ? { kind: 'field', field: t.field, count } : null;
  };
  const out: Addition[] = [];
  for (const verb of sentence.matchAll(new RegExp(ADD_VERB.source, 'gi'))) {
    const list: (Addition | null)[] = [];
    if (lang === 'en') {
      let rest = sentence.slice(verb.index! + verb[0].length);
      for (
        let m = EN_OBJECT.exec(rest);
        m && (!list.length || EN_LIST_SEPARATOR.test(rest));
        m = EN_OBJECT.exec(rest)
      ) {
        list.push(object(m[2], m[3], m[1]!));
        rest = rest.slice(m[0].length);
      }
    } else {
      const m = SOV_LIST.exec(sentence.slice(0, verb.index!));
      if (!m) continue;
      for (const x of m[0].matchAll(
        new RegExp(`(?:\uE000([FS])(\\d+)\uE001|ページ|頁|페이지)([^\uE000]*)`, 'g'),
      ))
        list.push(object(x[1], x[2], x[3]!));
    }
    const read = list.filter((x): x is Addition => !!x);
    if (read.length >= 2) out.push(...read);
  }
  return out;
}

// ---- The place of something that is added (P1-C-006) ----
//
// The place is part of what the request asks for: the contract enforces it, or asks. It is never dropped, and never read as
// a move of an existing section. Only adverbial places count as one ("一番上に", "to the bottom of the page"). A place that is
// named in another way ("in the middle", "the last section", "at the top and at the bottom") is unclear, and is asked about

/** "at the top position", "一番上の位置に", "맨 위 위치에" */
const PLACE_POSITION =
  /((?:(?:(?:一|1)番|いちばん)[上下]|最上部|最下部|先頭|最後尾?|末尾|最初)(?=の?\s*(?:位置|場所|所|ところ)\s*(?:に|へ))|(?:맨|가장|제일)\s*(?:위|아래|앞|뒤|끝|처음|마지막)(?=\s*(?:쪽\s*)?위치\s*(?:에|로)))(?:の?\s*(?:位置|場所|所|ところ)|\s*(?:쪽\s*)?위치)|\b(?:to|at|in|on)\s+(?:the\s+)?(?:very\s+)?(top|bottom|first|last)\s+(?:position|spot|place|slot)\b/gi;
/** Numbers in words: the place in the list is the number. Any other number is no known place ("0番目", "eleventh") */
const ORDINALS: Record<Lang, string[]> = {
  en: 'first second third fourth fifth sixth seventh eighth ninth tenth'.split(' '),
  ja: [...'一二三四五六七八九十'],
  ko: ['첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열'],
};
const DIGITS = '[-−]?\\d+(?:\\.\\d+)?';
const EN_ORDINAL = `(${ORDINALS.en.join('|')}|zeroth|[a-z]+(?:teenth|tieth)|eleventh|twelfth|(?:[a-z]+ty-)(?:${ORDINALS.en.join('|')})|${DIGITS}(?:st|nd|rd|th))`;
const JA_NUMBER = `(?:${DIGITS}|[〇零${ORDINALS.ja.join('')}百]+|ゼロ)`;
const JA_ORDINAL = `(${JA_NUMBER})\\s*(?:番目|つ目|個目)`;
const KO_NUMBER = `(?:${DIGITS}|영|공|제로|(?:열|스물|서른)\\s*(?:한|${ORDINALS.ko.slice(1, 9).join('|')})|${ORDINALS.ko.join('|')})`;
const KO_ORDINAL = `(${KO_NUMBER})\\s*번째`;
const SOME_ORDINAL = new RegExp(`\\b${EN_ORDINAL}\\b|${JA_ORDINAL}|${KO_ORDINAL}`, 'i');

/** The same for a place that is counted ("in the second position", "at position 2", "두 번째 위치에") */
const COUNTED_POSITION = new RegExp(
  `(${JA_ORDINAL}(?=の?\\s*(?:位置|場所|所|ところ)\\s*(?:に|へ))|${KO_ORDINAL}(?=\\s*(?:쪽\\s*)?위치\\s*(?:에|로|으로)))(?:の?\\s*(?:位置|場所|所|ところ)|\\s*(?:쪽\\s*)?위치)|\\b(?:to|at|in|on)\\s+(?:the\\s+)?(?:${EN_ORDINAL}\\s+(?:position|spot|place|slot)|(?:position|spot|place|slot|number)\\s+(${DIGITS}))\\b`,
  'gi',
);
const ITEM_NOUN = /項目|カード|\bitems?\b|\bcards?\b|\bentry\b|\bentries\b|항목|카드/i;
/** "as the first item", "2番目の項目として": where the new item goes, not its wording */
const AS_ITEM = new RegExp(
  `\\bas\\s+(?:the\\s+|our\\s+|your\\s+)?(?:very\\s+)?(?:(first|top)|(last|final|bottom)|${EN_ORDINAL})\\s+(?:items?|entry|cards?|questions?|rows?)\\b|(最初|最後|先頭|末尾|${JA_NUMBER}\\s*(?:番目|つ目|個目))の\\s*(?:項目|カード|質問|行)\\s*として|(${KO_NUMBER}\\s*번째|마지막)\\s*(?:항목|카드|질문|행)\\s*(?:으로|로)(?![가-힣])`,
  'gi',
);
/** The sentence around a position in the request */
const sentenceAt = (text: string, at: number): string =>
  `${/[^。．.！？!?;；\n]*$/.exec(text.slice(0, at))![0]}${/^[^。．.！？!?;；\n]*/.exec(text.slice(at))![0]}`;

const JA_TO = '\\s*(?:に|へ|で)(?!\\s*(?:ある|あった|置かれ|表示され|並ん|見え))';
const JA_AS_ONE = 'の\\s*(?:部品|セクション|ブロック)\\s*として';
const JA_PAGE = '(?:ページ|画面|サイト)\\s*の?\\s*';
const JA_SIDE = '(?:部|の方|のほう|側)?';
const KO_TO = '(?:쪽|\\s*부분|\\s*자리)?\\s*(?:에다가?|에|으로|로)(?!\\s*있)';
const KO_AS_ONE = '\\s*(?:섹션|블록)\\s*(?:으로|로)';
const KO_PAGE = '(?:페이지|화면|사이트)\\s*(?:의\\s*)?';
const EN_AT = '\\b(?:to|at|on|in|from)\\s+(?:the\\s+)?(?:very\\s+|absolute\\s+)?';
const EN_AS_ONE = '\\s+(?:sections?|blocks?|components?|items?|entry|thing|one)\\b';
/** Words after "top" or "bottom" that name something else ("the top menu", "the top right") */
const EN_NOT_PLACE =
  '(?![\\s-]+(?:right|left|corner|half|third|level|bar|menu|nav(?:igation)?|banner|header|row|pages?)\\b)';
const EN_PART_OF =
  '(?:sections?|pages?|blocks?|components?|items?|entry|entries|parts?|cards?|questions?|rows?|ones?)';

/** nth: the place counted from the top. page: the place is a place on the page, whatever is added */
interface PlaceWords {
  skip: RegExp;
  first: RegExp;
  last: RegExp;
  nth: RegExp;
  page: RegExp;
  unclear: RegExp;
}
const PLACES: Record<Lang, PlaceWords> = {
  en: {
    // "on top of that" (also), "at the end of the day", "in the end"
    skip: /\bon\s+top\s+of\s+(?:that|this|it|everything|all)\b|\b(?:at|by|before)\s+the\s+end\s+of\s+the\s+(?:day|week|month|year)\b|\bin\s+the\s+end\b/gi,
    first: new RegExp(
      `${EN_AT}(?:top|beginning|start|front)\\b${EN_NOT_PLACE}|\\bas\\s+(?:the\\s+)?(?:very\\s+)?(?:first|top)${EN_AS_ONE}`,
      'gi',
    ),
    last: new RegExp(
      `${EN_AT}(?:bottom|end|foot)\\b${EN_NOT_PLACE}|\\bas\\s+(?:the\\s+)?(?:very\\s+)?(?:last|final|bottom)${EN_AS_ONE}|(?<=\\s)last\\s*[.!?]*\\s*$`,
      'gi',
    ),
    nth: new RegExp(
      `\\bas\\s+(?:the\\s+)?${EN_ORDINAL}${EN_AS_ONE}|\\b(?:in|at|to|into)\\s+(?:the\\s+)?${EN_ORDINAL}\\s+(?:place|spot|slot)\\b`,
      'gi',
    ),
    page: /\b(?:top|beginning|start|front|bottom|end|foot)\s+of\s+(?:(?:the|this|our)\s+)?(?:\S+\s+)?(?:page|site|screen)\b/i,
    unclear: new RegExp(
      [
        `${EN_AT}(?:top|bottom)[\\s-]+(?:right|left|corner|half|third)\\b`,
        '\\b(?:near|towards?|around|close\\s+to)\\s+(?:the\\s+)?(?:very\\s+)?(?:top|bottom|beginning|start|end|middle|center|centre)\\b',
        '\\bin\\s+the\\s+(?:middle|center|centre)\\b|\\b(?:half|mid)[\\s-]?way\\b',
        '(?<=\\s)(?:first|second|third)\\s*[.!?]*\\s*$',
        // "second from the bottom", "the second to last section"
        `\\b${EN_ORDINAL}[\\s-]+(?:(?:place|position|one)\\s+)?(?:(?:from|to)[\\s-]+(?:the\\s+)?)?(?:bottom|end|last)\\b`,
        // Several places at once ("as the second and third sections")
        `\\b(?:as|in|at|to)\\s+(?:the\\s+)?(?:${EN_ORDINAL}|top|bottom)\\s*(?:,|and|or)\\s+(?:the\\s+)?${EN_ORDINAL}\\b`,
        `\\b(?:to|in|into|inside|of|for)\\s+the\\s+(?:very\\s+)?(?:first|last|second|third|fourth|top|bottom|next|previous)${EN_AS_ONE}`,
        // A reference that isn't a section, a field or quoted wording ("below the map", "after the product page")
        '\\b(?:above|below|underneath|under(?!\\s+\\d)|beneath|beside|next\\s+to|on\\s+top\\s+of|in\\s+between|between)\\b',
        `\\b(?:after|before|following|ahead\\s+of|in\\s+front\\s+of)\\s+(?:the|our|this|that|its|each|every)\\s+(?:[\\w'’-]+\\s+){0,3}${EN_PART_OF}\\b`,
      ].join('|'),
      'i',
    ),
  },
  ja: {
    skip: /まず\s*最初\s*に/g,
    first: new RegExp(
      [
        `(?:(?:(?:一|1)番|いちばん|最も|もっとも)\\s*(?:上|前|最初|初め|はじめ)|最上部|最上段|冒頭|先頭)(?:${JA_TO}|${JA_AS_ONE})`,
        `${JA_PAGE}(?:トップ|上${JA_SIDE}|最初|初め|はじめ|始め|頭)${JA_TO}`,
        `上部${JA_TO}`,
        `(?:の|を|は|も|\uE001)\\s*最初${JA_TO}`,
        `最初${JA_AS_ONE}`,
        `最初${JA_TO}(?=\\s*${SOV_FILL}(?:追加|足|加え|載せ))`,
      ].join('|'),
      'g',
    ),
    last: new RegExp(
      [
        `(?:(?:(?:一|1)番|いちばん|最も|もっとも)\\s*(?:下|後ろ|うしろ|最後)|最下部|最下段|最後尾|最後部|末尾)(?:${JA_TO}|${JA_AS_ONE})`,
        `${JA_PAGE}(?:下${JA_SIDE}|最後|終わり|おわり|底)${JA_TO}`,
        `下部${JA_TO}`,
        `最後(?:${JA_TO}|${JA_AS_ONE})`,
      ].join('|'),
      'g',
    ),
    nth: new RegExp(
      `(?<!から\\s*)${JA_ORDINAL}(?:${JA_TO}|${JA_AS_ONE})|(?<=上から\\s*)${JA_ORDINAL}${JA_TO}`,
      'g',
    ),
    page: new RegExp(
      `${JA_PAGE}(?:(?:(?:一|1)番|いちばん|最も|もっとも)?\\s*(?:トップ|上|下|前|後ろ|最初|最後|初め|はじめ|終わり|おわり|底)|最上部|最下部|先頭|末尾|冒頭)`,
    ),
    unclear: new RegExp(
      [
        '(?:(?:一|1)番|いちばん)\\s*[上下]|最上部|最下部|最上段|最下段|先頭|最後尾|末尾',
        '(?:真ん中|まん中|中央|中ほど|中間|途中)\\s*(?:あたり|付近|辺り)?\\s*(?:に|へ)',
        '(?:^|[\\s、,])最初\\s*に',
        `(?<!上)から\\s*${JA_ORDINAL}`,
        // Several places at once ("2番目と3番目に": the last one is left out here)
        `${JA_ORDINAL}\\s*(?:と|や|・|か|または|もしくは)\\s`,
        '(?:最初|最後|次|前|[一二三四五]\\s*(?:番目|つ目)|\\d+\\s*(?:番目|つ目))の\\s*(?:部品|セクション|ブロック)\\s*(?:に|へ|の)',
        // A reference that isn't a section, a field or quoted wording ("お客様の声の下に"), or none ("下に")
        `(?:^|[\\s、,をはもの])(?:すぐ\\s*|真)?(?:上|下|横|隣|左|右|間)${JA_SIDE}\\s*(?:に|へ)`,
        'の\\s*(?:すぐ\\s*)?(?:前|手前|後ろ?|あと|次)\\s*(?:に|へ)',
      ].join('|'),
    ),
  },
  ko: {
    skip: /$^/g,
    first: new RegExp(
      [
        `(?:(?:맨|가장|제일)\\s*(?:위|앞|처음|상단)|최상단|상단)${KO_TO}`,
        `${KO_PAGE}(?:위|처음|시작|앞|첫)${KO_TO}`,
        `첫\\s*(?:번째\\s*)?${KO_AS_ONE}|첫\\s*번째(?:로|에)`,
        `처음(?:에|으로)(?=\\s*${SOV_FILL}(?:추가|넣|더해))`,
      ].join('|'),
      'g',
    ),
    last: new RegExp(
      [
        `(?:(?:맨|가장|제일)\\s*(?:아래|밑|뒤|끝|마지막|하단)|최하단|하단)${KO_TO}`,
        `${KO_PAGE}(?:아래|밑|끝|뒤|마지막)${KO_TO}`,
        `마지막${KO_AS_ONE}|마지막(?:에|으로)|끝(?:에|으로)`,
      ].join('|'),
      'g',
    ),
    nth: new RegExp(
      `(?<!에서\\s*)${KO_ORDINAL}(?:${KO_TO}|${KO_AS_ONE})|(?<=위에서\\s*)${KO_ORDINAL}${KO_TO}`,
      'g',
    ),
    page: new RegExp(
      `${KO_PAGE}(?:(?:맨|가장|제일)\\s*)?(?:위|아래|밑|앞|뒤|끝|처음|마지막|시작|상단|하단|최상단|최하단)`,
    ),
    unclear: new RegExp(
      [
        '(?:맨|가장|제일)\\s*(?:위|앞|처음|아래|밑|뒤|끝|마지막)|최상단|최하단',
        '(?:가운데|중간|중앙)\\s*(?:쯤|정도|부분)?\\s*(?:에|으?로)',
        '(?:^|[\\s,、])처음에',
        `(?<!위)에서\\s*(?:부터\\s*)?${KO_ORDINAL}`,
        // Several places at once ("두 번째와 세 번째에": the last one is left out here)
        `${KO_ORDINAL}\\s*(?:와|과|이?랑|하고|및|또는|이?나)\\s{2}`,
        '(?:첫|두|세|네|마지막|다음|이전)\\s*(?:번째\\s*)?(?:섹션|블록)\\s*(?:에|의)',
        // A reference that isn't a section, a field or quoted wording ("고객 후기 아래에"), or none ("아래에")
        '(?:^|[\\s,、\uE001])(?:바로\\s*)?(?:위|아래|밑|옆|사이|뒤|앞(?!으로)|왼|오른|좌|우)(?:쪽|측)?\\s*(?:에|으로)(?![가-힣])',
      ].join('|'),
    ),
  },
};
/** The words of a position relative to a known reference, with its mark ("below the P", "P の下") */
const POSITION_WORDS = [POS_EN, POS_JA, POS_KO].map(
  (re) => new RegExp(re.source.replace('[FST]', 'P'), re.flags),
);
/** "最後に、…" and "마지막으로 …" can also mean "finally". The end satisfies both readings, unless another place is named */
const FINALLY = /最後\s*に|마지막(?:으로|에)/g;

interface Place {
  place: Destination | null;
  /** The place counted from the top, from 2 */
  nth: number | null;
  unclear: string | null;
}
const NO_PLACE: Place = { place: null, nth: null, unclear: null };

/**
 * Where an add clause puts what it adds. `text` keeps the marks (quoted wording is not read). `part`: what is added is a part
 * of a section, so a place on the page ("at the bottom of the page") is not its place
 */
function placeOf(text: string, lang: Lang, part = false): Place {
  const { skip, first, last, nth, page, unclear } = PLACES[lang];
  const read = (t: string): Place => {
    const found = [t.match(first)?.[0], t.match(last)?.[0]];
    const counted = [...t.replace(first, ' ').replace(last, ' ').matchAll(nth)];
    const said = [...found, ...counted.map((m) => m[0])]
      .filter((x): x is string => !!x)
      .map((x) => words(x).trim());
    if (new Set(said).size > 1) return { ...NO_PLACE, unclear: [...new Set(said)].join(' / ') };
    const other = unclear.exec([first, last, nth].reduce((x, re) => x.replace(re, ' '), t))?.[0];
    if (other)
      return {
        ...NO_PLACE,
        unclear: words(other)
          .replace(/[\s、,]+/g, ' ')
          .trim(),
      };
    if (said.length && part && page.test(t)) return { ...NO_PLACE, unclear: said[0]! };
    const number = counted[0]?.slice(1).find(Boolean)?.toLowerCase() ?? '';
    const n = Number(/^[-−\d.]+/.exec(number)?.[0] ?? ORDINALS[lang].indexOf(number) + 1);
    if (counted.length && !(n >= 1 && Number.isInteger(n)))
      return { ...NO_PLACE, unclear: said[0]! };
    return {
      place: found[0] || n === 1 ? 'first' : found[1] ? 'last' : null,
      nth: n > 1 ? n : null,
      unclear: null,
    };
  };
  const known = POSITION_WORDS.reduce((x, re) => x.replace(re, ' '), text).replace(skip, ' ');
  const strict = read(known.replace(FINALLY, ' '));
  const named = strict.place || strict.nth || strict.unclear || /\uE000P\d+\uE001/.test(text);
  return named ? strict : read(known);
}

const REORDERS = /並べ替え|並び替え|\b(?:reorder|rearrang)\w*|재배[치열]|정렬/i;
const WHOLE_PAGE = new RegExp(
  [
    '(?:ページ|サイト)(?:\\s*全体)?\\s*(?:を|は|も|が)',
    '(?:페이지|사이트)(?:\\s*전체)?\\s*(?:를|을|는|은|도|가|이)(?=\\s)',
    `(?<!\\b(?:on|of|in|to|for|from|at|across|into|onto|with)\\s+)\\b(?:the|this|our|my|your|whole|entire|all)\\s+(?:[\\w-]+\\s+){0,2}(?:page|site|website)\\b(?!['’]s|\\s*${ANY_MARK})`,
  ].join('|'),
  'i',
);

/** Putting something somewhere. Said of a section that is there, it means the same as moving it */
export const LAY_VERB =
  /置[いきかくこ]|配置|持って[いきくこ]|並べ|놓[아으고지]|놔|배치|가져|두(?:고|어|세)|둬|\b(?:put|place|bring|position|shift|push|slide)\b/i;
/** A clause that names a section, or that lays something somewhere, and says a place on the page */
function goesToPlace(u: Unit, plain: string, named: boolean): boolean {
  const lays = LAY_VERB.test(plain);
  if (!named && !lays) return false;
  const said = `${u.place ?? ''} ${u.text}`;
  if (/\uE000P\d+\uE001/.test(said)) return true;
  const at = placeOf(said, u.lang ?? 'ja');
  return !!(at.place || at.nth || (at.unclear && (lays || SOME_ORDINAL.test(at.unclear))));
}

/**
 * Making something that isn't there yet, in a clause that forbids it, with a verb ("without creating a new section") or without one ("no
 * new sections", 新しい部品はなしで). "作り直さないで" and "Don't make any sections darker" are about what is there
 */
const MADE_THING = `(?:${S_MARK}|${F}|sections?|blocks?|components?|pages?)`;
const MADE_THING_SOV = `(?:${S_MARK}(?:\\s*(?:の\\s*)?${SOV_SECTION_NOUN})?|${F}|${SOV_SECTION_NOUN}|ページ|페이지)`;
const MAKES_NEW: Record<Lang, RegExp> = {
  en: new RegExp(
    `(?:\\b(?:creat(?:e|ing)|mak(?:e|ing)|build(?:ing)?|generat(?:e|ing)|introduc(?:e|ing)|put(?:ting)?|includ(?:e|ing))\\s+(?:(?:any|a|an|another|one|some|more|new|extra|additional|further)\\s+)+|\\b(?:no|without|avoid)\\s+(?:any\\s+)?(?:more|new|extra|additional|further)\\s+(?!than\\b))(?:[\\w'’-]+\\s+){0,2}${MADE_THING}(?:\\s+(?:sections?|blocks?|components?))?(?=\\s*(?:$|[.,;!?]|(?:for|on|to|in|at|with|that|which|and|or|here|there|either|please)\\b))`,
    'i',
  ),
  ja: new RegExp(
    `${MADE_THING_SOV}\\s*(?:は|を|も|が)?\\s*(?:(?:新しく|新たに|新規に|勝手に|これ以上|もう)\\s*)*(?:(?:作|つく)[っらりる](?!直|なお|変え|かえ|替え|込)|作成|新設|生成|設け|用意|増や)|(?:新しい|新たな|新規の?)\\s*${MADE_THING_SOV}\\s*(?:は|を|も|が)?\\s*(?:なし|無し|不要|いら|要ら|入れ|禁止)`,
  ),
  ko: new RegExp(
    `${MADE_THING_SOV}\\s*(?:은|는|을|를|도|이|가)?\\s*(?:(?:새로|더|추가로)\\s*)*(?:만들|생성|신설|늘리)|(?:새|새로운)\\s+${MADE_THING_SOV}\\s*(?:은|는|을|를|도|이|가)?\\s*(?:없|필요|불필요|금지)`,
  ),
};
/** "新しい部品はなしで", "部品の追加はなしで": nothing new, while "ボタンはなしで" can mean to take the button away */
const JA_NONE_NEW = new RegExp(
  `(?:(?:新しい|新たな|新規の?)\\s*${MADE_THING_SOV}|追加|削除|移動|(?:入れ|並べ|並び|差し|置き)替え)\\s*(?:は|も)?\\s*(?:なし|無し)`,
);

/** The clause adds or moves something, so it can have a place */
const placesSomething = (u: Unit) => {
  const said = words(u.predText ?? u.text);
  const lays = LAY_VERB.test(said) && !new RegExp(F).test(u.text);
  return u.pol === 'change' && (ADD_VERB.test(said) || MOVE_VERB.test(said) || lays);
};

const SOV_STEP = new RegExp(`^\\s*(?:${JA_ORDINAL}\\s*(?:に|は)|${KO_ORDINAL}\\s*(?:로|는))`);
/**
 * "1つ目に見出しを変えて、2つ目によくある質問を追加して", "첫 번째로 …, 두 번째로 …": the numbers count the steps of the request, not the sections,
 * when one of them begins a clause that adds or moves nothing
 */
function dropSteps(units: Unit[]) {
  const step = (u: Unit) =>
    u.lang !== 'en' && u.pol === 'change' ? SOV_STEP.exec(u.text)?.[0] : undefined;
  if (!units.some((u) => step(u) && !placesSomething(u))) return;
  for (const u of units) {
    const said = step(u);
    if (!said) continue;
    u.text = u.text.slice(said.length);
    if (u.compareFrom !== undefined) u.compareFrom -= said.length;
  }
}

/** "…, and place it second": counts the place of what the clause before adds */
const EN_PLACE_IT = new RegExp(
  `\\b(?:place|put|position)\\s+(?:it|them)\\s+(?:last|${EN_ORDINAL})\\s*[.!]*\\s*$`,
  'i',
);
/**
 * A unit that only says a place ("一番上に、…", "Below the hero, add …", "…, and at the bottom") belongs to the add or move clause
 * next to it
 */
function joinPlaces(units: Unit[], lang: Lang): Unit[] {
  const out = units.map((u) => ({ ...u }));
  out.forEach((u, i) => {
    if (u.pol !== null || u.except || /\uE000[FSBRT]\d+\uE001/.test(u.text)) return;
    const own = EN_PLACE_IT.exec(u.text);
    const at = placeOf(u.text, lang);
    if (!own && !at.place && !at.nth && !at.unclear && !/\uE000P\d+\uE001/.test(u.text)) return;
    const before = out.slice(0, i).reverse().find(placesSomething);
    const after = out.slice(i + 1).find(placesSomething);
    const host = lang === 'en' ? (before ?? after) : (after ?? before);
    if (!host) return;
    if (own && ADD_VERB.test(words(host.predText ?? host.text))) {
      const said = own[1]?.toLowerCase();
      host.newPlace = said ? ORDINALS.en.indexOf(said) + 1 || parseInt(said, 10) || 0 : 'last';
    }
    host.place = `${host.place ?? ''} ${u.text}`;
  });
  return out;
}

// ---- Creating a section (P1-C-006) ----

/** "Create a FAQ section", "Put a new section …": with an indefinite object, the section doesn't exist yet */
const EN_CREATE_SECTION = new RegExp(
  `\\b(?:create|build|make|generate|put(?:\\s+in)?|place|include|introduce|set\\s+up)\\s+(?=(?:a|an|another|one|two|three|four|five|\\d+|some|several|new|more)\\s+(?:(?!${EN_NOT_IN_NOUN}\\b)[\\w'’-]+\\s+){0,3}(?:${S_MARK}(?!\\s*pages?\\b)|${EN_SECTION_NOUN}\\b))`,
  'gi',
);
/** "…て" as a request or before another verb, not a state ("書いてある", "作っています") */
const JA_TE = 'て(?!\\s*(?:あ[るりっ]|い(?:る|ま[すし]|た(?!だ)|な|て)|る|た))';
/** The same for the verbs made of a noun and "する" ("作成して", "表示したい"), or the noun alone at the end */
const JA_SURU = `(?=\\s*(?:し${JA_TE}|した(?:い|く)|しましょう|を?\\s*お願い|$|[。．.、,，！!？?\\n;；]))`;
const KO_REQUEST = '(?=\\s*(?:주|줘|달라|드|라|야|$|[.!?,、。\\n]))';
const SOV_CREATED_OBJECT = `((?:${S_MARK}|${SOV_SECTION_NOUN})\\s*(?:(?:の\\s*)?${SOV_SECTION_NOUN}\\s*)?(?:を|も|을|를|도)?\\s*${SOV_FILL})`;
/** A verb in the forms of a request, and the add verb in each of them */
type Forms = [form: string, add: string][];
/** Japanese: before "て", "たい", "た後で" and "ない", before a comma, and at the end */
const jaForms = (te: string, i: string, a: string, u: string): Forms => [
  /で$/.test(te)
    ? [`${te}(?!\\s*(?:あ[るりっ]|い(?:る|ま[すし]|た(?!だ)|な|て)|る|た))`, '追加して']
    : [`(?:${te})(?=${JA_TE})`, '追加し'],
  [`(?:${i})(?=たい|ましょう|つつ|ながら|[、,])`, '追加し'],
  [`(?:${te})(?=た(?:ら|上|うえ|後|あと))`, '追加し'],
  [`(?:${a})(?=な[いく])`, '追加し'],
  [`(?:${a})(?=ず)`, '追加せ'],
  [`(?:${u})(?!\\s*(?:前|時|とき|際|場合|なら|と))`, '追加する'],
];
const jaStem = (stem: string): Forms => jaForms(stem, stem, stem, `(?:${stem})る`);
const jaNoun = (noun: string): Forms => [
  [`(?:${noun})(?:${JA_SURU}|(?=\\s*(?:する|しな[いく]|せず|禁止|不可|不要)))`, '追加'],
];
/** Korean: before "주세요", "고" and "지 마세요", and "(으)면 좋겠어요" */
const koForms = (request: string, stem: string, past: string): Forms => [
  [`(?:${request})(?:${KO_REQUEST}|(?=서[\\s,]))`, '추가해'],
  [`(?:${stem})(?=고(?:\\s|,)|려고|자(?:\\s|$)|지\\s*(?:마|말|않))`, '추가하'],
  [`(?:${stem})으?면(?=\\s*(?:좋|합|해|하))`, '추가하면'],
  [`(?:${past})으면`, '추가했으면'],
];
const koNoun = (noun: string): Forms => [
  [
    `(?:${noun})(?=\\s*(?:해(?:${KO_REQUEST}|서)|하(?:고|려|자|지|면)|했으면|부탁|$|[.!?,、\\n]))`,
    '추가',
  ],
];
/** "埋め込んで", "組み込みたい": the te-form of these ends in "で" */
const jaInto = (...ends: [string, string, string, string]) =>
  ends.map((end) => `(?:埋め|組み|盛り|差し|はめ|入れ|書き)込${end}`) as [
    string,
    string,
    string,
    string,
  ];
/**
 * The verbs of adding other than the add verb itself. make: what is made or put in is new. lay: a section that is there can be meant, in
 * another place. write: a part that is there can be meant too ("項目を並べて"), unless a section receives it. set: the same, and behind the
 * part stands its value ("ボタンを「購入」に設定して"). show: only a wording is new
 */
type Adding = 'make' | 'lay' | 'write' | 'set' | 'show';
const SOV_ADDING: Record<Adding, Forms> = {
  make: [
    ...jaStem('(?:取り|貼り|備え|据え)?(?:入れ|付け|つけ)|設け|添え|のせ|据え|はめ'),
    ...jaForms(
      '(?:作|つく|創)っ|貼っ|増やし',
      '(?:作|つく|創)り|貼り|増やし',
      '(?:作|つく|創)ら|貼ら|増やさ',
      '(?:作|つく|創)る|貼る|増やす',
    ),
    ...jaForms(...jaInto('んで', 'み', 'ま', 'む')),
    ...jaNoun('作成|新設|増設|設置|挿入|用意|導入|実装|搭載|投入|登録|貼付|添付'),
    ...koForms(
      '넣어|더해|만들어|달아|붙여|늘려|심어|꽂아|끼워|세워',
      '넣|더하|만들|달|붙이|늘리|심|꽂|끼우|세우',
      '넣었|더했|만들었|달았|붙였|늘렸|심었|꽂았|끼웠|세웠',
    ),
    ...koNoun('생성|신설|삽입|설치|마련|등록|준비|도입|부착|첨부'),
  ],
  lay: [
    ...jaForms('置い', '置き', '置か', '置く'),
    ...jaNoun('配置'),
    ...koForms('놓아|놔', '놓', '놓았'),
    ...koNoun('배치'),
  ],
  write: [
    ...jaStem('並べ'),
    ...jaForms('書い|記し|出し', '書き|記し|出し', '書か|記さ|出さ', '書く|記す|出す'),
    ...jaNoun('記載|掲載|明記|追記|記入'),
    ...koForms('둬|올려|적어|써|실어', '두|올리|적|쓰|싣', '뒀|올렸|적었|썼|실었'),
    ...koNoun('기재|게재|포함'),
  ],
  set: [...jaNoun('設定'), ...koNoun('구성|설정')],
  show: [...jaNoun('表示'), ...koNoun('표시')],
};
const adding = (object: string, ...kinds: Adding[]): [RegExp, string][] =>
  kinds.flatMap((k) =>
    SOV_ADDING[k].map(([form, add]): [RegExp, string] => [
      new RegExp(`${object}(?:${form})`, 'g'),
      add,
    ]),
  );
/** "「…」の下に置いて": what is quoted is the place, not what is put there */
const LAYS = new RegExp(SOV_ADDING.lay.map(([form]) => form).join('|'));
/** A section that is made. Only counts and places stand before the verb */
const SOV_CREATE_SECTION = adding(SOV_CREATED_OBJECT, 'make');
/**
 * "We need a FAQ section", "Could we have a FAQ section at the bottom?", "There should be a …": asks for a section that isn't there
 * yet. A section that is described ("a better hero section", "a hero section that stands out") can be an existing one to change, so
 * only the words for "a new one" stand before it
 */
const EN_WANT_SECTION = new RegExp(
  `(?<!(?:\\bnot|\\bnever|n['’]t|\\blonger)\\s+)\\b(?:(?:could|can|may|should|must|might|let['’]?s|to)\\s+(?:(?:we|i|you|it|the\\s+page)\\s+)?(?:please\\s+)?(?:have|get)|there\\s+(?:should|must|could|needs?\\s+to)\\s+be|needs?|wants?|requires?|(?:would|['’]d)\\s+(?:like|love))\\s+(?=(?:a|an|another|one|two|three|four|five|\\d+|some|several|new|more)\\s+(?:(?:new|another|second|third|fourth|extra|additional|further|separate|dedicated|more)\\s+){0,2}(?:${S_MARK}(?!\\s*pages?\\b)|${EN_SECTION_NOUN}\\b)(?!\\s*(?:${EN_SECTION_NOUN}\\s+)?(?:that|which|who|where|with|without|like|as)\\b)(?![^.;!?\\n]*\\b(?:less|fewer|shorter|longer|bigger|larger|smaller|better|nicer|cleaner|simpler|different)\\b))`,
  'gi',
);
/** The words that say that a section is a new one, before or after its name */
const SOV_ANOTHER =
  /新し|新た|新規|別の|別に|もう\s*(?:\d|[一二三]|ひと)|새로|새\s|다른|하나\s*더|더\s*하나|또|추가로/;
const SOV_PLACE_WORD = new RegExp(SOV_PLACE);
/** What stands before the section in "…がほしい". After an adjective it can be an existing section ("もっと明るい…がほしい") */
const SOV_OBJECT_START =
  /(?:^|[。．.、,，！!？?\n;；]|に|へ|にも|には|では?|は|あと|それと|そして|また|さらに|에(?:는|도|서)?|(?:우리|저희?)(?:는|도)|그리고|또한?|추가로)\s*$/;
/** "特長の下に", "1つ上に": a place next to another section, or one step away */
const SOV_NEAR = `(?:\uE000P\\d+\uE001[^、,。\uE000]{0,6}?|${SOV_COUNT}\\s*[上下前後])\\s*(?:に|へ|에)\\s*`;
const SOV_NEAR_WORD = new RegExp(SOV_NEAR);
/** "ページに", "トップページに": says where it goes, but no place on the page */
const SOV_ON_PAGE = `[^\\s、。，,をにがはで\uE000\uE001]{0,10}(?:ページ|頁|サイト|페이지|사이트)\\s*(?:(?:の中|上|内|안|위)\\s*)?(?:に|へ|에|로)\\s*`;
const SOV_WANTED_OBJECT = `(${SOV_NEW}\\s*)?((?:${S_MARK}|${SOV_SECTION_NOUN})\\s*(?:(?:の\\s*)?${SOV_SECTION_NOUN}\\s*)?(?:が|を|も|は|이|가|을|를|도|은|는)?\\s*${SOV_FILL}(?:(?:${SOV_NEAR}|${SOV_ON_PAGE})${SOV_FILL})?)`;
/** "…がほしい", "…が必要です" */
const SOV_WANTS: Forms = [
  ['(?:ほし|欲し)い(?!\\s*わけ)', '追加したい'],
  ['必要\\s*(?:です|だ(?!け))', '追加したいです'],
  ['必要(?=\\s*(?:と(?:思|考|感)|$|[。．.、,，！!？?\\n]))', '追加'],
  ['필요(?=\\s*(?:해요|합니다|하(?:다|네)|해?\\s*(?:$|[.!?,、\\n])))', '추가'],
  ['원(?=\\s*(?:해요|합니다|해\\s*(?:$|[.!?,、\\n])))', '추가'],
  [
    'あ(?:ると|れば|ったら|(?:った|る)(?:ほう|方)が)\\s*(?:いい|良い|よい|嬉しい|うれしい|便利|助か(?:る|ります))',
    '追加したい',
  ],
  ['있(?:었)?으면(?=\\s*(?:좋|합|해|하))', '추가했으면'],
];
/** The verb in the same form as an add verb. Next to "want" the section is a new one, next to the others that has to be said */
type Wanting = 'want' | 'lay' | 'write' | 'set';
const SOV_WANT_SECTION: [RegExp, string, Wanting][] = [
  ...SOV_WANTS.map(([form, add]): [RegExp, string, Wanting] => [
    new RegExp(`${SOV_WANTED_OBJECT}(?:${form})`, 'g'),
    add,
    'want',
  ]),
  ...(['lay', 'write', 'set'] as const).flatMap((kind) =>
    adding(SOV_WANTED_OBJECT, kind).map(([re, add]): [RegExp, string, Wanting] => [re, add, kind]),
  ),
];
/** "部品を1つ置いて" lays a new one. "1つ上に置いて" is one step up */
const SOV_COUNTED = new RegExp(`${SOV_COUNT}(?!\\s*(?:だけ)?\\s*(?:[上下前後左右]|위|아래|앞|뒤))`);
/** The verbs of writing among them can also mean the text that is there ("よくある質問を書いて") */
const SOV_WRITING = /書|記(?!載)|적|[써쓰썼]/;
const SOV_NOT = /^\s*(?:しな|せず|な[いく]|ず|하지|지\s*(?:마|말|않))/;
/** "部品を配置して": the verb, not the arrangement of the page */
const SOV_LAID_SECTION = new RegExp(
  `(?:${S_MARK}|${SOV_SECTION_NOUN})\\s*(?:(?:の\\s*)?${SOV_SECTION_NOUN}\\s*)?(?:を|も|을|를|도)\\s*${SOV_FILL}(?:${SOV_ON_PAGE})?(${F})(?=${JA_SURU}|\\s*(?:해${KO_REQUEST}|하고))`,
  'g',
);
/** "Put the FAQ section on the page": no new one, and no place */
const EN_LAID_SECTION = new RegExp(
  `\\b(?:put|place|bring|position)\\s+(?:in\\s+)?(?:(?:the|our|my|this|that)\\s+)?${S_MARK}(?:\\s+${EN_SECTION_NOUN})?\\s*(?:(?:on|onto|in|into|to)\\s+(?:the|this|our|my)\\s+(?:page|site|website|homepage)|here|there|in|back)?\\s*(?:$|[.,;!?\\n]|(?:and|then|please)\\b)`,
  'i',
);

/** Where a part is: "フッターにある…", "푸터에 있는 …" */
const SOV_LOCATED =
  /((?<!気)に(?:ある|(?:置|付|つ)いている|(?:置いて|付けて|入れて|載せて)ある|入っている|載っている|並んでいる))(?=[^\s、。])|에\s*(?:있는|놓인|들어\s*있는|달린)\s+/g;
/** "追加してほしいのは …です", "추가하고 싶은 것은 …입니다", "追加：…" */
const SOV_VERB_FIRST: [RegExp, 'ja' | 'ko', string][] = [
  [
    /()(?:追加(?:して(?:ほしい|欲しい|もらいたい|いただきたい|ください)|したい|する)|足(?:してほしい|して欲しい|したい|す))\s*(?:の|もの|部品|セクション|ブロック)\s*は\s*[、,]?\s*([^。．.！!？?;；\n]+?)\s*(?:です|だ|(?:で|を)?\s*お願いします|になります)?\s*(?=[。．.！!？?;；\n]|$)/g,
    'ja',
    'を追加して',
  ],
  [
    /()추가(?:하고\s*싶은|했으면\s*하는|해\s*주셨으면\s*하는|할)\s*(?:것|건|섹션|블록)\s*(?:은|는)?\s*[,、]?\s*([^。．.！!？?;；\n]+?)\s*(?:입니다|이에요|예요|이야)?\s*(?=[。．.！!？?;；\n]|$)/g,
    'ko',
    '을 추가해 주세요',
  ],
  [
    /(^|[。．.\n]\s*)(?:(?:部品|セクション|ブロック)\s*(?:を|の)?\s*)?追加\s*:\s*([^。．.！!？?;；\n]+)/g,
    'ja',
    'を追加して',
  ],
  [
    /(^|[。．.\n]\s*)(?:(?:섹션|블록)\s*(?:을|를)?\s*)?추가\s*:\s*([^。．.！!？?;；\n]+)/g,
    'ko',
    '을 추가해 주세요',
  ],
];
const WAS_ADDED = `(?=${NAME_MARK}|${F}|${S_MARK}|${SOV_SECTION_NOUN})`;
/**
 * "さっき追加した特長の部品", "the FAQ section I just added", "방금 추가한 섹션": what was added before is there now. The words describe an
 * existing part, they don't ask to add one
 */
const ADDED_BEFORE: RegExp[] = [
  new RegExp(
    `(?<!(?:を|も)\\s*)(?:(?:追加|作成|設置|挿入|新設)(?:し(?:た|ておいた|てある|てもらった|てくれた)|された|済みの)|(?:足し|加え|入れ|作っ|つくっ|設け)(?:た|ておいた|てある|てもらった|てくれた))\\s*${WAS_ADDED}`,
    'g',
  ),
  new RegExp(
    `(?<!(?:을|를|도)\\s*)(?:(?:추가|생성|신설|삽입)(?:한|했던|된|됐던|해\\s*(?:놓은|둔|주신|준))|(?:만든|넣은|만들어\\s*(?:놓은|둔|진)|넣어\\s*(?:놓은|둔)))\\s*${WAS_ADDED}`,
    'g',
  ),
  new RegExp(
    `(?<=(?:${S_MARK}|${F}|${EN_SECTION_NOUN})\\s*)(?:\\b(?:that|which)\\s+)?\\b(?:(?:i|we|you)(?:['’]ve|\\s+have|\\s+had)?|(?:was|were|has\\s+been|have\\s+been))\\s+(?:(?:just|recently|already|previously|newly)\\s+)?(?:added|created|made|built|inserted)\\b`,
    'gi',
  ),
  new RegExp(
    `\\b(?:newly|recently|just|previously|already)[\\s-]+(?:added|created)\\s+(?=(?:(?!${EN_NOT_IN_NOUN}\\b)[\\w'’-]+\\s+){0,2}(?:${NAME_MARK}|${F}|${S_MARK}|${EN_SECTION_NOUN}\\b))`,
    'gi',
  ),
];
/**
 * "ボタン付きのメインビジュアルを追加", "버튼이 있는 히어로 섹션을 추가": a button or an image that describes the new section before its name.
 * It is moved behind the object ("メインビジュアルを、ボタン付きで追加"), where it is read together with the section
 */
const JA_PLACE_END =
  /(?:に(?!\s*(?:リンク|つな|繋|飛|移動|遷移|誘導|ジャンプ|案内|行|進|い[くけ]))|へ(?!\s*(?:の|リンク|つな|繋|飛|移動|遷移|誘導|ジャンプ|案内|行|進|い[くけ])))\s*/g;
const KO_PLACE_END = /에\s+(?!\s*(?:연결|링크|이동|가는))/g;
/** Where the place in front of a description ends, or 0 */
const placeEnd = (said: string, place: RegExp): number => {
  const last = [...said.matchAll(place)].at(-1);
  return last ? last.index + last[0].length : 0;
};
const SOV_HAVING: [having: RegExp, place: RegExp, join: (part: string) => string][] = [
  [
    new RegExp(
      `([^。．.、,，！!？?;；\\n]*?${F})\\s*(?:(?:付き|つき|付)の|(?:の|が|も)\\s*(?:ある|(?:付い|つい|入っ)(?:た|ている))|を\\s*(?:(?:付け|つけ|備え|入れ|置い|載せ|持っ|配置し)た|持つ))\\s*(${S_MARK}(?:\\s*(?:の\\s*)?${SOV_SECTION_NOUN})?\\s*(?:を|も))`,
      'g',
    ),
    JA_PLACE_END,
    (part) => `、${part}付きで`,
  ],
  [
    new RegExp(
      `([^。．.、,，！!？?;；\\n]*?${F})\\s*(?:(?:이|가|도)?\\s*(?:있는|달린|붙은|들어간|포함된|딸린)|(?:을|를)\\s*(?:가진|갖춘|넣은|붙인|포함한|포함하는))\\s*(${S_MARK}(?:\\s*${SOV_SECTION_NOUN})?\\s*(?:을|를|도))`,
      'g',
    ),
    KO_PLACE_END,
    (part) => `, ${part.trim()}와 함께 `,
  ],
];
/** "リンク先が製品ページのボタン", "링크가 제품 페이지인 버튼": the same as "製品ページへのボタン" */
const SOV_LINK_BEFORE: [RegExp, string][] = (
  [
    ['(?:が|は)', 'の', '(?:という|の)?', 'への'],
    ['(?:가|이|는|은)', '인', '(?:이?라는)?', '로 연결되는 '],
  ] as const
).map(([topic, end, called, link]) => [
  new RegExp(
    `(${F})\\s*${topic}\\s*((?:[^。．.、,，！!？?;；\\n\uE000]|\uE000[RST]\\d+\uE001){1,40}?)\\s*${end}\\s*(?=(?:${NAME_MARK}\\s*${called}\\s*)?(${F}))`,
    'g',
  ),
  link,
]);
const SOV_WITH: [having: RegExp, place: RegExp][] = [
  [
    new RegExp(
      `(${S_MARK}(?:\\s*(?:の\\s*)?${SOV_SECTION_NOUN})?\\s*(?:を|も)\\s*)([^。．.、,，！!？?;；\\n]*?${F})(?=\\s*(?:付き|つき|付)で)`,
      'g',
    ),
    JA_PLACE_END,
  ],
  [
    new RegExp(
      `(${S_MARK}(?:\\s*${SOV_SECTION_NOUN})?\\s*(?:을|를|도)\\s*)([^。．.、,，！!？?;；\\n]*?${F})(?=\\s*(?:와|과|이랑|랑|하고)\\s*(?:함께|같이))`,
      'g',
    ),
    KO_PLACE_END,
  ],
];
/** The clause adds or creates something (read before the creation verbs are turned into add verbs) */
const CREATES = new RegExp(
  `${ADD_VERB.source}|\\b(?:create|build|make|generate|put|place|include|introduce)\\b|作成|作っ|作り|つくっ|設け|設置|挿入|만들|생성`,
  'i',
);

// ---- Words that are a part of a text ----
//
// "Include "…" in the body", 本文の最後に「…」と書いて: the words become a part of the text, and the rest of it stays. They are the whole new text
// only when the request says so ("Change the body to …", 本文を「…」にして). For a heading and a button, words that are put or written there
// are the new wording, so more is needed: a place inside the text, or a verb that can only mean a part

/** `within`: the words are said to be a part. `into`: they go into the field, or are used in it. `out`: they leave it */
const PART_OF_TEXT: Record<Lang, Record<'within' | 'into' | 'out', RegExp>> = {
  en: {
    within: new RegExp(
      [
        `\\b(?:includ|mention|contain)\\w*\\b[^\uE000]*${R}`,
        `\\b(?:start|begin|open|end|finish|clos|conclud)\\w*\\b[^.]*\\bwith\\b[^\uE000]*${R}`,
        `${R}[^\uE000]*\\bin\\s+it\\b`,
        `\\b(?:end|start|beginning|top|bottom|(?:(?:first|second|last)\\s+)?(?:sentence|line|paragraph|word)s?)\\s+(?:of|in)\\s+[^\uE000]*${F}`,
      ].join('|'),
      'i',
    ),
    into: new RegExp(
      `${R}[^\uE000]*\\b(?:in|into|inside|within|on|to)\\s+[^\uE000]*${F}|\\busing\\b[^\uE000]*${R}`,
      'i',
    ),
    out: new RegExp(`${R}[^\uE000]*\\b(?:from|in|of)\\s+[^\uE000]*${F}`, 'i'),
  },
  ja: {
    within: new RegExp(
      [
        `${R}[^\uE000]{0,12}?(?:含|触れ|言及|盛り込|織り込|追記|書き足|書き添え)`,
        `${R}\\s*(?:で|から)\\s*(?:始|終|締|結)`,
        `${F}\\s*の\\s*一?番?\\s*(?:最後|最初|冒頭|先頭|末尾|文末|文頭|終わり|上|下|(?:\\d+|[一二三])\\s*(?:行|文|段落))`,
      ].join('|'),
    ),
    into: new RegExp(
      `${F}\\s*(?:の(?:中|なか))?(?:に|へ|で)(?!\\s*(?:して|した|する|設定|変|書き換|差し替|置き換))|${R}[^\uE000]{0,12}?(?:入れ(?!替|換|か)|入っ|入る|使|用い)`,
    ),
    out: new RegExp(
      `${F}\\s*(?:の(?:中|なか))?(?:から|の|に(?:ある|入っている))[^\uE000]*${R}|${R}[^\uE000]*${F}\\s*から`,
    ),
  },
  ko: {
    within: new RegExp(
      [
        `${R}[^\uE000]{0,12}?(?:포함|언급|담[아긴])`,
        `${R}\\s*(?:으로|로)\\s*(?:시작|끝|마무리|맺)`,
        `${F}\\s*(?:의\\s*)?(?:맨\\s*)?(?:끝|마지막|처음|첫|시작|앞|뒤|위|아래)`,
      ].join('|'),
    ),
    into: new RegExp(
      `${F}\\s*(?:안|속)?에(?:서|는|도|다가?)?(?=[\\s\uE000])|${R}[^\uE000]{0,12}?(?:넣|들어[가간]|사용|활용)`,
    ),
    out: new RegExp(`${F}\\s*(?:에서|의|에\\s*있는)[^\uE000]*${R}|${R}[^\uE000]*${F}\\s*에서`),
  },
};
/** What follows these is a wording, never a description of it */
const SAYS_WORDS = /\b(?:rename|call|says?|reads?)\b|라고/i;
/** "本文に「…」を設定して": the text is set to these words */
const SETS_TEXT = /設定|설정/;
/** A verb of the clause changes the text ("Rewrite …", "…に変えて"). The words that it gets are only one part of that */
const rewords = (u: Unit): boolean => {
  const said = words(`${u.text} ${u.predText ?? ''}`);
  return u.lang === 'en' ? EN_KNOWN_CHANGE.test(said) : TRANSFORM[u.lang ?? 'ja'].test(said);
};
const LONG_TEXTS: readonly (FieldKind | 'cta' | 'url')[] = ['body', 'subheading'];
const TEXT_FIELDS = ['heading', 'subheading', 'body', 'ctaLabel'] as const;

/**
 * Where a wording stands that a text is replaced with: "to …", "say …", "「…」に変えて", "…라고". Everywhere else the words describe the text
 * ("about …", "with … in mind", 「…」を軸に, 「…」が分かる, "…을 주제로"), and nobody knows whether the text is to consist of them
 */
const NEW_WORDING: Record<Lang, { before: RegExp; after: RegExp }> = {
  en: {
    before:
      /(?:^|[\p{P}\uE001]|(?<!\b(?:similar|close|closer|according|refer\w*|allud\w*|true|related|thanks|due)\s+)\b(?:to|into|as|with|be|is|was|says?|said|saying|reads?|reading|calls?|called|names?|named|rename|labels?|labell?ed|titles?|titled|texts?|wordings?|words?|copy|phrase|line|sentence|message|slogan|tagline|use|using|put|set|make|makes|write|writes|type|enter|change|replace|from|than|not|and|or|the|a|an|new|current|old|just|simply|only|exactly|now|please|back|instead)\b|\b(?:swap|switch|exchange)\b[^.]*\bfor)\s*$/iu,
    after:
      /^\s*(?:$|[\p{P}\uE000]|(?:and|or|but|instead|please|for|on|to|into|with|not|from|rather|so|because|since|then|when|if|only|too|now|again|everywhere|is|was|should|sounds?|would|thanks?|there|here)\b|(?:(?:as|in)\s+)?(?:(?:the|our|your|its|this|that|my|an?|all|both|new|text|of|wording|words|copy)\s+)*\uE000)/iu,
  },
  ja: {
    before: /(?:)/,
    after:
      /^\s*(?:$|[\p{P}\uE000]|(?:に|へ|と|で|って|として)\s*(?:$|[\p{P}\uE000]|(?:変|書[いきかけ]|替|換|直|修正|更新|設定|差し|置き?換|統一|切り替|戻|決|記載|表記|表示|入れ|つけ|付け|名付|い[うっ]|言|し[てまたろよなちと]|す[るれ]|な[るっりら]|お願|ください|下さい|どう|いい|良い|よい|OK))|と\s*[^\uE000。、]{1,12}(?:ページ|頁)|(?:だ|です|でお願|が\s*(?:いい|良い|よい|\uE000)|を\s*(?:\uE000|設定|書[いきか]|入れ|使|付け|つけ)|から\s*\uE000|の\s*(?:文言|言葉|文|一文|文字|表記|ひとこと|一言|まま|\uE000)|(?:では|じゃ)な|より|だけ|のみ|も))/iu,
  },
  ko: {
    before: /(?:)/,
    after:
      /^\s*(?:$|[\p{P}\uE000]|(?:으로|로)\s*(?:$|[\p{P}\uE000]|(?:다시\s*|새로\s*|좀\s*|전부\s*|모두\s*)?(?:바꿔|바꾸|바꿉|변경|수정|고쳐|고치|교체|해|하|써|쓰|적|설정|부탁|통일|업데이트|작성|표시|표기|지정|입력|맞춰|정해|대체|되|넣))|이?라[고는]|이?란|이?야|입니다|이?[에예]요|(?:이|가)\s*(?:\uE000|좋|돼|되)|(?:을|를)\s*(?:\uE000|설정|써|쓰|적|넣|사용)|에서\s*\uE000|의\s*\uE000|만|도|은|는|(?:이|가)?\s*아니|말고|대신)/iu,
  },
};
/** "the tone of the body", 本文の結び, 본문의 분위기: not the text itself changes, but something of it */
const OF_TEXT: Record<Lang, RegExp> = {
  en: new RegExp(
    `\\b([a-z]+)\\s+(?:of|in)\\s+(?:(?:the|our|your|its|this|that|my|new)\\s+)*${F}[^\uE000]*$`,
    'i',
  ),
  ja: new RegExp(`${F}\\s*の\\s*([^\uE000。、をはがにのへで]{1,12})[をはがも][^\uE000]*$`),
  ko: new RegExp(`${F}\\s*의\\s*([^\uE000\\s,]{1,8}?)(?:을|를|은|는|이|가|도)\\s[^\uE000]*$`),
};
/** Words for the text as a whole */
const WHOLE_TEXT =
  /^(?:texts?|cop(?:y|ies)|wordings?|words?|contents?|messages?|strings?|values?|labels?|titles?|names?|文言|文|文章|文面|文字|文字列|テキスト|内容|中身|表記|言葉|コピー|記述|表現|ワード|フレーズ|メッセージ|名前|名称|タイトル|ラベル|全体|全文|部分|ところ|箇所|欄|値|方|ほう|문구|문장|내용|텍스트|글|글자|말|문안|표현|문자|전체|전문|부분|이름|라벨|값|쪽)$/i;
/** "ボタンの文言「…」を短くして", 'the label "…"를 줄여': the wording that is there */
const REWORKED: Record<'ja' | 'ko', RegExp> = {
  ja: new RegExp(`^\\s*を[、,\\s]*(?:(?:もっと|もう?少し|さらに)\\s*)?(?:${TRANSFORM.ja.source})`),
  ko: new RegExp(`^\\s*[을를]\\s*(?:(?:더|조금|좀)\\s*)?(?:${TRANSFORM.ko.source})`),
};
/** The words at the end of `before` and the beginning of `after` say that a text is replaced with the wording between them */
function isNewWording(before: string, after: string, lang: Lang): boolean {
  if (lang !== 'en' && REWORKED[lang].test(after)) return true;
  const part = OF_TEXT[lang].exec(before)?.[1];
  if (part && !WHOLE_TEXT.test(part)) return false;
  return NEW_WORDING[lang].before.test(before) && NEW_WORDING[lang].after.test(after);
}
/** The quoted words of a clause go into its text ('in'), leave it ('out'), or are the text itself (null) */
function partOfText(u: Unit, pieces: Piece[]): 'in' | 'out' | null {
  const fields = fieldNames(u.text, pieces).filter(
    (f) => f === 'heading' || f === 'cta' || f === 'ctaLabel' || LONG_TEXTS.includes(f),
  );
  if (!fields.length || !new RegExp(R).test(u.text)) return null;
  const { within, into, out } = PART_OF_TEXT[u.lang ?? 'ja'];
  if (REMOVE_VERB.test(words(u.predText ?? u.text))) return out.test(u.text) ? 'out' : null;
  if (within.test(u.text)) return 'in';
  const long = fields.every((f) => LONG_TEXTS.includes(f));
  return long && into.test(u.text) && !SETS_TEXT.test(words(u.text)) ? 'in' : null;
}

// ---- A part next to a change of everything ----

/**
 * Words that say that something changes. A polite ending ("…して", "please") does not say it, and neither does a state: "見出しは後回しに
 * して", "見出しは抜きで"
 */
const saysChange = (u: Unit, pieces: Piece[]): boolean => {
  const text = `${u.text} ${u.predText ?? ''}`;
  if ([...text.matchAll(MARK)].some((m) => m[1] === 'R' && pieces[Number(m[2])]!.quoted))
    return true;
  const said = words(text);
  if (u.lang === 'en') return EN_CHANGE.test(said.replace(/\bplease\b/gi, ' '));
  const link = ACTION_CUE.test(said) && fieldNames(text, pieces).includes('cta');
  return link || ADD_VERB.test(said) || new RegExp(`${SOV_REWORKS}|く\\s*$`, 'i').test(said);
};
/** "everything bar the headings": one unknown word between the whole and a part of it */
const EN_ALL_BUT = new RegExp(
  `\uE000B\\d+\uE001\\s+(?!(?:in|on|of|about|for|with|and|or|plus|including|within|inside|from|to|around|across|throughout|under|over|below|above|near|at|by|as|like|into|use|uses|using)\\b)[a-z]+\\s+(?:(?:of|from|for|to)\\s+)?(?:(?:the|our|your|its|all|any)\\s+)?${FS}`,
  'i',
);
/**
 * "全体を書き直して、見出しは飛ばして", "Rewrite everything bar the headings": next to a change of everything, a field or a section is often
 * named because it is to stay. When no word says that it changes, too, nobody knows, and the request is asked back
 */
function doubtNextToAll(units: Unit[], pieces: Piece[]): Unit[] {
  const whole = (u: Unit) => /\uE000B/.test(u.text);
  /** "ページを書き直して" names no part at all */
  const page = (u: Unit) =>
    !u.text.includes('\uE000') && (WHOLE_PAGE.test(u.text) || saysChange(u, pieces));
  const changed = units.filter((u) => u.pol === 'change');
  if (changed.some((u) => u.rest || whole(u) || page(u)))
    for (const u of changed)
      // "見出し以外はそのままで" says itself that the heading, and nothing else, changes
      if (
        whole(u)
          ? EN_ALL_BUT.test(u.text)
          : !u.except && !u.excepted && namesPart(u) && !saysChange(u, pieces)
      )
        u.pol = null;
  // "Shorten all the texts", "모든 글을 짧게 해 주세요" change everything, too
  const every = /\b(?:all|every)\b|すべて|全て|全部|모든|모두/i;
  const all = (u: Unit) => u.rest || whole(u) || WHOLE_PAGE.test(u.text) || every.test(u.text);
  if (!changed.some((u) => u.pol && all(u))) return [];
  return units.filter((u) => {
    // "Make the page calmer" is the change itself. In Japanese and Korean every order looks like a change
    if (u.pol === 'keep' || (u.pol && u.lang === 'en') || u.except || u.excepted) return false;
    return !!shortOrder(u);
  });
}
/**
 * The verb of an order about a thing that is no known part: "Skip the opening hours.", "営業時間は飛ばして", "영업시간은 빼 주세요". Next to a
 * change of everything it can mean that the thing is to stay
 */
const SHORT_ORDER: Record<Lang, RegExp> = {
  en: /^\W*(?:(?:and|but|then|please|just)\s+)*([a-z]+(?:\s+(?:out|over|past|off|aside|up))?)\s+(?:the|our|your|its|this|that)\s+[^\uE000]{1,40}$/i,
  ja: /^\s*(?:ただし?|でも|あと|なお)?[^\uE000]{1,20}[^\uE000、で]は([^\uE000\sをにがはでへと]*(?:[てで]|てください|てほしい))\s*$/,
  ko: /^\s*(?:단|다만|그리고)?[^\uE000]{1,20}[은는]\s+([^\uE000\s]+(?:고|\s*(?:주세요|줘요?|주시고|주십시오|세요)))\s*$/,
};
/** Verbs that say how the texts are written, and not which part they are in */
const OF_WORDING =
  /^(?:us|mention|emphasi|highlight|stress|focus|address|target|includ|describ|explain|tell|writ|say|show|featur|reflect|match|fit|follow|think|consider|imagin|remember|check|avoid|reduc|cut\s+down|mind|get|see|let|want|need|love|like|thank)|少なめ|多め|使|用い|避け|控え|減ら|増や|削っ|書|載せ|入れ|触れ|任せ|써|쓰|사용|피해|피하|줄여|줄이|늘려|넣|적|맡기|살려/i;
/** The verb of a short order, when it is known neither as a change nor as a way of writing */
const shortOrder = (u: Unit): string | null => {
  const done = SHORT_ORDER[u.lang ?? 'en'].exec(u.text)?.[1];
  return done && !OF_WORDING.test(done) && !reworksSection(done) ? done : null;
};

// ---- Other verbs of adding a part ----
//
// "Put a button in …", "…にボタンを置いて", "… 버튼을 달아 주세요": whatever the verb is, a part that goes somewhere is added there. The verb becomes the
// add verb, and the whole text is read again as that request. So a place, a name that no section has, and a part that the section can't
// have are read, kept and asked about in the same way for every verb

/** What a request puts somewhere. `wording`: only a quoted text is said */
export type PutPart = FieldKind | 'cta' | 'wording' | 'section';
/** The fields that hold a wording: a quoted text that is put into one of them is its new wording */
const WORDED: readonly (FieldKind | 'cta' | 'url')[] = [
  'heading',
  'subheading',
  'body',
  'cta',
  'ctaLabel',
  'ctaAction',
  'url',
  'pageTitle',
  'slug',
  'seo',
];
/** What a page can get: a part of a section, or the 3D scene */
const PUT_PARTS: readonly (FieldKind | 'cta' | 'url')[] = [...OWNED_PARTS, 'scene'];
/** A section has one of each of these. "It needs a new heading" replaces the one that is there */
const ONE_EACH: readonly (FieldKind | 'cta' | 'url')[] = ['heading', 'subheading', 'body', 'scene'];

/** Fields that get more of what they hold ("Give the menu a new item"). The others get a new look or wording */
const HOLDS_PARTS: readonly (FieldKind | 'cta' | 'url')[] = ['navigation', 'items', 'form'];

/** Where an English request starts: a clause, "please", "and", "could you", "we should", "to", "don't" */
const EN_REQUEST_START = `(?<=(?:^|[.;:!?,\\n]|\\b(?:please|kindly|maybe|perhaps|and|then|also|just|now|not|never|let['’]?s|(?:can|could|would|should|will|must)\\s+(?:you|we|i)|(?:you|we|i)\\s+(?:can|could|should|will|must))|n['’]t)\\s*)`;
const EN_TO_DO = `(?<=\\b(?:like|love|want|need|have|sure|remember|forget|try|go|nice|good|great|helpful|better)\\s+(?:(?:you|us)\\s+)?to\\s+)`;
const EN_COUNTED =
  '(?:a|an|another|one|two|three|four|five|\\d+|some|several|any|new|more|extra|additional)';
const EN_WORDS_OF_PART = `(?:(?:(?!(?:${EN_NOT_IN_NOUN}|${EN_OWNER_DET}|this|that|these|those|a|an|another|called|named|titled|label+ed|saying|${EN_SECTION_NOUN})\\b)[\\w'’-]+|${ANY_MARK})\\s+){0,3}`;
/** Something that isn't there yet: "a button", "two more items", "images", or a quoted text */
const EN_NEW_PART = `((?:${EN_COUNTED}\\s+)*)${EN_WORDS_OF_PART}(${F}|${NAME_MARK})(?!\\s+${F})`;
const EN_CALLED = `(?:\\s+(?:called|named|titled|label+ed)\\s+${NAME_MARK})?`;
/** What gets the part in "The footer needs a button" and "Give the footer a button" */
const EN_RECEIVER = `((?:(?:the\\s+)?(?:[\\w'’-]+|${F})\\s+of\\s+)?(?:(?:${EN_OWNER_DET}|this|that|each|every|all)\\s+)?(?:(?:about\\s+us|(?!(?:${EN_NOT_IN_NOUN}|${EN_OWNER_DET}|${EN_COUNTED}|should|must|could|can|might|also|really|not|there)\\b)(?:[\\w'’&.-]+|${ANY_MARK}))\\s+){1,5}?)`;
/** They ask for the part, and don't get it */
const EN_NOBODY =
  /^(?:i|we|you|they|it|this|that|me|us|(?:(?:the|our)\s+)?(?:visitors?|people|users?|customers?|clients?))\s*$/i;
/** After "a button" in "Make a button …": one is made. "Make a button bigger" changes one */
const EN_MADE = `(?=${EN_CALLED}\\s*(?:$|[.,;!?\\n]|(?:${EN_PREP}|onto|below|above|that|which|saying|linking|leading|pointing|called|named|titled|label+ed|and|or|please)\\b))`;
/** A comparison can be about the part that is there ("a bigger button", "an item in the list longer") */
const EN_COMPARED =
  /\b(?:less|fewer|shorter|longer|bigger|larger|smaller|better|nicer|cleaner|simpler|brighter|darker|lighter|bolder|clearer|stronger|softer|slower|faster|quicker|gentler|wider|narrower|taller|higher|lower|warmer|cooler|calmer|sharper|smoother|friendlier|different|to\s+be(?!\s+added)|more\s+(?!(?:new|items?|buttons?|images?)\b)[a-z]+)\b/i;
const EN_PUT_VERB =
  'put|place|include|create|build|generate|introduce|attach|embed|install|mount|stick|pop|pin|position|provide|set\\s+up|drop(?=[^.;!?\\n]*\\binto\\b)';
/** "Put an item on the footer": a place. In "Add an item on the environment", "on" says what the item is about */
const EN_PUT_ON = new RegExp(
  `(?:${EN_REQUEST_START}|(?<=\\bto\\s+))(?:put|place|stick|pop|pin|position|mount|attach|embed|install)\\s+(${EN_NEW_PART}${EN_CALLED})\\s+on(?=\\s+([^.;!?\\n]*))`,
  'gi',
);
/** "Position a button in …": the verb, not the arrangement of the page */
const EN_ARRANGED = new RegExp(
  `(?:${EN_REQUEST_START}|(?<=\\bto\\s+))(${F})(?=\\s+(?:${EN_NEW_PART}|(?:${EN_OWNER_DET})\\s+${F}))`,
  'gi',
);
const EN_PUTTING =
  'putting|placing|including|creating|building|making|generating|introducing|attaching|embedding|installing|having';
/** The verbs, and the add verb in the same form. `certain`: what they are said of is always new */
const EN_PUTS: { re: RegExp; add: string; certain: boolean }[] = [
  {
    re: new RegExp(
      `(?:${EN_REQUEST_START}|(?<=\\bto\\s+))(?:${EN_PUT_VERB})\\s+(?=${EN_NEW_PART})`,
      'gi',
    ),
    add: 'add ',
    certain: true,
  },
  {
    re: new RegExp(
      `(?<=\\b(?:about|try|consider|suggest|recommend|propose|mind|by)\\s+)(?:${EN_PUTTING})\\s+(?=${EN_NEW_PART})`,
      'gi',
    ),
    add: 'adding ',
    certain: false,
  },
  {
    re: new RegExp(
      `(?:${EN_REQUEST_START}|${EN_TO_DO})(?:make|have|get|write)\\s+(?=${EN_NEW_PART}${EN_MADE})`,
      'gi',
    ),
    add: 'add ',
    certain: false,
  },
  // "I want …", "We need …", "Could we have …", "There should be …"
  {
    re: new RegExp(
      `(?<!(?:\\bnot|\\bnever|n['’]t|\\blonger)\\s+)\\b(?:(?:(?:could|can|may|should|must|might)\\s+(?:we|i|you)|(?<=\\b(?:we|i|you|it|page|site)\\s+)(?:could|can|should|must|might)|(?<=\\b(?:like|love|want)\\s+)to)\\s+(?:please\\s+)?(?:have|get|see)|there\\s+(?:should|must|could|has\\s+to|needs?\\s+to)\\s+be|(?<=\\b(?:i|we)\\s+(?:(?:also|really|just)\\s+)?)(?:need|want|require)|(?:would|['’]d)\\s+(?:also\\s+)?(?:like|love))\\s+(?=${EN_NEW_PART}${EN_MADE})`,
      'gi',
    ),
    add: ' add ',
    certain: false,
  },
];
/** "A button should be placed in …" */
const EN_PUT_PASSIVE = new RegExp(
  `(?<=(?:^|[.;:!?,\\n]|\\b(?:and|but|then|also|please))\\s*)(${EN_NEW_PART}${EN_CALLED})\\s+(?:should|must|could|can|needs?\\s+to|has\\s+to|have\\s+to)\\s+(?:also\\s+)?be\\s+(?:added|put|placed|included|inserted|created|built|made|introduced|attached|embedded|installed|positioned|provided|set\\s+up)\\b(?!\\s+\\w+er\\b)`,
  'gi',
);
const EN_GETS =
  "(?:(?:(?:should|must|could|can|ought\\s+to|needs?\\s+to|has\\s+to|have\\s+to)\\s+(?:also\\s+)?(?:have|get|contain|include|show|feature|display)|(?:also\\s+)?(?:needs?|wants?|requires?|lacks?|gets?|could\\s+use|is\\s+missing|(?:would|['’]d)\\s+(?:like|love)))\\s+)";
/** No verb stands between the two in "give the hero button a stronger label". What is given has an article, or ends the clause */
const EN_GIVEN = `(?=${EN_COUNTED}\\s|${NAME_MARK}|${EN_WORDS_OF_PART}${F}\\s*(?:$|[.,;:!?\\n]|(?:and|or|too|as|please)\\b))`;
/** "Give the footer a button", "The footer needs a button": the same as "add a button to the footer" */
const EN_RECEIVES: RegExp[] = [
  new RegExp(
    `${EN_REQUEST_START}give\\s+${EN_RECEIVER}${EN_GIVEN}(${EN_NEW_PART}${EN_CALLED})`,
    'gi',
  ),
  new RegExp(
    `(?<=(?:^|[.;:!?,\\n]|\\b(?:and|but|so|then|also|please))\\s*)${EN_RECEIVER}${EN_GETS}(${EN_NEW_PART}${EN_CALLED})(?!\\s+(?:to\\s+be\\s+)?added\\b)`,
    'gi',
  ),
];
const EN_WRITE_WORDING = new RegExp(
  `(?:${EN_REQUEST_START}|${EN_TO_DO})(?:write|mention|show|display|say|print|type|enter|feature|use)\\s+(?=(${NAME_MARK}))`,
  'gi',
);
const EN_FOR_FIELD = new RegExp(`^\\s*for\\s+(?:[\\w'’-]+\\s+){0,4}?(${F})`, 'i');
/** "Put the button in the footer" */
const EN_PUT_THE_PART = new RegExp(
  `(?:${EN_REQUEST_START}|${EN_TO_DO})(?:${EN_PUT_VERB}|have)\\s+(?=(?:${EN_OWNER_DET}|this|that|these|those)\\s+${EN_WORDS_OF_PART}(${F}))`,
  'gi',
);
/** "Put the FAQ in the menu" */
const EN_PUT_SECTION = new RegExp(
  `(?:${EN_REQUEST_START}|${EN_TO_DO})(?:${EN_PUT_VERB}|have)\\s+(?=(?:${EN_OWNER_DET}\\s+)?${S_MARK})`,
  'gi',
);
/** The first place after what is put somewhere, up to the word or the mark that says what it is */
const EN_PUT_PLACE = new RegExp(
  `\\b(as|in|into|inside|within|on|onto|to|under|at)\\s+(?:(?:the\\s+)?(?:end|start|beginning|top|bottom|middle)\\s+of\\s+)?(?:(${EN_OWNER_DET}|this|that|each|every)\\s+)?((?:(?:about\\s+(?=us\\b)|(?!${EN_PREP}\\b)[\\w'’&.-]+\\s+)){0,4}?)(?:(${ANY_MARK})((?:\\s*(?:${EN_SECTION_NOUN}\\b|['’]s?\\b|${ANY_MARK}))*)|([\\w'’&.-]+)(?=\\s*(?:$|[.,;:!?\\n]|(?:${EN_PREP}|and|or|but|please)\\b)))`,
  'i',
);

const SOV_MORE = `(?:(?:${SOV_COUNT}|${SOV_ADVERB}|[、,，])\\s*)*`;
const SOV_DEST = `(?:[^。．.、,，;；！!？?\\n\uE000\uE001を을를]|${ANY_MARK}){1,40}?(?:に|へ|에다가?|에)(?:は|も|는|도)?`;
const SOV_DEST_END = /(?:に|へ|에다가?|에)(?:は|も|는|도)?$/;
/** A part or a quoted text, its particle, and at most one place before the verb ("項目を1つ特長に") */
const SOV_PUT_OBJECT = `(${F}|${NAME_MARK})(\\s*(?:${SOV_COUNT}\\s*)?(?:(?:を|も|は|が|と|って|だけ|のみ|이?라고|[을를도은는이가만])\\s*)*${SOV_MORE}(?:(${SOV_DEST})[\\s、,，]*${SOV_MORE})?)`;
const SOV_PUTS = [
  ...(['make', 'lay', 'write', 'set', 'show'] as const).flatMap((kind) =>
    adding(SOV_PUT_OBJECT, kind).map(([re, add]) => ({ re, add, kind })),
  ),
  ...SOV_WANTS.map(([form, add]) => ({
    re: new RegExp(`${SOV_PUT_OBJECT}(?:${form})`, 'g'),
    add,
    kind: 'want' as const,
  })),
];
/** "よくある質問をメニューに出して" */
const SOV_MENU_PUTS = SOV_MENU_ITEMS.flatMap((items) =>
  adding(`(${items}\\s*${SOV_FILL})`, 'make', 'lay', 'write', 'show'),
);
const SOV_ARRANGED = new RegExp(`${SOV_PUT_OBJECT}${F}(?=\\s*(?:し|する|せず|하|해))`, 'g');
const SOV_SECTION_ARRANGED = new RegExp(
  `${S_MARK}([^。．.！？!?;；\\n\uE000]*(?:\uE000P\\d+\uE001[^。．.！？!?;；\\n\uE000]*)?)(${F})(?=\\s*(?:し|する|せず|하|해))`,
  'g',
);
/** "項目を2列に配置して": how the parts that are there are arranged */
const SOV_ARRANGEMENT =
  /(?:(?:\d+|[一二三四])\s*[列段行]|横|縦|交互|均等|等間隔|格子状?|グリッド状?|(?:\d+|[한두세네])\s*(?:열|줄|단)|가로|세로)$/;
const arranges = (place: string) => SOV_ARRANGEMENT.test(place.trim().replace(SOV_DEST_END, ''));
/** What is wanted is compared with what is there ("もっと短い項目がほしい") */
const SOV_COMPARED = /(?:もっと|もう少し|より|더|좀\s*더|덜)[^、。,.]*$/;
/** The end of a clause before another one in the same sentence ("見出しを短くして、") */
const SOV_CLAUSE_END =
  /(?:(?<!につ)[しっいえけめべれせねげきびちりじみ]て|[んい]で(?!す)|[고며])[\s、,]*/g;
/** The part of the sentence that belongs to the same clause as what follows it */
const sovClause = (before: string): string => {
  const said = /[^。．.！？!?;；\n]*$/.exec(before)![0];
  const end = [...said.matchAll(SOV_CLAUSE_END)].at(-1);
  return end ? said.slice(end.index + end[0].length) : said;
};
/** A known word at the end of a place ("特長の部品の中") */
const SOV_KNOWN_PLACE = new RegExp(
  `\uE000([A-Z])(\\d+)\uE001\\s*(?:(?:(?:の|という|의|이?라는)\\s*)?${SOV_SECTION_NOUN}\\s*)?(?:(?:の|의)?\\s*(?:中|なか|内|ところ|欄|枠|一覧|안|속)\\s*)?$`,
);
/** "特長の下", "below the hero" */
const SOV_BESIDE = /\uE000P\d+\uE001[^\uE000]*$/;
const EN_BESIDE =
  /\uE000P\d+\uE001|\b(?:behind|under|underneath|below|beneath|above|beside|between|next\s+to)\b/i;

/** The thing that a place is next to, or one of the two it is between ("特長と本文の間") */
const BESIDE_OR_BETWEEN = new RegExp(
  `\uE000P\\d+\uE001|${ANY_MARK}(?=\\s*(?:の?\\s*${SOV_SECTION_NOUN})?\\s*(?:の|의)?\\s*(?:間|あいだ|사이))|(?<=\\bbetween\\s+(?:${EN_OWNER_DET}\\s+)?)${ANY_MARK}`,
  'gi',
);

/** `beside`: next to, above, below or behind something */
type PutPlace = 'name' | 'field' | 'beside' | 'other';
/** Reads what a clause puts, and where */
function putReader(pieces: Piece[]) {
  const fieldAt = (m: string) => {
    const t = pieces[Number(/\d+/.exec(m)![0])]!.term;
    return t?.k === 'F' ? t.field : null;
  };
  const isPart = (m: string) => {
    const field = fieldAt(m);
    return !!field && PUT_PARTS.includes(field);
  };
  /** "照明を付けて", "Create an animation": a setting of the 3D scene, that is switched on. Only the scene itself is a part to add */
  const isSetting = (m: string) =>
    fieldAt(m) === 'scene' && !/3d|立体|scene/i.test(pieces[Number(/\d+/.exec(m)![0])]!.text);
  /** The menu, the colors, the 3D scene: only with a place that is named it matters which verb puts them there */
  const isSite = (m: string) => {
    const field = fieldAt(m);
    return SITE_FIELDS.includes(field as FieldKind);
  };
  /** The last word of a place that the vocabulary knows */
  const known = (kind: string, m: string): PutPlace => {
    if (kind === 'P') return 'beside';
    const field = kind === 'F' ? fieldAt(m) : null;
    return field && WORDED.includes(field) ? 'field' : 'name';
  };
  /** What stands before "に" or "에": a section (by any name), a field that gets a wording, or where, when and how */
  const sovPlace = (head: string, lang: 'ja' | 'ko'): PutPlace => {
    const m = SOV_KNOWN_PLACE.exec(head);
    if (m) return known(m[1]!, m[0]);
    if (SOV_BESIDE.test(head)) return 'beside';
    return SOV_NOUN_END.test(head) || sovOwner(head, lang)?.sure ? 'name' : 'other';
  };
  /** The places of a clause up to its object (`dest`: the one behind the object), the nearest one to the verb first */
  const sovHeads = (before: string, dest: string | undefined): string[] => {
    const clause = sovClause(before);
    const heads = [...clause.matchAll(SOV_TO)].map((m) => clause.slice(0, m.index)).reverse();
    return dest ? [dest.replace(SOV_DEST_END, ''), ...heads] : heads;
  };
  /** The first place of an English clause. No place: null */
  const enPlace = (clause: string): PutPlace | null => {
    const m = EN_PUT_PLACE.exec(clause);
    if (!m) return null;
    const [, by, det, words, mark, more, last] = m;
    if (mark) {
      const field = `${mark}${more ?? ''}`.match(new RegExp(F, 'g'))?.at(-1);
      return field ? known('F', field) : known(mark[1]!, mark);
    }
    const said = `${words}${last}`;
    const name = enOwner(said.trim().split(/\s+/));
    const sure =
      !!det ||
      /^(?:to|into|inside|within|onto)$/i.test(by!) ||
      EN_KNOWN_NAME.test(said) ||
      EN_BARE_NAME.test(name ?? '');
    return name && by!.toLowerCase() !== 'as' && sure ? 'name' : 'other';
  };
  return { fieldAt, isPart, isSetting, isSite, sovPlace, sovHeads, enPlace };
}
/** The rest of an English clause from `at`, and what stands before it */
const enRest = (s: string, at: number) => /^[^.;!?\n]*/.exec(s.slice(at))![0];
const enBefore = (s: string, at: number) => /[^.;!?\n]*$/.exec(s.slice(0, at))![0];
/** "ナビゲーションの項目": the thing that the object belongs to */
const SOV_OWNED = new RegExp(`(${F})\\s*(?:の|의)?\\s*$`);
/** "見出しに「…」を": the text is for the field right before it */
const SOV_FIELD_BEFORE = new RegExp(`${F}\\s*(?:は|を|も|が|:|[은는을를도이가])?\\s*$`);

/** Gives every other verb that adds a part or a quoted text the form of the add verb */
function putsAsAdds(said: string, pieces: Piece[]): string {
  const { isPart, isSetting, isSite, sovPlace, sovHeads } = putReader(pieces);
  let s = enPutsAsAdds(said, pieces);
  // "…にボタンを配置して": the verb, not the arrangement of the page
  s = s.replace(SOV_ARRANGED, (m: string, _object, _rest, dest: string | undefined) => {
    const at = m.lastIndexOf('\uE000');
    const { text } = pieces[Number(/\d+/.exec(m.slice(at))![0])]!;
    const verb = /^(?:配置|배치)$/.test(text) && !(dest && arranges(dest));
    return verb ? m.slice(0, at) + text : m;
  });
  // "特長の部品を一番上に配置して": the verb as well, where a section and a place on the page are said
  s = s.replace(SOV_SECTION_ARRANGED, (m: string, place: string, mark: string) => {
    const { text } = pieces[Number(/\d+/.exec(mark)![0])]!;
    const at = placeOf(place, /[가-힣]/.test(text) ? 'ko' : 'ja');
    const said = /\uE000P\d+\uE001/.test(place) || at.place || at.nth || at.unclear;
    return /^(?:配置|배치)$/.test(text) && said ? m.slice(0, -mark.length) + text : m;
  });
  for (const [re, add] of SOV_MENU_PUTS)
    s = s.replace(re, (m: string, items: string, ...g: unknown[]) =>
      menuSections(g.at(-1) as Record<string, string>, pieces).length ? `${items}${add}` : m,
    );
  for (const { re, add, kind } of SOV_PUTS) {
    const lang = /[가-힣]/.test(add) ? 'ko' : 'ja';
    s = s.replace(
      re,
      (m: string, object: string, rest: string, dest: string | undefined, ...g: unknown[]) => {
        const [at, all] = g as [number, string];
        const before = all.slice(0, at);
        const heads = sovHeads(before, dest);
        const where = heads.map((head) => sovPlace(head, lang));
        const wording = object[1] !== 'F';
        if (wording && (where[0] === 'field' || SOV_FIELD_BEFORE.test(before))) return m;
        // "見出しの後ろに暗い背景を置いて" isn't about the background of the whole site. "ナビゲーションの項目" is the menu
        const site = isSite(object) || isSite(SOV_OWNED.exec(before)?.[1] ?? object);
        const named = site ? where.some((x) => x !== 'other') : where.includes('name');
        if (!wording && !isPart(object) && !(site && named)) return m;
        if (!named && isSetting(object)) return m;
        const isNew = {
          make: true,
          lay: named || !heads.some(arranges),
          write: named || wording,
          set: named && !dest,
          show: wording,
          // "もっと大きいボタンがほしい": can be the one that is there
          want: (named || SOV_OBJECT_START.test(before)) && !SOV_COMPARED.test(before),
        }[kind];
        return isNew ? `${object}${rest}${add}` : m;
      },
    );
  }
  return s;
}

function enPutsAsAdds(said: string, pieces: Piece[]): string {
  const { fieldAt, isPart, isSetting, isSite, enPlace } = putReader(pieces);
  /** A part that can be added, or a quoted text that isn't the new wording of a field */
  const isNew = (mark: string, all: string, at: number): boolean => {
    const after = enRest(all, all.indexOf(mark, at) + mark.length);
    const where = enPlace(after) ?? enPlace(enBefore(all, at));
    if (mark[1] === 'F')
      return isSite(mark) && ((where && where !== 'other') || EN_BESIDE.test(after))
        ? true
        : isPart(mark) && (where === 'name' || !isSetting(mark));
    // 'Use "…" for the button'
    const field = EN_FOR_FIELD.exec(after)?.[1];
    if (where === 'field' || (field && WORDED.includes(fieldAt(field)!))) return false;
    return !/\b(?:instead|where)\b/i.test(after);
  };
  /** What is wanted can be a change of what is there: "a bigger button", "a new heading" */
  const changes = (counts: string, mark: string, text: string): boolean =>
    EN_COMPARED.test(words(text)) ||
    (ONE_EACH.includes(fieldAt(mark)!) && /\b(?:new|fresh)\b/i.test(`${counts} ${words(text)}`));
  let s = said.replace(EN_ARRANGED, (m: string) => {
    const { text } = pieces[Number(/\d+/.exec(m)![0])]!;
    return /^position$/i.test(text) ? text : m;
  });
  for (const re of EN_RECEIVES)
    s = s.replace(re, (m: string, to: string, part: string, counts: string, mark: string) => {
      const field = /\uE000F\d+\uE001\s*$/.exec(to)?.[0];
      const wording = mark[1] !== 'F';
      if (wording ? field && WORDED.includes(fieldAt(field)!) : !isPart(mark) && !isSite(mark))
        return m;
      const nobody = EN_NOBODY.test(to);
      if (nobody && !isPart(mark) && !wording) return m;
      // "Give the features section a shorter heading", "Give the 3D scene a dark background": the one that is there changes
      const ofField = field && !HOLDS_PARTS.includes(fieldAt(field)!);
      if (changes(counts, mark, part) || ofField)
        return nobody ? m : `change ${part.replace(/^an?\s/i, 'the ')} of ${to.trim()}`;
      return nobody ? `add ${part}` : `add ${part} to ${to.trim()}`;
    });
  s = s.replace(EN_PUT_ON, (m: string, part: string, _counts, _mark, where: string) =>
    enPlace(`on ${where}`) === 'name' && !/\b(?:in|into|inside|within|to)\b/i.test(where)
      ? `add ${part} onto`
      : m,
  );
  for (const { re, add, certain } of EN_PUTS)
    s = s.replace(re, (m: string, counts: string, mark: string, at: number, all: string) => {
      if (!isNew(mark, all, at + m.length)) return m;
      const written = /^write/i.test(m) && ONE_EACH.includes(fieldAt(mark)!);
      const clause = enRest(all, at + m.length);
      return !certain && (written || changes(counts, mark, clause)) ? m : add;
    });
  return s
    .replace(EN_PUT_PASSIVE, (m: string, part: string, _counts, mark: string) =>
      mark[1] !== 'F' || isPart(mark) ? `add ${part}` : m,
    )
    .replace(EN_WRITE_WORDING, (m: string, mark: string, at: number, all: string) =>
      isNew(mark, all, at + m.length) ? 'add ' : m,
    )
    .replace(EN_PUT_THE_PART, (m: string, mark: string, at: number, all: string) => {
      const rest = enRest(all, all.indexOf(mark, at) + mark.length);
      return isPart(mark) && enPlace(rest) === 'name' ? 'add ' : m;
    })
    .replace(EN_PUT_SECTION, (m: string, at: number, all: string) =>
      inMenu(enRest(all, at + m.length), pieces).length ? 'add ' : m,
    );
}

/** Verbs and forms that change, move, hide or remove what is there */
const SOV_REWORKS = [
  TRANSFORM.ja.source,
  TRANSFORM.ko.source,
  ...STRUCTURE.filter(([k]) => k !== 'add').map(([, re]) => re.source),
  '合わせ|揃え|そろえ|近づけ|寄せ|統一|戻[しす]|減ら|絞|まとめ|分け|要約|校正|整理|目立|強調',
  '맞추|맞춰|통일|되돌|줄이|모아|나눠|요약|정리|강조',
  // "明るくして", "밝게 해 주세요"
  '(?:^|く|う|게|도록)\\s*(?:し(?:て|た|ま)|する|せず|なる|해|하)',
].join('|');
/** Next to them a place isn't where something new goes. The last one is "見出しを「…」にして" */
const SOV_KNOWN_CHANGE = new RegExp(
  `${SOV_REWORKS}|${ACTION_CUE.source}|に\\s*(?:し(?:て|た|ま)|する|せず|なる)`,
  'i',
);
/** "お客様に項目を説明して": somebody, not a place */
const SOV_PERSON =
  /(?:様|さん|者|人|方|客|ユーザー?|世代|層|家族|子ども|子供|女性|男性|社員|みんな|皆)$/;
const EN_KNOWN_CHANGE = new RegExp(
  `\\b(?:${EN_VERBS.filter((v) => !/^(?:set|make|made|use|put|say|write|add|insert|append|drop|show|reveal|create|build|built|include|introduce|mention|give|read)$/.test(v)).join('|')})(?:s|d|ed|es|ing|n)?\\b|\\bset\\b[^.;!?\\n]*\\bto\\b`,
  'i',
);
/** Verbs of leaving something as it is */
const EN_KEEPS =
  /\b(?:keep|keeping|leave|leaving|preserv(?:e|ing)|retain(?:ing)?|maintain(?:ing)?|protect(?:ing)?|touch(?:ing)?|alter(?:ing)?)\b/i;
const EN_CHANGES_OR_KEEPS = new RegExp(`${EN_ANY_VERB.source}|${EN_KEEPS.source}`, 'gi');
/** The same for a verb that stands alone. 'called "About us"' gives a name */
const EN_CHANGES_WHOLE = new RegExp(`^(?!call|name|title|label)(?:${EN_KNOWN_CHANGE.source})`, 'i');
const EN_SOME_PART = new RegExp(`\\b${EN_COUNTED}\\s+(?=${EN_NEW_PART})`, 'gi');
const EN_SOME_WORDING = new RegExp(
  `(?:${EN_REQUEST_START}|${EN_TO_DO})([a-z]+(?:\\s+(?:up|in|out|on))?)\\s+(${NAME_MARK})`,
  'gi',
);
/** The clause that the part belongs to, in a sentence with several of them ("Shorten the heading and … an item in …") */
const EN_CLAUSE_START = /(?<=(?:,|\b(?:and|then|but)\b)\s*)[a-z]+(?:\s+(?:up|in|on|out))?\s+$/i;
const EN_NEXT = new RegExp(
  `(?:,|\\b(?:and|then|but)\\b)\\s*(?:(?:and|then|also|please|just)\\s+)*(?:${EN_VERBS.join('|')})\\b.*$`,
  'i',
);
const EN_ITS_NAME = new RegExp(`\\b(?:called|named|titled|label+ed)\\s+${NAME_MARK}`, 'gi');
/** "ボタンを掲載して", "항목을 적어 주세요": without a place, too, it isn't said whether the part is new */
const SOV_WRITES =
  /^(?:掲載|記載|明記|追記|記入|設定|書[いきくか]|記[しすさ]|出[しすさ]|올[려리]|적[어고]|써|실어|내\s*(?:주|고)|기재|게재|구성|설정)/;
/** "…と書いてありますが", "…が載っています": how it is now */
const SOV_STATE =
  /[てで](?:あ[るりっ]|い(?:る|ま[すし]|た(?!だ)|な|て)|ます)|[っんいし][てで]る|[어아]\s*(?:있|놓)|되어|돼\s*있/;
/** The end of the verb of a clause, where another clause follows ("…を仕込んで見出しを短くして", "…을 표시하고 제목을 짧게 해 주세요") */
const SOV_VERB_END =
  /(?<=[てで])(?=\s*[^\sあいお下くほも欲頂お\uE000\uE001ぁ-ん]|\s*\uE000)|(?<=고)\s+(?!싶|있)/;
/** Between a place and the part that goes there: a count, "new", its name, an adjective. A verb takes the place for itself ("記憶に残る項目") */
const SOV_BETWEEN = new RegExp(
  `^[\\s、,]*${SOV_FILL}(?:(?:${SOV_NEW}|${NAME_MARK}\\s*(?:という|の|이?라는)?|[^\\s。．.、,，をにへはがも을를에\uE000\uE001]{0,11}(?:(?<!な)い|な|の)|[가-힣]{1,6}(?=\\s))\\s*){0,3}$`,
);
const SOV_SOME_PART = new RegExp(`${SOV_PUT_OBJECT}(?![\uE000のとやで의와과])`, 'g');

/**
 * A new part that goes to a named place by a verb that is known neither as one of adding nor as one of changing ("…にボタンを仕込んで"). Read as a
 * change, the place would be lost and another part would change, so the contract asks
 */
function unreadPut(s: string, pieces: Piece[]): PutPart | null {
  const { fieldAt, isPart, sovPlace, enPlace } = putReader(pieces);
  const part = (m: string): PutPart | null =>
    m[1] === 'R' ? 'wording' : isPart(m) ? (fieldAt(m) as PutPart) : null;
  for (const m of s.matchAll(SOV_SOME_PART)) {
    const what = part(m[1]!);
    const rest = /^[^。．.、,，！!？?;；\n]*/.exec(s.slice(m.index + m[0].length))![0];
    const verb = rest.slice(0, SOV_VERB_END.exec(rest)?.index ?? rest.length);
    const before = s.slice(0, m.index);
    const lang = /[가-힣]/.test(before + verb) ? 'ko' : 'ja';
    if (!what || !/[ぁ-んァ-ヶ一-龯가-힣]/.test(m[2]! + verb)) continue;
    if ([ADD_VERB, SOV_KNOWN_CHANGE, SOV_STATE].some((re) => re.test(words(verb)))) continue;
    // The place stands right before the part, or between the part and the verb ("見出しを青に" has no verb: it says how)
    const clause = sovClause(before);
    const heads = [...clause.matchAll(SOV_TO)]
      .filter((x) => SOV_BETWEEN.test(clause.slice(x.index + x[0].length)))
      .map((x) => clause.slice(0, x.index));
    if (m[3] && verb.trim()) heads.push(m[3].replace(SOV_DEST_END, ''));
    const named = heads.some(
      (head) =>
        !SOV_PERSON.test(head) &&
        // "見出しを「…」に…": a new wording. "「…」に項目を…": the name of a section
        !(what !== 'items' && new RegExp(`${NAME_MARK}\\s*$`).test(head)) &&
        !(new RegExp(S_MARK).test(head) && /使|活用|利用|採用|사용|활용/.test(verb)) &&
        sovPlace(head, lang) === 'name',
    );
    const some = (what === 'items' || what === 'cta') && !m[3];
    if (named || (some && SOV_WRITES.test(verb))) return what;
  }
  for (const m of s.matchAll(EN_SOME_PART)) {
    const what = part(m[2]!);
    const lead = enBefore(s, m.index);
    const verb = lead.slice(EN_CLAUSE_START.exec(lead)?.index ?? 0);
    const clause = words(verb + enRest(s, m.index).replace(EN_ITS_NAME, ' ').replace(EN_NEXT, ''));
    if (!what || [ADD_VERB, EN_KNOWN_CHANGE, EN_COMPARED].some((re) => re.test(clause))) continue;
    const rest = enRest(s, s.indexOf(m[2]!, m.index) + m[2]!.length);
    const named = (enPlace(rest) ?? enPlace(lead)) === 'name';
    // "a button", 'an item called "…"': most likely a new one, wherever it goes. "Drop an item" removes one, but "in …" can say where a
    // new one goes. A section has one image and one heading, so a change is as likely
    const one = what !== 'items' && what !== 'cta';
    const typed = one && new RegExp(S_MARK).test(rest) && /\buse\b/i.test(clause);
    if (named ? !typed : !one && !/\bdrop\b/i.test(clause)) return what;
  }
  for (const m of s.matchAll(EN_SOME_WORDING)) {
    const [, verb, mark] = m;
    const where = enPlace(enRest(s, m.index + m[0].length)) ?? enPlace(enBefore(s, m.index));
    if (
      part(mark!) &&
      where === 'name' &&
      ![ADD_VERB, EN_KNOWN_CHANGE].some((re) => re.test(verb!))
    )
      return 'wording';
  }
  return null;
}

/** 追加する数（「a」「one」「1 つ」「하나」→ 1、数のない複数・「いくつか」→ 上限なし。書いていなければ 1） */
function quantityOf(text: string): Quantity {
  const d = QTY_DIGIT.exec(text);
  if (d) {
    const n = Number(d[1] ?? d[2]);
    return { min: n, max: n, explicit: true };
  }
  if (/\b(?:some|several|multiple|few|many)\b|いくつか|複数|数件|여러|몇\s*개/i.test(text))
    return { min: 1, max: null, explicit: false };
  for (const [re, n] of QTY_WORDS) if (re.test(text)) return { min: n, max: n, explicit: true };
  if (QTY_MANY.test(text)) return { min: 1, max: null, explicit: false };
  return { min: 1, max: 1, explicit: false };
}

const EN_PROTECT_OBJECT =
  /\b(?:keep|keeping|leave|leaving|preserve|preserving|retain|retaining|maintain|maintaining|protect|protecting|change|changing|touch|touching|modify|modifying|alter|altering|edit|editing|rename|renaming|replace|replacing|update|updating)\s+(?:(?:the|our|any|its|their|my|your|all|of)\s+)*([a-z][\w-]*)/gi;
const EN_SUBJECT = /^\s*(?:and\s+|but\s+|while\s+)?(?:the|our|its|their|my|your)\s+([a-z][\w-]*)/i;
/** What can't be checked, whatever the request says of it. It opens nothing, and is left to the text itself */
const EN_QUALITY =
  'way|tone|style|feel|look|vibe|voice|mood|atmosphere|quality|meaning|facts?|information|content|details?';
const JA_QUALITY = '内容|事実|意味|雰囲気|印象|トーン|口調|感じ|情報|詳細';
const KO_QUALITY = '내용|사실|의미|분위기|느낌|톤|정보';
const OF_QUALITY = new RegExp(`\\b(?:${EN_QUALITY}|it|them)\\b|${JA_QUALITY}|${KO_QUALITY}`, 'i');
const EN_PRONOUN = new RegExp(
  `^(?:it|its|them|they|this|that|these|those|anything|everything|nothing|something|too|so|as|same|unchanged|untouched|intact|the|a|an|much|more|less|other|others|rest|else|in|on|at|to|for|with|short|shorter|brief|simple|clear|concise|under|below|within|${EN_QUALITY})$`,
  'i',
);
const JA_PROTECT_NOUN = /([一-龯ァ-ヶーA-Za-z0-9]{2,})(?:は|を|も)/g;
const JA_PRONOUN = new RegExp(
  `^(?:これ|それ|あれ|ここ|そこ|ほか|他|残り|全体|すべて|全て|全部|${JA_QUALITY})$`,
);
const KO_PROTECT_NOUN = /([가-힣A-Za-z0-9]{2,})(?:은|는|을|를|도)(?=\s|$)/g;
const KO_PRONOUN = new RegExp(`^(?:이것|그것|저것|나머지|전체|전부|모두|다른|${KO_QUALITY})$`);

/**
 * 変えないように頼まれた節で、項目として読めなかった名詞（「do not change the brand slogan」の slogan）。項目・部品・
 * ページの言葉がなく、守る対象の名詞があるときだけ。内容・事実・雰囲気・口調のような、決定的に確かめられない品質の
 * 求めは数えない（契約で守れないが、範囲を広げる根拠にもしない）
 */
function protectedNoun(plain: string, lang: Lang): string | null {
  const text = plain.replace(/\s+/g, ' ');
  if (lang === 'en') {
    for (const m of text.matchAll(EN_PROTECT_OBJECT)) if (!EN_PRONOUN.test(m[1]!)) return m[1]!;
    const subj = EN_SUBJECT.exec(text)?.[1];
    if (subj && !EN_PRONOUN.test(subj)) return subj;
    // "Don't make any sections darker"
    return (
      /(?:n['’]t|\bnot|\bnever|\bwithout)\b.*?\b(sections?|blocks?)\b/i.exec(text)?.[1] ?? null
    );
  }
  const re = lang === 'ja' ? JA_PROTECT_NOUN : KO_PROTECT_NOUN;
  const pron = lang === 'ja' ? JA_PRONOUN : KO_PRONOUN;
  const verb = lang === 'ja' ? JA_CHANGE : KO_CHANGE;
  const neg = lang === 'ja' ? JA_NEG : KO_NEG;
  re.lastIndex = 0;
  for (const m of text.matchAll(re)) {
    const w = m[1]!;
    if (pron.test(w) || verb.test(w) || neg.test(w) || /[지게고서]$/.test(w)) continue;
    return w;
  }
  return null;
}

/** 並び・表示の変更の面（順番・表示）。配置・レイアウトの言葉は両方、移動は順番、非表示は表示 */
function layoutAspects(text: string, structure: Set<Structure>): LayoutAspect[] {
  if (LAYOUT_GENERIC.test(text)) return ['order', 'hidden'];
  const out = new Set<LayoutAspect>();
  if (structure.has('move') || LAYOUT_ORDER.test(text)) out.add('order');
  if (structure.has('hide') || structure.has('show') || LAYOUT_HIDE.test(text)) out.add('hidden');
  return [...out];
}

/**
 * 節の中の項目・部品の種類・全体の印。「ボタンの色」「button color」「제목 색상」のように、項目の言葉の直後に別の
 * 項目の言葉が続くときは、前の言葉は場所の指定（変えるのは後の項目）として数えない。比べる相手（compareFrom の後）は
 * 数えない
 */
/**
 * 並んだ 2 つの項目の言葉（「項目の順番」「SEO の説明」「メニューの項目」）の合わせ方。持ち主の項目が決まるものだけ
 * 持ち主を残す（P1-A-004 の 7 回目の行列：前の言葉を説明の語として捨て、「項目の順番」を部品の並びにしていた）。
 * reorder は、持ち主の中の並べ替え（一覧の項目・入力欄・メニュー）
 */
const COMPOSE: { owner: string[]; attr: string[]; keep: 'owner'; reorder?: boolean }[] = [
  { owner: ['items', 'form', 'navigation'], attr: ['layout'], keep: 'owner', reorder: true },
  { owner: ['seo'], attr: ['body', 'heading', 'pageTitle'], keep: 'owner' },
  { owner: ['navigation'], attr: ['items'], keep: 'owner' },
  { owner: ['form'], attr: ['items'], keep: 'owner' },
];
/**
 * The colors and the place of the 3D scene are its own ("3Dの背景を白に", "the color of the 3D model"): the colors of the site and the order
 * of the sections stay. In what is kept, the word for the color stays: it also stands for the colors of the scene
 */
const SCENE_ATTR = ['theme', 'layout'];
/** Words of a noun, without a particle that makes them another thing ("3Dと背景") or another action ("3Dを目立たせて背景を") */
const JA_THING =
  '(?!風|っぽ|感|的|調|みたい|より|ほど|以外|ため|よう|ほか|他|[上下左右前横隣])[^のをとやもがにはでへて、,・\\s가-힣a-z]{0,6}';
const KO_THING =
  '(?!및|또는|혹은|처럼|보다|대신|없이|느낌|풍|같은|스타일|아래|위|옆)(?![가-힣]*(?:고|며|[하되이라]면|게|록|로|도|을|를|와|[^효\\s]과|나|에)\\s)[가-힣]{1,6}\\s+';
/** What stands between the 3D scene and its color, its background or its place */
const SCENE_HAS = new RegExp(
  `^(?:${[
    // "3Dシーンのモデルの(色)", "3Dでは、(背景)"
    `${JA_THING}(?:の${JA_THING}){0,3}(?:(?:は|で|では)?[、,]?\\s*)`,
    // "3D 모델의 (색)", "3D에서 (배경)"
    `(?:의|은|는|에서|에서는)?,?\\s*(?:${KO_THING}){0,3}`,
    // "the 3D model's (color)", "give the 3D scene a new (position)"
    "(?:['’]s)?\\s+(?:(?!(?:and|or|plus|with|but)\\b)[a-z]+(?:['’]s)?\\s+)?",
    '\\s+(?:[a-z]+\\s+)?an?\\s+(?:[a-z]+\\s+){0,2}',
  ].join('|')})$`,
  'i',
);
/** "3Dに白い背景を追加して": what is put in the scene. "3Dに合う色を": what the scene is only compared with */
const PUT_IN_SCENE = new RegExp(
  `^(?:${JA_THING}(?:の${JA_THING}){0,3}に(?!\\s*(?:合|あ[うっわ]|似|揃|そろ|調和|なじ|馴染|ぴったり|ふさわし|近|映え))|\\s*(?:${KO_THING}){0,2}[가-힣]{0,6}에(?!\\s*(?:맞|어울|비슷|가까|걸맞)))[^とや、。]{0,12}$`,
);
const IS_PUT =
  /^(?:\s*(?:の|의)?\s*\uE000F\d+\uE001)*\s*(?:を|も|[을를도])?\s*(?:追加|加え|足し|入れ|付け|つけ|置|敷|使|추가|더하|더해|넣|사용)/;
/** "In the 3D scene, change the (background)" */
const EN_IN_SCENE = new RegExp(
  `^\\s*(?:please\\s+)?(?:in|on|for|within|inside|behind)\\s+(?:(?:the|this|our|your)\\s+)?(?:${F}\\s*)+(?:[a-z]+)?\\s*,\\s*(?:[a-z]+\\s+){1,3}(?:the|its|an?)\\s+(?:[a-z]+\\s+){0,2}$`,
  'i',
);
const ATTR_OF_SCENE =
  /^\s+(?:of|in|on|for|behind)\s+(?:(?:the|this|our|its|your)\s+)?(\uE000[FP](\d+)\uE001)/i;
/** "Change it to a 3D design", "3Dデザインに変えて": the way the site shall look */
const LOOKS_3D = /\ban?\s+$/i;
const NEW_LOOK = /^\s*(?:(?:に|へ)\s*(?:変|し[てた]|する|切り替|リニューアル)|(?:으로|로)\s)/;
/** "Change the site colors for the 3D scene": these have another owner */
const ATTR_OF_SITE = /\b(?:site|website|page|homepage|brand)(?:['’]s)?\s+$/i;
/** What stands before a clause: the same phrase, or a phrase of its own with a comma and no verb ("3Dでは、", "In the 3D scene,") */
function leadOf(units: Unit[], u: Unit): string {
  const last = units[units.indexOf(u) - 1];
  const phrase = last && (last.pol === null || last.predText !== undefined);
  return u.lead ?? (phrase ? `${last.text}, ` : '');
}
function termsIn(
  text: string,
  pieces: Piece[],
  compareFrom?: number,
  reorder?: Set<FieldKind>,
  skip?: Set<number>,
  /** For a clause that changes something: the text ahead of it ("3Dのモデルの / 色を赤に"), and the fields it means in the 3D scene */
  change?: { lead: string; ofScene: Set<FieldKind> },
): Term[] {
  const found = [...text.matchAll(MARK)].filter(
    (m) =>
      m[1] !== 'R' &&
      m[1] !== 'T' &&
      m[1] !== 'P' &&
      !skip?.has(Number(m[2])) &&
      (compareFrom === undefined || m.index! < compareFrom),
  );
  const fieldAt = (m: RegExpMatchArray) => {
    const t = pieces[Number(m[2])]!.term;
    return t?.k === 'F' ? t.field : undefined;
  };
  const drop = new Set<number>();
  /** The words that belong to the 3D scene, with its mark ("3Dの背景の色": the color belongs to it through the background) */
  const ofScene = new Map<RegExpMatchArray, RegExpMatchArray>();
  const isScene = (m: RegExpMatchArray | undefined) => {
    const t = m && pieces[Number(m[2])]!.term;
    return t?.k === 'F' && t.field === 'scene';
  };
  for (const m of change ? found : []) {
    if (m[1] !== 'F' || !SCENE_ATTR.includes(fieldAt(m) ?? '')) continue;
    const said = change!.lead + text.slice(0, m.index);
    const rest = text.slice(m.index! + m[0].length);
    const last = [...said.matchAll(MARK)].at(-1);
    const chain = [...ofScene].find(([x]) => x[2] === last?.[2])?.[1];
    const looks = !!last && LOOKS_3D.test(said.slice(0, last.index));
    const before = NEW_LOOK.test(rest) || looks ? undefined : isScene(last) ? last : chain;
    const between = last ? said.slice(last.index + last[0].length) : '';
    const next = ATTR_OF_SITE.test(said) ? null : ATTR_OF_SCENE.exec(rest);
    if (
      before &&
      (SCENE_HAS.test(between) ||
        EN_IN_SCENE.test(said) ||
        (PUT_IN_SCENE.test(between) && IS_PUT.test(rest)))
    )
      ofScene.set(m, before);
    else if (next && isScene(next)) ofScene.set(m, next);
  }
  for (const m of ofScene.keys()) change!.ofScene.add(fieldAt(m) as FieldKind);
  found.forEach((m, i) => {
    const next = found[i + 1];
    if (!next || m[1] !== 'F' || next[1] !== 'F') return;
    const between = text.slice(m.index! + m[0].length, next.index!);
    const [a, b] = [fieldAt(m), fieldAt(next)];
    if (ofScene.has(m) || ofScene.has(next)) return;
    if (!/^\s*(?:'s|の|의)?\s*$/.test(between)) return;
    const rule = COMPOSE.find((r) => r.owner.includes(a ?? '') && r.attr.includes(b ?? ''));
    if (rule) {
      drop.add(i + 1);
      if (rule.reorder) reorder?.add(a as FieldKind);
    } else drop.add(i);
  });
  const terms = found
    .filter((_m, i) => !drop.has(i))
    .map((m) => pieces[Number((ofScene.get(m) ?? m)[2])]!.term!);
  // 同じ節にメニューと一覧の項目の言葉があり、一覧を持つ部品を名指ししていない（「メニューに製品のページの項目を追加」）：
  // 項目はメニューの項目（一覧の項目にしない）
  const has = (f: string) => terms.some((t) => t.k === 'F' && t.field === f);
  if (has('navigation') && has('items') && !terms.some((t) => t.k === 'S'))
    return terms.filter((t) => !(t.k === 'F' && t.field === 'items'));
  return terms;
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
      // "other than the headings" is an exception, not a comparison. In "Match the colors to the hero" it is the verb
      ...(cmp && !except && !EN_MATCHES.test(text) ? { compareFrom: cmp.index } : {}),
    });
  }
  return out;
}

/** A quoted text that isn't wanted, at the end of a clause: "「…」は入れないで" */
const SOV_NOT_WORDING = new RegExp(`${R}[^\uE000]*(?:ないで|ずに|지\\s*(?:말고|않고))\\s*$`);
/**
 * 日本語・韓国語：項目の言葉（と接続の言葉）の後の述語までを 1 つの節にする。述語に否定・保持の手がかりがあれば
 * 「変えない」、変える言葉・新しい文言があれば「変える」、助詞だけなら次の節の述語を引き継ぎ、それ以外は「読めない」。
 * 「…以外」「… 말고」の節は、その項目を述語の逆の向きにする（「見出し以外は変えないで」→ 見出しは変える・ほかは変えない）
 */
function sovUnits(
  sentence: string,
  lang: 'ja' | 'ko',
  expand: (x: string) => string,
  restore: (x: string) => string,
): Unit[] {
  const neg = lang === 'ja' ? JA_NEG : KO_NEG;
  const change = lang === 'ja' ? JA_CHANGE : KO_CHANGE;
  const out: Unit[] = [];
  /** The first unit of every phrase but the first (a comma stands before it) */
  const phrases = new Set<number>();
  const nounRe = new RegExp(`^${NOUN}$`);
  for (const chunk of sentence.split(/[、，,()（）]/)) {
    phrases.add(out.length);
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
          ) &&
          !(SOV_LINK_MODIFIER.test(pred) && /^(?:ボタン|CTA|버튼)/i.test(restore(part)))
        ) {
          units.push(cur);
          cur = '';
        }
        // "「…」は入れないで見出しを短くして": the text is not the new heading. "製品ページを除いて全体を…": the exception names no part
        else if (!afterMark && (SOV_NOT_WORDING.test(cur) || SOV_EXCEPT.test(cur))) {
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
      const forbids = neg.test(cue) || JA_NONE_NEW.test(text);
      let pol: Pol = forbids ? 'keep' : change.test(marked) ? 'change' : null;
      let except = false;
      let rest = false;
      let left = false;
      if (exceptAt) {
        except = true;
        rest = !NOT_REST.test(exceptAt[0]);
        // 以外の後ろの述語の向き（なければ次の節の向き）
        const after = body.slice(exceptAt.index + exceptAt[0].length);
        left = SOV_LEFT_OUT.test(exceptAt[0]) || /^\s*(?:で|요)?\s*$/.test(after);
        // "除いてください", "제외해 주세요": a polite ending is no change of the rest
        const changes = left ? SOV_KNOWN_CHANGE : change;
        pol = neg.test(neutral(expand(after).replace(MARK, ' ')))
          ? 'keep'
          : changes.test(after.replace(new RegExp(NOUN, 'g'), ' '))
            ? 'change'
            : null;
        // "제목 말고 본문을 …" picks one of two. "제목 말고는 바꾸지 마세요" keeps everything else
        rest ||= pol === 'keep';
      }
      // 比べる相手の節（「…と同じに」）：項目は数えないが、述語の向きは前の節が引き継ぐ
      // 「「創業50年」のように」 compares with a wording, and leaves the field as the one to change
      const cmp = SOV_COMPARE.test(pred) && !new RegExp(`${R}$`).test(text.slice(0, lastEnd));
      // 部品の名指しに付いた「部品」「섹션」は、名指しの一部（「특징 섹션에」は「특징에」と同じ。P1-C-001）
      const tail = /\uE000S\d+\uE001\s*$/.test(text.slice(0, lastEnd))
        ? pred.replace(SECTION_TAIL, ' ')
        : pred;
      const bare = SOV_PARTICLES.test(tail.replace(MARK, ' ').replace(DEVICE_JOIN, ''));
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
        left,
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
  let follow = '';
  for (let i = out.length - 1; i >= 0; i--) {
    out[i]!.follow = follow;
    follow = `${phrases.has(i) ? '、' : ''}${out[i]!.text}${follow}`;
    if (!phrases.has(i)) out[i]!.lead = out[i - 1]?.text ?? '';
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

/** "特長に「A」という" is a change only because of the quoted wording */
const hasVerb = (text: string, lang: Lang = 'en') => VERB[lang].test(words(text));
/** The verb of the clause asks for something. "Since we changed the hero" and "メインビジュアルを直したので" only tell */
const ORDER: Record<Lang, RegExp> = {
  en: new RegExp(
    `^(?!\\W*(?:(?:and|but)\\s+)?(?:since|because|as|when|whenever|after|before|once|if|although|though|while|whereas|which|that|who|where)\\b).*(?:\\b(?:${EN_VERBS.filter((v) => !/^(?:made|modified|rewrote|built)$/.test(v)).join('|')})\\b|\\bshould\\b|\\bneeds?\\s+to\\b)`,
    'i',
  ),
  ja: /(?:[てしりくに]|(?<!の)で|する|ます|ください|下さい|たい|ほしい|欲しい|お願い(?:し(?:ます|たい)|いたします|致します)?|しよう|ましょう)(?:です|ね|よ)*\s*$/,
  ko: /(?:[고며서여해줘게기]|주세요|하세요|바랍니다|부탁\S*|합시다|하자|주시고|주고|싶\S*|좋겠\S*)\s*$/,
};
/** In Japanese and Korean a verb right in front of a noun describes it ("特長を紹介するよくある質問", "연결되는 버튼") */
const describes = (u: Unit): boolean =>
  u.lang !== 'en' &&
  !!u.follow &&
  !/^、/.test(u.follow) &&
  /(?:[るたいうむ]|[는은던한된할될])\s*$/.test(words(u.text));
const isOrder = (u: Unit): boolean =>
  ORDER[u.lang ?? 'en'].test(words(u.predText ?? u.text)) && !describes(u);
/** "The FAQ is too long", "よくある質問が長いので", "FAQ가 길어서": says how a section is */
const STATES = new RegExp(
  `${S_MARK}\\s*(?:の?\\s*(?:${SOV_SECTION_NOUN}|${EN_SECTION_NOUN}))?\\s*(?:(?:is|are|was|were|looks?|seems?|feels?)\\b|が[^。]*(?:くて|ので|から|ため)\\s*$|[이가]\\s[^。]*(?:서|니까?|지만)\\s*$)`,
  'i',
);
/** "In the features section", "Since we changed the hero", "고객 후기 섹션에서": a place, a reason or a topic, and nothing that should happen */
const EN_ASIDE =
  /^\W*(?:(?:and|but|also)\s+)*(?:in|on|at|for|from|with|about|as|to|of|by|since|because|when|while|although|though|if|which|that|where|who)\b/i;
const SOV_ASIDE = /(?:에서|에|[은는의]|では|に|[はの])\s*$/;
/** A sentence that begins with somebody or something tells how things are */
const EN_TELLS =
  /^\W*(?:(?:and|but|also)\s+)*(?:the|an?|our|my|your|its?|this|that|these|those|there|here|we|i|you|they|he|she|people|visitors|customers|users|(?:no|any|some|every)(?:body|one|thing)?|so|nothing|currently|except)\b/i;
/** "I love the hero", "メインビジュアルは気に入っているので": nothing should happen to it */
const LIKES =
  /\b(?:i|we)\s+(?:really\s+)?(?:love|like)\b|\bhappy\s+with\b|\bnothing\s+wrong\b|気に入|(?<!もう|[てで])(?:良い|いい|よい|OK|オーケー|大丈夫|問題ない)(?:です|な)?(?:ね|よ)?(?:ので|から|けど)?\s*$|마음에\s*들|(?:좋|괜찮)(?:으니|아요|습니다|네요|지만)/i;
const says = (u: Unit): boolean =>
  !describes(u) &&
  !STATES.test(u.text) &&
  !LIKES.test(u.text) &&
  (u.lang === 'en'
    ? !EN_ASIDE.test(u.text)
    : !SOV_ASIDE.test(u.text) &&
      !SOV_PARTICLES.test(
        u.text.slice(u.text.lastIndexOf('\uE001') + 1).replace(SECTION_TAIL, ' '),
      ));
/** How a section can be after a change of its texts: "friendlier", "more modern", "short". "a slider" is another thing */
const EN_RESULT =
  '(?:\\b(?:more|less|stand\\s+out|short|simple|clear|concise|friendly|modern|elegant|professional)\\b|(?<!\\b(?:an?|the|to|into|in|on|of|for|with)\\s)\\b(?!(?:after|under|over|other|another|never|ever|together|later|however|either|neither|whether|her|per)\\b)\\w+er\\b)';
/**
 * What is known to rework the texts of a section that is named as a whole ("improve the FAQ", "特長を分かりやすくして"). Every other verb can
 * also mean that the section goes, waits or stays ("turn off", "やめて", "빼 주세요"), and so can another result ("非公開に変えて"): it opens nothing
 */
const REWORKS_SECTION: RegExp[] = [
  new RegExp(
    [
      '\\b(?:updat\\w+|edit(?:s|ed|ing)?|modif\\w+|rewrit\\w+|rewrote|reword\\w*|rephras\\w+|revis\\w+|correct(?:s|ed|ing)?|fix(?:es|ed|ing)?|adjust\\w*|tweak\\w*|improv\\w+|enhanc\\w+|refresh\\w*|freshen\\w*|polish\\w*|proofread\\w*|translat\\w+|shorten\\w*|lengthen\\w*|simplif\\w+|expand\\w*|condens\\w+|summari[sz]\\w+|tighten\\w*|soften\\w*|brighten\\w*|darken\\w*|lighten\\w*|trim(?:s|med|ming)?|highlight\\w*|emphasi[sz]\\w+|mention\\w*|redesign\\w*|restyl\\w+)\\b',
      '\\bclean\\w*\\b.*\\bup\\b',
      '\\bchang(?:e|es|ed|ing)\\b(?!.*(?<!according\\s)\\b(?:to|into)\\b)',
      `\\b(?:chang(?:e|es|ed|ing)|make|makes|making|be|sound|feel|look|read|turn(?!\\s+(?:off|on|down|over)))\\b.*${EN_RESULT}`,
      '\\bwrit(?:e|es|ing)\\b(?!\\s+off)',
      '\\bcut(?:s|ting)?\\b.*\\b(?:by|in)\\s+(?:half|a\\s+third|\\d+)',
      '\\b(?:give|gives|giving)\\b.*\\b(?:look|feel|tone|style|voice|touch|mood)\\b',
      '\\b(?:in|into)\\s+(?:[\\w-]+\\s+){0,2}(?:words|language|terms)\\b',
    ].join('|'),
    'is',
  ),
  /(?<![にへ]\s*)(?:変え|変更)|書[いき]|直し|直す|修正|更新|編集|調整|改善|改良|整え|整理|統一|要約|校正|推敲|磨|見直|翻訳|訳し|目立|際立|引き立|強調|短く|長く|大きく|小さく|強く|弱く|(?:(?<!な)|少な)く\s*(?:し|する|なる|なっ)|(?:的|風|調|っぽく|感じ|雰囲気|トーン|口調|印象|テイスト|語|向け|短め|長め|控えめ|大きめ|小さめ|[やら]か|シンプル|きれい|綺麗|丁寧|ていねい|簡潔|おしゃれ|モダン)(?:に|へ)|すっきり/,
  /い\s*\uE000S\d+\uE001[^\uE000]*(?:ほしい|欲しい)/,
  /(?<!(?:으|(?<!새))로\s*)(?:바꿔|바꾸|바꿉|변경|수정)|고쳐|고치|업데이트|줄여|늘려|번역|다듬|손봐|손보|정리|정돈|개선|보완|강조|돋보|요약|통일|다시\s*(?:써|쓰|작성)|적어|(?:하|스럽|롭|띄|쉽|짧|길|밝|크|작|좋|예쁘|멋지)게|(?:톤|느낌|분위기|말투|문체|스타일|어|적)(?:으로|로)/,
];
/** A clause that names a section and no part of it says how the texts of the section change. The marks of the sections stay in the text */
const reworksSection = (text: string): boolean => REWORKS_SECTION.some((re) => re.test(text));
/**
 * What is known to leave a section as it is: a word of keeping, or no change of a known kind. "Don't show the FAQ", "出さないで" and
 * "필요 없어요" also have a "not", and mean that it goes
 */
const KEEPS_SECTION: RegExp[] = [
  // "…, not the FAQ"
  new RegExp(
    `^\\W*(?:(?:and|but)\\s+)?not\\s+(?:(?:the|our|in|on|to|for)\\s+)*${S_MARK}(?:\\s+${EN_SECTION_NOUN})?\\W*$`,
    'i',
  ),
  /\b(?:unchanged|untouched|intact|unaltered|unmodified|as[\s-]is|as\s+(?:it|they)\s+(?:is|are|was|were)|the\s+same|as\s+before|in\s+place|off[\s-]limits|hands[\s-]off|do(?:ing)?\s+nothing)\b/i,
  /(?<!(?:n['’]t|\b(?:not|never|no\s+longer))\s+(?:to\s+)?)\b(?:keep(?:s|ing)?|kept|leav(?:e|es|ing)|preserv\w+|retain\w*|maintain\w*|stay(?:s|ed|ing)?|remain\w*|protect\w*|exclud\w*|lock(?:s|ed)?|freeze|frozen)\b|^\W*same\b/i,
  /(?:n['’]t\b|\b(?:not|never|no|none|nothing|neither|nor|without|cannot|prohibit\w*|forbid\w*|disallow\w*|avoid\w*|refrain\w*|exclud\w*)\b).*\b(?:chang|edit|modif|alter|touch|rewrit|reword|rephras|updat|adjust|tweak|revis|mov|reorder|rearrang|remov|delet|hid|add|insert|replac|swap)\w*|\b(?:chang|edit|modif|alter|touch|rewrit|updat|mov|remov|delet|hid)\w*\b.*\b(?:not|never|prohibit\w*|forbid\w*)\b/is,
  new RegExp(
    `まま|維持|保持|固定|据え置|キープ|残し|残す|保っ|保つ|現状|元通り|${JA_UNTOUCHED}|(?:変え|変わ|変更|触|さわ|いじ|動か|移動|消さ|削除|隠さ|非表示|編集|修正|書き換え|書き直|直さ|手を|追加|足さ|加え|並べ替え|入れ替え|更新|調整|外さ|なくさ)[^。]*(?:ない|なく|ず|ません|禁止|不可|不要|厳禁|無用|ダメ|だめ|駄目|NG|なし|無し)`,
  ),
  new RegExp(
    `그대로|이대로|현재대로|지금대로|원래대로|기존대로|유지|보존|고정|두세요|둬|두고|둡니다|놔두|남겨|남기|${KO_UNTOUCHED}|(?:바꾸|바뀌|변경|수정|건드리|손대|고치|옮기|이동|움직이|삭제|지우|없애|숨기|추가|편집|교체)[^.]*(?:지|금지|불가|않|없이)|(?:바꿀|변경할|수정할|고칠|손댈|건드릴|옮길)\\s*필요|(?:안|못)\\s+(?:바꾸|바꿔|건드|고치|고쳐|옮기)`,
  ),
];
const keepsSection = (text: string): boolean => KEEPS_SECTION.some((re) => re.test(text));
/** What the request doesn't name */
const ANY_OTHER =
  /\b(?:other|else|further|the\s+rest)\b|ほか|他[のはにもを]|その他|それ以外|残り|다른|나머지|그\s*외/i;
/** "anything", "何も", "아무것도": all of it */
const ANY_PART =
  /\uE000B\d+\uE001|\bnothing\s+(?:should|may|must|can|is\s+to|has\s+to|goes|gets?)\b|(?:何|なに)も|一切|아무것도|일절/i;
/** The clause names a field or a section, and not the whole */
const namesPart = (u: Unit): boolean =>
  new RegExp(FS).test(u.text) && !new RegExp('\uE000B').test(u.text);
/** "They are fine": about what was named before */
const EN_SAYS_OF = /^\W*(?:they|it|this|that|these|those)\s+[a-z]/i;
/** Words of an exception that name no part of the site by themselves */
const PART_OF_LIST: Record<'en' | 'sov', RegExp> = {
  en: /\b(?:the|an?|our|your|its|their|all|any|of|in|on|at|for|from|and|or|plus|also|both|as\s+well(?:\s+as)?|too|sections?|blocks?|parts?|fields?|pages?|site|this|that|these|those|ones?|please|thanks)\b|['’]s\b/gi,
  sov: /部品|セクション|ブロック|部分|箇所|ところ|項目|ページ|それら?|これら?|その|この|上記|以上|全体|全部|すべて|全て|だけ|および|及び|ならびに|[のとやもか・]|섹션|블록|부분|항목|페이지|이것|그것|이런|전체|모든|모두|그리고|이랑|하고|[이그저것의와과랑및도만]/g,
};
/** What the list of an exception is joined by */
const LIST_JOIN =
  /[,、，・/&＆]|\b(?:and|or|plus)\b|[とや]|および|及び|ならびに|(?:이랑|하고|그리고|[와과랑및])(?=\s)/i;
/**
 * An exception is a list of parts, and every one of them has to be read: "except the opening hours", "最初の部品は除外して" and "営業時間、見出しを
 * 除いて" would protect nothing, or only a part of it. Returns the lists with a part that isn't read. `known` puts a mark in the place of a page
 */
function unreadExceptions(
  units: Unit[],
  sentence: string,
  lang: Lang,
  known: (x: string) => string,
): string[] {
  const out: string[] = [];
  const check = (list: string, ban: boolean) => {
    const parts = known(list).split(LIST_JOIN);
    const unread = parts.filter(
      (x) =>
        !x.includes('\uE000') &&
        /[\p{L}\p{N}]/u.test(x.replace(PART_OF_LIST[lang === 'en' ? 'en' : 'sov'], ' ')),
    );
    // "Don't change anything except what I said": what isn't read isn't permitted, so nothing is lost
    if (unread.length && !(ban && !known(list).includes('\uE000'))) out.push(list);
  };
  if (lang === 'en') {
    for (const u of units)
      if (u.except || u.excepted) check(u.text.replace(EN_EXCEPT, ' '), u.pol === 'change');
    return out;
  }
  const masked = sentence.replace(MARK, (m) => ' '.repeat(m.length));
  for (const m of masked.matchAll(new RegExp(SOV_EXCEPT, 'g'))) {
    const list = SOV_EXCEPTED[lang].exec(sentence.slice(0, m.index))![1]!;
    const said = /^[\sはをのも、，,]*([^、，,]*)/.exec(masked.slice(m.index + m[0].length))![1]!;
    check(list, (lang === 'ja' ? JA_NEG : KO_NEG).test(neutral(said)));
  }
  return out;
}
/** The names right in front of the word of the exception, also "営業時間、見出しを". "短くして、" is the clause before them */
const SOV_EXCEPTED: Record<'ja' | 'ko', RegExp> = {
  ja: /((?:(?:\uE000[A-Z]\d+\uE001|[^\uE000\uE001をがはにでもへ。、，,（）()\s])+(?<!て|く|[くにと]し|ます|[さた]い)[、，,]\s*)*(?:\uE000[A-Z]\d+\uE001|[^\uE000\uE001をがはにでもへ。、，,（）()])*)[をはがも]?\s*$/,
  ko: /((?:(?:\uE000[A-Z]\d+\uE001|(?![을를은는고요서면][\s,、])[^\uE000\uE001。、，,.()])+[,、]\s*)*(?:\uE000[A-Z]\d+\uE001|(?![을를은는고요서면]\s)[^\uE000\uE001,.()])*?)[을를은는이가]?\s*$/,
};
/** Only names, and nothing behind them: the beginning of a list */
const SOV_BARE_LIST = new RegExp(`^(?:\\s|と|や|・|와|과|및|${FS}|${SOV_SECTION_NOUN})+$`);
/**
 * 節の向きを決める。英語は前の節、日本語・韓国語は次の節の向きを引き継ぐ（述語のない節だけ）。「以外」の節は、項目を
 * 逆の向き（except）にし、ほかの全体（rest）を述語の向きにする。引き継げない節は「読めない」のまま
 */
function resolveUnits(units: Unit[], lang: Lang): Unit[] {
  const out = units.map((u) => ({ ...u }));
  if (lang === 'en') {
    let prev = null as Unit | null;
    let except = null as Unit | null;
    for (const [i, u] of out.entries()) {
      // "Except for the product page, rewrite everything"
      if (u.except && !EN_BESIDES.test(u.text))
        prev ??= out.slice(i + 1).find((x) => !x.except && x.pol) ?? null;
      if (u.except) {
        // 「except …」：前の節の逆の向き。前の節の「ほか」が変えないなら、この項目は変える（限定）
        if (prev?.pol && !(EN_BESIDES.test(u.text) && namesPart(prev))) {
          u.pol = prev.pol === 'keep' ? 'change' : 'keep';
          u.only = prev.pol === 'keep';
        }
        except = u;
        continue;
      }
      // "except the headings and the buttons": the list of the exception goes on
      if (except && !u.pol && !EN_ASIDE.test(u.text) && !EN_SAYS_OF.test(u.text)) {
        Object.assign(u, { pol: except.pol, only: except.only, excepted: true });
        continue;
      }
      except = null;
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
      // "見出しを除いて、本文を短くして": the next clause says itself what changes, so the rest doesn't
      const own = u.left && !u.pol && !!from && namesPart(from);
      // 項目は逆の向き、ほかの全体は述語の向き
      u.pol = pol === 'keep' ? (own ? null : 'change') : pol === 'change' || u.left ? 'keep' : null;
      if (u.rest && pol && !own) {
        out.splice(i + 1, 0, { text: '', pol, rest: true });
        if (pol === 'keep') u.only = true;
      }
      u.rest = false;
      // "見出し、ボタンを除いて": the list of the exception begins before it
      for (let j = i - 1; j >= 0 && SOV_BARE_LIST.test(out[j]!.text); j--) {
        Object.assign(out[j]!, { pol: u.pol, only: u.only, excepted: true });
        i = j;
      }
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

// ---- A thing in a section ----

const SOV_ALL_OF = new RegExp(
  `(${S_MARK}(?:\\s*(?:の\\s*)?${SOV_SECTION_NOUN})?\\s*)([をはもの을를은는도의]?)\\s*\uE000B(\\d+)\uE001\\s*([をはも을를은는도])?`,
  'g',
);
const EN_ALL_OF = new RegExp(
  `\uE000B(\\d+)\uE001\\s+(?:in|of|within|inside|on)\\s+((?:(?:the|our|my|your|this)\\s+)?${S_MARK})`,
  'gi',
);
/** Removing, hiding or moving something: what is done to a section has to name the section, and not a thing in it */
const ACTS = STRUCTURE.filter(([k]) => k === 'remove' || k === 'hide' || k === 'move');
/** What a list or a text consists of. Without a section next to it, any other unknown word can be the name of a section */
const EN_PIECE =
  '(?:question|answer|entry|feature|review|case|spec|row|sentence|line|paragraph|word|phrase|one)';
const EN_NTH =
  '(?:first|second|third|fourth|fifth|last|final|next|\\d+(?:st|nd|rd|th)|\\d+|one|two|three|another|single|some|several|few|half|most|an?)';
const SOV_PIECE =
  '(?:質問|回答|答え|特長|特徴|事例|仕様|行|文|段落|単語|言葉|もの|やつ|질문|답변|특징|사례|사양|줄|문장|문단|단어|것)';
const SOV_NTH =
  '(?:最後|最初|先頭|末尾|一番[上下]|(?:\\d+|[一二三四五])(?:番目|つ目|個目|件目|行目|文目)|마지막|맨\\s*(?:위|아래)|첫\\s*(?:번째)?|(?:\\d+|두|세|네)\\s*번째)';
/** What can stand between the name of a section and its particle, and still mean the section */
const SOV_WHOLE_SECTION = new RegExp(
  `^(?:${SOV_SECTION_NOUN}|${SOV_AREA_NOUN.replace(/\(\?=.*$/, '')}|全体|すべて|全て|全部|まるごと|전체|전부|모두|\\s)*$`,
);
/**
 * "Remove the last question in the FAQ", よくある質問の誤字を消して, "특징을 하나 지워 주세요": the words for a thing that is only a part of the
 * section, or null. Without this the whole section would go
 */
function partActedOn(u: Unit): string | null {
  const { text } = u;
  const plain = words(text);
  if (u.pol !== 'change' || !ACTS.some(([, re]) => re.test(plain)) || ADD_VERB.test(plain))
    return null;
  const everything = new RegExp(EN_ALL_OF.source, 'i').exec(text)?.[0];
  if (everything) return everything;
  if (/\uE000[^SPRT]/.test(text)) return null;
  if (u.lang === 'en') {
    // The same length as the text, so that the places of the words fit
    const blank = text.replace(MARK, (m) => ' '.repeat(m.length));
    const verb = ACTS.map(([, re]) => re.exec(blank)?.index ?? -1).filter((x) => x >= 0);
    const object = text
      .slice(Math.min(...verb))
      .replace(/^[\w'’-]+\s*(?:out|away|up|down)?\s*/, '');
    const inside = new RegExp(
      `^((?:(?:[\\w'’&-]+|${R})\\s+){1,6}?)(?:in(?!\\s+front)|from|of|on|inside|within)\\s+(?:(?:the|our|my|your|this)\\s+)*${S_MARK}`,
      'i',
    ).exec(object)?.[1];
    if (inside)
      return new RegExp(`(?:^|\\s)(?:${EN_SECTION_NOUN}|everything|all)\\s*$`, 'i').test(inside) ||
        /^(?:(?:the|our|my|your|this)\s+)*$/i.test(inside)
        ? null
        : inside.trim();
    // "Remove the last FAQ question", "the FAQ's last question", "FAQ number 2", also in front of the verb ("… should be removed")
    const parts = [
      `\\b${EN_NTH}\\s+(?:(?!the\\b)[\\w'’-]+\\s+)?${S_MARK}(?!\\s+(?:${EN_SECTION_NOUN}|${EN_AREA_NOUN}))`,
      `\\b(?:${EN_NTH}|${EN_PIECE}s?)\\s+(?:[\\w'’-]+\\s+){0,3}(?:in(?!\\s+front)|from|of|on|inside|within)\\s+(?:(?:the|our|my|your|this)\\s+)*${S_MARK}`,
      `${S_MARK}(?:['’]s\\s+(?!${EN_SECTION_NOUN})[\\w'’-]+|\\s+(?!one\\b)(?:${EN_PIECE}s?|entries|contents?|(?:number|no\\.?|#)\\s*\\d+)\\b)`,
    ].map((x) => new RegExp(x, 'i').exec(text)?.[0]);
    const alone = new RegExp(
      `^(?!(?:this|that)\\s+one\\b)(?:(?:the|our|my|your|this|that)\\s+)?(?:${EN_NTH}\\s+(?:${EN_PIECE}s?|entries)|${EN_PIECE}|(?:question|answer|sentence|line|word)s|entries)(?:\\s+\\d+)?(?=\\s*(?:$|[.,;!?]|(?:to|up|down|above|below|on|for|and|please|now)\\b))`,
      'i',
    );
    return parts.find(Boolean) ?? alone.exec(object)?.[0] ?? null;
  }
  const mark = new RegExp(S_MARK).exec(text);
  if (!mark) {
    const alone = new RegExp(
      `^\\s*((?:${SOV_NTH}\\s*(?:の\\s*)?(?:${SOV_PIECE})?|${SOV_PIECE}))\\s*(?:を|は|も|だけ|을|를|은|는|만|도|${SOV_COUNT})`,
    );
    return alone.exec(text)?.[1] ?? null;
  }
  const after = text.slice(mark.index + mark[0].length);
  // 「よくある質問の最後の質問を」, "자주 묻는 질문에서 전화번호를"
  const inside =
    /^\s*(?:(?:部品|セクション|ブロック|섹션|블록)\s*)?(?:の(?:中の?)?|から|で(?:は)?|に(?:ある|入っている)|의|에서는?|안의|에\s*있는|(?<=^|블록|섹션)\s+(?!섹션|블록|코너|파트)(?=[가-힣]))\s*([^\uE000、。]+?)\s*(?:を|は|も|だけ|을|를|은|는|만|도)(?=[^\uE000]*$)/.exec(
      after,
    )?.[1];
  // "よくある質問は最後の質問を", "자주 묻는 질문은 마지막 질문을": the section is only the topic
  const topic =
    /^\s*(?:(?:の\s*)?(?:部品|セクション|ブロック|섹션|블록)\s*)?[は은는]\s*([^\uE000、。をは]+?)\s*[を을를](?=[^\uE000]*$)/.exec(
      after,
    )?.[1];
  const thing = inside ?? topic;
  if (thing && !SOV_WHOLE_SECTION.test(thing)) return thing;
  const section = new RegExp(`^\\s*(?:の\\s*)?${SOV_SECTION_NOUN}`).test(after);
  if (section) return null;
  const nth = new RegExp(`${SOV_NTH}\\s*(?:の\\s*)?$`).exec(text.slice(0, mark.index))?.[0];
  if (nth) return `${nth}${mark[0]}`;
  const count = new RegExp(`^\\s*(?:を|も|을|를|도)?\\s*(${SOV_COUNT})`).exec(after)?.[1];
  return count && SOV_COUNTED.test(count + after.slice(after.indexOf(count) + count.length))
    ? `${mark[0]} ${count}`
    : null;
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
    'unchanged untouched same different new while without except instead then also both either ' +
    'from by about after before below above under over onto inside within across through up down out off order ordering'
  ).split(' '),
);
const JA_PLAIN_AFTER =
  /^(?:演出|表示|シーン|全体|部分|部品|見た目|雰囲気|印象|感じ|設定|デザイン|スタイル|テーマ|フォーム|項目|画像|写真|順番|順序|並び|並び順)$/;
const KO_PLAIN_AFTER =
  /^(?:연출|표시|장면|전체|부분|섹션|느낌|분위기|설정|디자인|스타일|테마|양식|폼|항목|이미지|사진|순서|배치)$/;

export interface FamilyDetail {
  /** 名指しした具体的な項目（基点からの相対のパス）。空なら項目そのもの */
  parts: string[];
  /** 項目の言葉に付いた、読めない具体的な項目の言葉（「the 3D glow」の glow） */
  unmapped: string[];
  /**
   * 総称の言葉（回転・カメラ・照明）だけから読んだ項目（「回転」の自動回転と回転の速さ）。数値・倍率の依頼（「回転を半分に」
   * 「回転を 3 に」）では、契約がこの中の数値の項目だけに絞る（P1-A-004 の 8 回目）
   */
  general: string[];
}

/**
 * 依頼の「変える」の節の文から、文言でない項目（3D・色・フォーム・項目・画像）の中の具体的な項目を読む。具体的な項目が
 * あれば、契約はその項目だけにする（「3D の回転の速さだけ」は回転の速さだけで、3D 全体ではない）。項目の言葉に読めない
 * 言葉が付いていれば（「3D の光り方だけ」）、限定した依頼では確かめる（親の項目全体で代えない）
 */
export function familyDetail(field: FamilyWithDetail, changeText: string): FamilyDetail {
  let text = changeText.normalize('NFKC');
  const parts: string[] = [];
  const generalParts: string[] = [];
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
    for (const p of paths)
      if (!parts.includes(p)) {
        parts.push(p);
        if (general) generalParts.push(p);
      }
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
  return { parts, unmapped: [...new Set(unmapped)], general: generalParts };
}
