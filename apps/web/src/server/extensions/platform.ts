/**
 * 拡張の manifest をプラットフォームの規則で確かめる（SDK のスキーマに加えて、互換範囲・本番の宛先・
 * 公式だけの権限）。公式の拡張（プラットフォームが動かす GA4・HubSpot・Slack）の定義もここに置く。
 */
import {
  EXTENSION_API_VERSION,
  ExtensionManifest,
  isCompatibleEngine,
  OFFICIAL_ONLY_PERMISSIONS,
  validateManifest,
  type ExtensionManifestInput,
  type SubscribableEvent,
} from '@voxigon/extension-sdk';
import { PRODUCT_NAME } from '@/lib/brand';
import { getConfig } from '../config';
import { AppError } from '../errors';
import { allowLocalTargets, webhookUrlProblem } from '../forms/webhook';

export { EXTENSION_API_VERSION };

/** 保存済みの manifest を読む（保存時に検証済み。既定値を補う） */
export function storedManifest(raw: unknown): ExtensionManifest {
  return ExtensionManifest.parse(raw);
}

/** 保存済みの manifest を読む。読めなければ null（カタログ・配信で、1つの拡張の不具合を全体に広げない） */
export function readableManifest(raw: unknown): ExtensionManifest | null {
  const r = ExtensionManifest.safeParse(raw);
  return r.success ? r.data : null;
}

/** 公式の拡張の処理の種類 */
export type BuiltinKind = 'ga4' | 'hubspot_forms' | 'slack_notify';

export interface OfficialExtension {
  builtin: BuiltinKind;
  manifest: ExtensionManifestInput;
  /** 受け取るイベント（公式は Webhook を使わず、ワーカーが処理する） */
  events: SubscribableEvent[];
}

const officialPublisher = { name: `${PRODUCT_NAME}（公式）` };

export const OFFICIAL_EXTENSIONS: OfficialExtension[] = [
  {
    builtin: 'ga4',
    events: [],
    manifest: {
      manifestVersion: 1,
      id: 'voxigon.ga4',
      name: 'Google アナリティクス 4',
      version: '1.0.0',
      description:
        '公開ページに Google アナリティクス 4 の計測タグを入れます。訪問者が「同意する」を選んだ後だけ読み込み、追跡の拒否（GPC・Do Not Track）がある訪問者には読み込みません。計測の方式が「同意した訪問者だけ」のサイトで使えます。',
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['pages.measure'],
      settings: [
        {
          key: 'measurementId',
          label: '測定 ID',
          type: 'text',
          required: true,
          maxLength: 20,
          help: 'Google アナリティクスの「データストリーム」に表示される G- で始まる ID',
        },
      ],
    },
  },
  {
    builtin: 'hubspot_forms',
    events: ['form.submitted'],
    manifest: {
      manifestVersion: 1,
      id: 'voxigon.hubspot-forms',
      name: 'HubSpot に問い合わせを登録',
      version: '1.0.0',
      description:
        '公開ページのフォームの送信を、HubSpot のフォームの送信として登録します（HubSpot のフォーム送信 API。認証の鍵は不要）。送れなかったときは時間をおいて送り直し、拡張の画面で状況を確認できます。',
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['forms.read'],
      settings: [
        {
          key: 'portalId',
          label: 'ポータル ID（Hub ID）',
          type: 'text',
          required: true,
          maxLength: 20,
        },
        {
          key: 'formGuid',
          label: 'HubSpot のフォームの ID',
          type: 'text',
          required: true,
          maxLength: 36,
          help: 'HubSpot のフォームの編集画面の URL にある ID（例 1a2b3c4d-…）',
        },
        {
          key: 'fieldMap',
          label: '項目の対応（任意）',
          type: 'textarea',
          maxLength: 1000,
          help: '1行に「このサイトの項目名=HubSpot の項目名」。書かない項目は同じ名前で送ります（例 name=firstname）',
        },
      ],
    },
  },
  {
    builtin: 'slack_notify',
    events: ['form.submitted'],
    manifest: {
      manifestVersion: 1,
      id: 'voxigon.slack-notify',
      name: 'Slack に問い合わせを通知',
      version: '1.0.0',
      description:
        '公開ページのフォームの送信を Slack のチャンネルに通知します（Slack の Incoming Webhook）。既定では受付の通知だけを送り、送信内容（個人情報）は含めません。',
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['forms.read'],
      settings: [
        {
          key: 'webhookUrl',
          label: 'Incoming Webhook の URL',
          type: 'secret',
          required: true,
          help: 'Slack の「Incoming Webhooks」で作った https://hooks.slack.com/services/… の URL',
        },
        {
          key: 'includeFields',
          label: '送信内容も通知に含める（氏名・メールアドレスなどが Slack に送られます）',
          type: 'boolean',
          default: false,
        },
      ],
    },
  },
];

export const officialBySlug = (slug: string) =>
  OFFICIAL_EXTENSIONS.find((o) => o.manifest.id === slug);
export const officialByBuiltin = (b: string | null) =>
  b ? OFFICIAL_EXTENSIONS.find((o) => o.builtin === b) : undefined;

/**
 * 公開サイト・管理画面と同じホスト（同じオリジンの枠は拡張にページを操作させるため断る）。
 * 本番ではホスト名で比べる。開発・試験は手元の同じホストで別のポートの拡張のサーバーを動かすため、
 * 管理画面のホスト名はポートまで（オリジンで）比べる。
 */
function isPlatformUrl(u: URL): boolean {
  const c = getConfig();
  const app = new URL(c.APP_BASE_URL);
  const base = c.SITES_BASE_DOMAIN;
  if (u.hostname === base || u.hostname.endsWith(`.${base}`)) return true;
  if (u.hostname !== app.hostname) return false;
  return allowLocalTargets() ? u.port === app.port : true;
}

/**
 * 提出された manifest を検証する（SDK のスキーマ・公式だけの権限・互換範囲・宛先）。
 * @throws AppError 422 manifest_invalid（項目ごとの問題つき）・incompatible_engine
 */
export function checkSubmittedManifest(raw: unknown): ExtensionManifest {
  const r = validateManifest(raw);
  if (!r.ok)
    throw new AppError(422, 'manifest_invalid', 'manifest に問題があります', { issues: r.issues });
  const m = r.manifest;
  const issues: { path: string; message: string }[] = [];
  for (const [i, p] of m.permissions.entries()) {
    if (OFFICIAL_ONLY_PERMISSIONS.includes(p))
      issues.push({ path: `permissions.${i}`, message: `${p} は公式の拡張だけが使えます` });
  }
  const allowLocal = allowLocalTargets();
  const urls: [string, string][] = [
    ...(m.webhook ? ([['webhook.url', m.webhook.url]] as [string, string][]) : []),
    ...m.blocks.map((b, i) => [`blocks.${i}.url`, b.url] as [string, string]),
  ];
  for (const [path, url] of urls) {
    const problem = webhookUrlProblem(url, allowLocal);
    if (problem) issues.push({ path, message: problem });
    else if (isPlatformUrl(new URL(url)))
      issues.push({
        path,
        message:
          'このプラットフォームのホスト名は使えません（拡張のサーバーの URL を指定してください）',
      });
  }
  if (issues.length > 0)
    throw new AppError(422, 'manifest_invalid', 'manifest に問題があります', { issues });
  if (!isCompatibleEngine(m.engine))
    throw new AppError(
      422,
      'incompatible_engine',
      `この版は拡張 API ${EXTENSION_API_VERSION} と互換ではありません（engine: ${m.engine}）。engine を ^1.0.0 のように、この版を含む範囲にしてください`,
      { engine: m.engine, apiVersion: EXTENSION_API_VERSION },
    );
  return m;
}
