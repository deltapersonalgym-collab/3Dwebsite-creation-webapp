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
export function createSection(type: BasicSectionType): Section {
  const id = newId('section');
  switch (type) {
    case 'hero':
      return { id, type, props: { heading: '見出しを入力', subheading: '' } };
    case 'text':
      return { id, type, props: { heading: '', body: '本文を入力' } };
    case 'features':
      return {
        id,
        type,
        props: { heading: '特長', items: [{ id: newId('item'), title: '特長1', body: '' }] },
      };
    case 'specs':
      return {
        id,
        type,
        props: { heading: '仕様', rows: [{ id: newId('item'), label: '項目', value: '' }] },
      };
    case 'gallery':
      return { id, type, props: { heading: '', images: [] } };
    case 'cases':
      return { id, type, props: { heading: '事例', items: [] } };
    case 'cta':
      return {
        id,
        type,
        props: {
          heading: 'お問い合わせ',
          primary: {
            label: 'お問い合わせ',
            action: { type: 'email', address: 'info@example.com' },
          },
        },
      };
    case 'contact_form':
      return {
        id,
        type,
        props: {
          heading: 'お問い合わせ',
          purpose: 'inquiry',
          fields: [
            { id: newId('field'), name: 'name', label: 'お名前', type: 'text', required: true },
            {
              id: newId('field'),
              name: 'email',
              label: 'メールアドレス',
              type: 'email',
              required: true,
            },
            {
              id: newId('field'),
              name: 'message',
              label: 'お問い合わせ内容',
              type: 'textarea',
              required: true,
            },
          ],
          submitLabel: '送信する',
          successMessage: '送信しました。担当者よりご連絡します。',
        },
      };
    case 'faq':
      return { id, type, props: { heading: 'よくある質問', items: [] } };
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

export function createPage(input: { title: string; slug: string; kind: Page['kind'] }): Page {
  return {
    id: newId('page'),
    slug: input.slug,
    title: input.title,
    kind: input.kind,
    sections: [{ ...createSection('hero'), props: { heading: input.title } } as Section],
  };
}

/** 新規サイトの初期文書。トップページ1枚。 */
export function createStarterDocument(input: {
  name: string;
  timezone?: string;
  currency?: string;
}): SiteDocument {
  const home: Page = {
    id: newId('page'),
    slug: '',
    title: 'トップ',
    kind: 'home',
    sections: [
      { id: newId('section'), type: 'hero', props: { heading: input.name, subheading: '' } },
    ],
  };
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    meta: {
      name: input.name,
      locale: 'ja-JP',
      timezone: input.timezone ?? 'Asia/Tokyo',
      currency: input.currency ?? 'JPY',
    },
    theme: structuredClone(DEFAULT_THEME),
    navigation: { items: [{ id: newId('nav'), label: 'トップ', pageId: home.id }] },
    pages: [home],
  };
}

/**
 * 3系統の演出の既定値。各系統の構図・カメラ・照明・動き・モバイル時の扱いを定める。
 * 数値は正規化したモデル（外接球の半径1）に対する値。
 */
export function createScene(preset: ScenePreset, subject: string): Scene {
  const alt = `${subject}の3D表示`;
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
            caption: '全体',
            camera: { azimuth: 30, elevation: 15, distance: 3.4 },
          },
          {
            id: newId('item'),
            caption: '側面',
            camera: { azimuth: 110, elevation: 5, distance: 2.6 },
          },
          {
            id: newId('item'),
            caption: '上から',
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
          { id: newId('item'), label: '展示の見どころ', position: [0.6, 1.1, 0.4] },
          { id: newId('item'), label: 'お問い合わせ', position: [-0.8, 0.6, 0.2] },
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
