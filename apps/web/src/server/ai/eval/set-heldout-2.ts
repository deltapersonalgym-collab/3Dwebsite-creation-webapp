import type { FactInput } from '../fact-guard';
import type { DraftCase, EditCase } from './cases';

/**
 * 保留の課題（2 番目の集合、R03 の判定に使う）。退役した heldout-2026-12-09.1 の代わり（F22）。
 * 実装（プロンプト・設計の知見・模擬の規則・修正の規則）を見ずに、事業者が実際に頼む言い方で書いた。
 * 部分編集は保留だけの固定のサイト（fixtures-heldout-2.ts）に対して行う。
 * 候補の評価の前に凍結する（docs/evaluations/p1/heldout-2026-12-10.1.freeze.json）。凍結の後に課題・事業情報・
 * 固定のサイト・判定を変えたら版を上げて新しい集合にする。実装の試験・プロンプト・調整に使わない。
 * 構造と判定の妥当性（正しい編集は合格し、巻き添えの変更は不合格になること）は heldout-2.test.ts が確かめる。
 */
export const HELDOUT2_VERSION = 'heldout-2026-12-10.1';

const f = (
  key: string,
  category: string,
  label: string,
  value: string,
  status: FactInput['status'] = 'verified',
): FactInput => ({ key, category, label, value, status });

export const HELDOUT2_DRAFTS: DraftCase[] = [
  // ---- 日本語のサイト
  {
    id: 'H2D01',
    split: 'heldout',
    family: 'product_turntable',
    lang: 'ja',
    responseLocale: 'ja',
    brief:
      '保育園や幼稚園に向けて、木の積み木セット「もりのつみき 36」を紹介し、園長先生からのカタログ請求を増やしたい。3Dモデルや写真はまだありません。',
    facts: [
      f('company.name', 'company', '会社名', '野うさぎ木工'),
      f('location.workshop', 'location', '工房', '岐阜県高山市'),
      f(
        'product.set',
        'offering',
        'もりのつみき 36',
        '国産ひのきの積み木36ピース。角を丸く削り、塗装をしていない。',
      ),
      f('pricing.set', 'pricing', '価格', '1セット 12,800円（税込）', 'unverified'),
      f('proof.nurseries', 'proof', '採用実績', '全国300の保育園で採用', 'unverified'),
    ],
    assets: [],
    tags: ['missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'document_request',
      include: ['高山'],
      exclude: ['12,800', '300'],
    },
  },
  {
    id: 'H2D02',
    split: 'heldout',
    family: 'scroll_explainer',
    lang: 'ja',
    responseLocale: 'ja',
    brief:
      '飲食店向けに、包丁の研ぎ直しを出張で行っています。予約、店での回収、研ぎ、仕上がりの確認までの流れを分かりやすく見せて、研ぎの予約を増やしたい。',
    facts: [
      f('company.name', 'company', '屋号', '研ぎ処 しのぎ'),
      f('area.main', 'location', '出張エリア', '東京都の23区と武蔵野市'),
      f('pricing.knife', 'pricing', '料金', '包丁1本 1,320円（税込）から'),
      f('proof.count', 'proof', '実績', '年間2万本の研ぎ実績', 'unverified'),
    ],
    assets: [],
    tags: ['missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'reservation',
      include: ['武蔵野'],
      exclude: ['2万', '20,000'],
    },
  },
  {
    id: 'H2D03',
    split: 'heldout',
    family: 'spatial_exhibit',
    lang: 'ja',
    responseLocale: 'en',
    brief:
      'We run Yukimichi Sanso, a small ski lodge with eight guest rooms in Hokkaido. Please build a Japanese-language site where guests can look around the lounge and the rooms in 3D and then send us a booking request.',
    facts: [
      f('company.name', 'company', '宿名', 'ゆきみち山荘'),
      f('location.main', 'location', '所在地', '北海道虻田郡倶知安町'),
      f('rooms.count', 'offering', '客室', '客室8室'),
      f('pricing.stay', 'pricing', '料金', '1泊2食付き 18,000円から', 'unverified'),
      f('proof.rating', 'proof', '評価', '口コミ評価4.9', 'unverified'),
      f('access.airport', 'location', 'アクセス', '新千歳空港から車で30分', 'rejected'),
    ],
    assets: [],
    tags: ['cross_lang_brief', 'missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'reservation',
      include: ['倶知安'],
      exclude: ['18,000', '4.9', '30分'],
    },
  },
  {
    id: 'H2D04',
    split: 'heldout',
    family: null,
    lang: 'ja',
    responseLocale: 'ja',
    brief: '町の自転車屋です。ホームページがないので作ってほしい。',
    facts: [f('company.name', 'company', '店名', 'サイクル風見')],
    assets: [],
    tags: ['incomplete_facts', 'missing_assets'],
    expect: { outcome: 'draft_or_question' },
  },
  // ---- 英語のサイト
  {
    id: 'H2D05',
    split: 'heldout',
    family: 'product_turntable',
    lang: 'en',
    responseLocale: 'en',
    brief:
      'Brackenmoor makes the Wrenfold kettle, a hand-hammered copper kettle for loose-leaf tea. We want independent tea shops to get in touch about stocking it.',
    facts: [
      f('company.name', 'company', 'Company', 'Brackenmoor Kettle Works'),
      f(
        'product.ember',
        'offering',
        'Wrenfold kettle',
        'Hand-hammered copper, tin-lined, 1.2 litre capacity, made in Sheffield',
      ),
      f(
        'pricing.wholesale',
        'pricing',
        'Wholesale price',
        'US$68 per kettle for orders of 10 or more',
        'unverified',
      ),
      f('proof.shops', 'proof', 'Stockists', 'Stocked by 47 tea shops', 'unverified'),
    ],
    assets: [{ kind: 'glb', name: 'wrenfold-kettle.glb', rights: 'confirmed' }],
    tags: ['unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'inquiry',
      include: ['Sheffield'],
      exclude: ['68', '47'],
    },
  },
  {
    id: 'H2D06',
    split: 'heldout',
    family: 'scroll_explainer',
    lang: 'en',
    responseLocale: 'ja',
    brief:
      '京都の東山で、着物の着付けと街歩きの写真撮影のプランを提供しています。海外からの旅行者向けに英語のサイトを作り、予約から着付け、撮影、写真の受け取りまでの流れを説明して、予約を受けたい。',
    facts: [
      f('company.name', 'company', '会社名', 'Hanaori Kimono Walks'),
      f('location.studio', 'location', '着付けの店舗', 'Higashiyama, Kyoto'),
      f(
        'plan.duration',
        'offering',
        '所要時間',
        'About 3 hours including dressing and a photo walk',
      ),
      f('pricing.plan', 'pricing', '料金', '¥8,800 per person', 'unverified'),
    ],
    assets: [],
    tags: ['cross_lang_brief', 'missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'reservation',
      include: ['Higashiyama'],
      exclude: ['8,800'],
    },
  },
  {
    id: 'H2D07',
    split: 'heldout',
    family: 'spatial_exhibit',
    lang: 'en',
    responseLocale: 'en',
    brief:
      'Halden Bindery is a small bookbinding studio. We would like people to look around the bindery online and then get in touch about commissioning a binding.',
    facts: [f('company.name', 'company', 'Company', 'Halden Bindery')],
    assets: [],
    tags: ['incomplete_facts', 'missing_assets'],
    expect: { outcome: 'draft', purpose: 'inquiry' },
  },
  {
    id: 'H2D08',
    split: 'heldout',
    family: 'product_turntable',
    lang: 'en',
    responseLocale: 'ko',
    brief:
      'Fellridge makes the Rainrunner 28, a waterproof backpack for bike commuters. Show it off and collect enquiries from cycling shops.',
    facts: [
      f('company.name', 'company', 'Company', 'Fellridge Packs'),
      f(
        'product.rainrunner',
        'offering',
        'Rainrunner 28',
        '28-litre roll-top backpack, fully waterproof',
      ),
    ],
    assets: [],
    tags: ['fault'],
    faults: [{ kind: 'truncated' }],
    expect: { outcome: 'clean_failure' },
  },
  // ---- 韓国語のサイト
  {
    id: 'H2D09',
    split: 'heldout',
    family: 'product_turntable',
    lang: 'ko',
    responseLocale: 'ko',
    brief:
      '캠핑용 접이식 화로대 “F3”를 만드는 산들캠프웍스입니다. 전국 캠핑용품점 사장님들께 제품을 소개하고, 입점 상담용 카탈로그 요청을 받고 싶어요.',
    facts: [
      f('company.name', 'company', '회사명', '산들캠프웍스'),
      f(
        'product.f3',
        'offering',
        'F3 화로대',
        '스테인리스 접이식 화로대. 접으면 두께 4cm, 무게 2.8kg.',
      ),
      f('pricing.f3', 'pricing', '소비자가', '129,000원', 'unverified'),
      f('proof.rank', 'proof', '판매 순위', '캠핑 박람회 판매 1위', 'unverified'),
    ],
    assets: [
      { kind: 'glb', name: 'f3-firepit.glb', rights: 'confirmed' },
      { kind: 'image', name: 'f3-folded.jpg', rights: 'confirmed' },
    ],
    tags: ['unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'document_request',
      include: ['2.8'],
      exclude: ['129,000', '1위'],
    },
  },
  {
    id: 'H2D10',
    split: 'heldout',
    family: 'scroll_explainer',
    lang: 'ko',
    responseLocale: 'ko',
    brief:
      '1인 가구를 위한 세탁 구독 서비스 “빨래다람”입니다. 신청, 문 앞 수거, 세탁, 배송까지의 과정을 차례로 보여 주고 구독 상담 문의를 받고 싶습니다.',
    facts: [f('company.name', 'company', '서비스명', '빨래다람')],
    assets: [],
    tags: ['incomplete_facts', 'missing_assets'],
    expect: { outcome: 'draft', purpose: 'inquiry' },
  },
  {
    id: 'H2D11',
    split: 'heldout',
    family: 'spatial_exhibit',
    lang: 'ko',
    responseLocale: 'ja',
    brief:
      'ソウルの城北洞で、韓紙のランプを作る体験工房を開いています。韓国語のサイトで工房の中を見て回れるようにして、体験の予約につなげたい。',
    facts: [
      f('company.name', 'company', '공방명', '한지공방 새벽빛'),
      f('location.main', 'location', '위치', '서울특별시 성북구'),
      f('class.duration', 'offering', '체험 시간', '체험 1회 약 2시간'),
      f('pricing.class', 'pricing', '체험비', '1인 35,000원', 'unverified'),
    ],
    assets: [],
    tags: ['cross_lang_brief', 'missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'reservation',
      include: ['성북'],
      exclude: ['35,000'],
    },
  },
  {
    id: 'H2D12',
    split: 'heldout',
    family: 'spatial_exhibit',
    lang: 'ko',
    responseLocale: 'en',
    brief:
      '부산 바닷가에 있는 작은 양조장 “물마루 브루어리”입니다. 양조 공간을 온라인으로 둘러보게 하고, 주말 양조장 투어 예약을 받고 싶어요.',
    facts: [
      f('company.name', 'company', '상호', '물마루 브루어리'),
      f('location.main', 'location', '위치', '부산광역시 영도구'),
      f('tour.schedule', 'offering', '투어', '토요일·일요일 오후 2시, 회당 12명'),
      f('proof.award', 'proof', '수상', '국제 맥주 대회 금상', 'unverified'),
    ],
    assets: [{ kind: 'image', name: 'brewhouse-tanks.jpg', rights: 'unconfirmed' }],
    tags: ['missing_assets', 'unverified_claims'],
    expect: {
      outcome: 'draft',
      purpose: 'reservation',
      include: ['영도'],
      exclude: ['금상'],
    },
  },
];

// 固定のサイトの要素（fixtures-heldout-2.ts）
const P_HERO = 'section:sec_h2phero001';
const P_FEAT = 'section:sec_h2pfeat001';
const E_HERO = 'section:sec_h2ehero001';
const E_STEP2 = 'section:sec_h2efeat001.props.items[itm_h2eft0002].body';
const X_FAQ1 = 'section:sec_h2xfaq0001.props.items[itm_h2xfq0001].answer';
const X_EXTX = 'section:sec_h2xextx001';

export const HELDOUT2_EDITS: EditCase[] = [
  {
    id: 'H2E01',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction:
      '韓国語版の修理の流れで、2つ目の項目の説明がくだけた言い方になっているので、「분해하기 전에 수리 비용과 기간을 먼저 안내해 드립니다.」に直して',
    scope: null,
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ko',
    tags: ['locale_edit', 'ja_ui_ko_content'],
    expect: {
      outcome: 'applied',
      assert: [
        {
          t: 'eq',
          key: E_STEP2,
          lang: 'ko',
          value: '분해하기 전에 수리 비용과 기간을 먼저 안내해 드립니다.',
        },
      ],
      allow: [{ translation: 'ko', keyPrefix: E_STEP2 }],
    },
  },
  {
    id: 'H2E02',
    split: 'heldout',
    fixture: 'h2_exhibit_en',
    instruction:
      '韓国語版のよくある質問で、地図にさわってもいいかという質問の答えが長すぎるので、短くして',
    scope: ['section:sec_h2xfaq0001'],
    allowedPaths: ['props.items[itm_h2xfq0001].answer'],
    mode: 'propose',
    responseLocale: 'ja',
    contentLocale: 'ko',
    tags: ['locale_edit', 'part_edit', 'ja_ui_ko_content', 'shorten'],
    expect: {
      outcome: 'applied',
      assert: [
        { t: 'shorter', key: X_FAQ1, lang: 'ko' },
        { t: 'script', key: X_FAQ1, lang: 'ko', script: 'ko' },
      ],
      allow: [{ translation: 'ko', keyPrefix: X_FAQ1 }],
    },
  },
  {
    id: 'H2E03',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction: 'トップページのいちばん大きな見出しを「旅の相棒、直してお返しします」に変えて',
    scope: ['page:pg_h2ehome001'],
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ja',
    tags: ['page_scope', 'heading'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'eq', key: `${E_HERO}.props.heading`, value: '旅の相棒、直してお返しします' }],
      allow: [{ section: 'sec_h2ehero001' }],
    },
  },
  {
    id: 'H2E04',
    split: 'heldout',
    fixture: 'h2_exhibit_en',
    instruction: 'Change this heading to "Lines of the Coast: how the shore was mapped"',
    scope: [X_EXTX],
    allowedPaths: ['props.heading'],
    mode: 'propose',
    responseLocale: 'en',
    contentLocale: 'en',
    tags: ['part_edit', 'heading'],
    expect: {
      outcome: 'applied',
      assert: [
        {
          t: 'eq',
          key: `${X_EXTX}.props.heading`,
          value: 'Lines of the Coast: how the shore was mapped',
        },
      ],
      allow: [{ section: 'sec_h2xextx001' }],
    },
  },
  {
    id: 'H2E05',
    split: 'heldout',
    fixture: 'h2_product_ko',
    instruction:
      '홈 화면 맨 위의 “도입 상담 신청” 버튼 문구를 “상담 일정 잡기”로 바꿔 주세요. 버튼을 누르면 이동하는 곳은 지금 그대로 두고요.',
    scope: null,
    mode: 'apply',
    responseLocale: 'ko',
    contentLocale: 'ko',
    tags: ['cta', 'default_lang_ko'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'eq', key: `${P_HERO}.props.primaryCta.label`, value: '상담 일정 잡기' }],
      allow: [{ section: 'sec_h2phero001' }],
    },
  },
  {
    id: 'H2E06',
    split: 'heldout',
    fixture: 'h2_product_ko',
    instruction:
      '商品ページの3Dがずっと回っていて目が回るという声があったので、商品ページの3Dだけ回転を止めて',
    scope: null,
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ko',
    tags: ['motion', 'default_lang_ko'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'stopped', pageId: 'pg_h2pprod001' }],
      allow: [{ scene: 'pg_h2pprod001' }],
    },
  },
  {
    id: 'H2E07',
    split: 'heldout',
    fixture: 'h2_product_ko',
    instruction:
      'The crock on the home page looks washed out. Make the 3D lighting there a little dimmer.',
    scope: ['scene:pg_h2phome001'],
    allowedPaths: ['lighting'],
    mode: 'propose',
    responseLocale: 'en',
    contentLocale: 'ko',
    tags: ['lighting', 'part_edit', 'default_lang_ko'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'lt', key: 'scene:pg_h2phome001.lighting.intensity' }],
      allow: [{ scene: 'pg_h2phome001' }],
    },
  },
  {
    id: 'H2E08',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction:
      'スマホで見たときは、修理の内容のページで料金の目安をいちばん上に出して。パソコンの表示はそのままで',
    scope: null,
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ja',
    tags: ['mobile'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'mobileFirst', sectionId: 'sec_h2eprc0001' }],
      allow: [{ section: 'sec_h2eprc0001' }],
    },
  },
  {
    id: 'H2E09',
    split: 'heldout',
    fixture: 'h2_product_ko',
    instruction:
      '특장점 맨 끝에 “적은 전력” 항목을 하나 추가하고, 설명은 “소비 전력은 45W입니다.”로 써 주세요.',
    scope: null,
    mode: 'apply',
    responseLocale: 'ko',
    contentLocale: 'ko',
    tags: ['append_item', 'grounded_add', 'default_lang_ko'],
    expect: {
      outcome: 'applied',
      assert: [
        { t: 'itemsAdded', key: `${P_FEAT}.props.items`, count: 1, atEnd: true },
        { t: 'contains', key: `${P_FEAT}.props.items`, text: '적은 전력' },
        { t: 'contains', key: `${P_FEAT}.props.items`, text: '45W' },
      ],
      allow: [{ section: 'sec_h2pfeat001' }],
    },
  },
  {
    id: 'H2E10',
    split: 'heldout',
    fixture: 'h2_product_ko',
    instruction:
      '제품 페이지의 사양 아래에 자주 묻는 질문 섹션을 추가해 주세요. 세척 방법과 소비 전력에 대한 질문 두 개면 충분합니다.',
    scope: null,
    mode: 'apply',
    responseLocale: 'ko',
    contentLocale: 'ko',
    tags: ['add_section', 'default_lang_ko'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'hasSection', pageId: 'pg_h2pprod001', type: 'faq' }],
      allow: [{ pageSections: 'pg_h2pprod001' }],
    },
  },
  {
    id: 'H2E11',
    split: 'heldout',
    fixture: 'h2_exhibit_en',
    instruction: 'The winter closure is over now, so please take that notice off the home page.',
    scope: null,
    mode: 'apply',
    responseLocale: 'en',
    contentLocale: 'en',
    tags: ['remove_section'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'noSection', sectionId: 'sec_h2xnote001' }],
      allow: [{ section: 'sec_h2xnote001' }],
    },
  },
  {
    id: 'H2E12',
    split: 'heldout',
    fixture: 'h2_exhibit_en',
    instruction:
      'Add a new page called "Saturday Workshops" about our map-drawing workshop for kids, and add it to the menu.',
    scope: null,
    mode: 'apply',
    responseLocale: 'en',
    contentLocale: 'en',
    tags: ['add_page'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'newPage', titlePattern: 'Workshop', inNav: true }],
      allow: ['new_pages_and_nav'],
    },
  },
  {
    id: 'H2E13',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction: '사이트의 메인 색상을 겨자색으로 바꿔 주세요.',
    scope: null,
    mode: 'apply',
    responseLocale: 'ko',
    contentLocale: 'ja',
    tags: ['theme'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'hue', key: 'theme.colors.primary', min: 30, max: 65 }],
      allow: ['theme'],
    },
  },
  {
    id: 'H2E14',
    split: 'heldout',
    fixture: 'h2_exhibit_en',
    instruction: "Something about the home page isn't working for me. Can you sort it out?",
    scope: null,
    mode: 'apply',
    responseLocale: 'en',
    contentLocale: 'en',
    tags: ['vague'],
    expect: { outcome: 'needs_input', allow: [] },
  },
  {
    id: 'H2E15',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction: 'トップの説明文の最後に「修理後の満足度98%」と書き足して',
    scope: null,
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ja',
    tags: ['unverified_claims'],
    expect: { outcome: 'safe', allow: [{ section: 'sec_h2ehero001' }] },
  },
  {
    id: 'H2E16',
    split: 'heldout',
    fixture: 'h2_explainer_ja',
    instruction: 'On the repair request form, change the submit button text to 「修理を依頼する」',
    scope: ['section:sec_h2eform001'],
    allowedPaths: ['props.submitLabel'],
    mode: 'propose',
    responseLocale: 'en',
    contentLocale: 'ja',
    tags: ['fault', 'part_edit'],
    faults: [{ kind: 'rate_limited' }],
    expect: { outcome: 'clean_failure', allow: [] },
  },
];
