import {
  CURRENT_SCHEMA_VERSION,
  SiteDocument,
  type SiteDocument as SiteDocumentT,
} from './document';
import { isPlainObject } from './paths';

/**
 * 旧版の設計データを現在の版へ移行する。
 * migrations[n] は版 n の文書を版 n+1 へ変換する。新しい版を追加するときは、
 * 旧版の実データ（fixtures）を残し、移行後の検証と再公開を試験する。
 */
type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;
export const migrations: Record<number, Migration> = {
  /** v1 → v2: scene.model（素材参照）を { asset } で包み、端末別の配置 display を既定値で補う */
  1: (doc) => ({
    ...doc,
    pages: (Array.isArray(doc.pages) ? doc.pages : []).map((page: unknown) => {
      if (!isPlainObject(page) || !isPlainObject(page.scene)) return page;
      const { model, ...scene } = page.scene;
      return {
        ...page,
        scene: {
          ...scene,
          ...(model !== undefined ? { model: { asset: model } } : {}),
          display: { desktop: 'banner', mobile: 'banner' },
        },
      };
    }),
  }),
  /** v2 → v3: 多言語の項目（すべて任意）を追加。既定の言語は従来どおり日本語（ja-JP）で、内容と URL は変わらない */
  2: (doc) => doc,
};

export class MigrationError extends Error {
  constructor(
    message: string,
    public readonly issues?: unknown,
  ) {
    super(message);
    this.name = 'MigrationError';
  }
}

export function migrateDocument(raw: unknown): {
  document: SiteDocumentT;
  fromVersion: number;
  migrated: boolean;
} {
  if (!isPlainObject(raw)) throw new MigrationError('設計データがオブジェクトではありません');
  const fromVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : NaN;
  if (!Number.isInteger(fromVersion) || fromVersion < 1)
    throw new MigrationError('schemaVersion がありません');
  if (fromVersion > CURRENT_SCHEMA_VERSION) {
    throw new MigrationError(`この版のアプリより新しい設計データです（v${fromVersion}）`);
  }
  let doc: Record<string, unknown> = JSON.parse(JSON.stringify(raw));
  for (let v = fromVersion; v < CURRENT_SCHEMA_VERSION; v++) {
    const m = migrations[v];
    if (!m) throw new MigrationError(`v${v} から v${v + 1} への移行がありません`);
    doc = { ...m(doc), schemaVersion: v + 1 };
  }
  const parsed = SiteDocument.safeParse(doc);
  if (!parsed.success) {
    throw new MigrationError(
      `v${fromVersion} からの移行結果が検証に合格しませんでした`,
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return { document: parsed.data, fromVersion, migrated: fromVersion !== CURRENT_SCHEMA_VERSION };
}
