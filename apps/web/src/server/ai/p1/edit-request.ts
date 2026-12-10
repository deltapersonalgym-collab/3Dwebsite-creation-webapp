import type { SiteDocument } from '@mirai/site-schema';

/**
 * 部分修正の依頼の文を、決定的に「変える項目」「変えない項目」「新しい文言」に分ける（P1-A-004 の 3 回目）。
 *
 * 2 回目は、見出しのほかの項目の言葉が文のどこかにあれば「見出しだけの依頼ではない」としていた。そのため、新しい文言の
 * 中の言葉（「New Light」の Light）や、「ボタンは変更しないで」「leave the CTA unchanged」のような「変えない」の指示も、
 * ほかの項目を変えてよい根拠になっていた。ここでは、言葉が出てきたことではなく、文の中の役割で読む：
 *
 * 1. 新しい文言を除く：かぎかっこ・引用符の中と、かっこのない置き換え（「見出しを新しい光に変えて」「Change the
 *    heading to New Light」「제목을 새로운 빛으로 바꿔」）。新しい文言の中の言葉は項目として読まない
 * 2. 項目の言葉（見出し・小見出し・本文・ボタンの文言・ボタンのリンク先・画像・色・3D…）と部品の種類を、1 つの表
 *    （VOCAB）で印に置き換える。長い言い方（小見出し・page title）を先に読む
 * 3. 文を節に分け、節ごとに「変える」「変えない」を決める。英語は動詞が前（節の中の否定・keep/leave … as is・
 *    unchanged）、日本語・韓国語は述語が後（項目の後の最初の述語：変えて／変えないで・そのまま、바꿔／그대로）
 * 4. 「…以外」「except …」「… 말고」は、その項目を逆の向きにし、ほかの全体を述語の向きにする
 *
 * 結果の項目は、編集の範囲（intent.ts の resolveFieldScope）と、変えないと頼まれた項目の検査に使う。読めない
 * 言い方は項目なし（従来どおり、範囲を狭めない）になる。開発用の固定のサイトと、ここで作った文だけで決めた
 * （判定の集合の課題は開いていない）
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
    /(?:ボタン|CTA)の?\s*(?:リンク先|リンク|行き先|遷移先|飛び先|URL)|リンク先|行き先|遷移先|\b(?:button|cta)(?:'s)?\s+(?:link|destination|target|url|href)s?\b|\blink\s+(?:target|destination)\b|\bdestination\b|\burl\b|\bhref\b|\blinks?\b|(?:버튼|CTA)\s*(?:의\s*)?(?:링크|이동\s*(?:할\s*)?(?:곳|페이지|위치)|연결\s*(?:페이지|대상)|URL)|링크|이동하는\s*곳|연결\s*페이지/gi,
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
    /3D|立体|回転|照明|ライティング|カメラ|演出|アニメーション|モーション|\b3d\b|\bscenes?\b|\brotat\w*|\bspin\w*|\blighting\b|\bcamera\b|\banimations?\b|\bmotion\b|회전|조명|라이팅|카메라|연출|애니메이션|모션/gi,
  ],
  [{ k: 'F', field: 'form' }, /フォーム|入力欄|\bforms?\b|\binput\s+fields?\b|양식|입력란|폼/gi],
  [{ k: 'F', field: 'price' }, /価格|料金|値段|金額|\bprices?\b|\bpricing\b|가격|요금/gi],
  [
    { k: 'F', field: 'navigation' },
    /メニュー|ナビゲーション|ナビ|\bmenu\b|\bnavigation\b|\bnav\b|메뉴|내비게이션/gi,
  ],
  [
    { k: 'B' },
    /全体|全部|すべて|全て|ほか|他の|他は|他も|その他|それ以外|残り|\beverything(?:\s+else)?\b|\banything(?:\s+else)?\b|\bthe\s+rest\b|\b(?:all\s+(?:the\s+)?)?other\s+(?:parts?|fields?|sections?|elements?|content|text|things?)\b|\bwhole\s+(?:page|section|site)\b|전체|전부|모두|다른|나머지|그\s*외/gi,
  ],
  ...SECTION_WORDS.map(
    ([type, , re]) => [{ k: 'S', type }, new RegExp(re.source, 'gi')] as [Term, RegExp],
  ),
];

// 印：\uE000 + 種類（F 項目・S 部品の種類・B 全体・R 新しい文言）+ 番号 + \uE001
const MARK = /\uE000([FSBR])(\d+)\uE001/g;
const ANY = '\uE000[FSBR]\\d+\uE001';
const FS = '\uE000[FS]\\d+\uE001';
// 置き換えの文言は項目の言葉に付くものだけを読む（部品の種類「特長をメインビジュアルの上に」は置き換えではない）
const F = '\uE000F\\d+\uE001';
const R = '\uE000R\\d+\uE001';
const mark = (k: string, i: number) => `\uE000${k}${i}\uE001`;

// かぎかっこ・二重かぎ・引用符の中（新しい文言）。単引用符は英語の語の中のアポストロフィ（don't）を除く（韓国語・日本語の
// 助詞は閉じの後に続いてよい：'새로운 빛'으로）
const QUOTED =
  /「([^」]*)」|『([^』]*)』|"([^"]*)"|“([^”]*)”|《([^》]*)》|〈([^〉]*)〉|‘([^’]*)’|(?<![A-Za-z0-9])'([^'\n]+?)'(?![A-Za-z0-9])/gu;

// ---- 英語（動詞が前） ----
// 置き換えの終わり：句読点、または次の節の始まり（but・while・leaving など。and は後に指示・項目が続くときだけ）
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
const EN_SPLIT =
  /\s*[,，()（）]\s*|\s+[—–]\s*|\s+-\s+|\s+(?=(?:and|but|while|whereas|however|though|although|without|except|apart\s+from|other\s+than|leaving|keeping|then)\b)/i;
const EN_KEEP = [
  /\b(?:don'?t|do\s+not|does\s+not|doesn'?t|never|no\s+need\s+to|avoid|without)\b(?:\s+\S+){0,2}?\s+(?:chang|touch|edit|modif|alter|updat|mov|renam|rewrit|replac|adjust|tweak|mess)\w*/i,
  /\b(?:unchanged|untouched|intact|as[\s-]is|alone|as\s+(?:it|they)\s+(?:is|are|was|were)|the\s+same|as\s+before|in\s+place|stays?|remains?|kept)\b/i,
  /\b(?:preserve|preserving|retain|retaining|maintain|maintaining)\b/i,
  new RegExp(
    `\\b(?:keep|keeping|leave|leaving)\\s+(?:(?:the|its|our|this|that|both|all|any|existing|current|original)\\s+)*${ANY}(?:\\s*(?:,|and|or|&|/)?\\s*(?:the\\s+)?${ANY})*\\s*$`,
    'i',
  ),
  /^\s*(?:but\s+|and\s+)?not\b/i,
  /\bno\s+changes?\s+to\b|\bnothing\s+(?:else|more)\b/i,
];
const EN_EXCEPT = /^\s*(?:except(?:\s+for)?|apart\s+from|other\s+than|but\s+not)\b/i;
const EN_CHANGE = new RegExp(
  `\\b(?:change|set|update|rename|replace|make|edit|modify|rewrite|reword|rephrase|shorten|lengthen|translate|fix|correct|adjust|switch|swap|turn|use|tweak|revise|improve|add|insert|append|remove|delete|drop|hide|show|move|put|write|refresh|polish|simplify|expand|condense|retitle|say|read|should\\s+be)\\b|${R}`,
  'i',
);

// ---- 日本語・韓国語（述語が後） ----
const JA_KEEP = [
  `(?:${R}\\s*(?:の|で)?\\s*)?(?:そのまま|今のまま|現状のまま|元のまま|もとのまま|このまま)`,
  `${R}\\s*の?まま`,
  '変え(?:ない|ず|なくて|ません)',
  '変更(?:しない|せず|しなくて|しません|不要|なし)',
  '変わらない|いじらない|いじらず|触らない|触らず|さわらない|さわらず|触れない|触れず|手を(?:付け|つけ)(?:ない|ず)',
  '直さない|直さず|修正(?:しない|せず)|書き換えない|書き換えず',
  '維持|保持|残したまま|残して|残す|保って|保つ|キープ|据え置',
].join('|');
const JA_EXCEPT = '以外';
const JA_CHANGE = [
  R,
  '変え',
  '変更',
  '書き換え',
  '書きかえ',
  '直し',
  '直す',
  '修正',
  '差し替え',
  '置き換え',
  '入れ替え',
  '短く',
  '長く',
  '大きく',
  '小さく',
  'して',
  'する',
  'お願い',
  'ください',
  '下さい',
  'したい',
  '翻訳',
  '訳し',
  '追加',
  '足し',
  '加え',
  '削除',
  '消し',
  '消す',
  'なくし',
  '外し',
  '非表示',
  '隠し',
  '移動',
  '並べ替え',
  '調整',
  'だけ',
  'のみ',
].join('|');
const KO_KEEP = [
  `(?:${R}\\s*)?(?:그대로|이대로|현재대로|지금대로|원래대로|기존대로)`,
  '(?:바꾸|변경하|수정하|고치|건드리|손대|만지)지\\s*(?:말|마|않)',
  '안\\s*(?:바꾸|바꿔|건드리|건드려)',
  '유지|보존|두고|두세요|둬|놔두|놔둬|남겨|남기',
].join('|');
// 「… 말고」（…ではなく）は項目を逆の向きにするだけで、ほかの全体は含めない。「빼고・제외하고・외에」（…以外）は含める
const KO_EXCEPT = '말고|빼고|제외하고|이외에는|이외에|외에는|외에';
const NOT_REST = /말고$/;
const KO_CHANGE = [
  R,
  '바꿔',
  '바꾸',
  '변경',
  '수정',
  '고쳐',
  '고치',
  '교체',
  '업데이트',
  '줄여',
  '늘려',
  '짧게',
  '길게',
  '크게',
  '작게',
  '추가',
  '삭제',
  '없애',
  '지워',
  '숨겨',
  '숨기',
  '이동',
  '옮겨',
  '넣어',
  '번역',
  '해\\s*주',
  '해줘',
  '하세요',
  '해요',
  '만',
].join('|');
const SOV_MARK: Record<'ja' | 'ko', RegExp> = {
  ja: new RegExp(`(${JA_KEEP})|(${JA_EXCEPT})|(${JA_CHANGE})`, 'g'),
  ko: new RegExp(`(${KO_KEEP})|(${KO_EXCEPT})|(${KO_CHANGE})`, 'g'),
};
// かっこのない置き換え：「見出しを新しい光に変えて」「제목을 새로운 빛으로 바꿔」。新しい文言は、項目＋助詞（を・は・
// 을・는 など）をまたがない（「見出しを短くして、ボタンを…」の「ボタン」を文言にしない）
const JA_PARTICLE = '(?:を|は|が|も)';
const KO_PARTICLE = '(?:을|를|은|는|이|가|도)';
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
const SOV_NOT_REPLACEMENT = new RegExp(
  `^(?:${JA_KEEP}|${KO_KEEP}|そのまま|現状|元通り|今まで通り|同じ|なし|그대|이대|현재대|지금대|원래대|기존대)$`,
);

// 文言の書き換えでない変更（追加・削除・移動・非表示）。「変える」の節にあるときだけ数える（節は述語の語幹の後で切るので語幹で読む）
const STRUCTURAL =
  /追加|足し|足す|削除|消し|消す|なくし|無くし|外し|非表示|隠し|移動|並べ替え|入れ替え|\b(?:add|insert|append|remove|delete|drop|hide|unhide|move|reorder|rearrange|duplicate)\b|추가|삭제|없애|지워|지우|숨기|숨겨|이동|옮겨|넣어/i;

export interface EditRequest {
  /** 変えるように頼まれた項目 */
  modify: FieldKind[];
  /** 変えないように頼まれた項目 */
  keep: FieldKind[];
  /** 「変える」と「変えない」の両方を頼まれた項目（確かめる） */
  conflicts: FieldKind[];
  /** 「変える」の節で名指しした部品の種類（場所の指定） */
  sections: SectionKind[];
  /** 新しい文言（かっこの中と、かっこのない置き換え） */
  replacements: string[];
  /** 「全体」「ほか」「everything」など、範囲の広い変更 */
  broad: boolean;
  /** 追加・削除・移動・非表示など、項目の文言の書き換えでない変更 */
  structural: boolean;
  /** 「変える」の節の文（新しい文言を除く。ページの追加などの読み取りに使う） */
  changeText: string;
}

interface Piece {
  term?: Term;
  text: string;
}
type Polarity = 'keep' | 'change' | 'except' | null;
interface Clause {
  text: string;
  polarity: Polarity;
  /** 「…以外」「… 말고」の、ほかの全体（項目の言葉はない） */
  rest?: boolean;
}

export function parseEditRequest(instruction: string): EditRequest {
  const pieces: Piece[] = [];
  const push = (k: string, p: Piece) => {
    pieces.push(p);
    return mark(k, pieces.length - 1);
  };
  // 1. かっこの中の新しい文言
  let s = instruction
    .normalize('NFKC')
    .replace(QUOTED, (_m, ...g: unknown[]) =>
      push('R', { text: String(g.slice(0, 8).find((x) => x !== undefined) ?? '') }),
    );
  // 2. 項目・部品の種類・全体の言葉
  for (const [term, re] of VOCAB) {
    re.lastIndex = 0;
    s = s.replace(re, (m) => push(term.k, { term, text: m }));
  }
  // 3. かっこのない置き換え（項目の言葉の後・前の新しい文言）。中の項目の言葉は読まない
  const restore = (x: string): string =>
    x.replace(MARK, (_m, _k: string, i: string) => restore(pieces[Number(i)]!.text));
  const replaceWith =
    (bad: RegExp) =>
    (m: string, head: string, body: string, tail?: string): string => {
      const value = body.replace(/^[\s:：=→-]+/, '').trim();
      if (!value || bad.test(value) || new RegExp(`^${R}$`).test(value)) return m;
      return `${head}${push('R', { text: restore(value) })}${typeof tail === 'string' ? tail : ''}`;
    };
  s = s
    .replace(EN_REPLACE_BEFORE, (m, head: string, body: string, tail: string) =>
      replaceWith(EN_NOT_REPLACEMENT)(m, head, body, tail),
    )
    .replace(EN_REPLACE, (m, head: string, body: string) =>
      replaceWith(EN_NOT_REPLACEMENT)(m, head, body),
    );
  for (const re of [SOV_REPLACE.ja, SOV_REPLACE.ko])
    s = s.replace(re, (m, head: string, body: string, tail: string) => {
      const value = body.trim();
      if (SOV_NOT_REPLACEMENT.test(value) || SOV_NOT_REPLACEMENT.test(value + tail.trim()))
        return m;
      return replaceWith(/^$/)(m, head, body, tail);
    });
  s = s.replace(SOV_COLON, (m, head: string, body: string) => replaceWith(/^$/)(m, head, body));

  // 4. 文・節に分けて、節ごとに「変える」「変えない」を決める
  const clauses: Clause[] = [];
  for (const sentence of s.split(/[。．！？!?;；\n]+|\.(?=\s|$)/)) {
    if (!sentence.trim()) continue;
    const plain = sentence.replace(MARK, ' ');
    const lang: Lang = /[가-힯ᄀ-ᇿ]/.test(plain) ? 'ko' : /[぀-ヿ㐀-鿿]/.test(plain) ? 'ja' : 'en';
    clauses.push(...(lang === 'en' ? englishClauses(sentence) : sovClauses(sentence, lang)));
  }

  const modify = new Set<FieldKind>();
  const keep = new Set<FieldKind>();
  const sections = new Set<SectionKind>();
  let broad = false;
  let structural = false;
  const changeText: string[] = [];
  for (const c of clauses) {
    const terms = termsIn(c.text, pieces);
    const pol = c.polarity === 'keep' ? 'keep' : 'change';
    if (c.rest && pol === 'change') broad = true;
    for (const t of terms) {
      if (t.k === 'F') {
        const f = t.field;
        if (f !== 'cta') (pol === 'keep' ? keep : modify).add(f);
        else if (pol === 'keep') keep.add('ctaLabel').add('ctaAction');
        else modify.add('ctaLabel');
      } else if (t.k === 'S') {
        if (pol === 'change') sections.add(t.type);
      } else if (pol === 'change') broad = true;
    }
    if (pol === 'change') {
      const text = c.text.replace(MARK, (_m, k: string, i: string) =>
        k === 'R' ? ' ' : restore(pieces[Number(i)]!.text),
      );
      changeText.push(text);
      if (STRUCTURAL.test(text)) structural = true;
    }
  }
  return {
    modify: [...modify],
    keep: [...keep],
    conflicts: [...modify].filter((f) => keep.has(f)),
    sections: SECTION_WORDS.map(([t]) => t).filter((t) => sections.has(t)),
    replacements: [...s.matchAll(MARK)]
      .filter((m) => m[1] === 'R')
      .map((m) => restore(pieces[Number(m[2])]!.text)),
    broad,
    structural,
    changeText: changeText.join('\n'),
  };
}

/**
 * 節の中の項目・部品の種類・全体の印。「ボタンの色」「button color」「제목 색상」のように、項目の言葉の直後に別の
 * 項目の言葉が続くときは、前の言葉は場所の指定（変えるのは後の項目）として数えない
 */
function termsIn(text: string, pieces: Piece[]): Term[] {
  const found = [...text.matchAll(MARK)].filter((m) => m[1] !== 'R');
  return found
    .filter((m, i) => {
      const next = found[i + 1];
      if (!next || m[1] !== 'F' || next[1] !== 'F') return true;
      const between = text.slice(m.index! + m[0].length, next.index!);
      return !/^\s*(?:'s|の|의)?\s*$/.test(between);
    })
    .map((m) => pieces[Number(m[2])]!.term!);
}

/** 英語：節（読点・and・but・without・except など）に分け、否定・keep/leave … as is・unchanged があれば「変えない」 */
function englishClauses(sentence: string): Clause[] {
  const out: Clause[] = [];
  let prev: 'keep' | 'change' = 'change';
  for (const text of sentence.split(EN_SPLIT)) {
    if (!text.trim()) continue;
    let polarity: Polarity;
    if (EN_EXCEPT.test(text)) polarity = prev === 'keep' ? 'change' : 'keep';
    else if (EN_KEEP.some((r) => r.test(text))) polarity = 'keep';
    else if (EN_CHANGE.test(text)) polarity = 'change';
    else polarity = prev; // 「… and the button」：前の節の向きを引き継ぐ
    out.push({ text, polarity });
    if (!EN_EXCEPT.test(text)) prev = polarity === 'keep' ? 'keep' : 'change';
  }
  return out;
}

/**
 * 日本語・韓国語：述語（変えて／変えないで・そのまま、바꿔／그대로）の後で節を切り、節の向きはその述語で決める。
 * 述語のない節（「見出しと、」）は次の節の向きを、文の最後は「変える」を使う。「…以外」「… 말고」の節は、その項目を
 * 次の述語の逆の向きにし、ほかの全体を次の述語の向きにする（「見出し以外を変えて」→ 見出しは変えない・ほかを変える）
 */
function sovClauses(sentence: string, lang: 'ja' | 'ko'): Clause[] {
  const raw: Clause[] = [];
  for (const chunk of sentence.split(/[、，,()（）]/)) {
    let last = 0;
    const re = SOV_MARK[lang];
    re.lastIndex = 0;
    for (const m of chunk.matchAll(re)) {
      const end = m.index! + m[0].length;
      raw.push({
        text: chunk.slice(last, end),
        polarity: m[1] ? 'keep' : m[2] ? 'except' : 'change',
        rest: !!m[2] && !NOT_REST.test(m[2]),
      });
      last = end;
    }
    if (last < chunk.length) raw.push({ text: chunk.slice(last), polarity: null });
  }
  const out: Clause[] = [];
  let next: 'keep' | 'change' = 'change';
  for (let i = raw.length - 1; i >= 0; i--) {
    const c = raw[i]!;
    if (c.polarity === 'keep' || c.polarity === 'change') {
      next = c.polarity;
      out.unshift(c);
    } else if (c.polarity === 'except') {
      // 項目は逆の向き、全体は次の向き
      out.unshift({ text: c.text, polarity: next === 'keep' ? 'change' : 'keep' });
      if (c.rest) out.unshift({ text: '', polarity: next, rest: true });
    } else out.unshift({ text: c.text, polarity: next });
  }
  return out;
}
