/**
 * 営業カレンダーの manifest。拡張のサーバーを置く URL（publicUrl）に合わせて作る。
 *
 * - 1.0.0：公開ページにカレンダーのブロックを出し、公開されたら公開ページの一覧を受け取る
 * - 1.1.0：確認済みの事業情報から「営業時間」を読み、カレンダーの下に出す（facts.read を追加で求める）
 */
import {
  compareVersions,
  defineManifest,
  type ExtensionManifestInput,
} from '@voxigon/extension-sdk';

export const EXTENSION_ID = 'example.business-calendar';
export const LATEST_VERSION = '1.1.0';

export function buildManifest(opts: {
  publicUrl: string;
  version?: string;
  extensionId?: string;
}): ExtensionManifestInput {
  const base = opts.publicUrl.replace(/\/+$/, '');
  const version = opts.version ?? LATEST_VERSION;
  const withFacts = compareVersions(version, '1.1.0') >= 0;
  return defineManifest({
    manifestVersion: 1,
    id: opts.extensionId ?? EXTENSION_ID,
    name: '営業カレンダー',
    version,
    description:
      '営業日と休業日のカレンダーを公開ページに表示します。休業の曜日と年末年始などの休業日を設定できます。',
    publisher: { name: 'サンプル提供者', url: 'https://example.com' },
    engine: '^1.0.0',
    permissions: withFacts
      ? ['site.read', 'pages.embed', 'facts.read']
      : ['site.read', 'pages.embed'],
    webhook: { url: `${base}/hooks`, events: ['site.published'] },
    settings: [
      {
        key: 'closedWeekdays',
        label: '定休日',
        type: 'select',
        options: [
          { value: 'sat_sun', label: '土曜・日曜' },
          { value: 'sun', label: '日曜' },
          { value: 'none', label: 'なし' },
        ],
        default: 'sat_sun',
      },
      {
        key: 'holidays',
        label: 'そのほかの休業日',
        type: 'textarea',
        help: '1行に1日、2026-12-29 の形で書きます',
        maxLength: 1000,
      },
      { key: 'note', label: 'カレンダーの下の注記', type: 'text', maxLength: 100 },
    ],
    blocks: [
      {
        id: 'calendar',
        name: '営業カレンダー',
        description: '今月から指定した月数の営業日・休業日',
        url: `${base}/blocks/calendar`,
        height: 360,
        settings: [
          { key: 'title', label: '見出し', type: 'text', maxLength: 40, default: '営業カレンダー' },
          { key: 'months', label: '表示する月数', type: 'number', min: 1, max: 3, default: 2 },
        ],
      },
    ],
    support: { url: 'https://example.com/support' },
    privacyPolicyUrl: 'https://example.com/privacy',
  });
}
