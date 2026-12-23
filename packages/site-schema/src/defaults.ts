import {
  CURRENT_SCHEMA_VERSION,
  type BasicSectionType,
  type Page,
  type Section,
  type SiteDocument,
  type Theme,
  type Scene,
  type ScenePreset,
} from './document';
import { newId } from './ids';
import { TAG_OF_LANG, type SiteLang } from './languages';

/** 新しい部品・ページの仮の文（サイトの既定の言語で入れる） */
const D = {
  ja: {
    heading: '見出しを入力',
    body: '本文を入力',
    features: '特長',
    feature1: '特長1',
    specs: '仕様',
    specItem: '項目',
    cases: '事例',
    contact: 'お問い合わせ',
    name: 'お名前',
    email: 'メールアドレス',
    message: 'お問い合わせ内容',
    submit: '送信する',
    success: '送信しました。担当者よりご連絡します。',
    faq: 'よくある質問',
    home: 'トップ',
    alt: (s: string) => `${s}の3D表示`,
    steps: ['全体', '側面', '上から'],
    hotspots: ['展示の見どころ', 'お問い合わせ'],
  },
  en: {
    heading: 'Add a heading',
    body: 'Add text',
    features: 'Features',
    feature1: 'Feature 1',
    specs: 'Specifications',
    specItem: 'Item',
    cases: 'Case studies',
    contact: 'Contact us',
    name: 'Name',
    email: 'Email',
    message: 'Message',
    submit: 'Send',
    success: 'Thank you. We will get back to you shortly.',
    faq: 'FAQ',
    home: 'Home',
    alt: (s: string) => `3D view of ${s}`,
    steps: ['Overview', 'Side', 'From above'],
    hotspots: ['Highlights', 'Contact us'],
  },
  ko: {
    heading: '제목을 입력하세요',
    body: '본문을 입력하세요',
    features: '특징',
    feature1: '특징 1',
    specs: '사양',
    specItem: '항목',
    cases: '사례',
    contact: '문의하기',
    name: '이름',
    email: '이메일',
    message: '문의 내용',
    submit: '보내기',
    success: '전송했습니다. 담당자가 연락드리겠습니다.',
    faq: '자주 묻는 질문',
    home: '홈',
    alt: (s: string) => `${s} 3D 보기`,
    steps: ['전체', '측면', '위에서'],
    hotspots: ['전시 포인트', '문의하기'],
  },
} as const;

export const DEFAULT_THEME: Theme = {
  colors: {
    primary: '#1f5eff',
    secondary: '#0f172a',
    background: '#ffffff',
    surface: '#f4f6fa',
    text: '#111827',
    mutedText: '#4b5563',
  },
  typography: { headingFont: 'gothic', bodyFont: 'gothic', baseSize: 16 },
  radius: 12,
  spacing: 'regular',
};

/** 新しいセクションの初期値（管理画面の「セクションを追加」用）。 */
export function createSection(type: BasicSectionType, lang: SiteLang = 'ja'): Section {
  const id = newId('section');
  const t = D[lang];
  switch (type) {
    case 'hero':
      return { id, type, props: { heading: t.heading, subheading: '' } };
    case 'text':
      return { id, type, props: { heading: '', body: t.body } };
    case 'features':
      return {
        id,
        type,
        props: { heading: t.features, items: [{ id: newId('item'), title: t.feature1, body: '' }] },
      };
    case 'specs':
      return {
        id,
        type,
        props: { heading: t.specs, rows: [{ id: newId('item'), label: t.specItem, value: '' }] },
      };
    case 'gallery':
      return { id, type, props: { heading: '', images: [] } };
    case 'cases':
      return { id, type, props: { heading: t.cases, items: [] } };
    case 'cta':
      return {
        id,
        type,
        props: {
          heading: t.contact,
          primary: {
            label: t.contact,
            action: { type: 'email', address: 'info@example.com' },
          },
        },
      };
    case 'contact_form':
      return {
        id,
        type,
        props: {
          heading: t.contact,
          purpose: 'inquiry',
          fields: [
            { id: newId('field'), name: 'name', label: t.name, type: 'text', required: true },
            {
              id: newId('field'),
              name: 'email',
              label: t.email,
              type: 'email',
              required: true,
            },
            {
              id: newId('field'),
              name: 'message',
              label: t.message,
              type: 'textarea',
              required: true,
            },
          ],
          submitLabel: t.submit,
          successMessage: t.success,
        },
      };
    case 'faq':
      return { id, type, props: { heading: t.faq, items: [] } };
  }
}

/** 拡張のブロックを作る（管理画面の「拡張のブロックを追加」用。導入済みの拡張の manifest から） */
export function createExtensionBlockSection(input: {
  extensionId: string;
  blockId: string;
  name: string;
  settings?: Record<string, string | number | boolean>;
}): Section {
  return {
    id: newId('section'),
    type: 'extension_block',
    props: {
      extensionId: input.extensionId,
      blockId: input.blockId,
      name: input.name.slice(0, 200),
      settings: input.settings ?? {},
      fallback: { heading: input.name.slice(0, 200), text: '' },
    },
  };
}

export function createPage(input: {
  title: string;
  slug: string;
  kind: Page['kind'];
  lang?: SiteLang;
}): Page {
  return {
    id: newId('page'),
    slug: input.slug,
    title: input.title,
    kind: input.kind,
    sections: [
      { ...createSection('hero', input.lang), props: { heading: input.title } } as Section,
    ],
  };
}

/** 新規サイトの初期文書。トップページ1枚。 */
export function createStarterDocument(input: {
  name: string;
  timezone?: string;
  currency?: string;
  /** 既定の言語（原文の言語）。省略時は日本語 */
  lang?: SiteLang;
}): SiteDocument {
  const lang = input.lang ?? 'ja';
  const home: Page = {
    id: newId('page'),
    slug: '',
    title: D[lang].home,
    kind: 'home',
    sections: [
      { id: newId('section'), type: 'hero', props: { heading: input.name, subheading: '' } },
    ],
  };
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: {
      name: input.name,
      locale: TAG_OF_LANG[lang],
      timezone: input.timezone ?? 'Asia/Tokyo',
      currency: input.currency ?? 'JPY',
    },
    theme: structuredClone(DEFAULT_THEME),
    navigation: { items: [{ id: newId('nav'), label: D[lang].home, pageId: home.id }] },
    pages: [home],
  };
}

/**
 * 3系統の演出の既定値。各系統の構図・カメラ・照明・動き・モバイル時の扱いを定める。
 * 数値は正規化したモデル（外接球の半径1）に対する値。
 */
export function createScene(preset: ScenePreset, subject: string, lang: SiteLang = 'ja'): Scene {
  const t = D[lang];
  const alt = t.alt(subject);
  switch (preset) {
    case 'product_turntable':
      return {
        id: newId('scene'),
        preset,
        alt,
        display: { desktop: 'split', mobile: 'banner' },
        camera: { fov: 35, distance: 4, height: 0.6 },
        lighting: { preset: 'studio', intensity: 1.1 },
        motion: { autoRotate: true, rotateSpeed: 6, scrollLinked: false },
        background: { color: '#f4f4f5' },
        mobile: { quality: 'medium', distance: 4.2 },
      };
    case 'scroll_explainer':
      return {
        id: newId('scene'),
        preset,
        alt,
        display: { desktop: 'banner', mobile: 'banner' },
        camera: { fov: 40, distance: 3.4, height: 0.6 },
        lighting: { preset: 'cool', intensity: 1 },
        motion: { autoRotate: false, rotateSpeed: 0, scrollLinked: true },
        background: { color: '#eef2f7' },
        steps: [
          {
            id: newId('item'),
            caption: t.steps[0],
            camera: { azimuth: 30, elevation: 15, distance: 3.4 },
          },
          {
            id: newId('item'),
            caption: t.steps[1],
            camera: { azimuth: 110, elevation: 5, distance: 2.6 },
          },
          {
            id: newId('item'),
            caption: t.steps[2],
            camera: { azimuth: 200, elevation: 55, distance: 3 },
          },
        ],
        mobile: { quality: 'medium' },
      };
    case 'spatial_exhibit':
      return {
        id: newId('scene'),
        preset,
        alt,
        display: { desktop: 'banner', mobile: 'banner' },
        camera: { fov: 50, distance: 5.5, height: 1.4 },
        lighting: { preset: 'warm', intensity: 1 },
        motion: { autoRotate: true, rotateSpeed: 1.5, scrollLinked: false },
        background: { color: '#ede7df' },
        hotspots: [
          { id: newId('item'), label: t.hotspots[0], position: [0.6, 1.1, 0.4] },
          { id: newId('item'), label: t.hotspots[1], position: [-0.8, 0.6, 0.2] },
        ],
        mobile: { quality: 'low', distance: 6.5 },
      };
  }
}

export const SCENE_PRESET_LABELS: Record<ScenePreset, string> = {
  product_turntable: '商品回転',
  scroll_explainer: 'スクロール解説',
  spatial_exhibit: '空間展示',
};

/**
 * 演出ごとの素材容量の目安。超えても保存はできるが、管理画面で警告する。
 * スマホは回線と描画性能を考えて三角形数を小さくする（画質「低」はさらに半分）。
 */
export const SCENE_ASSET_BUDGET: Record<
  ScenePreset,
  { maxBytes: number; maxTriangles: number; mobileMaxTriangles: number }
> = {
  product_turntable: {
    maxBytes: 8 * 1024 * 1024,
    maxTriangles: 300_000,
    mobileMaxTriangles: 150_000,
  },
  scroll_explainer: {
    maxBytes: 10 * 1024 * 1024,
    maxTriangles: 400_000,
    mobileMaxTriangles: 150_000,
  },
  spatial_exhibit: {
    maxBytes: 15 * 1024 * 1024,
    maxTriangles: 600_000,
    mobileMaxTriangles: 250_000,
  },
};

/** 選んだ 3D モデルが演出の目安を超えていれば、利用者向けの警告文を返す */
export function sceneBudgetWarnings(
  scene: Pick<Scene, 'preset' | 'mobile'>,
  model: { size: number; triangles?: number },
): string[] {
  const b = SCENE_ASSET_BUDGET[scene.preset];
  const out: string[] = [];
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;
  if (model.size > b.maxBytes)
    out.push(
      `ファイル容量 ${mb(model.size)} が目安（${mb(b.maxBytes)}）を超えています。表示までの時間が長くなります`,
    );
  if (model.triangles !== undefined) {
    const mobileMax =
      scene.mobile?.quality === 'low' ? b.mobileMaxTriangles / 2 : b.mobileMaxTriangles;
    if (model.triangles > b.maxTriangles)
      out.push(
        `三角形 ${model.triangles.toLocaleString('ja-JP')} がPCの目安（${b.maxTriangles.toLocaleString('ja-JP')}）を超えています`,
      );
    else if (model.triangles > mobileMax)
      out.push(
        `三角形 ${model.triangles.toLocaleString('ja-JP')} がスマホの目安（${mobileMax.toLocaleString('ja-JP')}）を超えています。スマホでは代替画像の表示も検討してください`,
      );
  }
  return out;
}
