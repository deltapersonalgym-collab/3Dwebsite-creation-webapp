import { describe, expect, it } from 'vitest';
import {
  applyOps,
  createScene,
  createStarterDocument,
  BASIC_SECTION_TYPES,
  createExtensionBlockSection,
  createSection,
  HEADING_FONTS,
  SECTION_TYPES,
  SiteDocument,
  SYSTEM_FONTS,
  TEXT_FONTS,
  validateDocument,
} from './index';
import { lightingMakerFixture } from './fixtures';

describe('SiteDocument', () => {
  it('固定文書と初期文書が検証に合格する', () => {
    expect(validateDocument(lightingMakerFixture()).ok).toBe(true);
    expect(validateDocument(createStarterDocument({ name: 'テスト' })).ok).toBe(true);
  });

  it('全種類のセクション初期値がスキーマに合う', () => {
    expect(SECTION_TYPES).toEqual([...BASIC_SECTION_TYPES, 'extension_block']);
    for (const type of BASIC_SECTION_TYPES) {
      const doc = createStarterDocument({ name: 'x' });
      doc.pages[0]!.sections.push(createSection(type));
      const r = validateDocument(doc);
      expect(r.ok, `${type}: ${JSON.stringify(!r.ok && r.issues)}`).toBe(true);
    }
  });

  it('拡張のブロックは拡張の id・ブロックの id・代わりの表示を持ち、代わりのリンク先も検査する', () => {
    const doc = createStarterDocument({ name: 'x' });
    const block = createExtensionBlockSection({
      extensionId: 'acme.business-calendar',
      blockId: 'calendar',
      name: '営業カレンダー',
      settings: { months: 2, showHolidays: true },
    });
    doc.pages[0]!.sections.push(block);
    expect(validateDocument(doc).ok).toBe(true);
    const bad = structuredClone(doc);
    const s = bad.pages[0]!.sections.at(-1)!;
    if (s.type !== 'extension_block') throw new Error('型');
    s.props.extensionId = 'Not An Id';
    s.props.fallback.link = { label: '詳しく', action: { type: 'page', pageId: 'pg_missing0001' } };
    const r = validateDocument(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const paths = r.issues.map((i) => i.path);
      expect(paths.some((p) => p.endsWith('props.extensionId'))).toBe(true);
    }
    const bad2 = structuredClone(doc);
    const s2 = bad2.pages[0]!.sections.at(-1)!;
    if (s2.type !== 'extension_block') throw new Error('型');
    s2.props.fallback.link = {
      label: '詳しく',
      action: { type: 'page', pageId: 'pg_missing0001' },
    };
    const r2 = validateDocument(bad2);
    expect(r2.ok).toBe(false);
    if (!r2.ok)
      expect(r2.issues.map((i) => i.path)).toContain(
        `pages.0.sections.${doc.pages[0]!.sections.length - 1}.props.fallback.link.action`,
      );
  });

  it('ID重複・URL重複・存在しないリンク・トップページなしを検出する', () => {
    const doc = lightingMakerFixture();
    doc.pages[1]!.sections[0]!.id = 'sec_hero000001';
    doc.pages[1]!.slug = '';
    doc.navigation.items.push({ id: 'nav_xxxx000001', label: 'x', pageId: 'pg_none000001' });
    const r = validateDocument(doc);
    expect(r.ok).toBe(false);
    const messages = !r.ok ? r.issues.map((i) => i.message).join('\n') : '';
    expect(messages).toContain('要素IDが重複');
    expect(messages).toContain('URLが重複');
    expect(messages).toContain('存在しないページへのナビゲーション');

    const noHome = lightingMakerFixture();
    noHome.pages[0]!.slug = 'top';
    expect(SiteDocument.safeParse(noHome).success).toBe(false);
  });

  it('許可されていないシーン部品・http以外のURLを拒否する', () => {
    const doc = lightingMakerFixture() as unknown as { pages: { scene?: { preset: string } }[] };
    doc.pages[1]!.scene!.preset = 'custom_code';
    expect(validateDocument(doc).ok).toBe(false);

    const js = lightingMakerFixture();
    (js.pages[0]!.sections[0]!.props as { primaryCta: unknown }).primaryCta = {
      label: 'x',
      action: { type: 'url', href: 'javascript:alert(1)' },
    };
    expect(validateDocument(js).ok).toBe(false);
  });
});

describe('typefaces', () => {
  const typography = (headingFont: string, bodyFont: string) => {
    const doc = createStarterDocument({ name: 'x' });
    Object.assign(doc.theme.typography, { headingFont, bodyFont });
    const result = validateDocument(doc);
    return result.ok || result.issues.map((i) => i.path);
  };

  it('of a new site are those of the device', () => {
    const { headingFont, bodyFont } = createStarterDocument({ name: 'x' }).theme.typography;
    expect([headingFont, bodyFont]).toEqual(['gothic', 'gothic']);
  });

  it('can be any set, but only a readable one for paragraphs', () => {
    for (const font of [...SYSTEM_FONTS, ...TEXT_FONTS]) expect(typography(font, font)).toBe(true);
    for (const font of HEADING_FONTS) {
      expect(typography(font, 'zen-kaku')).toBe(true);
      expect(typography('zen-kaku', font)).toEqual(['theme.typography.bodyFont']);
    }
    expect(typography('comic', 'gothic')).toEqual(['theme.typography.headingFont']);
  });
});

describe('3系統の演出の既定値', () => {
  it.each(['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const)(
    '%s をページに設定しても検証に合格する',
    (preset) => {
      const doc = lightingMakerFixture();
      const { document } = applyOps(doc, [
        { op: 'set_scene', pageId: 'pg_home000001', scene: createScene(preset, 'リングライト') },
      ]);
      expect(validateDocument(document).ok).toBe(true);
      expect(document.pages[0]!.scene!.preset).toBe(preset);
    },
  );
});
