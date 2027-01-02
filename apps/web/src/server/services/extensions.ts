/**
 * 拡張（M07）：開発者の登録と版の提出、カタログ、サイトへの導入・更新・前の版へ戻す・無効化・削除、
 * 配送の状況と送り直し。
 *
 * - 版は運営者の審査（extension-review.ts）で承認されたものだけを導入できる
 * - 導入・版の変更では、その版が求める権限への同意（acceptedPermissions）を必ず求める
 * - 互換範囲（engine）がこのプラットフォームの拡張 API の版を含まない版は、提出・導入・更新を断る
 * - 停止された版は、導入済みのサイトでもブロック・イベント・API が止まり、利用者は動く版へ戻せる
 * - Installing and updating need the plan feature `extensions` (T-97). What is installed keeps running after a
 *   downgrade, and going back to an earlier version, settings, disabling and removing stay possible
 */
import {
  compareVersions,
  EXTENSION_API_VERSION,
  EXTENSION_PERMISSIONS,
  isCompatibleEngine,
  parseSettings,
  type ExtensionManifest,
  type ExtensionPermission,
  type SettingField,
  type SettingProblem,
  type SettingValues,
} from '@voxigon/extension-sdk';
import { randomBytes } from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  extensionDeliveries,
  extensionInstallations,
  extensions,
  extensionVersions,
  sites,
  type Extension,
  type ExtensionInstallation,
  type ExtensionVersion,
} from '../db/schema';
import { asSystemWithin, withSystem, type Tx } from '../db/tenant';
import { enforceFeature } from '../billing/usage';
import { openSecret, sealSecret } from '../crypto/secrets';
import { badRequest, notFound } from '../errors';
import { refusal } from '../i18n-errors';
import { queueInstallationEvent, requeueDelivery } from '../extensions/events';
import {
  checkSubmittedManifest,
  OFFICIAL_EXTENSIONS,
  officialByBuiltin,
  readableManifest,
  storedManifest,
  type BuiltinKind,
  type ManifestRefusal,
} from '../extensions/platform';
import { allowLocalTargets, webhookUrlProblem } from '../forms/webhook';
import { recordAudit } from './audit';
import { inOrg, lockSite, requirePermission, type OrgContext } from './context';

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
export const newExtensionSecret = () => `vxs_${randomBytes(32).toString('base64url')}`;

// ---------------------------------------------------------------------------
// 公式の拡張（プラットフォームが動かす）をカタログに用意する
// ---------------------------------------------------------------------------
let officialReady: Promise<void> | null = null;

/** 公式の拡張の登録と、コードにある版の承認済みの行を用意する（プロセスごとに1回） */
export function ensureOfficialExtensions(db: Database): Promise<void> {
  officialReady ??= withSystem(db, async (tx) => {
    for (const o of OFFICIAL_EXTENSIONS) {
      const m = storedManifest(o.manifest);
      const [ext] = await tx
        .insert(extensions)
        .values({ slug: m.id, name: m.name, builtin: o.builtin, orgId: null })
        .onConflictDoUpdate({
          target: extensions.slug,
          set: { name: m.name, builtin: o.builtin, updatedAt: new Date() },
        })
        .returning();
      await tx
        .insert(extensionVersions)
        .values({
          extensionId: ext!.id,
          orgId: null,
          version: m.version,
          manifest: o.manifest as Record<string, unknown>,
          status: 'approved',
          reviewNote: '公式の拡張',
          reviewedAt: new Date(),
        })
        .onConflictDoNothing();
    }
  }).catch((err: unknown) => {
    officialReady = null;
    throw err;
  });
  return officialReady;
}

/** 試験用：公式の拡張をもう一度用意させる */
export function resetOfficialExtensionsForTests() {
  officialReady = null;
}

// ---------------------------------------------------------------------------
// 表示用の形
// ---------------------------------------------------------------------------
export interface VersionView {
  id: string;
  version: string;
  status: ExtensionVersion['status'];
  reviewNote: string | null;
  suspendedReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  engine: string;
  compatible: boolean;
  permissions: ExtensionPermission[];
  events: string[];
  blocks: { id: string; name: string }[];
}

function versionView(v: ExtensionVersion, builtin: string | null = null): VersionView {
  const m = storedManifest(v.manifest);
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    reviewNote: v.reviewNote,
    suspendedReason: v.suspendedReason,
    submittedAt: v.createdAt.toISOString(),
    reviewedAt: v.reviewedAt?.toISOString() ?? null,
    engine: m.engine,
    compatible: isCompatibleEngine(m.engine),
    permissions: m.permissions,
    events: officialByBuiltin(builtin)?.events ?? m.webhook?.events ?? [],
    blocks: m.blocks.map((b) => ({ id: b.id, name: b.name })),
  };
}

const byVersionDesc = (a: { version: string }, b: { version: string }) =>
  compareVersions(b.version, a.version);

const permissionList = (ps: readonly string[]) =>
  ps.map((p) => ({
    key: p,
    label: EXTENSION_PERMISSIONS[p as ExtensionPermission]?.label ?? p,
    description: EXTENSION_PERMISSIONS[p as ExtensionPermission]?.description ?? '',
  }));

// ---------------------------------------------------------------------------
// 開発者：登録・版の提出・秘密鍵
// ---------------------------------------------------------------------------
const ManifestBody = z.object({ manifest: z.unknown() });

function parseManifestBody(raw: unknown): unknown {
  const body = ManifestBody.parse(raw);
  if (typeof body.manifest === 'string') {
    try {
      return JSON.parse(body.manifest);
    } catch {
      const issues: ManifestRefusal[] = [{ path: '', code: 'json' }];
      throw refusal(422, 'manifest_invalid', undefined, { issues });
    }
  }
  return body.manifest;
}

/**
 * 拡張を登録し、最初の版を審査に出す。秘密鍵はこの応答でだけ返す。
 * @throws 422 manifest_invalid・incompatible_engine、409 extension_id_taken
 */
export async function registerExtension(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'extensions.develop');
  const manifest = checkSubmittedManifest(parseManifestBody(raw));
  const secret = newExtensionSecret();
  return inOrg(ctx, async (tx) => {
    const [taken] = await asSystemWithin(tx, () =>
      tx.select({ id: extensions.id }).from(extensions).where(eq(extensions.slug, manifest.id)),
    );
    if (taken) throw refusal(409, 'extension_id_taken', { id: manifest.id });
    const [ext] = await tx
      .insert(extensions)
      .values({
        slug: manifest.id,
        orgId: ctx.orgId,
        name: manifest.name,
        secretEnc: sealSecret(secret),
        createdBy: ctx.userId,
      })
      .returning();
    const [ver] = await tx
      .insert(extensionVersions)
      .values({
        extensionId: ext!.id,
        orgId: ctx.orgId,
        version: manifest.version,
        manifest: manifest as unknown as Record<string, unknown>,
        submittedBy: ctx.userId,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.register',
      targetType: 'extension',
      targetId: ext!.id,
      data: { slug: manifest.id, version: manifest.version, permissions: manifest.permissions },
    });
    return {
      extension: { id: ext!.id, slug: ext!.slug, name: ext!.name },
      version: versionView(ver!),
      secret,
    };
  });
}

async function loadOwnExtension(tx: Tx, ctx: OrgContext, extensionId: string): Promise<Extension> {
  if (!isUuid(extensionId)) throw notFound('拡張');
  const [ext] = await tx
    .select()
    .from(extensions)
    .where(and(eq(extensions.id, extensionId), eq(extensions.orgId, ctx.orgId)));
  if (!ext) throw notFound('拡張');
  return ext;
}

/**
 * 新しい版を審査に出す。manifest の id は登録時と同じ、版は今までのどの版より新しいこと。
 * @throws 422 manifest_invalid・incompatible_engine・manifest_id_mismatch、409 version_not_newer
 */
export async function submitExtensionVersion(ctx: OrgContext, extensionId: string, raw: unknown) {
  requirePermission(ctx, 'extensions.develop');
  const manifest = checkSubmittedManifest(parseManifestBody(raw));
  return inOrg(ctx, async (tx) => {
    const ext = await loadOwnExtension(tx, ctx, extensionId);
    if (manifest.id !== ext.slug)
      throw refusal(422, 'manifest_id_mismatch', { id: manifest.id, registered: ext.slug });
    const existing = await tx
      .select({ version: extensionVersions.version })
      .from(extensionVersions)
      .where(eq(extensionVersions.extensionId, ext.id));
    const newest = existing.sort(byVersionDesc)[0];
    if (newest && compareVersions(manifest.version, newest.version) <= 0)
      throw refusal(409, 'version_not_newer', {
        version: manifest.version,
        newest: newest.version,
      });
    const [ver] = await tx
      .insert(extensionVersions)
      .values({
        extensionId: ext.id,
        orgId: ctx.orgId,
        version: manifest.version,
        manifest: manifest as unknown as Record<string, unknown>,
        submittedBy: ctx.userId,
      })
      .returning();
    await tx
      .update(extensions)
      .set({ name: manifest.name, updatedAt: new Date() })
      .where(eq(extensions.id, ext.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.version_submit',
      targetType: 'extension',
      targetId: ext.id,
      data: { version: manifest.version, permissions: manifest.permissions },
    });
    return versionView(ver!);
  });
}

/** 秘密鍵を作り直す（新しい鍵はこの応答でだけ返す。古い鍵はすぐに使えなくなる） */
export async function rotateExtensionSecret(ctx: OrgContext, extensionId: string) {
  requirePermission(ctx, 'extensions.develop');
  const secret = newExtensionSecret();
  await inOrg(ctx, async (tx) => {
    const ext = await loadOwnExtension(tx, ctx, extensionId);
    await tx
      .update(extensions)
      .set({ secretEnc: sealSecret(secret), updatedAt: new Date() })
      .where(eq(extensions.id, ext.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.secret_rotate',
      targetType: 'extension',
      targetId: ext.id,
    });
  });
  return { secret };
}

export interface DeliveryStats {
  sent: number;
  failed: number;
  waiting: number;
  skipped: number;
  /** 直近の失敗（顧客・個人情報は含めない） */
  recentErrors: { eventType: string; code: string; message: string; at: string }[];
}

/** 直近7日の配送の集計（開発者・運営者が問題に気づくため。顧客は特定しない） */
async function deliveryStats(tx: Tx, extensionId: string): Promise<DeliveryStats> {
  const since = new Date(Date.now() - 7 * 86400_000);
  return asSystemWithin(tx, async () => {
    const counts = await tx
      .select({ status: extensionDeliveries.status, n: sql<number>`count(*)::int` })
      .from(extensionDeliveries)
      .where(
        and(
          eq(extensionDeliveries.extensionId, extensionId),
          gte(extensionDeliveries.createdAt, since),
        ),
      )
      .groupBy(extensionDeliveries.status);
    const errors = await tx
      .select({
        eventType: extensionDeliveries.eventType,
        lastError: extensionDeliveries.lastError,
        at: extensionDeliveries.updatedAt,
      })
      .from(extensionDeliveries)
      .where(
        and(
          eq(extensionDeliveries.extensionId, extensionId),
          inArray(extensionDeliveries.status, ['failed', 'retrying']),
          gte(extensionDeliveries.createdAt, since),
        ),
      )
      .orderBy(desc(extensionDeliveries.updatedAt))
      .limit(5);
    const n = (s: string[]) =>
      counts.filter((c) => s.includes(c.status)).reduce((a, c) => a + c.n, 0);
    return {
      sent: n(['sent']),
      failed: n(['failed']),
      waiting: n(['pending', 'retrying']),
      skipped: n(['skipped']),
      recentErrors: errors.map((e) => ({
        eventType: e.eventType,
        code: e.lastError?.code ?? 'unknown',
        message: e.lastError?.message ?? '',
        at: e.at.toISOString(),
      })),
    };
  });
}

async function installCount(tx: Tx, extensionId: string): Promise<number> {
  const [r] = await asSystemWithin(tx, () =>
    tx
      .select({ n: sql<number>`count(*)::int` })
      .from(extensionInstallations)
      .where(eq(extensionInstallations.extensionId, extensionId)),
  );
  return r?.n ?? 0;
}

export interface DeveloperExtensionView {
  id: string;
  slug: string;
  name: string;
  status: Extension['status'];
  delistedReason: string | null;
  createdAt: string;
  installs: number;
  versions: VersionView[];
  deliveries: DeliveryStats;
}

async function developerView(tx: Tx, ext: Extension): Promise<DeveloperExtensionView> {
  const vers = await tx
    .select()
    .from(extensionVersions)
    .where(eq(extensionVersions.extensionId, ext.id));
  return {
    id: ext.id,
    slug: ext.slug,
    name: ext.name,
    status: ext.status,
    delistedReason: ext.delistedReason,
    createdAt: ext.createdAt.toISOString(),
    installs: await installCount(tx, ext.id),
    versions: vers.map((v) => versionView(v)).sort(byVersionDesc),
    deliveries: await deliveryStats(tx, ext.id),
  };
}

/** 組織が開発した拡張の一覧 */
export async function listDeveloperExtensions(ctx: OrgContext): Promise<DeveloperExtensionView[]> {
  requirePermission(ctx, 'extensions.develop');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(extensions)
      .where(eq(extensions.orgId, ctx.orgId))
      .orderBy(desc(extensions.createdAt));
    const out: DeveloperExtensionView[] = [];
    for (const e of rows) out.push(await developerView(tx, e));
    return out;
  });
}

// ---------------------------------------------------------------------------
// カタログ
// ---------------------------------------------------------------------------
export interface SettingFieldView extends SettingField {
  /** secret の項目に値が保存されているか（値そのものは返さない） */
  configured?: boolean;
}

export interface CatalogEntry {
  extensionId: string;
  slug: string;
  name: string;
  description: string;
  publisher: ExtensionManifest['publisher'];
  official: boolean;
  privacyPolicyUrl: string | null;
  supportUrl: string | null;
  latest: VersionView;
  permissions: ReturnType<typeof permissionList>;
  settings: SettingField[];
  /** このサイトに導入済みなら導入の ID */
  installationId: string | null;
}

interface CatalogRow {
  ext: Extension;
  version: ExtensionVersion;
}

/** 承認済み・互換の最新の版（停止・審査中・却下は除く） */
function latestUsable(vers: ExtensionVersion[]): ExtensionVersion | null {
  return (
    vers
      .filter((v) => {
        const m = v.status === 'approved' ? readableManifest(v.manifest) : null;
        return !!m && isCompatibleEngine(m.engine);
      })
      .sort(byVersionDesc)[0] ?? null
  );
}

async function loadCatalog(tx: Tx): Promise<CatalogRow[]> {
  return asSystemWithin(tx, async () => {
    const exts = await tx.select().from(extensions).where(eq(extensions.status, 'listed'));
    if (exts.length === 0) return [];
    const vers = await tx
      .select()
      .from(extensionVersions)
      .where(
        inArray(
          extensionVersions.extensionId,
          exts.map((e) => e.id),
        ),
      );
    const out: CatalogRow[] = [];
    for (const ext of exts) {
      const v = latestUsable(vers.filter((x) => x.extensionId === ext.id));
      if (v) out.push({ ext, version: v });
    }
    return out;
  });
}

async function assertSite(tx: Tx, ctx: OrgContext, siteId: string) {
  if (!isUuid(siteId)) throw notFound('サイト');
  const [site] = await tx
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
  if (!site) throw notFound('サイト');
}

/** サイトに導入できる拡張の一覧（公式が先、名前順） */
export async function listCatalog(ctx: OrgContext, siteId: string): Promise<CatalogEntry[]> {
  requirePermission(ctx, 'site.view');
  await ensureOfficialExtensions(ctx.db);
  return inOrg(ctx, async (tx) => {
    await assertSite(tx, ctx, siteId);
    const installed = await tx
      .select({ id: extensionInstallations.id, extensionId: extensionInstallations.extensionId })
      .from(extensionInstallations)
      .where(
        and(eq(extensionInstallations.siteId, siteId), eq(extensionInstallations.orgId, ctx.orgId)),
      );
    const rows = await loadCatalog(tx);
    return rows
      .map(({ ext, version }) => {
        const m = storedManifest(version.manifest);
        return {
          extensionId: ext.id,
          slug: ext.slug,
          name: m.name,
          description: m.description,
          publisher: m.publisher,
          official: ext.builtin !== null,
          privacyPolicyUrl: m.privacyPolicyUrl ?? null,
          supportUrl: m.support?.url ?? null,
          latest: versionView(version, ext.builtin),
          permissions: permissionList(m.permissions),
          settings: m.settings,
          installationId: installed.find((i) => i.extensionId === ext.id)?.id ?? null,
        };
      })
      .sort(
        (a, b) => Number(b.official) - Number(a.official) || a.name.localeCompare(b.name, 'ja'),
      );
  });
}

// ---------------------------------------------------------------------------
// 導入
// ---------------------------------------------------------------------------
const SettingsInput = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);

const InstallInput = z.object({
  extensionId: z.string(),
  versionId: z.string().optional(),
  acceptedPermissions: z.array(z.string()),
  settings: SettingsInput.default({}),
});

const VersionChangeInput = z.object({
  versionId: z.string(),
  acceptedPermissions: z.array(z.string()),
  settings: SettingsInput.optional(),
});

function samePermissions(accepted: string[], required: readonly string[]) {
  const a = new Set(accepted);
  return a.size === required.length && required.every((p) => a.has(p));
}

function requireConsent(accepted: string[], m: ExtensionManifest) {
  if (!samePermissions(accepted, m.permissions))
    throw refusal(409, 'permissions_not_accepted', undefined, {
      permissions: permissionList(m.permissions),
    });
}

interface SettingsResult {
  values: SettingValues;
  secretsEnc: string | null;
}

/** What is wrong with a setting. `official` ones are about the services that the platform's own extensions talk to */
export type SettingIssue =
  | SettingProblem
  | { code: 'ga4_id' | 'hubspot_portal' | 'hubspot_form' | 'hubspot_map' | 'slack_url' };

const FORM_GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELD_PAIR = /^[\w.-]+\s*=\s*[\w.-]+$/;

/** The settings of the platform's own extensions have to fit the services they talk to */
function officialSettingIssues(
  builtin: BuiltinKind,
  values: SettingValues,
  secrets: SettingValues,
): Record<string, SettingIssue> {
  const issues: Record<string, SettingIssue> = {};
  const given = (key: string) => String(values[key] ?? '').trim();
  if (builtin === 'ga4' && !/^G-[A-Z0-9]{4,16}$/.test(given('measurementId')))
    issues.measurementId = { code: 'ga4_id' };
  if (builtin === 'hubspot_forms') {
    if (!/^\d{1,12}$/.test(given('portalId'))) issues.portalId = { code: 'hubspot_portal' };
    if (!FORM_GUID.test(given('formGuid'))) issues.formGuid = { code: 'hubspot_form' };
    const pairs = given('fieldMap')
      .split('\n')
      .map((l) => l.trim());
    if (pairs.some((l) => l && !FIELD_PAIR.test(l))) issues.fieldMap = { code: 'hubspot_map' };
  }
  if (builtin === 'slack_notify' && secrets.webhookUrl !== undefined) {
    const url = String(secrets.webhookUrl);
    const local = allowLocalTargets();
    if (webhookUrlProblem(url, local) || (!local && !url.startsWith('https://hooks.slack.com/')))
      issues.webhookUrl = { code: 'slack_url' };
  }
  return issues;
}

/**
 * 設定の値を検証して保存の形にする。secret の項目は空なら保存済みの値を使い、暗号化して別に持つ。
 * @throws 422 settings_invalid（項目ごとの誤り）
 */
function prepareSettings(
  fields: SettingField[],
  input: Record<string, unknown>,
  existingSecretsEnc: string | null,
  builtin: string | null,
): SettingsResult {
  const oldSecrets: SettingValues = existingSecretsEnc
    ? (JSON.parse(openSecret(existingSecretsEnc)) as SettingValues)
    : {};
  const merged: Record<string, unknown> = { ...input };
  for (const f of fields) {
    if (
      f.type === 'secret' &&
      (input[f.key] === undefined || input[f.key] === '' || input[f.key] === null)
    )
      merged[f.key] = oldSecrets[f.key];
  }
  const { values, problems } = parseSettings(fields, merged);
  const issues: Record<string, SettingIssue> = problems;
  const secrets: SettingValues = {};
  for (const f of fields) {
    if (f.type === 'secret' && values[f.key] !== undefined) {
      secrets[f.key] = values[f.key]!;
      delete values[f.key];
    }
  }
  const official = officialByBuiltin(builtin);
  if (official)
    for (const [key, issue] of Object.entries(
      officialSettingIssues(official.builtin, values, secrets),
    ))
      // An empty field is more to the point than one with a wrong value
      issues[key] ??= issue;
  if (Object.keys(issues).length > 0)
    throw refusal(422, 'settings_invalid', undefined, { fields: issues });
  return {
    values,
    secretsEnc: Object.keys(secrets).length > 0 ? sealSecret(JSON.stringify(secrets)) : null,
  };
}

/** 公式の拡張を導入できるサイトか（GA4 は同意してから読み込むため、計測の方式が consent_required） */
function officialSiteProblem(builtin: string | null, analytics: { mode?: string } | null) {
  if (builtin === 'ga4' && analytics?.mode !== 'consent_required')
    throw refusal(409, 'consent_mode_required');
}

/** @param hold the extension stays until the transaction ends: its developer cannot delete it meanwhile */
async function loadExtensionWithVersions(tx: Tx, extensionId: string, hold = false) {
  if (!isUuid(extensionId)) throw notFound('拡張');
  return asSystemWithin(tx, async () => {
    const query = tx.select().from(extensions).where(eq(extensions.id, extensionId));
    const [ext] = await (hold ? query.for('key share') : query);
    if (!ext) throw notFound('拡張');
    const vers = await tx
      .select()
      .from(extensionVersions)
      .where(eq(extensionVersions.extensionId, ext.id));
    return { ext, vers };
  });
}

function usableVersion(vers: ExtensionVersion[], versionId: string): ExtensionVersion {
  const v = vers.find((x) => x.id === versionId);
  if (!v) throw notFound('拡張の版');
  if (v.status === 'suspended') throw refusal(409, 'version_suspended', { version: v.version });
  if (v.status !== 'approved') throw refusal(409, 'version_not_approved', { version: v.version });
  const m = storedManifest(v.manifest);
  if (!isCompatibleEngine(m.engine))
    throw refusal(422, 'incompatible_engine', {
      version: v.version,
      engine: m.engine,
      apiVersion: EXTENSION_API_VERSION,
    });
  return v;
}

const installationData = (
  inst: Pick<ExtensionInstallation, 'permissions' | 'settings' | 'status'>,
  version: string,
  extra: Record<string, unknown> = {},
) => ({
  version,
  permissions: inst.permissions,
  settings: inst.settings,
  status: inst.status,
  ...extra,
});

function uniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
}

/**
 * サイトに拡張を導入する。版の指定がなければ承認済み・互換の最新の版。
 * @throws 409 permissions_not_accepted・already_installed・consent_mode_required、422 settings_invalid
 */
export async function installExtension(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'extensions.manage');
  const input = InstallInput.parse(raw);
  await ensureOfficialExtensions(ctx.db);
  try {
    return await inOrg(ctx, async (tx) => {
      const site = await lockSite(tx, ctx, siteId);
      await enforceFeature(tx, ctx.orgId, 'extensions');
      const { ext, vers } = await loadExtensionWithVersions(tx, input.extensionId, true);
      if (ext.status !== 'listed') throw refusal(409, 'extension_delisted');
      const target = input.versionId ? usableVersion(vers, input.versionId) : latestUsable(vers);
      if (!target) throw refusal(409, 'no_usable_version');
      const m = storedManifest(target.manifest);
      requireConsent(input.acceptedPermissions, m);
      officialSiteProblem(ext.builtin, site.analyticsSettings);
      const settings = prepareSettings(m.settings, input.settings, null, ext.builtin);
      const [inst] = await tx
        .insert(extensionInstallations)
        .values({
          orgId: ctx.orgId,
          siteId,
          extensionId: ext.id,
          versionId: target.id,
          permissions: m.permissions,
          settings: settings.values,
          secretSettingsEnc: settings.secretsEnc,
          installedBy: ctx.userId,
          updatedBy: ctx.userId,
        })
        .returning();
      await queueInstallationEvent(tx, {
        orgId: ctx.orgId,
        siteId,
        installationId: inst!.id,
        extensionId: ext.id,
        versionId: target.id,
        builtin: ext.builtin,
        type: 'installation.created',
        data: installationData(inst!, target.version),
      });
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'extension.install',
        targetType: 'extension_installation',
        targetId: inst!.id,
        data: { siteId, extension: ext.slug, version: target.version, permissions: m.permissions },
      });
      return { installationId: inst!.id, version: target.version };
    });
  } catch (err) {
    if (uniqueViolation(err)) throw refusal(409, 'already_installed');
    throw err;
  }
}

async function loadInstallation(tx: Tx, ctx: OrgContext, siteId: string, installationId: string) {
  if (!isUuid(siteId) || !isUuid(installationId)) throw notFound('導入');
  const [inst] = await tx
    .select()
    .from(extensionInstallations)
    .where(
      and(
        eq(extensionInstallations.id, installationId),
        eq(extensionInstallations.siteId, siteId),
        eq(extensionInstallations.orgId, ctx.orgId),
      ),
    )
    .for('update');
  if (!inst) throw notFound('導入');
  const { ext, vers } = await loadExtensionWithVersions(tx, inst.extensionId);
  const current = vers.find((v) => v.id === inst.versionId)!;
  return { inst, ext, vers, current };
}

/**
 * 導入の版を変える（新しい版への更新、前の版へ戻す）。変えた先の版の権限への同意が必要。
 * @throws 409 permissions_not_accepted・version_suspended・version_not_approved、422 settings_invalid
 */
export async function changeInstallationVersion(
  ctx: OrgContext,
  siteId: string,
  installationId: string,
  raw: unknown,
) {
  requirePermission(ctx, 'extensions.manage');
  const input = VersionChangeInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const { inst, ext, vers, current } = await loadInstallation(tx, ctx, siteId, installationId);
    if (input.versionId === inst.versionId)
      throw refusal(409, 'same_version', { version: current.version });
    const target = usableVersion(vers, input.versionId);
    const direction = compareVersions(target.version, current.version) > 0 ? 'update' : 'rollback';
    if (direction === 'update') await enforceFeature(tx, ctx.orgId, 'extensions');
    const m = storedManifest(target.manifest);
    requireConsent(input.acceptedPermissions, m);
    const settings = prepareSettings(
      m.settings,
      { ...inst.settings, ...(input.settings ?? {}) },
      inst.secretSettingsEnc,
      ext.builtin,
    );
    const [next] = await tx
      .update(extensionInstallations)
      .set({
        versionId: target.id,
        previousVersionId: current.id,
        permissions: m.permissions,
        settings: settings.values,
        secretSettingsEnc: settings.secretsEnc,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(eq(extensionInstallations.id, inst.id))
      .returning();
    await queueInstallationEvent(tx, {
      orgId: ctx.orgId,
      siteId,
      installationId: inst.id,
      extensionId: ext.id,
      versionId: target.id,
      builtin: ext.builtin,
      type: 'installation.updated',
      data: installationData(next!, target.version, { previousVersion: current.version }),
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: direction === 'update' ? 'extension.update' : 'extension.rollback',
      targetType: 'extension_installation',
      targetId: inst.id,
      data: {
        siteId,
        extension: ext.slug,
        from: current.version,
        to: target.version,
        permissions: m.permissions,
      },
    });
    return { version: target.version, previousVersion: current.version, direction };
  });
}

/** 導入の設定を変える（secret の項目は空なら今の値のまま） */
export async function updateInstallationSettings(
  ctx: OrgContext,
  siteId: string,
  installationId: string,
  raw: unknown,
) {
  requirePermission(ctx, 'extensions.manage');
  const input = z.object({ settings: SettingsInput }).parse(raw);
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const { inst, ext, current } = await loadInstallation(tx, ctx, siteId, installationId);
    const m = storedManifest(current.manifest);
    const settings = prepareSettings(
      m.settings,
      input.settings,
      inst.secretSettingsEnc,
      ext.builtin,
    );
    const [next] = await tx
      .update(extensionInstallations)
      .set({
        settings: settings.values,
        secretSettingsEnc: settings.secretsEnc,
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(eq(extensionInstallations.id, inst.id))
      .returning();
    await queueInstallationEvent(tx, {
      orgId: ctx.orgId,
      siteId,
      installationId: inst.id,
      extensionId: ext.id,
      versionId: current.id,
      builtin: ext.builtin,
      type: 'installation.updated',
      data: installationData(next!, current.version, { previousVersion: current.version }),
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.settings',
      targetType: 'extension_installation',
      targetId: inst.id,
      // 設定の値は秘密を含みうるので、変わった項目の名前だけ残す
      data: { siteId, extension: ext.slug, keys: Object.keys(input.settings) },
    });
    return { ok: true };
  });
}

/** 導入を無効にする・有効に戻す（無効の間は公開ページのブロック・イベント・API が止まる） */
export async function setInstallationStatus(
  ctx: OrgContext,
  siteId: string,
  installationId: string,
  raw: unknown,
) {
  requirePermission(ctx, 'extensions.manage');
  const { status } = z.object({ status: z.enum(['active', 'disabled']) }).parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId, { evenArchived: status === 'disabled' });
    const { inst, ext, current } = await loadInstallation(tx, ctx, siteId, installationId);
    if (inst.status === status) return { status };
    if (status === 'active') officialSiteProblem(ext.builtin, site.analyticsSettings);
    const [next] = await tx
      .update(extensionInstallations)
      .set({ status, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(extensionInstallations.id, inst.id))
      .returning();
    await queueInstallationEvent(tx, {
      orgId: ctx.orgId,
      siteId,
      installationId: inst.id,
      extensionId: ext.id,
      versionId: current.id,
      builtin: ext.builtin,
      type: status === 'active' ? 'installation.enabled' : 'installation.disabled',
      data: installationData(next!, current.version),
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: status === 'active' ? 'extension.enable' : 'extension.disable',
      targetType: 'extension_installation',
      targetId: inst.id,
      data: { siteId, extension: ext.slug, version: current.version },
    });
    return { status };
  });
}

/** 導入を削除する（拡張に installation.deleted を知らせ、アクセスの鍵は使えなくなる） */
export async function uninstallExtension(ctx: OrgContext, siteId: string, installationId: string) {
  requirePermission(ctx, 'extensions.manage');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId, { evenArchived: true });
    const { inst, ext, current } = await loadInstallation(tx, ctx, siteId, installationId);
    await queueInstallationEvent(tx, {
      orgId: ctx.orgId,
      siteId,
      installationId: inst.id,
      extensionId: ext.id,
      versionId: current.id,
      builtin: ext.builtin,
      type: 'installation.deleted',
      data: {},
    });
    await tx.delete(extensionInstallations).where(eq(extensionInstallations.id, inst.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.uninstall',
      targetType: 'extension_installation',
      targetId: inst.id,
      data: { siteId, extension: ext.slug, version: current.version },
    });
    return { ok: true };
  });
}

export interface InstallationDeliveryView {
  id: string;
  eventType: string;
  status: string;
  attempts: number;
  lastError: { code: string; message: string; httpStatus?: number } | null;
  createdAt: string;
  sentAt: string | null;
  canRetry: boolean;
}

export interface InstallationView {
  id: string;
  extension: {
    id: string;
    slug: string;
    name: string;
    official: boolean;
    publisher: ExtensionManifest['publisher'];
    delisted: boolean;
  };
  status: ExtensionInstallation['status'];
  /** 公開ページ・イベント・API が動いているか（無効・停止された版なら止まっている） */
  effective: 'active' | 'disabled' | 'suspended';
  version: VersionView;
  previousVersionId: string | null;
  permissions: ReturnType<typeof permissionList>;
  settings: SettingValues;
  settingFields: SettingFieldView[];
  blocks: { id: string; name: string; settings: SettingField[]; height: number }[];
  /** 承認済み・互換の、今より新しい版 */
  update: {
    versionId: string;
    version: string;
    permissions: ReturnType<typeof permissionList>;
    added: string[];
  } | null;
  /** 切り替えられる版（承認済み・互換。新しい順） */
  versions: { id: string; version: string; current: boolean; permissions: string[] }[];
  deliveries: InstallationDeliveryView[];
  installedAt: string;
  updatedAt: string;
}

/** サイトに導入した拡張の一覧 */
export async function listInstallations(
  ctx: OrgContext,
  siteId: string,
): Promise<InstallationView[]> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    await assertSite(tx, ctx, siteId);
    const rows = await tx
      .select()
      .from(extensionInstallations)
      .where(
        and(eq(extensionInstallations.siteId, siteId), eq(extensionInstallations.orgId, ctx.orgId)),
      )
      .orderBy(extensionInstallations.createdAt);
    const out: InstallationView[] = [];
    for (const inst of rows) {
      const { ext, vers } = await loadExtensionWithVersions(tx, inst.extensionId);
      const current = vers.find((v) => v.id === inst.versionId)!;
      const m = storedManifest(current.manifest);
      const usable = vers
        .filter(
          (v) => v.status === 'approved' && isCompatibleEngine(storedManifest(v.manifest).engine),
        )
        .sort(byVersionDesc);
      const newest = usable[0];
      const update =
        newest && compareVersions(newest.version, current.version) > 0
          ? (() => {
              const nm = storedManifest(newest.manifest);
              return {
                versionId: newest.id,
                version: newest.version,
                permissions: permissionList(nm.permissions),
                added: nm.permissions.filter((p) => !inst.permissions.includes(p)),
              };
            })()
          : null;
      const secrets: SettingValues = inst.secretSettingsEnc
        ? (JSON.parse(openSecret(inst.secretSettingsEnc)) as SettingValues)
        : {};
      const deliveries = await tx
        .select()
        .from(extensionDeliveries)
        .where(
          and(
            eq(extensionDeliveries.installationId, inst.id),
            eq(extensionDeliveries.orgId, ctx.orgId),
          ),
        )
        .orderBy(desc(extensionDeliveries.createdAt))
        .limit(10);
      out.push({
        id: inst.id,
        extension: {
          id: ext.id,
          slug: ext.slug,
          name: m.name,
          official: ext.builtin !== null,
          publisher: m.publisher,
          delisted: ext.status !== 'listed',
        },
        status: inst.status,
        effective: current.status === 'suspended' ? 'suspended' : inst.status,
        version: versionView(current, ext.builtin),
        previousVersionId: inst.previousVersionId,
        permissions: permissionList(inst.permissions),
        settings: inst.settings,
        settingFields: m.settings.map((f) =>
          f.type === 'secret' ? { ...f, configured: secrets[f.key] !== undefined } : f,
        ),
        blocks: m.blocks.map((b) => ({
          id: b.id,
          name: b.name,
          settings: b.settings,
          height: b.height,
        })),
        update,
        versions: usable.map((v) => ({
          id: v.id,
          version: v.version,
          current: v.id === inst.versionId,
          permissions: storedManifest(v.manifest).permissions,
        })),
        deliveries: deliveries.map((d) => ({
          id: d.id,
          eventType: d.eventType,
          status: d.status,
          attempts: d.attempts,
          lastError: d.lastError ?? null,
          createdAt: d.createdAt.toISOString(),
          sentAt: d.sentAt?.toISOString() ?? null,
          canRetry: d.status === 'failed',
        })),
        installedAt: inst.createdAt.toISOString(),
        updatedAt: inst.updatedAt.toISOString(),
      });
    }
    return out;
  });
}

/** 失敗した配送を送り直す */
export async function retryExtensionDelivery(ctx: OrgContext, siteId: string, deliveryId: string) {
  requirePermission(ctx, 'extensions.manage');
  if (!isUuid(siteId) || !isUuid(deliveryId)) throw notFound('配送');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [d] = await tx
      .select()
      .from(extensionDeliveries)
      .where(
        and(
          eq(extensionDeliveries.id, deliveryId),
          eq(extensionDeliveries.siteId, siteId),
          eq(extensionDeliveries.orgId, ctx.orgId),
        ),
      )
      .for('update');
    if (!d) throw notFound('配送');
    if (d.status !== 'failed') throw badRequest('送り直せるのは失敗した配送だけです');
    await requeueDelivery(tx, ctx.orgId, d.id, d.attempts + 1);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'extension.delivery_retry',
      targetType: 'extension_delivery',
      targetId: d.id,
      data: { siteId, eventType: d.eventType },
    });
    return { status: 'pending' as const };
  });
}

/** 試験・運用の確認用：環境の拡張 API の受け口（拡張の開発者に案内する URL） */
export const extensionApiBase = () => `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/api/ext/v1`;
