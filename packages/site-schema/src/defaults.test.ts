import { describe, expect, it } from 'vitest';
import { createScene, SCENE_ASSET_BUDGET, sceneBudgetWarnings } from './defaults';
import { validateDocument } from './document';
import { lightingMakerFixture } from './fixtures';

describe('演出の既定値', () => {
  it('3系統とも検証に通る設計データを作る', () => {
    const doc = lightingMakerFixture();
    for (const preset of ['product_turntable', 'scroll_explainer', 'spatial_exhibit'] as const) {
      doc.pages[0]!.scene = createScene(preset, '試験');
      expect(validateDocument(doc).ok).toBe(true);
    }
  });
});

describe('素材容量の目安', () => {
  const turntable = createScene('product_turntable', '試験');
  it('目安内なら警告しない', () => {
    expect(sceneBudgetWarnings(turntable, { size: 2 * 1024 * 1024, triangles: 50_000 })).toEqual(
      [],
    );
  });
  it('容量・PCの三角形数を超えると警告する', () => {
    const w = sceneBudgetWarnings(turntable, {
      size: SCENE_ASSET_BUDGET.product_turntable.maxBytes + 1,
      triangles: 400_000,
    });
    expect(w).toHaveLength(2);
    expect(w[0]).toContain('ファイル容量');
    expect(w[1]).toContain('PCの目安');
  });
  it('スマホの目安は画質「低」でさらに小さくなる', () => {
    expect(sceneBudgetWarnings(turntable, { size: 1, triangles: 100_000 })).toEqual([]);
    const low = { ...turntable, mobile: { quality: 'low' as const } };
    expect(sceneBudgetWarnings(low, { size: 1, triangles: 100_000 })[0]).toContain('スマホの目安');
  });
  it('空間展示は商品回転より大きな素材を許容する', () => {
    const exhibit = createScene('spatial_exhibit', '試験');
    // 空間展示のスマホは既定で画質「低」（目安 125,000）
    expect(sceneBudgetWarnings(exhibit, { size: 12 * 1024 * 1024, triangles: 120_000 })).toEqual(
      [],
    );
    expect(sceneBudgetWarnings(turntable, { size: 12 * 1024 * 1024 })[0]).toContain('ファイル容量');
  });
});
