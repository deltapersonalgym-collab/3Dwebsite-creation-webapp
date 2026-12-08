import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateDocument, MigrationError } from './index';
import { applyOps, collectAssetRefs, diffDocuments } from './index';
import { lightingMakerFixture } from './fixtures';
import { lightingMakerFixtureV1 } from './fixtures-v1';

describe('migrateDocument', () => {
  it('現行版はそのまま検証して返す', () => {
    const r = migrateDocument(lightingMakerFixture());
    expect(r.migrated).toBe(false);
    expect(r.fromVersion).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('新しすぎる版・版なし・壊れたデータを拒否する', () => {
    expect(() => migrateDocument({ ...lightingMakerFixture(), schemaVersion: 999 })).toThrow(
      MigrationError,
    );
    expect(() => migrateDocument({ pages: [] })).toThrow(MigrationError);
    expect(() => migrateDocument('x')).toThrow(MigrationError);
    expect(() => migrateDocument({ ...lightingMakerFixture(), pages: [] })).toThrow(
      /検証に合格しませんでした/,
    );
  });

  it('v1 の実データを現在の版（v3）へ移行し、3Dモデルの参照と端末別の配置を補う', () => {
    const r = migrateDocument(lightingMakerFixtureV1());
    expect(r).toMatchObject({ fromVersion: 1, migrated: true });
    expect(r.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const scene = r.document.pages[1]!.scene!;
    expect(scene.model).toEqual({
      asset: { assetId: '00000000-0000-4000-8000-0000000000a1', version: 2 },
    });
    expect(scene.display).toEqual({ desktop: 'banner', mobile: 'banner' });
    // 3Dのないページはそのまま
    expect(r.document.pages[0]!.scene).toBeUndefined();
    // 素材の利用箇所（差し替えの影響）も移行後のデータから求められる
    expect(collectAssetRefs(r.document)).toContainEqual(
      expect.objectContaining({ location: '3Dモデル', version: 2 }),
    );
  });

  it('v2 の文書は内容とURLを変えずに v3 へ移行する（既定の言語は日本語のまま、追加の言語なし）', () => {
    const v2 = { ...lightingMakerFixture(), schemaVersion: 2 };
    const r = migrateDocument(JSON.parse(JSON.stringify(v2)));
    expect(r).toMatchObject({ fromVersion: 2, migrated: true });
    const { schemaVersion: _a, ...before } = v2;
    const { schemaVersion: _b, ...after } = r.document;
    expect(after).toEqual(before);
    expect(r.document.meta.locale).toBe('ja-JP');
    expect(r.document.meta.languages).toBeUndefined();
    expect(r.document.pages.map((p) => p.slug)).toEqual(v2.pages.map((p) => p.slug));
  });

  it('移行した文書は編集でき、再度の移行は何もしない（保存→再読込）', () => {
    const { document } = migrateDocument(lightingMakerFixtureV1());
    const { document: edited } = applyOps(document, [
      { op: 'update_scene', pageId: 'pg_prod000001', changes: { motion: { rotateSpeed: 3 } } },
    ]);
    expect(diffDocuments(document, edited).map((c) => c.label)).toEqual([
      '「リングライト R1」の3D演出の回転速度を変更',
    ]);
    const again = migrateDocument(JSON.parse(JSON.stringify(edited)));
    expect(again.migrated).toBe(false);
    expect(again.document).toEqual(edited);
  });
});
