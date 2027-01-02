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
  type ManifestProblem,
  type ProblemParams,
  type SubscribableEvent,
} from '@voxigon/extension-sdk';
import { OFFICIAL_TEXTS } from '@/i18n/official-extensions';
import { PRODUCT_NAME } from '@/lib/brand';
import { getConfig } from '../config';
import { refusal } from '../i18n-errors';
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

const text = OFFICIAL_TEXTS.ja;

export const OFFICIAL_EXTENSIONS: OfficialExtension[] = [
  {
    builtin: 'ga4',
    events: [],
    manifest: {
      manifestVersion: 1,
      id: 'voxigon.ga4',
      name: text['voxigon.ga4'].name,
      version: '1.0.0',
      description: text['voxigon.ga4'].description,
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['pages.measure'],
      settings: [
        {
          key: 'measurementId',
          ...text['voxigon.ga4'].fields.measurementId,
          type: 'text',
          required: true,
          maxLength: 20,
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
      name: text['voxigon.hubspot-forms'].name,
      version: '1.0.0',
      description: text['voxigon.hubspot-forms'].description,
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['forms.read'],
      settings: [
        {
          key: 'portalId',
          ...text['voxigon.hubspot-forms'].fields.portalId,
          type: 'text',
          required: true,
          maxLength: 20,
        },
        {
          key: 'formGuid',
          ...text['voxigon.hubspot-forms'].fields.formGuid,
          type: 'text',
          required: true,
          maxLength: 36,
        },
        {
          key: 'fieldMap',
          ...text['voxigon.hubspot-forms'].fields.fieldMap,
          type: 'textarea',
          maxLength: 1000,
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
      name: text['voxigon.slack-notify'].name,
      version: '1.0.0',
      description: text['voxigon.slack-notify'].description,
      publisher: officialPublisher,
      engine: '^1.0.0',
      permissions: ['forms.read'],
      settings: [
        {
          key: 'webhookUrl',
          ...text['voxigon.slack-notify'].fields.webhookUrl,
          type: 'secret',
          required: true,
        },
        {
          key: 'includeFields',
          ...text['voxigon.slack-notify'].fields.includeFields,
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

/** Why a manifest is refused at a place. The page of the developers words it (`extend.developer.problem`) */
export interface ManifestRefusal {
  /** Empty: the manifest as a whole */
  path: string;
  code:
    | ManifestProblem
    | 'json'
    | 'official_only'
    | 'internal_host'
    | 'platform_host'
    | 'engine_range';
  params?: ProblemParams;
}

/**
 * 提出された manifest を検証する（SDK のスキーマ・公式だけの権限・互換範囲・宛先）。
 * @throws AppError 422 manifest_invalid（項目ごとの問題つき）・incompatible_engine
 */
export function checkSubmittedManifest(raw: unknown): ExtensionManifest {
  const r = validateManifest(raw);
  if (!r.ok)
    throw refusal(422, 'manifest_invalid', undefined, {
      issues: r.issues.map(({ path, code, params }): ManifestRefusal => ({ path, code, params })),
    });
  const m = r.manifest;
  const issues: ManifestRefusal[] = [];
  for (const [i, permission] of m.permissions.entries()) {
    if (OFFICIAL_ONLY_PERMISSIONS.includes(permission))
      issues.push({ path: `permissions.${i}`, code: 'official_only', params: { permission } });
  }
  const allowLocal = allowLocalTargets();
  const urls: [string, string][] = [
    ...(m.webhook ? ([['webhook.url', m.webhook.url]] as [string, string][]) : []),
    ...m.blocks.map((b, i) => [`blocks.${i}.url`, b.url] as [string, string]),
  ];
  for (const [path, url] of urls) {
    const target = new URL(url);
    if (!allowLocal && target.protocol !== 'https:') issues.push({ path, code: 'server_url' });
    else if (webhookUrlProblem(url, allowLocal)) issues.push({ path, code: 'internal_host' });
    else if (isPlatformUrl(target)) issues.push({ path, code: 'platform_host' });
  }
  if (issues.length > 0) throw refusal(422, 'manifest_invalid', undefined, { issues });
  if (!isCompatibleEngine(m.engine)) {
    const apiVersion = EXTENSION_API_VERSION;
    const range: ManifestRefusal = { path: 'engine', code: 'engine_range', params: { apiVersion } };
    throw refusal(
      422,
      'incompatible_engine',
      { version: m.version, engine: m.engine, apiVersion },
      { issues: [range] },
    );
  }
  return m;
}
