import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, migrateDocument, MigrationError } from './index';
import { lightingMakerFixture } from './fixtures';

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
});
