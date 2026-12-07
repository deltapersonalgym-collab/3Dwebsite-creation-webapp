import {
  CURRENT_SCHEMA_VERSION,
  type Page,
  type Section,
  type SiteDocument,
  type Theme,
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
export function createSection(type: Section['type']): Section {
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
