import type { MessageKey, Translate } from './t';

/** collectAssetRefs() names the places of a file in Japanese, and so does usageOf() */
const PLACES: Record<string, MessageKey> = {
  ロゴ: 'content.assets.place.logo',
  サイトのアイコン: 'content.assets.place.icon',
  '3Dモデル': 'content.assets.place.model',
  '3Dの代替画像': 'content.assets.place.poster',
  '3Dの物': 'content.assets.place.object',
  '3Dの物に貼る画像': 'content.assets.place.picture',
  背景の画像: 'content.assets.place.background',
  メインビジュアル: 'content.assets.place.hero',
  ギャラリー: 'content.assets.place.gallery',
  事例画像: 'content.assets.place.cases',
  フォームで送る資料: 'content.assets.place.form',
  公開中のフォームで送る資料: 'content.assets.place.onlineForm',
  下書き: 'content.assets.place.draft',
};

/** Where a site uses a file, in the language of the screen */
export function assetPlace(t: Translate, location: string): string {
  const key = PLACES[location];
  return key ? t(key) : location;
}
