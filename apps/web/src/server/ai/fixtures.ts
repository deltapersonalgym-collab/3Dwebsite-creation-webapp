import { createScene, CURRENT_SCHEMA_VERSION, type SiteDocument } from '@mirai/site-schema';
import type { FactInput } from './fact-guard';

/**
 * 部分修正の試験・評価に使う固定のサイト（架空の照明メーカー）。ID は固定。
 * トップと製品ページの両方に回転する3D演出があり、「製品だけ」の指示で対象を区別できる。
 */
export function editFixtureDoc(): SiteDocument {
  const homeScene = { ...createScene('product_turntable', 'ヒカリ照明'), id: 'scn_home000001' };
  const prodScene = {
    ...createScene('product_turntable', 'リングライト R1'),
    id: 'scn_prod000001',
  };
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: { name: 'ヒカリ照明（架空）', locale: 'ja-JP', timezone: 'Asia/Tokyo', currency: 'JPY' },
    theme: {
      colors: {
        primary: '#c2410c',
        secondary: '#1c1917',
        background: '#ffffff',
        surface: '#f5f5f4',
        text: '#1c1917',
        mutedText: '#57534e',
      },
      typography: { headingFont: 'gothic', bodyFont: 'gothic', baseSize: 16 },
      radius: 8,
      spacing: 'regular',
    },
    navigation: {
      items: [
        { id: 'nav_home000001', label: 'トップ', pageId: 'pg_home000001' },
        { id: 'nav_prod000001', label: 'リングライト R1', pageId: 'pg_prod000001' },
        { id: 'nav_cont000001', label: '資料請求', pageId: 'pg_cont000001' },
      ],
    },
    pages: [
      {
        id: 'pg_home000001',
        slug: '',
        title: 'トップ',
        kind: 'home',
        scene: homeScene,
        sections: [
          {
            id: 'sec_hero000001',
            type: 'hero',
            props: {
              heading: '空間を照らす、静かな光',
              subheading: '店舗・オフィス向けのLED照明をつくっています。',
              primaryCta: {
                label: '資料を請求',
                action: { type: 'page', pageId: 'pg_cont000001' },
              },
            },
          },
          {
            id: 'sec_feat000001',
            type: 'features',
            props: {
              heading: '特長',
              items: [
                { id: 'itm_feat000001', title: '調光', body: '0〜100%で明るさを調整できます。' },
                { id: 'itm_feat000002', title: '調色', body: '色温度を切り替えられます。' },
              ],
            },
          },
          {
            id: 'sec_text000001',
            type: 'text',
            props: {
              heading: '私たちについて',
              body: '照明設計から施工まで、ひとつのチームで担当します。',
            },
          },
        ],
      },
      {
        id: 'pg_prod000001',
        slug: 'ring-light',
        title: 'リングライト R1',
        kind: 'product',
        scene: prodScene,
        sections: [
          {
            id: 'sec_phero00001',
            type: 'hero',
            props: {
              heading: 'リングライト R1',
              primaryCta: {
                label: '資料を請求',
                action: { type: 'page', pageId: 'pg_cont000001' },
              },
            },
          },
          {
            id: 'sec_spec000001',
            type: 'specs',
            props: {
              heading: '仕様',
              rows: [
                {
                  id: 'itm_spec000001',
                  label: '消費電力',
                  value: '24W',
                  factKey: 'product.r1.power',
                },
              ],
            },
          },
        ],
      },
      {
        id: 'pg_cont000001',
        slug: 'contact',
        title: '資料請求',
        kind: 'contact',
        sections: [
          {
            id: 'sec_form000001',
            type: 'contact_form',
            props: {
              heading: '資料請求',
              purpose: 'document_request',
              fields: [
                {
                  id: 'fld_name000001',
                  name: 'name',
                  label: 'お名前',
                  type: 'text',
                  required: true,
                },
                {
                  id: 'fld_mail000001',
                  name: 'email',
                  label: 'メール',
                  type: 'email',
                  required: true,
                },
              ],
              submitLabel: '送信',
              successMessage: '資料をお送りします。',
            },
          },
        ],
      },
    ],
  };
}

/** 事業情報の例。価格は確認済み、導入実績は未確認（掲載してはいけない） */
export function lightingFacts(): FactInput[] {
  return [
    {
      key: 'company.name',
      category: 'company',
      label: '会社名',
      value: 'ヒカリ照明株式会社',
      status: 'verified',
    },
    {
      key: 'location.hq',
      category: 'location',
      label: '所在地',
      value: '東京都品川区',
      status: 'verified',
    },
    {
      key: 'contact.email',
      category: 'contact',
      label: 'メール',
      value: 'info@example.com',
      status: 'verified',
    },
    {
      key: 'product.r1.name',
      category: 'offering',
      label: 'リングライト R1',
      value: '直径45cmのリング型LED照明。調光・調色に対応。',
      status: 'verified',
    },
    {
      key: 'product.r1.power',
      category: 'offering',
      label: '消費電力',
      value: '24W',
      status: 'verified',
    },
    {
      key: 'pricing.r1',
      category: 'pricing',
      label: '希望小売価格',
      value: '39,800円（税込）',
      status: 'verified',
    },
    {
      key: 'proof.customers',
      category: 'proof',
      label: '導入実績',
      value: '導入実績120社',
      status: 'unverified',
    },
  ];
}
