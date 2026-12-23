import type { AssetRef, SiteDocument } from './document';

export interface AssetUse {
  assetId: string;
  /** 固定された版。undefined は「最新版を使う」（差し替えの影響を受ける） */
  version?: number;
  pageId?: string;
  pageTitle?: string;
  sectionId?: string;
  location: string;
}

/** 設計データ内の素材参照を列挙する（差し替えの影響確認・公開時の同梱に使う）。 */
export function collectAssetRefs(doc: SiteDocument): AssetUse[] {
  const out: AssetUse[] = [];
  const push = (ref: AssetRef | undefined, use: Omit<AssetUse, 'assetId' | 'version'>) => {
    if (ref) out.push({ assetId: ref.assetId, version: ref.version, ...use });
  };
  push(doc.theme.logo, { location: 'ロゴ' });
  push(doc.theme.icon, { location: 'サイトのアイコン' });
  for (const page of doc.pages) {
    const at = { pageId: page.id, pageTitle: page.title };
    push(page.scene?.model?.asset, { ...at, location: '3Dモデル' });
    push(page.scene?.fallbackImage, { ...at, location: '3Dの代替画像' });
    for (const o of page.scene?.objects ?? []) {
      if (o.source.kind === 'model') push(o.source.asset, { ...at, location: '3Dの物' });
      push(o.image, { ...at, location: '3Dの物に貼る画像' });
    }
    for (const s of page.sections) {
      const sec = { ...at, sectionId: s.id };
      if (s.style?.background?.kind === 'image')
        push(s.style.background.asset, { ...sec, location: '背景の画像' });
      if (s.type === 'hero') push(s.props.media, { ...sec, location: 'メインビジュアル' });
      if (s.type === 'gallery')
        s.props.images.forEach((img) => push(img.asset, { ...sec, location: 'ギャラリー' }));
      if (s.type === 'cases')
        s.props.items.forEach((it) => push(it.image, { ...sec, location: '事例画像' }));
    }
  }
  return out;
}
