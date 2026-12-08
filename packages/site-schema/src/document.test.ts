import { describe, expect, it } from 'vitest';
import {
  applyOps,
  createScene,
  createStarterDocument,
  createSection,
  SECTION_TYPES,
  SiteDocument,
  validateDocument,
} from './index';
import { lightingMakerFixture } from './fixtures';

describe('SiteDocument', () => {
  it('固定文書と初期文書が検証に合格する', () => {
    expect(validateDocument(lightingMakerFixture()).ok).toBe(true);
    expect(validateDocument(createStarterDocument({ name: 'テスト' })).ok).toBe(true);
  });

  it('全種類のセクション初期値がスキーマに合う', () => {
    for (const type of SECTION_TYPES) {
      const doc = createStarterDocument({ name: 'x' });
      doc.pages[0]!.sections.push(createSection(type));
      const r = validateDocument(doc);
      expect(r.ok, `${type}: ${JSON.stringify(!r.ok && r.issues)}`).toBe(true);
    }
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
