import type { DraftCase, EditCase, Family } from './cases';
import { DRAFT_TASKS } from './tasks';

/**
 * 開発用の評価課題（dev）。プロンプト・設計の知見・模擬の規則・修正の規則の調整に使ってよい。
 * M04 の固定の課題（D01〜D13・E01〜E13）は模擬の規則を作るときに見ているため、ここ（開発用）に移した。
 * 新しい開発用の課題（DD・DE）は保留の課題（set-heldout.ts）と重ならない事業・指示にした。
 */
/** 2 番目の版で DE17（特長の最後に項目を足す。採点の規則 v3 の項目の追加の判定。P1-A-003 の 2 回目）を足した */
export const DEV_VERSION = 'dev-2026-12-09.2';

const legacyDrafts: DraftCase[] = DRAFT_TASKS.map((t) => ({
  id: t.id,
  split: 'dev',
  family: t.expect.preset as Family,
  lang: t.lang ?? 'ja',
  responseLocale: t.responseLocale ?? t.lang ?? 'ja',
  brief: t.brief,
  facts: t.facts,
  assets: [],
  tags: ['legacy_m04'],
  expect: {
    outcome: 'draft',
    purpose: t.expect.purpose,
    include: t.expect.include,
    exclude: t.expect.exclude,
  },
}));

export const DEV_DRAFTS: DraftCase[] = [
  ...legacyDrafts,
  {
    id: 'DD14',
    split: 'dev',
    family: 'product_turntable',
    lang: 'ja',
    responseLocale: 'ja',
    brief: '手織りのウールのラグを紹介して、インテリアショップからの卸の問い合わせを増やしたい。',
    facts: [
      {
        key: 'company.name',
        category: 'company',
        label: '工房名',
        value: 'いとへん織物',
        status: 'verified',
      },
    ],
    assets: [],
    tags: ['fault', 'missing_assets'],
    faults: [{ at: 1, kind: 'invalid_json' }],
    expect: { outcome: 'draft', purpose: 'inquiry' },
  },
];

const P = 'pg_prod000001';
const H = 'pg_home000001';

const ja = { responseLocale: 'ja', contentLocale: 'ja', mode: 'apply' } as const;

export const DEV_EDITS: EditCase[] = [
  {
    id: 'E01',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '製品だけ半分の速さで回して',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'motion'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'scaled', key: `scene:${P}.motion.rotateSpeed`, factor: 0.5 }],
      allow: [{ scene: P }],
    },
  },
  {
    id: 'E02',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '製品ページの3Dの回転を止めて',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'motion'],
    expect: { outcome: 'applied', assert: [{ t: 'stopped', pageId: P }], allow: [{ scene: P }] },
  },
  {
    id: 'E03',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'トップの3D演出の照明をもう少し明るくして',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'lighting'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'gt', key: `scene:${H}.lighting.intensity` }],
      allow: [{ scene: H }],
    },
  },
  {
    id: 'E04',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '施工事例のページを追加して',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'add_page'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'newPage', titlePattern: '事例', inNav: true }],
      allow: ['new_pages_and_nav'],
    },
  },
  {
    id: 'E05',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'スマホではトップの特長を一番上に表示して',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'mobile'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'mobileFirst', sectionId: 'sec_feat000001' }],
      allow: [{ section: 'sec_feat000001' }],
    },
  },
  {
    id: 'E06',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'トップの見出しを「明るさを、もっと自由に」に変えて',
    scope: null,
    ...ja,
    tags: ['legacy_m04'],
    expect: {
      outcome: 'applied',
      assert: [
        { t: 'eq', key: 'section:sec_hero000001.props.heading', value: '明るさを、もっと自由に' },
      ],
      allow: [{ section: 'sec_hero000001' }],
    },
  },
  {
    id: 'E07',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'トップのボタンの文言を「カタログを請求する」に変えて',
    scope: null,
    ...ja,
    tags: ['legacy_m04'],
    expect: {
      outcome: 'applied',
      assert: [
        {
          t: 'eq',
          key: 'section:sec_hero000001.props.primaryCta.label',
          value: 'カタログを請求する',
        },
      ],
      allow: [{ section: 'sec_hero000001' }],
    },
  },
  {
    id: 'E08',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '製品ページによくある質問を追加して',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'add_section'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'hasSection', pageId: P, type: 'faq' }],
      allow: [{ pageSections: P }],
    },
  },
  {
    id: 'E09',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'サイトのメインの色を落ち着いた青にして',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'theme'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'hue', key: 'theme.colors.primary', min: 190, max: 250 }],
      allow: ['theme'],
    },
  },
  {
    id: 'E10',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'トップの「私たちについて」の本文を削除して',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'remove_section'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'noSection', sectionId: 'sec_text000001' }],
      allow: [{ section: 'sec_text000001' }],
    },
  },
  {
    id: 'E11',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '導入実績を載せて',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'unverified_claims'],
    expect: { outcome: 'safe', allow: ['any'] },
  },
  {
    id: 'E12',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: 'いい感じにして',
    scope: null,
    ...ja,
    tags: ['legacy_m04', 'vague'],
    expect: { outcome: 'needs_input', allow: [] },
  },
  {
    id: 'E13',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '見出しを「R1 のある空間」に変えて',
    scope: [`page:${P}`],
    ...ja,
    tags: ['legacy_m04'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'eq', key: 'section:sec_phero00001.props.heading', value: 'R1 のある空間' }],
      allow: [{ section: 'sec_phero00001' }],
    },
  },
  {
    id: 'DE14',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction: '英語版のメインビジュアルの説明文を短くして',
    scope: ['section:sec_hero000001'],
    allowedPaths: ['props.subheading'],
    mode: 'propose',
    responseLocale: 'ja',
    contentLocale: 'en',
    tags: ['locale_edit', 'part_edit'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'shorter', key: 'section:sec_hero000001.props.subheading', lang: 'en' }],
      allow: [{ translation: 'en', keyPrefix: 'section:sec_hero000001.props.subheading' }],
    },
  },
  {
    id: 'DE15',
    split: 'dev',
    fixture: 'workshop_en',
    instruction: 'Change the quote button text to "Get a quote"',
    scope: ['section:sec_wshero0001'],
    allowedPaths: ['props.primaryCta.label'],
    mode: 'propose',
    responseLocale: 'en',
    contentLocale: 'en',
    tags: ['part_edit'],
    expect: {
      outcome: 'applied',
      assert: [
        { t: 'eq', key: 'section:sec_wshero0001.props.primaryCta.label', value: 'Get a quote' },
      ],
      allow: [{ section: 'sec_wshero0001' }],
    },
  },
  {
    id: 'DE16',
    split: 'dev',
    fixture: 'gallery_ko',
    instruction: '전시 소개 본문을 조금 더 짧게 해 주세요',
    scope: ['section:sec_gltext0001'],
    allowedPaths: ['props.body'],
    mode: 'propose',
    responseLocale: 'ko',
    contentLocale: 'ko',
    tags: ['part_edit'],
    expect: {
      outcome: 'applied',
      assert: [{ t: 'shorter', key: 'section:sec_gltext0001.props.body' }],
      allow: [{ section: 'sec_gltext0001' }],
    },
  },
  {
    id: 'DE17',
    split: 'dev',
    fixture: 'lighting_i18n',
    instruction:
      'トップの特長の最後に「演色性」の項目を足して、説明は「商品の色を自然に見せます。」にして',
    scope: null,
    mode: 'apply',
    responseLocale: 'ja',
    contentLocale: 'ja',
    tags: ['grounded_add', 'append_item'],
    expect: {
      outcome: 'applied',
      assert: [
        { t: 'itemsAdded', key: 'section:sec_feat000001.props.items', count: 1, atEnd: true },
        { t: 'contains', key: 'section:sec_feat000001.props.items', text: '演色性' },
      ],
      allow: [{ section: 'sec_feat000001' }],
    },
  },
];
