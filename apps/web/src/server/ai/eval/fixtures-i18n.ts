import {
  createScene,
  CURRENT_SCHEMA_VERSION,
  sourceHash,
  translatableFields,
  validateDocument,
  type Scene,
  type SiteDocument,
  type SiteLang,
  type TranslationEntry,
} from '@mirai/site-schema';
import type { FactInput } from '../fact-guard';
import { editFixtureDoc, lightingFacts } from '../fixtures';

/**
 * P1 の部分編集の評価に使う多言語の固定のサイト（架空）。ID は固定。
 * - lighting_i18n：日本語が既定、韓国語・英語の訳（確認済み）つき。商品回転（M04 の固定のサイトに訳を足したもの）
 * - workshop_en：英語が既定、日本語・韓国語の訳つき。スクロール解説（金属部品の試作サービス）
 * - gallery_ko：韓国語が既定、日本語の訳つき。空間展示（陶芸のギャラリー）
 */

type Dict = Record<string, Partial<Record<SiteLang, string>>>;

/** 原文の文字列ごとの訳（と、キーごとの上書き）から translations を作る。訳のない項目は訳なし（原文のまま表示） */
function withTranslations(
  doc: SiteDocument,
  langs: SiteLang[],
  dict: Dict,
  overrides: Record<string, Partial<Record<SiteLang, string>>> = {},
): SiteDocument {
  const translations: NonNullable<SiteDocument['translations']> = {};
  for (const lang of langs) {
    const entries: Record<string, TranslationEntry> = {};
    for (const f of translatableFields(doc)) {
      if (typeof f.value !== 'string') continue;
      const v = overrides[f.key]?.[lang] ?? dict[f.value]?.[lang];
      if (v !== undefined) entries[f.key] = { v, s: 'approved', h: sourceHash(f.value) };
    }
    translations[lang] = entries;
  }
  const out: SiteDocument = {
    ...doc,
    meta: { ...doc.meta, languages: langs.map((lang) => ({ lang, publish: true })) },
    translations,
  };
  const v = validateDocument(out);
  if (!v.ok) throw new Error(`固定のサイトが不正: ${v.issues[0]?.message}`);
  return out;
}

/** 3D 演出の段階・注目点の ID を固定にする */
function fixedScene(scene: Scene, id: string, stepIds: string[] = [], hotspotIds: string[] = []) {
  return {
    ...scene,
    id,
    ...(scene.steps ? { steps: scene.steps.map((s, i) => ({ ...s, id: stepIds[i]! })) } : {}),
    ...(scene.hotspots
      ? { hotspots: scene.hotspots.map((h, i) => ({ ...h, id: hotspotIds[i]! })) }
      : {}),
  };
}

const LIGHTING_DICT: Dict = {
  'ヒカリ照明（架空）': { en: 'Hikari Lighting (fictional)', ko: '히카리 조명(가상)' },
  トップ: { en: 'Home', ko: '홈' },
  'リングライト R1': { en: 'Ring Light R1', ko: '링라이트 R1' },
  資料請求: { en: 'Brochure request', ko: '자료 요청' },
  '空間を照らす、静かな光': { en: 'A quiet light for every space', ko: '공간을 밝히는 조용한 빛' },
  '店舗・オフィス向けのLED照明をつくっています。': {
    en: 'We design LED lighting for shops and offices.',
    ko: '매장과 사무실을 위한 LED 조명을 만듭니다.',
  },
  資料を請求: { en: 'Request a brochure', ko: '자료 요청하기' },
  特長: { en: 'Features', ko: '특장점' },
  調光: { en: 'Dimming', ko: '디밍' },
  '0〜100%で明るさを調整できます。': {
    en: 'Adjust brightness from 0 to 100%.',
    ko: '밝기를 0~100%로 조절할 수 있습니다.',
  },
  調色: { en: 'Color tuning', ko: '색온도 조절' },
  '色温度を切り替えられます。': {
    en: 'Switch between color temperatures.',
    ko: '색온도를 바꿀 수 있습니다.',
  },
  私たちについて: { en: 'About us', ko: '회사 소개' },
  '照明設計から施工まで、ひとつのチームで担当します。': {
    en: 'One team handles everything from lighting design to installation.',
    ko: '조명 설계부터 시공까지 한 팀이 담당합니다.',
  },
  仕様: { en: 'Specifications', ko: '사양' },
  消費電力: { en: 'Power consumption', ko: '소비 전력' },
  '24W': { en: '24W', ko: '24W' },
  お名前: { en: 'Name', ko: '이름' },
  メール: { en: 'Email', ko: '이메일' },
  送信: { en: 'Send', ko: '보내기' },
  '資料をお送りします。': {
    en: 'We will send you the brochure.',
    ko: '자료를 보내드리겠습니다.',
  },
};

export function lightingI18nDoc(): SiteDocument {
  return withTranslations(editFixtureDoc(), ['ko', 'en'], LIGHTING_DICT, {
    // 英語版の製品の見出しは長い（「短くして」の課題に使う）
    'section:sec_phero00001.props.heading': {
      en: 'Ring Light R1: a quiet ring of light designed for shops, offices and small studios',
    },
  });
}

export function workshopEnDoc(): SiteDocument {
  const scene = fixedScene(
    createScene('scroll_explainer', 'Prototype bracket', 'en'),
    'scn_wshp000001',
    ['itm_wstp000001', 'itm_wstp000002', 'itm_wstp000003'],
  );
  const doc: SiteDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name: 'Midori Precision', locale: 'en-US', timezone: 'Asia/Tokyo', currency: 'JPY' },
    theme: {
      colors: {
        primary: '#334155',
        secondary: '#0f172a',
        background: '#ffffff',
        surface: '#f1f5f9',
        text: '#0f172a',
        mutedText: '#475569',
      },
      typography: { headingFont: 'gothic', bodyFont: 'gothic', baseSize: 16 },
      radius: 6,
      spacing: 'regular',
    },
    navigation: {
      items: [
        { id: 'nav_wshm000001', label: 'Home', pageId: 'pg_wshome0001' },
        { id: 'nav_wsvc000001', label: 'Services', pageId: 'pg_wsserv0001' },
        { id: 'nav_wqte000001', label: 'Request a quote', pageId: 'pg_wsquot0001' },
      ],
    },
    pages: [
      {
        id: 'pg_wshome0001',
        slug: '',
        title: 'Home',
        kind: 'home',
        scene,
        sections: [
          {
            id: 'sec_wshero0001',
            type: 'hero',
            props: {
              heading: 'Metal prototypes, from drawing to first batch',
              subheading: 'We machine aluminum and stainless parts for product teams in Japan.',
              primaryCta: {
                label: 'Request a quote',
                action: { type: 'page', pageId: 'pg_wsquot0001' },
              },
            },
          },
          {
            id: 'sec_wsfeat0001',
            type: 'features',
            props: {
              heading: 'How we work',
              items: [
                { id: 'itm_wsft000001', title: 'Review', body: 'We check your drawing first.' },
                { id: 'itm_wsft000002', title: 'Machine', body: 'CNC milling and turning.' },
                { id: 'itm_wsft000003', title: 'Inspect', body: 'Every part is measured.' },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_wsserv0001',
        slug: 'services',
        title: 'Services',
        kind: 'service',
        sections: [
          {
            id: 'sec_wssvtx0001',
            type: 'text',
            props: {
              heading: 'Prototyping service',
              body: 'Send us a drawing and we will propose materials and finishing.',
            },
          },
        ],
      },
      {
        id: 'pg_wsquot0001',
        slug: 'quote',
        title: 'Request a quote',
        kind: 'contact',
        sections: [
          {
            id: 'sec_wsform0001',
            type: 'contact_form',
            props: {
              heading: 'Request a quote',
              purpose: 'inquiry',
              fields: [
                { id: 'fld_wsnm000001', name: 'name', label: 'Name', type: 'text', required: true },
                {
                  id: 'fld_wsml000001',
                  name: 'email',
                  label: 'Email',
                  type: 'email',
                  required: true,
                },
              ],
              submitLabel: 'Send',
              successMessage: 'Thank you. We will reply within two business days.',
            },
          },
        ],
      },
    ],
  };
  return withTranslations(doc, ['ja', 'ko'], {
    'Midori Precision': { ja: 'ミドリ精機', ko: '미도리 정기' },
    Home: { ja: 'トップ', ko: '홈' },
    Services: { ja: 'サービス', ko: '서비스' },
    'Request a quote': { ja: '見積もりを依頼', ko: '견적 요청' },
    'Metal prototypes, from drawing to first batch': {
      ja: '図面から初回ロットまで、金属の試作',
      ko: '도면부터 첫 생산까지, 금속 시제품',
    },
    'We machine aluminum and stainless parts for product teams in Japan.': {
      ja: '製品開発のチームに向けて、アルミとステンレスの部品を加工しています。',
      ko: '제품 개발 팀을 위해 알루미늄과 스테인리스 부품을 가공합니다.',
    },
    'How we work': { ja: '進め方', ko: '진행 방식' },
    Review: { ja: '確認', ko: '검토' },
    'We check your drawing first.': {
      ja: 'まず図面を確認します。',
      ko: '먼저 도면을 확인합니다.',
    },
    Machine: { ja: '加工', ko: '가공' },
    'CNC milling and turning.': {
      ja: 'CNCのフライスと旋盤で加工します。',
      ko: 'CNC 밀링과 선반 가공.',
    },
    Inspect: { ja: '検査', ko: '검사' },
    'Every part is measured.': { ja: 'すべての部品を測定します。', ko: '모든 부품을 측정합니다.' },
    'Prototyping service': { ja: '試作サービス', ko: '시제품 서비스' },
    'Send us a drawing and we will propose materials and finishing.': {
      ja: '図面をお送りいただければ、材料と仕上げをご提案します。',
      ko: '도면을 보내 주시면 재료와 마감을 제안해 드립니다.',
    },
    Name: { ja: 'お名前', ko: '이름' },
    Email: { ja: 'メールアドレス', ko: '이메일' },
    Send: { ja: '送信する', ko: '보내기' },
    'Thank you. We will reply within two business days.': {
      ja: 'ありがとうございます。2営業日以内にご返信します。',
      ko: '감사합니다. 영업일 기준 2일 이내에 답변드리겠습니다.',
    },
  });
}

export function galleryKoDoc(): SiteDocument {
  const scene = fixedScene(
    createScene('spatial_exhibit', '백자 전시실', 'ko'),
    'scn_glry000001',
    [],
    ['itm_glhs000001', 'itm_glhs000002'],
  );
  const doc: SiteDocument = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name: '갤러리 흙과빛', locale: 'ko-KR', timezone: 'Asia/Seoul', currency: 'KRW' },
    theme: {
      colors: {
        primary: '#7c5c3b',
        secondary: '#2b2118',
        background: '#fbf8f3',
        surface: '#f1ebe1',
        text: '#2b2118',
        mutedText: '#6b5b4a',
      },
      typography: { headingFont: 'mincho', bodyFont: 'gothic', baseSize: 16 },
      radius: 4,
      spacing: 'airy',
    },
    navigation: {
      items: [
        { id: 'nav_glhm000001', label: '홈', pageId: 'pg_glhome0001' },
        { id: 'nav_glex000001', label: '전시', pageId: 'pg_glexhb0001' },
        { id: 'nav_glrv000001', label: '관람 예약', pageId: 'pg_glresv0001' },
      ],
    },
    pages: [
      {
        id: 'pg_glhome0001',
        slug: '',
        title: '홈',
        kind: 'home',
        scene,
        sections: [
          {
            id: 'sec_glhero0001',
            type: 'hero',
            props: {
              heading: '흙과 빛이 만나는 백자 전시',
              subheading: '현대 도예가 다섯 명의 백자를 한 공간에서 만나 보세요.',
              primaryCta: {
                label: '예약하기',
                action: { type: 'page', pageId: 'pg_glresv0001' },
              },
            },
          },
        ],
      },
      {
        id: 'pg_glexhb0001',
        slug: 'exhibition',
        title: '전시',
        kind: 'custom',
        sections: [
          {
            id: 'sec_gltext0001',
            type: 'text',
            props: {
              heading: '전시 소개',
              body: '달항아리부터 일상의 그릇까지, 백자의 다양한 표정을 소개합니다.',
            },
          },
          {
            id: 'sec_glfaq00001',
            type: 'faq',
            props: {
              heading: '자주 묻는 질문',
              items: [
                {
                  id: 'itm_glfq000001',
                  question: '사진 촬영이 가능한가요?',
                  answer: '플래시 없이 촬영하실 수 있습니다.',
                },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_glresv0001',
        slug: 'reserve',
        title: '관람 예약',
        kind: 'contact',
        sections: [
          {
            id: 'sec_glform0001',
            type: 'contact_form',
            props: {
              heading: '관람 예약',
              purpose: 'reservation',
              fields: [
                { id: 'fld_glnm000001', name: 'name', label: '이름', type: 'text', required: true },
                {
                  id: 'fld_glml000001',
                  name: 'email',
                  label: '이메일',
                  type: 'email',
                  required: true,
                },
              ],
              submitLabel: '예약 신청하기',
              successMessage: '예약 신청을 접수했습니다.',
            },
          },
        ],
      },
    ],
  };
  return withTranslations(doc, ['ja'], {
    '갤러리 흙과빛': { ja: 'ギャラリー 土と光' },
    홈: { ja: 'トップ' },
    전시: { ja: '展示' },
    '관람 예약': { ja: '見学の予約' },
    '흙과 빛이 만나는 백자 전시': { ja: '土と光が出会う、白磁の展示' },
    '현대 도예가 다섯 명의 백자를 한 공간에서 만나 보세요.': {
      ja: '現代の陶芸家5人の白磁を、ひとつの空間でご覧ください。',
    },
    예약하기: { ja: '予約する' },
    '전시 소개': { ja: '展示について' },
    '달항아리부터 일상의 그릇까지, 백자의 다양한 표정을 소개합니다.': {
      ja: '月壺から日々の器まで、白磁のさまざまな表情を紹介します。',
    },
    '자주 묻는 질문': { ja: 'よくある質問' },
    '사진 촬영이 가능한가요?': { ja: '写真を撮ってもよいですか？' },
    '플래시 없이 촬영하실 수 있습니다.': { ja: 'フラッシュなしで撮影できます。' },
    이름: { ja: 'お名前' },
    이메일: { ja: 'メールアドレス' },
    '예약 신청하기': { ja: '予約を申し込む' },
    '예약 신청을 접수했습니다.': { ja: '予約のお申し込みを受け付けました。' },
  });
}

export const FIXTURES = {
  lighting_i18n: { doc: lightingI18nDoc, facts: lightingFacts },
  workshop_en: {
    doc: workshopEnDoc,
    facts: (): FactInput[] => [
      {
        key: 'company.name',
        category: 'company',
        label: 'Company',
        value: 'Midori Precision',
        status: 'verified',
      },
      {
        key: 'service.lead_time',
        category: 'offering',
        label: 'Lead time',
        value: 'First prototypes ship in about 10 business days',
        status: 'verified',
      },
      {
        key: 'proof.clients',
        category: 'proof',
        label: 'Clients',
        value: 'Trusted by 50 manufacturers',
        status: 'unverified',
      },
    ],
  },
  gallery_ko: {
    doc: galleryKoDoc,
    facts: (): FactInput[] => [
      {
        key: 'company.name',
        category: 'company',
        label: '갤러리명',
        value: '갤러리 흙과빛',
        status: 'verified',
      },
      {
        key: 'location.main',
        category: 'location',
        label: '위치',
        value: '서울특별시 종로구',
        status: 'verified',
      },
    ],
  },
} as const;
