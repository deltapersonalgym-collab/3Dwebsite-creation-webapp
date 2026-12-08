import {
  collectAssetRefs,
  SiteDocument as SiteDocumentSchema,
  type SiteDocument,
} from '@mirai/site-schema';
import type { Asset, AssetVersion, PublishCheck } from '../db/schema';

export interface AssetLookupEntry {
  asset: Pick<Asset, 'id' | 'name' | 'kind' | 'rights' | 'currentVersion' | 'deletedAt'>;
  versions: Map<number, AssetVersion>;
}

/** 参照された素材の版（版の固定がなければ現在の版） */
export function resolveVersion(
  entry: AssetLookupEntry | undefined,
  version: number | undefined,
): AssetVersion | undefined {
  if (!entry || entry.asset.deletedAt) return undefined;
  return entry.versions.get(version ?? entry.asset.currentVersion);
}

/**
 * 公開前検査。error があれば公開版を作らない（配信中の公開版はそのまま）。
 * warning は公開できるが、画面で確認してもらう。
 */
export function runPublishChecks(
  doc: SiteDocument,
  lookup: (assetId: string) => AssetLookupEntry | undefined,
): PublishCheck[] {
  const checks: PublishCheck[] = [];
  const parsed = SiteDocumentSchema.safeParse(doc);
  if (!parsed.success) {
    for (const issue of parsed.error.issues.slice(0, 10)) {
      checks.push({
        level: 'error',
        code: 'document_invalid',
        message: `設計データに誤りがあります（${issue.path.join('.')}）: ${issue.message}`,
      });
    }
    return checks;
  }

  const rightsWarned = new Set<string>();
  for (const use of collectAssetRefs(doc)) {
    const at = { pageId: use.pageId, sectionId: use.sectionId };
    const where = use.pageTitle ? `「${use.pageTitle}」の${use.location}` : use.location;
    const entry = lookup(use.assetId);
    if (!entry || entry.asset.deletedAt) {
      checks.push({
        level: 'error',
        code: 'asset_missing',
        message: `${where}の素材が見つかりません（削除された可能性があります）。素材を選び直してください`,
        ...at,
      });
      continue;
    }
    const version = resolveVersion(entry, use.version);
    if (!version) {
      checks.push({
        level: 'error',
        code: 'asset_version_missing',
        message: `${where}の素材「${entry.asset.name}」の版 ${use.version} がありません`,
        ...at,
      });
      continue;
    }
    const expected = use.location === '3Dモデル' ? 'model' : 'image';
    if (entry.asset.kind !== expected) {
      checks.push({
        level: 'error',
        code: 'asset_kind',
        message: `${where}に${expected === 'model' ? '3Dモデル' : '画像'}以外の素材「${entry.asset.name}」が指定されています`,
        ...at,
      });
    }
    if (entry.asset.rights === 'unknown' && !rightsWarned.has(entry.asset.id)) {
      rightsWarned.add(entry.asset.id);
      checks.push({
        level: 'warning',
        code: 'asset_rights_unknown',
        message: `素材「${entry.asset.name}」の権利が未確認です。公開してよいか確認してください`,
        ...at,
      });
    }
  }

  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type === 'contact_form') {
        checks.push({
          level: 'warning',
          code: 'form_not_connected',
          message: `「${page.title}」のフォームはまだ送信先に接続されていません。公開ページでは「送信できない」旨を表示します`,
          pageId: page.id,
          sectionId: s.id,
        });
      }
    }
  }
  return checks;
}

export function hasErrors(checks: PublishCheck[]): boolean {
  return checks.some((c) => c.level === 'error');
}
