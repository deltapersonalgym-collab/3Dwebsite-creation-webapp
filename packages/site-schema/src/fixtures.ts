import type { SiteDocument } from './document';

/** 試験用の固定文書（架空の照明メーカー）。IDは固定。 */
export function lightingMakerFixture(): SiteDocument {
  return {
    schemaVersion: 2,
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
        { id: 'nav_prod000001', label: '製品', pageId: 'pg_prod000001' },
      ],
    },
    pages: [
      {
        id: 'pg_home000001',
        slug: '',
        title: 'トップ',
        kind: 'home',
        sections: [
          {
            id: 'sec_hero000001',
            type: 'hero',
            props: {
              heading: '空間を照らす、静かな光',
              subheading: '店舗・オフィス向けLED照明',
              primaryCta: {
                label: '製品を見る',
                action: { type: 'page', pageId: 'pg_prod000001' },
              },
            },
          },
          {
            id: 'sec_text000001',
            type: 'text',
            props: { heading: '私たちについて', body: '照明設計から施工まで。' },
          },
          {
            id: 'sec_cta0000001',
            type: 'cta',
            props: {
              heading: '資料請求',
              primary: {
                label: '資料を請求する',
                action: { type: 'section', sectionId: 'sec_form000001' },
              },
            },
          },
        ],
      },
      {
        id: 'pg_prod000001',
        slug: 'products/ring-light',
        title: 'リングライト R1',
        kind: 'product',
        scene: {
          id: 'scn_ring000001',
          preset: 'product_turntable',
          alt: 'リングライト R1 の3Dモデル',
          camera: { fov: 35, distance: 4, height: 1 },
          lighting: { preset: 'studio', intensity: 1.2 },
          motion: { autoRotate: true, rotateSpeed: 6, scrollLinked: false },
          background: { color: '#f5f5f4' },
          display: { desktop: 'split', mobile: 'banner' },
        },
        sections: [
          { id: 'sec_phero00001', type: 'hero', props: { heading: 'リングライト R1' } },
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
                { id: 'itm_spec000002', label: '色温度', value: '3000K' },
              ],
            },
          },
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
