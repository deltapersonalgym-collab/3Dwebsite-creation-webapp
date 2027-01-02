/**
 * Starting points for a new site. Each one is a complete, publishable layout with its own 3D set.
 *
 * Copy: headings are examples of the intended tone. Anything that would be a claim about a real
 * business is written as an instruction or marked as an example, so that nothing false goes live when
 * a customer forgets to replace it.
 */
import {
  createSection,
  newId,
  SITE_LANGS,
  TAG_OF_LANG,
  CURRENT_SCHEMA_VERSION,
  type Cta,
  type Page,
  type Section,
  type SectionStyle,
  type SiteDocument,
  type SiteLang,
  type Theme,
} from '@mirai/site-schema';
import * as sets from './scenes';

/** One text in Japanese, English and Korean. */
type Text = readonly [ja: string, en: string, ko: string];

export const TEMPLATE_KEYS = [
  'launch',
  'story',
  'app',
  'shop',
  'studio',
  'corporate',
  'showroom',
  'event',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export const TEMPLATE_NAMES: Record<TemplateKey, Text> = {
  launch: ['製品の発表', 'Product launch', '제품 출시'],
  story: ['仕組みの説明', 'How it works', '구조 설명'],
  app: ['アプリ', 'App', '앱'],
  shop: ['お店と商品', 'Shop', '매장과 상품'],
  studio: ['制作会社', 'Studio', '스튜디오'],
  corporate: ['会社案内', 'Company', '회사 소개'],
  showroom: ['展示室', 'Showroom', '전시실'],
  event: ['イベント', 'Event', '행사'],
};

/**
 * The typefaces of each template suit its subject. The sizes keep the first heading clear of what stands
 * beside it, in all languages and from phones to wide windows.
 */
export const TYPE: Record<TemplateKey, Theme['typography']> = {
  launch: {
    headingFont: 'wide',
    bodyFont: 'noto',
    baseSize: 16,
    headingWeight: 700,
    headingScale: 1.25,
    headingTracking: -0.02,
  },
  story: {
    headingFont: 'plex',
    bodyFont: 'plex',
    baseSize: 16,
    headingWeight: 600,
    headingTracking: -0.01,
  },
  app: {
    headingFont: 'seed',
    bodyFont: 'seed',
    baseSize: 16,
    headingWeight: 700,
    headingTracking: -0.02,
  },
  shop: {
    headingFont: 'shippori',
    bodyFont: 'zen-kaku',
    baseSize: 17,
    headingWeight: 600,
    headingTracking: -0.01,
  },
  studio: {
    headingFont: 'zen-kaku',
    bodyFont: 'zen-kaku',
    baseSize: 17,
    headingWeight: 500,
    headingScale: 1.08,
    headingTracking: -0.03,
  },
  corporate: {
    headingFont: 'noto',
    bodyFont: 'noto',
    baseSize: 16,
    headingWeight: 700,
    headingTracking: -0.01,
  },
  showroom: {
    headingFont: 'zen-old',
    bodyFont: 'zen-kaku',
    baseSize: 17,
    headingWeight: 600,
    headingTracking: -0.02,
  },
  event: {
    headingFont: 'dela',
    bodyFont: 'noto',
    baseSize: 16,
    headingWeight: 900,
    headingScale: 1.1,
    headingTracking: -0.02,
  },
};

/** A theme without its typefaces, which are listed above. */
type Look = Omit<Theme, 'typography'>;
const BASE_LOOK: Look = {
  colors: {
    primary: '#111111',
    secondary: '#4a4a4a',
    background: '#ffffff',
    surface: '#f4f4f2',
    text: '#141414',
    mutedText: '#5c5c5c',
  },
  radius: 28,
  spacing: 'airy',
};
const look = (colors: Partial<Look['colors']>): Look => ({
  ...BASE_LOOK,
  colors: { ...BASE_LOOK.colors, ...colors },
});

const CONTACT: Text = ['お問い合わせ', 'Contact', '문의'];
const ASK: Text = ['問い合わせる', 'Contact us', '문의하기'];
export const HOME: Text = ['ホーム', 'Home', '홈'];

/** Everything a template needs to write its pages in one language. */
function kit(name: string, lang: SiteLang) {
  const index = SITE_LANGS.indexOf(lang);
  const t = (x: Text) => x[index]!.replaceAll('{name}', name);
  const contactPage: Page = {
    id: newId('page'),
    slug: 'contact',
    title: t(CONTACT),
    kind: 'contact',
    sections: [
      {
        ...(createSection('contact_form', lang) as Extract<Section, { type: 'contact_form' }>),
        style: { variant: 'split', padTop: 72 },
      },
    ],
  };
  const toContact = (label: Text = ASK): Cta => ({
    label: t(label),
    action: { type: 'page', pageId: contactPage.id },
  });
  const toSection = (label: Text, sectionId: string): Cta => ({
    label: t(label),
    action: { type: 'section', sectionId },
  });
  return {
    t,
    contactPage,
    toContact,
    toSection,
    hero(
      heading: Text,
      sub: Text,
      ctas: [Cta?, Cta?],
      style?: SectionStyle,
      id = newId('section'),
    ): Section {
      return {
        id,
        type: 'hero',
        ...(style ? { style } : {}),
        props: {
          heading: t(heading),
          subheading: t(sub),
          ...(ctas[0] ? { primaryCta: ctas[0] } : {}),
          ...(ctas[1] ? { secondaryCta: ctas[1] } : {}),
        },
      };
    },
    features(
      heading: Text,
      items: [Text, Text][],
      style?: SectionStyle,
      id = newId('section'),
    ): Section {
      return {
        id,
        type: 'features',
        ...(style ? { style } : {}),
        props: {
          heading: t(heading),
          items: items.map(([a, b]) => ({ id: newId('item'), title: t(a), body: t(b) })),
        },
      };
    },
    text(heading: Text, body: Text, style?: SectionStyle, id = newId('section')): Section {
      return {
        id,
        type: 'text',
        ...(style ? { style } : {}),
        props: { heading: t(heading), body: t(body) },
      };
    },
    specs(
      heading: Text,
      rows: [Text, Text][],
      style?: SectionStyle,
      id = newId('section'),
    ): Section {
      return {
        id,
        type: 'specs',
        ...(style ? { style } : {}),
        props: {
          heading: t(heading),
          rows: rows.map(([a, b]) => ({ id: newId('item'), label: t(a), value: t(b) })),
        },
      };
    },
    faq(items: [Text, Text][], style?: SectionStyle): Section {
      return {
        id: newId('section'),
        type: 'faq',
        style: { variant: 'split', ...style },
        props: {
          heading: t(['よくある質問', 'Questions', '자주 묻는 질문']),
          items: items.map(([a, b]) => ({ id: newId('item'), question: t(a), answer: t(b) })),
        },
      };
    },
    cta(heading: Text, body: Text, primary: Cta, style?: SectionStyle): Section {
      return {
        id: newId('section'),
        type: 'cta',
        ...(style ? { style } : {}),
        props: { heading: t(heading), body: t(body), primary },
      };
    },
  };
}
type Kit = ReturnType<typeof kit>;

interface Built {
  theme: Look;
  home: Pick<Page, 'sections' | 'scene'>;
  pages?: Page[];
}
type Alt = (text: Text) => string;
const scene = (draft: sets.SceneDraft, alt: string): Page['scene'] => ({
  id: newId('scene'),
  alt,
  ...draft,
});

const BUILD: Record<TemplateKey, (k: Kit, alt: Alt) => Built> = {
  launch(k, alt) {
    const specs = newId('section');
    return {
      theme: look({
        primary: '#ffffff',
        secondary: '#ff8a4a',
        background: '#050505',
        surface: '#121212',
        text: '#f5f5f5',
        mutedText: '#a6a6a6',
      }),
      home: {
        scene: scene(
          sets.speaker(k.t),
          alt([
            '布で包まれた円筒形のスピーカー。上部に細い光の線がある',
            'A cylindrical speaker wrapped in cloth, with a thin line of light under its lid',
            '천으로 감싼 원통형 스피커. 윗부분에 가는 빛의 선이 있다',
          ]),
        ),
        sections: [
          k.hero(
            [
              '音を、\n部屋の真ん中に。',
              'Sound from the middle of the room.',
              '소리를,\n방 한가운데에.',
            ],
            [
              'どの向きからも同じように聞こえる、円筒形のスピーカーです。',
              'A round speaker that sounds the same from every side.',
              '어느 방향에서도 똑같이 들리는 원통형 스피커입니다.',
            ],
            [
              k.toSection(['仕様を見る', 'See the specifications', '사양 보기'], specs),
              k.toContact(),
            ],
          ),
          k.features(
            ['つくり', 'How it is made', '만듦새'],
            [
              [
                ['布で包んだ本体', 'Wrapped in cloth', '천으로 감싼 본체'],
                [
                  'この素材を選んだ理由と、手に取ったときの感触を書きます。',
                  'Say why you chose this material and how it feels in the hand.',
                  '이 소재를 고른 이유와 손에 들었을 때의 느낌을 적습니다.',
                ],
              ],
              [
                ['上の面で操作する', 'Controls on top', '윗면으로 조작'],
                [
                  'ボタンの数と、押したときの動きを短く説明します。',
                  'Describe the buttons and what happens when you press them.',
                  '버튼의 수와 눌렀을 때의 동작을 짧게 설명합니다.',
                ],
              ],
              [
                ['棚にも床にも置ける', 'On a shelf or on the floor', '선반에도 바닥에도'],
                [
                  '使う場面を1つ挙げると、大きさが伝わります。',
                  'Name one place where it is used. It shows the size better than numbers.',
                  '사용하는 장면을 하나 들면 크기가 전해집니다.',
                ],
              ],
            ],
            { variant: 'rows' },
          ),
          k.specs(
            ['仕様', 'Specifications', '사양'],
            [
              [
                ['大きさ', 'Size', '크기'],
                [
                  '例：直径120\u00a0mm、高さ160\u00a0mm',
                  'Example: 120\u00a0mm wide, 160\u00a0mm high',
                  '예: 지름 120\u00a0mm, 높이 160\u00a0mm',
                ],
              ],
              [
                ['重さ', 'Weight', '무게'],
                ['例：840\u00a0g', 'Example: 840\u00a0g', '예: 840\u00a0g'],
              ],
              [
                ['素材', 'Materials', '소재'],
                [
                  '例：ポリエステル、アルミニウム',
                  'Example: polyester, aluminium',
                  '예: 폴리에스터, 알루미늄',
                ],
              ],
              [
                ['付属品', 'In the box', '구성품'],
                [
                  '例：電源ケーブル、説明書',
                  'Example: power cable, manual',
                  '예: 전원 케이블, 설명서',
                ],
              ],
            ],
            { variant: 'split' },
            specs,
          ),
          k.faq([
            [
              ['保証はありますか', 'Is there a warranty?', '보증이 있나요?'],
              [
                '保証の期間と、対象になる内容を書きます。',
                'State how long it lasts and what it covers.',
                '보증 기간과 보증되는 내용을 적습니다.',
              ],
            ],
            [
              ['どこで買えますか', 'Where can I buy it?', '어디서 살 수 있나요?'],
              [
                '販売店の一覧や、購入できるページへの案内を書きます。',
                'Point to your shops or to the page where people can order.',
                '판매점 목록이나 구매 페이지를 안내합니다.',
              ],
            ],
          ]),
          k.cta(
            ['取り扱いのご相談', 'Carry it in your shop', '취급 상담'],
            [
              '販売店の方、導入を検討中の方からのご連絡を受け付けています。',
              'We answer questions from retailers and from companies planning an installation.',
              '판매점과 도입을 검토 중인 분의 연락을 받고 있습니다.',
            ],
            k.toContact(),
          ),
        ],
      },
    };
  },

  story(k, alt) {
    const ids = [newId('section'), newId('section'), newId('section'), newId('section')];
    const captions: Text[] = [
      ['全体', 'Assembled', '전체'],
      ['分解した状態', 'Taken apart', '분해한 상태'],
      ['中の部品', 'The parts inside', '내부 부품'],
      ['組み上がり', 'Put together again', '다시 조립'],
    ];
    return {
      theme: look({ background: '#f4f5f5', surface: '#e8eaea', primary: '#141414' }),
      home: {
        scene: scene(
          sets.exploded(k.t, ids, captions.map(k.t)),
          alt([
            '重なった円盤状の部品。スクロールすると上下に分かれる',
            'A stack of round parts that comes apart while the page scrolls',
            '겹겹이 쌓인 원판 모양의 부품. 스크롤하면 위아래로 나뉜다',
          ]),
        ),
        sections: [
          k.hero(
            ['中身から、説明する。', 'Start with what is inside.', '속부터, 설명합니다.'],
            [
              'スクロールすると、製品が部品に分かれていきます。',
              'Scroll, and the product comes apart.',
              '스크롤하면 제품이 부품으로 나뉩니다.',
            ],
            [k.toContact()],
            undefined,
            ids[0],
          ),
          k.text(
            ['6つの部品でできています', 'Six parts, stacked', '여섯 개의 부품으로'],
            [
              '分解した状態を見せると、違いが言葉より早く伝わります。部品の数や、減らした工程を書きます。',
              'Taken apart, the difference is easier to see than to describe. Write how many parts there are, or which steps you left out.',
              '분해한 모습을 보여 주면 차이가 말보다 빨리 전해집니다. 부품의 수나 줄인 공정을 적습니다.',
            ],
            undefined,
            ids[1],
          ),
          k.text(
            ['いちばん大事な部品', 'The part that matters most', '가장 중요한 부품'],
            [
              'ひとつの部品に寄って、その役割だけを説明します。ほかの部品の話は、別の段に分けます。',
              'Move in on one part and explain only what it does. Give the others a section of their own.',
              '하나의 부품에 다가가 그 역할만 설명합니다. 다른 부품 이야기는 다른 단락으로 나눕니다.',
            ],
            undefined,
            ids[2],
          ),
          k.text(
            ['組み立てて、出荷します', 'Assembled, then shipped', '조립해서 출하합니다'],
            [
              '検査の内容や、組み立てる場所を書きます。写真を足すと、より具体的になります。',
              'Describe the checks you make and where the product is put together. A photo makes it concrete.',
              '검사 내용이나 조립하는 장소를 적습니다. 사진을 더하면 더 구체적이 됩니다.',
            ],
            undefined,
            ids[3],
          ),
          k.specs(
            ['仕様', 'Specifications', '사양'],
            [
              [
                ['大きさ', 'Size', '크기'],
                [
                  '例：直径90\u00a0mm、厚さ38\u00a0mm',
                  'Example: 90\u00a0mm wide, 38\u00a0mm thick',
                  '예: 지름 90\u00a0mm, 두께 38\u00a0mm',
                ],
              ],
              [
                ['使用温度', 'Operating temperature', '사용 온도'],
                ['例：0〜40℃', 'Example: 0 to 40\u00a0°C', '예: 0~40℃'],
              ],
              [
                ['規格', 'Standards', '규격'],
                [
                  '取得した規格の番号を書きます',
                  'List the standards you have been certified for',
                  '취득한 규격 번호를 적습니다',
                ],
              ],
            ],
            { variant: 'split' },
          ),
          k.cta(
            [
              '図面と資料をお送りします',
              'Ask for drawings and data',
              '도면과 자료를 보내 드립니다',
            ],
            [
              '用途と数量を書いていただくと、合う型番をご案内します。',
              'Tell us the use and the quantity, and we will suggest a model.',
              '용도와 수량을 적어 주시면 맞는 모델을 안내합니다.',
            ],
            k.toContact(['資料を頼む', 'Request documents', '자료 요청']),
          ),
        ],
      },
    };
  },

  app(k, alt) {
    const how = newId('section');
    return {
      theme: look({
        primary: '#0b6b45',
        background: '#f6f6f3',
        surface: '#e8e8e4',
      }),
      home: {
        scene: scene(
          sets.app(k.t),
          alt([
            '2台のスマートフォンとカードが浮かんでいる',
            'Two phones and a card, floating',
            '두 대의 스마트폰과 카드가 떠 있다',
          ]),
        ),
        sections: [
          k.hero(
            [
              '予約も連絡も、ひとつの画面で。',
              'Bookings and messages on one screen.',
              '예약도 연락도, 한 화면에서.',
            ],
            [
              '教室とサロンのための予約アプリです。空き時間の確認から当日の連絡まで、スマホで済みます。',
              'A booking app for studios and salons. Check free times, take bookings and write to customers from your phone.',
              '교실과 살롱을 위한 예약 앱입니다. 빈 시간 확인부터 당일 연락까지 스마트폰으로 끝납니다.',
            ],
            [k.toContact(), k.toSection(['使い方を見る', 'See how it works', '사용법 보기'], how)],
          ),
          k.features(
            ['できること', 'What it does', '할 수 있는 일'],
            [
              [
                ['空き時間から予約', 'Book from free times', '빈 시간에서 예약'],
                [
                  '画面のどこを押すと何が起きるかを、1つの文で書きます。',
                  'Write one sentence: what you tap, and what happens.',
                  '화면의 어디를 누르면 무엇이 일어나는지 한 문장으로 적습니다.',
                ],
              ],
              [
                ['当日の連絡', 'Messages on the day', '당일 연락'],
                [
                  'これまでの手間と比べると、便利さが伝わります。',
                  'Compare it with what people do today.',
                  '지금까지의 수고와 비교하면 편리함이 전해집니다.',
                ],
              ],
              [
                ['売上の記録', 'A record of sales', '매출 기록'],
                [
                  '見られる項目を挙げます。画面の画像を足せます。',
                  'List what people can see. You can add a picture of the screen.',
                  '볼 수 있는 항목을 적습니다. 화면 이미지를 더할 수 있습니다.',
                ],
              ],
            ],
            { columns: 3 },
            how,
          ),
          k.text(
            ['始めるまで', 'Getting started', '시작하기까지'],
            [
              '申し込みから使い始めるまでの手順を、順番に書きます。\n\nかかる日数と、用意してもらうものがあれば、ここに入れます。',
              'Write the steps from signing up to the first booking, in order.\n\nAdd how long it takes and what people should have ready.',
              '신청부터 사용하기까지의 순서를 차례로 적습니다.\n\n걸리는 기간과 준비할 것이 있으면 여기에 넣습니다.',
            ],
            { variant: 'split' },
          ),
          k.faq([
            [
              ['料金はいくらですか', 'What does it cost?', '요금은 얼마인가요?'],
              [
                '月額と、初期費用の有無を書きます。',
                'State the monthly price and whether there is a setup fee.',
                '월 요금과 초기 비용 여부를 적습니다.',
              ],
            ],
            [
              ['解約はできますか', 'Can I cancel?', '해지할 수 있나요?'],
              [
                '手続きの場所と、解約後のデータの扱いを書きます。',
                'Say where to cancel and what happens to the data.',
                '절차를 진행하는 곳과 해지 후 데이터 처리를 적습니다.',
              ],
            ],
          ]),
          k.cta(
            ['画面を見ながらご説明します', 'See it with us', '화면을 보면서 설명해 드립니다'],
            [
              '30分ほどのオンラインの説明を行っています。',
              'We offer a 30-minute walkthrough online.',
              '30분 정도의 온라인 설명을 진행합니다.',
            ],
            k.toContact(['説明を頼む', 'Book a walkthrough', '설명 요청']),
          ),
        ],
      },
    };
  },

  shop(k, alt) {
    const list = newId('section');
    return {
      theme: look({
        primary: '#26401f',
        secondary: '#e8592b',
        background: '#f3f5ec',
        surface: '#e3e9d6',
        text: '#1b2a17',
        mutedText: '#50604a',
      }),
      home: {
        scene: scene(
          sets.shop(k.t),
          alt([
            '丸い台に、お茶の袋と缶が並んでいる',
            'A bag and a tin of tea on a round stand',
            '둥근 받침대 위에 차 봉투와 캔이 놓여 있다',
          ]),
        ),
        sections: [
          k.hero(
            [
              '今月のお茶を、棚に並べました。',
              'This month’s tea is on the shelf.',
              '이달의 차를 진열했습니다.',
            ],
            [
              '茶葉と缶を、季節に合わせて少しずつ入れ替えています。',
              'Leaves and tins, changed little by little with the season.',
              '찻잎과 캔을 계절에 맞춰 조금씩 바꾸고 있습니다.',
            ],
            [k.toSection(['商品を見る', 'See what we have', '상품 보기'], list), k.toContact()],
          ),
          k.features(
            ['商品', 'On the shelf', '상품'],
            [
              [
                ['煎茶', 'Sencha', '센차'],
                [
                  '味の特徴と、合う食べ物を書きます。',
                  'Describe the taste, and what goes well with it.',
                  '맛의 특징과 어울리는 음식을 적습니다.',
                ],
              ],
              [
                ['ほうじ茶', 'Hojicha', '호지차'],
                [
                  '内容量と価格を書きます。例：100\u00a0g　1,080円',
                  'Give the weight and the price. Example: 100\u00a0g, $9',
                  '용량과 가격을 적습니다. 예: 100\u00a0g, 12,000원',
                ],
              ],
              [
                ['季節の詰め合わせ', 'Seasonal box', '계절 세트'],
                [
                  '中身と、販売する期間を書きます。',
                  'List what is inside and how long it is on sale.',
                  '구성품과 판매 기간을 적습니다.',
                ],
              ],
            ],
            { variant: 'list' },
            list,
          ),
          k.specs(
            ['お店', 'The shop', '매장'],
            [
              [
                ['住所', 'Address', '주소'],
                ['お店の住所を書きます', 'Your address', '매장 주소를 적습니다'],
              ],
              [
                ['営業時間', 'Opening hours', '영업시간'],
                [
                  '例：10:00〜18:00（水曜定休）',
                  'Example: 10:00 to 18:00, closed on Wednesdays',
                  '예: 10:00~18:00 (수요일 휴무)',
                ],
              ],
              [
                ['支払い方法', 'Payment', '결제 방법'],
                ['例：現金、カード', 'Example: cash, cards', '예: 현금, 카드'],
              ],
            ],
            { variant: 'split', background: { kind: 'color', color: '#e3e9d6' } },
          ),
          k.cta(
            ['贈り物のご相談', 'Looking for a gift?', '선물 상담'],
            [
              '予算と人数を教えていただければ、組み合わせをご提案します。',
              'Tell us the budget and how many people it is for, and we will put something together.',
              '예산과 인원을 알려 주시면 구성을 제안해 드립니다.',
            ],
            k.toContact(['相談する', 'Ask us', '상담하기']),
          ),
        ],
      },
    };
  },

  studio(k, alt) {
    const work = newId('section');
    return {
      theme: look({}),
      home: {
        scene: scene(
          sets.sculpture(k.t),
          alt([
            '黒い結び目の立体と、それを囲む金属の輪',
            'A black knot inside a metal ring',
            '검은 매듭 모양의 조형물과 그것을 감싼 금속 고리',
          ]),
        ),
        sections: [
          k.hero(
            [
              '立体で考える、デザイン事務所。',
              'A design office that thinks in 3D.',
              '입체로 생각하는 디자인 사무소.',
            ],
            [
              'ブランドの見た目と、ウェブサイトをつくっています。',
              'We make identities and websites.',
              '브랜드의 모습과 웹사이트를 만듭니다.',
            ],
            [k.toSection(['事例を見る', 'See our work', '사례 보기'], work), k.toContact()],
          ),
          {
            id: work,
            type: 'cases',
            style: { variant: 'list' },
            props: {
              heading: k.t(['事例', 'Work', '사례']),
              items: (
                [
                  [
                    ['お客さまの名前', 'Client name', '고객 이름'],
                    [
                      '依頼された課題と、つくったものを2〜3文で書きます。',
                      'In two or three sentences: what they asked for, and what you made.',
                      '의뢰받은 과제와 만든 것을 두세 문장으로 적습니다.',
                    ],
                  ],
                  [
                    ['製品の名前', 'Product name', '제품 이름'],
                    [
                      '担当した範囲を書きます。例：ロゴ、パッケージ、ウェブサイト',
                      'List what you were responsible for. Example: logo, packaging, website',
                      '담당한 범위를 적습니다. 예: 로고, 패키지, 웹사이트',
                    ],
                  ],
                  [
                    ['自主制作', 'Self-initiated', '자체 제작'],
                    [
                      '仕事ではない制作も、考え方を伝える材料になります。',
                      'Work without a client also shows how you think.',
                      '의뢰가 아닌 작업도 생각을 전하는 재료가 됩니다.',
                    ],
                  ],
                ] as [Text, Text][]
              ).map(([a, b]) => ({ id: newId('item'), title: k.t(a), summary: k.t(b) })),
            },
          },
          k.features(
            ['引き受けていること', 'What we take on', '맡고 있는 일'],
            [
              [
                ['ブランドの設計', 'Identity', '브랜드 설계'],
                [
                  '納品するものを挙げます。例：ロゴ、色、書体の決まり',
                  'Say what people receive. Example: logo, colors, type rules',
                  '납품하는 것을 적습니다. 예: 로고, 색, 서체 규칙',
                ],
              ],
              [
                ['ウェブサイト', 'Websites', '웹사이트'],
                [
                  '期間の目安を書くと、相談しやすくなります。',
                  'A rough timeline makes it easier to get in touch.',
                  '대략적인 기간을 적으면 상담하기 쉬워집니다.',
                ],
              ],
              [
                ['3Dと映像', '3D and film', '3D와 영상'],
                [
                  '得意な表現を、1つに絞って書きます。',
                  'Pick the one thing you do best.',
                  '잘하는 표현을 하나로 좁혀 적습니다.',
                ],
              ],
            ],
            { columns: 3 },
          ),
          k.cta(
            [
              '形になる前から、相談できます',
              'It does not have to be a brief yet',
              '아직 정리되지 않아도 괜찮습니다',
            ],
            [
              '困っていることを、そのまま書いて送ってください。',
              'Write down what is bothering you, and send it.',
              '고민하고 있는 것을 그대로 적어 보내 주세요.',
            ],
            k.toContact(),
          ),
        ],
      },
    };
  },

  corporate(k, alt) {
    const services = newId('section');
    const about: Page = {
      id: newId('page'),
      slug: 'about',
      title: k.t(['会社概要', 'About', '회사 개요']),
      kind: 'about',
      sections: [
        k.text(
          ['会社概要', 'About us', '회사 개요'],
          [
            '会社の成り立ちと、いま力を入れていることを書きます。長くても300字ほどにまとめると読まれます。',
            'Write how the company began and what you are working on now. Three short paragraphs are enough.',
            '회사의 시작과 지금 힘쓰고 있는 일을 적습니다. 짧은 세 단락이면 충분합니다.',
          ],
          { variant: 'split', padTop: 72 },
        ),
        k.specs(
          ['基本情報', 'Facts', '기본 정보'],
          [
            [
              ['会社名', 'Name', '회사명'],
              ['{name}', '{name}', '{name}'],
            ],
            [
              ['設立', 'Founded', '설립'],
              ['例：2004年4月', 'Example: April 2004', '예: 2004년 4월'],
            ],
            [
              ['代表者', 'Director', '대표자'],
              ['代表者の名前を書きます', 'Name of the director', '대표자 이름을 적습니다'],
            ],
            [
              ['所在地', 'Address', '소재지'],
              ['本社の住所を書きます', 'Address of the head office', '본사 주소를 적습니다'],
            ],
          ],
          { variant: 'split' },
        ),
      ],
    };
    return {
      theme: look({
        primary: '#164257',
        background: '#ffffff',
        surface: '#eef2f4',
        text: '#13222b',
        mutedText: '#4c5d67',
      }),
      home: {
        scene: scene(
          sets.architecture(k.t),
          alt([
            'アーチと階段、柱でできた建物の模型',
            'A model of a building with arches, stairs and a column',
            '아치와 계단, 기둥으로 된 건물 모형',
          ]),
        ),
        sections: [
          k.hero(
            [
              '建てたあとまで、見ている会社です。',
              'We stay after the building is done.',
              '지은 뒤까지 살피는 회사입니다.',
            ],
            [
              '設計、改修、点検を、同じ担当者が続けて受け持ちます。',
              'Design, renovation and inspection, handled by the same people.',
              '설계, 보수, 점검을 같은 담당자가 이어서 맡습니다.',
            ],
            [k.toSection(['事業を見る', 'What we do', '사업 보기'], services), k.toContact()],
          ),
          k.features(
            ['事業', 'What we do', '사업'],
            [
              [
                ['設計', 'Design', '설계'],
                [
                  '対象になる建物の種類と規模を書きます。',
                  'Name the types and sizes of buildings you work on.',
                  '대상이 되는 건물의 종류와 규모를 적습니다.',
                ],
              ],
              [
                ['改修', 'Renovation', '보수'],
                [
                  '使いながら工事できるかどうかなど、よく聞かれることに答えます。',
                  'Answer what people ask first, such as whether they can stay in the building.',
                  '사용하면서 공사할 수 있는지 등 자주 받는 질문에 답합니다.',
                ],
              ],
              [
                ['点検', 'Inspection', '점검'],
                [
                  '頻度と、報告書の内容を書きます。',
                  'Say how often you come, and what the report contains.',
                  '주기와 보고서의 내용을 적습니다.',
                ],
              ],
            ],
            { variant: 'list' },
            services,
          ),
          k.text(
            ['引き受けるときに決めていること', 'How we take on work', '맡을 때 정해 둔 것'],
            [
              '仕事の進め方で大切にしていることを書きます。\n\n「しないこと」を1つ書くと、考え方がはっきりします。',
              'Write what matters to you in the way you work.\n\nNaming one thing you do not do makes it clear.',
              '일을 진행할 때 중요하게 여기는 것을 적습니다.\n\n하지 않는 일을 하나 적으면 생각이 분명해집니다.',
            ],
            { variant: 'split', background: { kind: 'color', color: '#eef2f4' } },
          ),
          k.cta(
            [
              '図面がなくても、ご相談いただけます',
              'You do not need drawings to ask',
              '도면이 없어도 상담하실 수 있습니다',
            ],
            [
              '建物の場所と、気になっていることをお知らせください。',
              'Tell us where the building is and what worries you.',
              '건물의 위치와 궁금한 점을 알려 주세요.',
            ],
            k.toContact(),
          ),
        ],
      },
      pages: [about],
    };
  },

  showroom(k, alt) {
    const ids = [newId('section'), newId('section'), newId('section')];
    const pieces: Text[] = [
      ['赤い球', 'Red sphere', '붉은 구'],
      ['輪', 'Ring', '고리'],
      ['結び目', 'Knot', '매듭'],
    ];
    const about: Text[] = [
      [
        '作品の大きさ、素材、つくった年を書きます。\n\n見どころを1つに絞ると、覚えてもらえます。',
        'Give the size, the material and the year.\n\nPoint out one thing to look at. People will remember it.',
        '작품의 크기, 소재, 제작 연도를 적습니다.\n\n볼거리를 하나로 좁히면 기억에 남습니다.',
      ],
      [
        '3Dモデルを持っている場合は、台の上の形と差し替えられます。',
        'If you have a 3D model, you can put it on the plinth instead.',
        '3D 모델이 있다면 받침대 위의 형태와 바꿀 수 있습니다.',
      ],
      [
        '写真しかない作品は、額に入れて壁に掛けられます。',
        'A piece you only have photos of can hang on the wall in a frame.',
        '사진만 있는 작품은 액자에 넣어 벽에 걸 수 있습니다.',
      ],
    ];
    return {
      theme: look({
        primary: '#1c1a17',
        background: '#f1efeb',
        surface: '#e4e1db',
        text: '#1c1a17',
        mutedText: '#605b53',
      }),
      home: {
        scene: scene(
          sets.room(
            k.t,
            pieces.map((p, i) => ({ label: k.t(p), sectionId: ids[i]! })),
            pieces.map(k.t),
          ),
          alt([
            '3つの台に、赤い球、金属の輪、黒い結び目が置かれた展示室',
            'A room with a red sphere, a metal ring and a black knot on three plinths',
            '세 개의 받침대에 붉은 구, 금속 고리, 검은 매듭이 놓인 전시실',
          ]),
        ),
        sections: [
          k.hero(
            [
              'いつでも開いている、展示室。',
              'A showroom that is always open.',
              '언제나 열려\u00a0있는 전시실.',
            ],
            [
              '作品の名前を選ぶと、説明に移ります。',
              'Choose a piece to read about it.',
              '작품 이름을 고르면 설명으로 이동합니다.',
            ],
            [k.toContact(['来場を予約する', 'Book a visit', '방문 예약'])],
            {
              textAlign: 'center',
              valign: 'start',
              padTop: 108,
              mobile: { textAlign: 'start', padTop: 100, padBottom: 36 },
            },
          ),
          ...pieces.map((p, i) => k.text(p, about[i]!, { variant: 'split' }, ids[i])),
          k.cta(
            ['実物をご覧いただけます', 'See them in person', '실물을 보실 수 있습니다'],
            [
              '日時を決めて、担当者がご案内します。',
              'Pick a time, and someone will show you around.',
              '날짜를 정하면 담당자가 안내합니다.',
            ],
            k.toContact(['来場を予約する', 'Book a visit', '방문 예약']),
          ),
        ],
      },
    };
  },

  event(k, alt) {
    const program = newId('section');
    const joining: Text = ['参加を申し込む', 'Register', '참가 신청'];
    return {
      theme: look({
        primary: '#0f0f0f',
        secondary: '#ff4d2e',
        background: '#fffdf4',
        surface: '#ffd21f',
        text: '#0f0f0f',
        mutedText: '#4f4a38',
      }),
      home: {
        scene: scene(
          sets.festival(),
          alt([
            '黄色い背景に、黒い星と白い輪、赤い十字が浮かぶ',
            'A black star, a white ring and a red cross floating on yellow',
            '노란 배경에 검은 별과 흰 고리, 빨간 십자가 떠 있다',
          ]),
        ),
        sections: [
          k.hero(
            ['つくる人の見本市', 'A fair for people who make things', '만드는 사람들의 박람회'],
            [
              '例：2027年4月10日（土）・11日（日）　会場の名前',
              'Example: 10 and 11 April 2027, name of the venue',
              '예: 2027년 4월 10일(토)·11일(일) 행사장 이름',
            ],
            [
              k.toContact(joining),
              k.toSection(['内容を見る', 'See the program', '내용 보기'], program),
            ],
          ),
          k.features(
            ['内容', 'Program', '내용'],
            [
              [
                ['展示', 'Exhibition', '전시'],
                [
                  '出展者の数や分野を書きます。',
                  'Say how many exhibitors there are, and from which fields.',
                  '출품자의 수와 분야를 적습니다.',
                ],
              ],
              [
                ['ワークショップ', 'Workshops', '워크숍'],
                [
                  '対象の年齢、時間、持ち物を書きます。',
                  'Give the age range, the length and what to bring.',
                  '대상 연령, 시간, 준비물을 적습니다.',
                ],
              ],
              [
                ['トーク', 'Talks', '토크'],
                [
                  '話す人の名前と、題名を書きます。',
                  'List the speakers and their topics.',
                  '연사의 이름과 제목을 적습니다.',
                ],
              ],
            ],
            { variant: 'rows' },
            program,
          ),
          k.specs(
            ['開催の情報', 'Details', '행사 정보'],
            [
              [
                ['会場', 'Venue', '장소'],
                [
                  '会場の名前と、最寄り駅からの行き方を書きます',
                  'Name of the venue and how to get there',
                  '행사장 이름과 오는 길을 적습니다',
                ],
              ],
              [
                ['時間', 'Hours', '시간'],
                [
                  '例：10:00〜17:00（最終入場16:30）',
                  'Example: 10:00 to 17:00, last entry 16:30',
                  '예: 10:00~17:00 (마지막 입장 16:30)',
                ],
              ],
              [
                ['入場料', 'Admission', '입장료'],
                [
                  '例：一般1,000円、学生は無料',
                  'Example: $8, students free',
                  '예: 일반 10,000원, 학생 무료',
                ],
              ],
            ],
            { variant: 'split', background: { kind: 'color', color: '#ffd21f' } },
          ),
          k.faq([
            [
              ['当日の参加はできますか', 'Can I just show up?', '당일 참가도 되나요?'],
              [
                '予約が要るかどうかと、当日の受付の場所を書きます。',
                'Say whether people need to register, and where the desk is.',
                '예약이 필요한지와 당일 접수처를 적습니다.',
              ],
            ],
            [
              ['雨の場合はどうなりますか', 'What if it rains?', '비가 오면 어떻게 되나요?'],
              [
                '中止を決める時刻と、知らせる方法を書きます。',
                'Say when you decide, and how you will let people know.',
                '취소를 결정하는 시각과 알리는 방법을 적습니다.',
              ],
            ],
          ]),
          k.cta(
            ['席に限りがあります', 'Seats are limited', '자리가 한정되어 있습니다'],
            [
              '申し込みの締め切り日を書きます。',
              'Add the last day to register.',
              '신청 마감일을 적습니다.',
            ],
            k.toContact(joining),
          ),
        ],
      },
    };
  },
};

export function buildTemplate(
  key: TemplateKey,
  input: { name: string; lang?: SiteLang; timezone?: string; currency?: string },
): SiteDocument {
  const lang = input.lang ?? 'ja';
  const k = kit(input.name, lang);
  const built = BUILD[key](k, k.t);
  const home: Page = {
    id: newId('page'),
    slug: '',
    title: k.t(HOME),
    kind: 'home',
    ...built.home,
  };
  const pages = [home, ...(built.pages ?? []), k.contactPage];
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: {
      name: input.name,
      locale: TAG_OF_LANG[lang],
      timezone: input.timezone ?? 'Asia/Tokyo',
      currency: input.currency ?? 'JPY',
    },
    theme: { ...structuredClone(built.theme), typography: { ...TYPE[key] } },
    navigation: {
      items: pages.map((p) => ({ id: newId('nav'), label: p.title, pageId: p.id })),
    },
    pages,
  };
}
