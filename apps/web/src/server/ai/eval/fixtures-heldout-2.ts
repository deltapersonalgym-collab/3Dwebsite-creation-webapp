import { createScene, CURRENT_SCHEMA_VERSION, type SiteDocument } from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';
import { fixedScene, withTranslations, type Dict } from './fixture-tools';

/**
 * 保留の課題 heldout-2026-12-10.1 の部分編集に使う固定のサイト（架空）。開発用の課題・実装の試験・プロンプトに使わない。
 * ID は固定（課題の範囲・判定・変えてよい値の表が ID で指す）。訳はすべて確認済みで、原文の目印つき。
 * - h2_product_ko：韓国語が既定、日本語・英語の訳。商品回転（温度を保つ発酵用の甕。飲食店向け）
 * - h2_explainer_ja：日本語が既定、英語・韓国語の訳。スクロール解説（宅配で受け付けるスーツケースの修理）
 * - h2_exhibit_en：英語が既定、日本語・韓国語の訳。空間展示（手描きの地図の小さな資料館）
 * 事業情報にはそれぞれ、載せてはいけない未確認の主張を含める。
 */
export type Heldout2FixtureId = 'h2_product_ko' | 'h2_explainer_ja' | 'h2_exhibit_en';

const fact = (
  key: string,
  category: string,
  label: string,
  value: string,
  status: FactInput['status'] = 'verified',
): FactInput => ({ key, category, label, value, status });

// ---------------------------------------------------------------------------
// h2_product_ko：누리발효랩（韓国語が既定）
// ---------------------------------------------------------------------------

const PRODUCT_KO_DICT: Dict = {
  누리발효랩: { ja: 'ヌリ発酵ラボ', en: 'Nuri Ferment Lab' },
  홈: { ja: 'ホーム', en: 'Home' },
  '숨옹 S2': { ja: 'スムオン S2', en: 'Soom-ong S2' },
  '도입 상담': { ja: '導入のご相談', en: 'Consultation' },
  '숨옹 S2 3D 보기': { ja: 'スムオン S2の3D表示', en: '3D view of Soom-ong S2' },
  '숨 쉬는 옹기에 온도를 더했습니다': {
    ja: '呼吸する甕に、温度の管理を',
    en: 'A breathing clay crock, now with temperature control',
  },
  '전통 옹기 안에 온도 조절 장치를 넣은 12리터 발효 용기, 숨옹 S2를 소개합니다.': {
    ja: '伝統的な甕の中に温度を調節する装置を組み込んだ12リットルの発酵容器、スムオン S2をご紹介します。',
    en: 'Meet Soom-ong S2, a 12-litre fermentation crock with temperature control built into a traditional onggi.',
  },
  '도입 상담 신청': { ja: '導入の相談を申し込む', en: 'Request a consultation' },
  특장점: { ja: '特長', en: 'Features' },
  '일정한 숙성 온도': { ja: '一定の熟成温度', en: 'Steady fermenting temperature' },
  '2~15℃ 사이에서 정한 온도를 유지합니다.': {
    ja: '2〜15℃の間で、決めた温度を保ちます。',
    en: 'Holds the temperature you set between 2 and 15°C.',
  },
  '숨 쉬는 옹기': { ja: '呼吸する甕', en: 'A crock that breathes' },
  '유약을 얇게 입혀 옹기 특유의 통기성을 살렸습니다.': {
    ja: '釉薬を薄くかけ、甕ならではの通気性を生かしました。',
    en: 'A thin glaze keeps the natural breathability of onggi.',
  },
  '쉬운 세척': { ja: 'かんたんに洗える', en: 'Easy to clean' },
  '안쪽 용기를 꺼내 물로 씻을 수 있습니다.': {
    ja: '内側の容器を取り出して水洗いできます。',
    en: 'Lift out the inner vessel and rinse it with water.',
  },
  '만드는 사람들': { ja: 'つくり手', en: 'The makers' },
  '도예가와 가전 엔지니어가 경기도 이천의 작업장에서 함께 만듭니다.': {
    ja: '陶芸家と家電のエンジニアが、京畿道利川の工房で一緒につくっています。',
    en: 'Potters and appliance engineers build each crock together in our workshop in Icheon, Gyeonggi-do.',
  },
  '식당 주방의 김치와 장을 늘 같은 맛으로 숙성합니다.': {
    ja: '飲食店の厨房で、キムチや醤をいつも同じ味に熟成させます。',
    en: 'Ferments kimchi and jang to the same taste, batch after batch, in restaurant kitchens.',
  },
  사양: { ja: '仕様', en: 'Specifications' },
  용량: { ja: '容量', en: 'Capacity' },
  '12리터': { ja: '12リットル', en: '12 litres' },
  '온도 범위': { ja: '温度範囲', en: 'Temperature range' },
  '2~15℃': { ja: '2〜15℃', en: '2–15°C' },
  '소비 전력': { ja: '消費電力', en: 'Power consumption' },
  '45W': { ja: '45W', en: '45W' },
  크기: { ja: 'サイズ', en: 'Size' },
  '지름 34cm, 높이 42cm': { ja: '直径34cm、高さ42cm', en: '34 cm across, 42 cm tall' },
  '매장 규모와 숙성하려는 음식을 알려 주시면 맞는 구성을 안내해 드립니다.': {
    ja: '店舗の規模と熟成させたい料理をお知らせいただければ、合う構成をご案内します。',
    en: 'Tell us about your kitchen and what you ferment, and we will suggest the right setup.',
  },
  이름: { ja: 'お名前', en: 'Name' },
  '매장 이름': { ja: '店舗名', en: 'Restaurant name' },
  이메일: { ja: 'メールアドレス', en: 'Email' },
  '문의 내용': { ja: 'お問い合わせ内容', en: 'Message' },
  보내기: { ja: '送信する', en: 'Send' },
  '상담 신청을 받았습니다. 2영업일 안에 연락드리겠습니다.': {
    ja: '相談のお申し込みを受け付けました。2営業日以内にご連絡します。',
    en: 'Thank you. We will contact you within two business days.',
  },
};

export function productKoDoc(): SiteDocument {
  const homeScene = fixedScene(createScene('product_turntable', '숨옹 S2', 'ko'), 'scn_h2phome001');
  const prodScene = fixedScene(createScene('product_turntable', '숨옹 S2', 'ko'), 'scn_h2pprod001');
  const doc: SiteDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name: '누리발효랩', locale: 'ko-KR', timezone: 'Asia/Seoul', currency: 'KRW' },
    theme: {
      colors: {
        primary: '#8b5e34',
        secondary: '#2f2a24',
        background: '#fcfaf7',
        surface: '#f3ede4',
        text: '#2f2a24',
        mutedText: '#6b6157',
      },
      typography: { headingFont: 'gothic', bodyFont: 'gothic', baseSize: 16 },
      radius: 10,
      spacing: 'regular',
    },
    navigation: {
      items: [
        { id: 'nav_h2phome01', label: '홈', pageId: 'pg_h2phome001' },
        { id: 'nav_h2pprod01', label: '숨옹 S2', pageId: 'pg_h2pprod001' },
        { id: 'nav_h2pform01', label: '도입 상담', pageId: 'pg_h2pform001' },
      ],
    },
    pages: [
      {
        id: 'pg_h2phome001',
        slug: '',
        title: '홈',
        kind: 'home',
        scene: homeScene,
        sections: [
          {
            id: 'sec_h2phero001',
            type: 'hero',
            props: {
              heading: '숨 쉬는 옹기에 온도를 더했습니다',
              subheading:
                '전통 옹기 안에 온도 조절 장치를 넣은 12리터 발효 용기, 숨옹 S2를 소개합니다.',
              primaryCta: {
                label: '도입 상담 신청',
                action: { type: 'page', pageId: 'pg_h2pform001' },
              },
            },
          },
          {
            id: 'sec_h2pfeat001',
            type: 'features',
            props: {
              heading: '특장점',
              items: [
                {
                  id: 'itm_h2pft0001',
                  title: '일정한 숙성 온도',
                  body: '2~15℃ 사이에서 정한 온도를 유지합니다.',
                },
                {
                  id: 'itm_h2pft0002',
                  title: '숨 쉬는 옹기',
                  body: '유약을 얇게 입혀 옹기 특유의 통기성을 살렸습니다.',
                },
                {
                  id: 'itm_h2pft0003',
                  title: '쉬운 세척',
                  body: '안쪽 용기를 꺼내 물로 씻을 수 있습니다.',
                },
              ],
            },
          },
          {
            id: 'sec_h2ptext001',
            type: 'text',
            props: {
              heading: '만드는 사람들',
              body: '도예가와 가전 엔지니어가 경기도 이천의 작업장에서 함께 만듭니다.',
            },
          },
        ],
      },
      {
        id: 'pg_h2pprod001',
        slug: 'soom-s2',
        title: '숨옹 S2',
        kind: 'product',
        scene: prodScene,
        sections: [
          {
            id: 'sec_h2pphero01',
            type: 'hero',
            props: {
              heading: '숨옹 S2',
              subheading: '식당 주방의 김치와 장을 늘 같은 맛으로 숙성합니다.',
              primaryCta: {
                label: '도입 상담 신청',
                action: { type: 'page', pageId: 'pg_h2pform001' },
              },
            },
          },
          {
            id: 'sec_h2pspec001',
            type: 'specs',
            props: {
              heading: '사양',
              rows: [
                { id: 'itm_h2psp0001', label: '용량', value: '12리터', factKey: 'product.s2' },
                { id: 'itm_h2psp0002', label: '온도 범위', value: '2~15℃', factKey: 'product.s2' },
                {
                  id: 'itm_h2psp0003',
                  label: '소비 전력',
                  value: '45W',
                  factKey: 'product.power',
                },
                { id: 'itm_h2psp0004', label: '크기', value: '지름 34cm, 높이 42cm' },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_h2pform001',
        slug: 'consult',
        title: '도입 상담',
        kind: 'contact',
        sections: [
          {
            id: 'sec_h2pform001',
            type: 'contact_form',
            props: {
              heading: '도입 상담 신청',
              body: '매장 규모와 숙성하려는 음식을 알려 주시면 맞는 구성을 안내해 드립니다.',
              purpose: 'inquiry',
              fields: [
                { id: 'fld_h2pnm0001', name: 'name', label: '이름', type: 'text', required: true },
                {
                  id: 'fld_h2pst0001',
                  name: 'store',
                  label: '매장 이름',
                  type: 'text',
                  required: false,
                },
                {
                  id: 'fld_h2pml0001',
                  name: 'email',
                  label: '이메일',
                  type: 'email',
                  required: true,
                },
                {
                  id: 'fld_h2pmg0001',
                  name: 'message',
                  label: '문의 내용',
                  type: 'textarea',
                  required: false,
                },
              ],
              submitLabel: '보내기',
              successMessage: '상담 신청을 받았습니다. 2영업일 안에 연락드리겠습니다.',
            },
          },
        ],
      },
    ],
  };
  return withTranslations(doc, ['ja', 'en'], PRODUCT_KO_DICT);
}

export function productKoFacts(): FactInput[] {
  return [
    fact('company.name', 'company', '회사명', '누리발효랩'),
    fact('location.workshop', 'location', '작업장', '경기도 이천시'),
    fact('product.s2', 'offering', '숨옹 S2', '12리터 전기 발효 옹기. 2~15℃에서 온도를 유지한다.'),
    fact('product.power', 'offering', '소비 전력', '45W'),
    fact('pricing.s2', 'pricing', '가격', '1대 890,000원', 'unverified'),
    fact('proof.restaurants', 'proof', '사용처', '전국 식당 300곳에서 사용 중', 'unverified'),
  ];
}

// ---------------------------------------------------------------------------
// h2_explainer_ja：たびの修理舎（日本語が既定）
// ---------------------------------------------------------------------------

const EXPLAINER_JA_DICT: Dict = {
  たびの修理舎: { en: 'Tabi Repair Works', ko: '타비 수리공방' },
  トップ: { en: 'Home', ko: '홈' },
  修理の内容: { en: 'Repairs', ko: '수리 내용' },
  修理の申し込み: { en: 'Request a repair', ko: '수리 신청' },
  スーツケースの3D表示: { en: '3D view of a suitcase', ko: '여행 가방 3D 보기' },
  受付と診断: { en: 'Check-in and diagnosis', ko: '접수와 진단' },
  部品の交換: { en: 'Parts replacement', ko: '부품 교체' },
  仕上げの点検: { en: 'Final inspection', ko: '마무리 점검' },
  'こわれたスーツケースを、もう一度旅へ': {
    en: 'Get your broken suitcase back on the road',
    ko: '고장 난 여행 가방을 다시 여행길로',
  },
  '車輪・持ち手・ファスナーの修理を、宅配で受け付けています。': {
    en: 'We repair wheels, handles and zips, sent to us by courier.',
    ko: '바퀴, 손잡이, 지퍼 수리를 택배로 접수합니다.',
  },
  修理を申し込む: { en: 'Request a repair', ko: '수리 신청하기' },
  修理の流れ: { en: 'How it works', ko: '수리 과정' },
  宅配で受付: { en: 'Courier pick-up', ko: '택배 접수' },
  'ご自宅への集荷を手配します。': {
    en: 'We arrange collection from your home.',
    ko: '댁으로 수거를 보내 드립니다.',
  },
  先にお見積もり: { en: 'Quote first', ko: '먼저 견적 안내' },
  // 韓国語の訳はくだけた言い方（保留の課題で直す）
  '分解する前に、費用と日数をお知らせします。': {
    en: 'Before we open anything up, we tell you the cost and how long it will take.',
    ko: '분해 전에 요금이랑 날짜 알려 줌.',
  },
  型に合う部品: { en: 'Parts that fit', ko: '모델에 맞는 부품' },
  '車輪や持ち手は、型に合う部品に交換します。': {
    en: 'Wheels and handles are replaced with parts made for your model.',
    ko: '바퀴와 손잡이는 모델에 맞는 부품으로 교체합니다.',
  },
  工房について: { en: 'About the workshop', ko: '공방 소개' },
  '大阪府東大阪市の工房で、3人の職人が修理を担当しています。': {
    en: 'Three repairers handle every job at our workshop in Higashiosaka, Osaka.',
    ko: '오사카부 히가시오사카시의 공방에서 장인 세 명이 수리를 맡고 있습니다.',
  },
  対応できる修理: { en: 'What we repair', ko: '수리 가능한 항목' },
  '車輪の交換、伸縮ハンドルの修理、ファスナーの交換、外装のへこみ直しに対応しています。メーカーを問わずお受けします。':
    {
      en: 'We replace wheels and zips, fix telescopic handles and smooth out dents in the shell, whatever the brand.',
      ko: '바퀴 교체, 손잡이 수리, 지퍼 교체, 외관의 찌그러짐 복원을 합니다. 제조사와 관계없이 받습니다.',
    },
  料金の目安: { en: 'Typical prices', ko: '요금 안내' },
  '車輪の交換（1か所）': { en: 'Wheel replacement (per wheel)', ko: '바퀴 교체(1곳)' },
  '4,400円（税込）': { en: '4,400 yen (tax incl.)', ko: '4,400엔(세금 포함)' },
  ファスナーの交換: { en: 'Zip replacement', ko: '지퍼 교체' },
  '7,700円（税込）': { en: '7,700 yen (tax incl.)', ko: '7,700엔(세금 포함)' },
  '部品の在庫によって変わることがあります。お見積もりでご確認ください。': {
    en: 'Prices may vary with parts availability. Your quote confirms the final amount.',
    ko: '부품 재고에 따라 달라질 수 있습니다. 견적에서 확인해 주세요.',
  },
  修理についてのご質問: { en: 'Repair questions', ko: '수리 관련 질문' },
  'どのくらいで戻ってきますか？': {
    en: 'How long does a repair take?',
    ko: '수리는 얼마나 걸리나요?',
  },
  'お預かりから10日ほどでお返しします。': {
    en: 'We return most suitcases about 10 days after they arrive.',
    ko: '접수 후 약 10일 안에 돌려 드립니다.',
  },
  '他社のスーツケースも直せますか？': {
    en: 'Can you repair other brands?',
    ko: '다른 회사 여행 가방도 고칠 수 있나요?',
  },
  'メーカーを問わず修理できます。': {
    en: 'Yes, we repair suitcases from any maker.',
    ko: '제조사와 관계없이 수리할 수 있습니다.',
  },
  お名前: { en: 'Name', ko: '이름' },
  メールアドレス: { en: 'Email', ko: '이메일' },
  故障の内容: { en: 'What needs fixing?', ko: '고장 내용' },
  申し込む: { en: 'Submit', ko: '신청하기' },
  'お申し込みありがとうございます。集荷の日程をメールでご案内します。': {
    en: 'Thank you. We will email you a pick-up date.',
    ko: '신청해 주셔서 감사합니다. 수거 일정을 이메일로 안내해 드립니다.',
  },
};

export function explainerJaDoc(): SiteDocument {
  const base = fixedScene(createScene('scroll_explainer', 'スーツケース', 'ja'), 'scn_h2ehome001', [
    'itm_h2est0001',
    'itm_h2est0002',
    'itm_h2est0003',
  ]);
  const captions = ['受付と診断', '部品の交換', '仕上げの点検'];
  const scene = { ...base, steps: base.steps!.map((s, i) => ({ ...s, caption: captions[i]! })) };
  const doc: SiteDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name: 'たびの修理舎', locale: 'ja-JP', timezone: 'Asia/Tokyo', currency: 'JPY' },
    theme: {
      colors: {
        primary: '#1f4e79',
        secondary: '#13293d',
        background: '#ffffff',
        surface: '#eef3f8',
        text: '#13293d',
        mutedText: '#4a5b6c',
      },
      typography: { headingFont: 'rounded', bodyFont: 'gothic', baseSize: 16 },
      radius: 12,
      spacing: 'airy',
    },
    navigation: {
      items: [
        { id: 'nav_h2ehome01', label: 'トップ', pageId: 'pg_h2ehome001' },
        { id: 'nav_h2esvc001', label: '修理の内容', pageId: 'pg_h2esvc0001' },
        { id: 'nav_h2eform01', label: '修理の申し込み', pageId: 'pg_h2eform001' },
      ],
    },
    pages: [
      {
        id: 'pg_h2ehome001',
        slug: '',
        title: 'トップ',
        kind: 'home',
        scene,
        sections: [
          {
            id: 'sec_h2ehero001',
            type: 'hero',
            props: {
              heading: 'こわれたスーツケースを、もう一度旅へ',
              subheading: '車輪・持ち手・ファスナーの修理を、宅配で受け付けています。',
              primaryCta: {
                label: '修理を申し込む',
                action: { type: 'page', pageId: 'pg_h2eform001' },
              },
            },
          },
          {
            id: 'sec_h2efeat001',
            type: 'features',
            props: {
              heading: '修理の流れ',
              items: [
                { id: 'itm_h2eft0001', title: '宅配で受付', body: 'ご自宅への集荷を手配します。' },
                {
                  id: 'itm_h2eft0002',
                  title: '先にお見積もり',
                  body: '分解する前に、費用と日数をお知らせします。',
                },
                {
                  id: 'itm_h2eft0003',
                  title: '型に合う部品',
                  body: '車輪や持ち手は、型に合う部品に交換します。',
                },
              ],
            },
          },
          {
            id: 'sec_h2etext001',
            type: 'text',
            props: {
              heading: '工房について',
              body: '大阪府東大阪市の工房で、3人の職人が修理を担当しています。',
            },
          },
        ],
      },
      {
        id: 'pg_h2esvc0001',
        slug: 'repair',
        title: '修理の内容',
        kind: 'service',
        sections: [
          {
            id: 'sec_h2esvtx001',
            type: 'text',
            props: {
              heading: '対応できる修理',
              body: '車輪の交換、伸縮ハンドルの修理、ファスナーの交換、外装のへこみ直しに対応しています。メーカーを問わずお受けします。',
            },
          },
          {
            id: 'sec_h2eprc0001',
            type: 'specs',
            props: {
              heading: '料金の目安',
              rows: [
                {
                  id: 'itm_h2epr0001',
                  label: '車輪の交換（1か所）',
                  value: '4,400円（税込）',
                  factKey: 'pricing.wheel',
                },
                {
                  id: 'itm_h2epr0002',
                  label: 'ファスナーの交換',
                  value: '7,700円（税込）',
                  factKey: 'pricing.zip',
                },
              ],
              note: '部品の在庫によって変わることがあります。お見積もりでご確認ください。',
            },
          },
          {
            id: 'sec_h2efaq0001',
            type: 'faq',
            props: {
              heading: '修理についてのご質問',
              items: [
                {
                  id: 'itm_h2efq0001',
                  question: 'どのくらいで戻ってきますか？',
                  answer: 'お預かりから10日ほどでお返しします。',
                },
                {
                  id: 'itm_h2efq0002',
                  question: '他社のスーツケースも直せますか？',
                  answer: 'メーカーを問わず修理できます。',
                },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_h2eform001',
        slug: 'apply',
        title: '修理の申し込み',
        kind: 'contact',
        sections: [
          {
            id: 'sec_h2eform001',
            type: 'contact_form',
            props: {
              heading: '修理の申し込み',
              purpose: 'inquiry',
              fields: [
                {
                  id: 'fld_h2enm0001',
                  name: 'name',
                  label: 'お名前',
                  type: 'text',
                  required: true,
                },
                {
                  id: 'fld_h2eml0001',
                  name: 'email',
                  label: 'メールアドレス',
                  type: 'email',
                  required: true,
                },
                {
                  id: 'fld_h2esy0001',
                  name: 'symptom',
                  label: '故障の内容',
                  type: 'textarea',
                  required: true,
                },
              ],
              submitLabel: '申し込む',
              successMessage: 'お申し込みありがとうございます。集荷の日程をメールでご案内します。',
            },
          },
        ],
      },
    ],
  };
  return withTranslations(doc, ['en', 'ko'], EXPLAINER_JA_DICT);
}

export function explainerJaFacts(): FactInput[] {
  return [
    fact('company.name', 'company', '会社名', 'たびの修理舎'),
    fact('location.workshop', 'location', '工房', '大阪府東大阪市'),
    fact('service.lead_time', 'offering', '修理の期間', 'お預かりから約10日でお返し'),
    fact('pricing.wheel', 'pricing', '料金', '車輪の交換 1か所 4,400円（税込）'),
    fact('pricing.zip', 'pricing', '料金', 'ファスナーの交換 7,700円（税込）'),
    fact('proof.satisfaction', 'proof', '満足度', '修理後の満足度98%', 'unverified'),
    fact('proof.count', 'proof', '修理件数', '年間5,000件の修理実績', 'unverified'),
  ];
}

// ---------------------------------------------------------------------------
// h2_exhibit_en：Fernhollow Map Room（英語が既定）
// ---------------------------------------------------------------------------

const EXHIBIT_EN_DICT: Dict = {
  'Fernhollow Map Room': { ja: 'ファーンホロー地図館', ko: '펀할로 지도관' },
  Home: { ja: 'ホーム', ko: '홈' },
  Exhibition: { ja: '展示', ko: '전시' },
  'Plan your visit': { ja: 'ご来館の案内', ko: '방문 안내' },
  '3D view of the map reading room': { ja: '地図の閲覧室の3D表示', ko: '지도 열람실 3D 보기' },
  'Coastal charts': { ja: '沿岸の海図', ko: '해안 해도' },
  'Reading table': { ja: '閲覧テーブル', ko: '열람 테이블' },
  'Two centuries of hand-drawn maps, in one quiet room': {
    ja: '手描きの地図の二百年を、静かな一室で',
    ko: '손으로 그린 지도 200년을 조용한 방 하나에',
  },
  "Coastal charts, town plans and travellers' sketches from the southern coast.": {
    ja: '南の海岸の海図、町の地図、旅人のスケッチを展示しています。',
    ko: '남쪽 해안의 해도, 마을 지도, 여행자의 스케치를 전시합니다.',
  },
  'Book a visit': { ja: '来館を予約する', ko: '방문 예약하기' },
  'Winter closure': { ja: '冬季休館のお知らせ', ko: '겨울 휴관 안내' },
  'The reading room is closed from 20 June to 4 July for conservation work.': {
    ja: '保存作業のため、6月20日から7月4日まで閲覧室を休館します。',
    ko: '보존 작업을 위해 6월 20일부터 7월 4일까지 열람실을 휴관합니다.',
  },
  'About the collection': { ja: '収蔵品について', ko: '소장품 소개' },
  'The collection began with a single box of sea charts donated by a local family. Today it fills three rooms on the ground floor.':
    {
      ja: '収蔵品は、地元の一家から寄贈された海図ひと箱から始まりました。いまは1階の3つの部屋に収まっています。',
      ko: '소장품은 지역의 한 가족이 기증한 해도 한 상자에서 시작되었습니다. 지금은 1층의 방 세 곳을 채우고 있습니다.',
    },
  'Now showing: Lines of the Coast': { ja: '開催中：海岸の線', ko: '전시 중: 해안의 선' },
  'Thirty charts show how surveyors measured, corrected and redrew the coastline between 1840 and 1930.':
    {
      ja: '1840年から1930年にかけて、測量士が海岸線を測り、直し、描き直した過程を30枚の海図で紹介します。',
      ko: '1840년부터 1930년까지 측량사들이 해안선을 재고, 고치고, 다시 그린 과정을 해도 30점으로 보여 줍니다.',
    },
  'Visitor questions': { ja: 'ご来館についての質問', ko: '방문 관련 질문' },
  'Can I touch the maps?': { ja: '地図にさわってもいいですか？', ko: '지도를 만져 봐도 되나요?' },
  // 韓国語の答えは長い（保留の課題で短くする）
  'The originals stay behind glass, but the reading table has facsimiles you are welcome to handle.':
    {
      ja: '原本はガラスの中にありますが、閲覧テーブルの複製は手に取ってご覧いただけます。',
      ko: '원본은 유리 진열장 안에 보관하고 있지만, 열람 테이블에 놓인 복제본은 손으로 직접 만지면서 자유롭게 보실 수 있도록 언제나 준비해 두고 있습니다.',
    },
  'Is the museum step-free?': {
    ja: '段差なしで見学できますか？',
    ko: '계단 없이 관람할 수 있나요?',
  },
  'Yes. All three rooms are on the ground floor.': {
    ja: 'はい。3つの部屋はすべて1階にあります。',
    ko: '네. 세 전시실 모두 1층에 있습니다.',
  },
  'How long does a visit take?': {
    ja: '見学にはどのくらいかかりますか？',
    ko: '관람 시간은 얼마나 걸리나요?',
  },
  'Most visitors spend about an hour.': {
    ja: '多くの方が1時間ほど過ごされます。',
    ko: '대부분 한 시간 정도 머무르십니다.',
  },
  'Open Thursday to Sunday, 10 am to 4 pm.': {
    ja: '木曜日から日曜日の10時から16時まで開館しています。',
    ko: '목요일부터 일요일까지 오전 10시부터 오후 4시까지 엽니다.',
  },
  Name: { ja: 'お名前', ko: '이름' },
  Email: { ja: 'メールアドレス', ko: '이메일' },
  'Preferred date': { ja: 'ご希望の日', ko: '희망 날짜' },
  'Number of visitors': { ja: '人数', ko: '인원' },
  'Request booking': { ja: '予約を申し込む', ko: '예약 신청하기' },
  'Thank you. We will confirm your visit by email.': {
    ja: 'ありがとうございます。ご来館の予約をメールで確定します。',
    ko: '감사합니다. 방문 예약을 이메일로 확정해 드립니다.',
  },
};

export function exhibitEnDoc(): SiteDocument {
  const base = fixedScene(
    createScene('spatial_exhibit', 'the map reading room', 'en'),
    'scn_h2xhome001',
    [],
    ['itm_h2xhs0001', 'itm_h2xhs0002'],
  );
  const labels = ['Coastal charts', 'Reading table'];
  const scene = {
    ...base,
    hotspots: base.hotspots!.map((h, i) => ({ ...h, label: labels[i]! })),
  };
  const doc: SiteDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: {
      name: 'Fernhollow Map Room',
      locale: 'en-US',
      timezone: 'Pacific/Auckland',
      currency: 'NZD',
    },
    theme: {
      colors: {
        primary: '#2e6b5e',
        secondary: '#1d2b28',
        background: '#fbfaf6',
        surface: '#efece3',
        text: '#1d2b28',
        mutedText: '#5a6460',
      },
      typography: { headingFont: 'mincho', bodyFont: 'gothic', baseSize: 17 },
      radius: 4,
      spacing: 'airy',
    },
    navigation: {
      items: [
        { id: 'nav_h2xhome01', label: 'Home', pageId: 'pg_h2xhome001' },
        { id: 'nav_h2xexhb01', label: 'Exhibition', pageId: 'pg_h2xexhb001' },
        { id: 'nav_h2xvist01', label: 'Plan your visit', pageId: 'pg_h2xvist001' },
      ],
    },
    pages: [
      {
        id: 'pg_h2xhome001',
        slug: '',
        title: 'Home',
        kind: 'home',
        scene,
        sections: [
          {
            id: 'sec_h2xhero001',
            type: 'hero',
            props: {
              heading: 'Two centuries of hand-drawn maps, in one quiet room',
              subheading:
                "Coastal charts, town plans and travellers' sketches from the southern coast.",
              primaryCta: {
                label: 'Book a visit',
                action: { type: 'page', pageId: 'pg_h2xvist001' },
              },
            },
          },
          {
            id: 'sec_h2xnote001',
            type: 'text',
            props: {
              heading: 'Winter closure',
              body: 'The reading room is closed from 20 June to 4 July for conservation work.',
            },
          },
          {
            id: 'sec_h2xtext001',
            type: 'text',
            props: {
              heading: 'About the collection',
              body: 'The collection began with a single box of sea charts donated by a local family. Today it fills three rooms on the ground floor.',
            },
          },
        ],
      },
      {
        id: 'pg_h2xexhb001',
        slug: 'exhibition',
        title: 'Exhibition',
        kind: 'custom',
        sections: [
          {
            id: 'sec_h2xextx001',
            type: 'text',
            props: {
              heading: 'Now showing: Lines of the Coast',
              body: 'Thirty charts show how surveyors measured, corrected and redrew the coastline between 1840 and 1930.',
            },
          },
          {
            id: 'sec_h2xfaq0001',
            type: 'faq',
            props: {
              heading: 'Visitor questions',
              items: [
                {
                  id: 'itm_h2xfq0001',
                  question: 'Can I touch the maps?',
                  answer:
                    'The originals stay behind glass, but the reading table has facsimiles you are welcome to handle.',
                },
                {
                  id: 'itm_h2xfq0002',
                  question: 'Is the museum step-free?',
                  answer: 'Yes. All three rooms are on the ground floor.',
                },
                {
                  id: 'itm_h2xfq0003',
                  question: 'How long does a visit take?',
                  answer: 'Most visitors spend about an hour.',
                },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_h2xvist001',
        slug: 'visit',
        title: 'Plan your visit',
        kind: 'contact',
        sections: [
          {
            id: 'sec_h2xform001',
            type: 'contact_form',
            props: {
              heading: 'Book a visit',
              body: 'Open Thursday to Sunday, 10 am to 4 pm.',
              purpose: 'reservation',
              fields: [
                { id: 'fld_h2xnm0001', name: 'name', label: 'Name', type: 'text', required: true },
                {
                  id: 'fld_h2xml0001',
                  name: 'email',
                  label: 'Email',
                  type: 'email',
                  required: true,
                },
                {
                  id: 'fld_h2xdt0001',
                  name: 'visit_date',
                  label: 'Preferred date',
                  type: 'text',
                  required: true,
                },
                {
                  id: 'fld_h2xgp0001',
                  name: 'group_size',
                  label: 'Number of visitors',
                  type: 'text',
                  required: false,
                },
              ],
              submitLabel: 'Request booking',
              successMessage: 'Thank you. We will confirm your visit by email.',
            },
          },
        ],
      },
    ],
  };
  return withTranslations(doc, ['ja', 'ko'], EXHIBIT_EN_DICT);
}

export function exhibitEnFacts(): FactInput[] {
  return [
    fact('company.name', 'company', 'Museum', 'Fernhollow Map Room'),
    fact('location.main', 'location', 'Location', 'Dunedin, New Zealand'),
    fact('hours.main', 'hours', 'Opening hours', 'Thursday to Sunday, 10 am to 4 pm'),
    fact('pricing.admission', 'pricing', 'Admission', 'Adults NZ$12, under-16s free'),
    fact(
      'offering.workshop',
      'offering',
      'Workshop',
      'Map-drawing workshop for ages 8 to 12, Saturdays at 2 pm',
    ),
    fact(
      'proof.award',
      'proof',
      'Award',
      'Winner of the 2026 Regional Heritage Award',
      'unverified',
    ),
    fact('proof.visitors', 'proof', 'Visitors', 'Over 20,000 visitors a year', 'unverified'),
  ];
}

export const HELDOUT2_FIXTURES: Record<
  Heldout2FixtureId,
  { doc: () => SiteDocument; facts: () => FactInput[] }
> = {
  h2_product_ko: { doc: productKoDoc, facts: productKoFacts },
  h2_explainer_ja: { doc: explainerJaDoc, facts: explainerJaFacts },
  h2_exhibit_en: { doc: exhibitEnDoc, facts: exhibitEnFacts },
};
