/**
 * 拡張のサーバーが呼ぶ API（/api/ext/v1）。
 *
 * 1. POST /token：拡張の id と秘密鍵（Basic 認証）と導入の id から、1時間有効のアクセスの鍵を発行する
 * 2. 以後は Authorization: Bearer <鍵> で呼ぶ。呼ぶたびに導入・版の状態を確かめ（無効・停止なら 403）、
 *    導入で許可された権限の範囲だけ、導入したサイトのデータだけを返す（組織の RLS の中で読む）
 */
import {
  EXTENSION_PERMISSIONS,
  type ExtensionPermission,
  type SettingValues,
} from '@voxigon/extension-sdk';
import { timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gte, gt, lt } from 'drizzle-orm';
import { z } from 'zod';
import { consumeRateLimit } from '../auth/rate-limit';
import { openSecret, signToken, verifyToken } from '../crypto/secrets';
import type { Database } from '../db/client';
import {
  businessFacts,
  extensionInstallations,
  extensions,
  extensionVersions,
  formSubmissions,
  siteAnalyticsDaily,
  sitePublications,
  sites,
  type Extension,
  type ExtensionInstallation,
  type ExtensionVersion,
} from '../db/schema';
import { withOrg, withSystem } from '../db/tenant';
import { AppError, notFound, tooManyRequests } from '../errors';
import { refusal } from '../i18n-errors';
import { sitePublicOrigin } from '../services/domains';
import { FactKey } from '../services/facts';
import { recordAudit } from '../services/audit';
import { lockSite } from '../services/context';

const TOKEN_PURPOSE = 'ext-access';
export const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000;
const pagePath = (slug: string) => (slug ? `/${slug}` : '/');

const unauthorized = (code: string, message: string) => new AppError(401, code, message);

export interface ExtApiContext {
  db: Database;
  installation: ExtensionInstallation;
  extension: Extension;
  version: ExtensionVersion;
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function loadInstallation(db: Database, installationId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(installationId)) return null;
  return withSystem(db, async (tx) => {
    const [row] = await tx
      .select({
        installation: extensionInstallations,
        extension: extensions,
        version: extensionVersions,
      })
      .from(extensionInstallations)
      .innerJoin(extensions, eq(extensions.id, extensionInstallations.extensionId))
      .innerJoin(extensionVersions, eq(extensionVersions.id, extensionInstallations.versionId))
      .where(eq(extensionInstallations.id, installationId));
    return row ?? null;
  });
}

function assertUsable(row: { installation: ExtensionInstallation; version: ExtensionVersion }) {
  if (row.installation.status !== 'active') throw refusal(403, 'installation_disabled');
  if (row.version.status === 'suspended')
    throw refusal(403, 'version_suspended', { version: row.version.version });
}

/** POST /token：拡張の秘密鍵で、導入ごとのアクセスの鍵を発行する */
export async function issueAccessToken(db: Database, authorization: string | null, raw: unknown) {
  const m = /^Basic\s+(.+)$/i.exec(authorization ?? '');
  const decoded = m ? Buffer.from(m[1]!, 'base64').toString('utf8') : '';
  const i = decoded.indexOf(':');
  const slug = i > 0 ? decoded.slice(0, i) : '';
  const secret = i > 0 ? decoded.slice(i + 1) : '';
  if (!slug || !secret)
    throw unauthorized('invalid_client', 'Authorization: Basic <拡張のid:秘密鍵> が必要です');
  const { installationId } = z.object({ installationId: z.string() }).parse(raw);
  const [ext] = await withSystem(db, (tx) =>
    tx.select().from(extensions).where(eq(extensions.slug, slug)),
  );
  if (!ext?.secretEnc || !safeEqual(openSecret(ext.secretEnc), secret))
    throw unauthorized('invalid_client', '拡張のidか秘密鍵が正しくありません');
  // 鍵が正しい要求だけを数える（id は公開なので、先に数えると他人が拡張を止められる）
  const limit = await consumeRateLimit(db, `ext-token:${slug}`, 300, 60);
  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);
  const row = await loadInstallation(db, installationId);
  if (!row || row.extension.id !== ext.id) throw notFound('導入');
  assertUsable(row);
  const expiresAt = Date.now() + ACCESS_TOKEN_TTL_MS;
  return {
    accessToken: `vxa_${signToken(TOKEN_PURPOSE, { i: row.installation.id, e: ext.id, x: expiresAt })}`,
    expiresAt: new Date(expiresAt).toISOString(),
    permissions: row.installation.permissions,
  };
}

/** Bearer の鍵を確かめ、今の導入・版の状態を読む */
export async function authenticateExtension(
  db: Database,
  authorization: string | null,
): Promise<ExtApiContext> {
  const m = /^Bearer\s+vxa_(.+)$/i.exec(authorization ?? '');
  if (!m) throw unauthorized('unauthorized', 'Authorization: Bearer <アクセスの鍵> が必要です');
  const t = verifyToken<{ i: string; e: string; x: number }>(TOKEN_PURPOSE, m[1]!);
  if (!t) throw unauthorized('unauthorized', 'アクセスの鍵が正しくありません');
  if (t.x < Date.now())
    throw unauthorized('token_expired', 'アクセスの鍵の期限が切れています。取り直してください');
  const row = await loadInstallation(db, t.i);
  if (!row || row.extension.id !== t.e)
    throw unauthorized('installation_deleted', 'この導入は削除されています');
  assertUsable(row);
  const limit = await consumeRateLimit(db, `ext:${row.installation.id}`, 600, 60);
  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);
  return { db, installation: row.installation, extension: row.extension, version: row.version };
}

export function requireExtPermission(ctx: ExtApiContext, p: ExtensionPermission) {
  if (!ctx.installation.permissions.includes(p))
    throw new AppError(
      403,
      'permission_denied',
      `この導入には「${EXTENSION_PERMISSIONS[p].label}」（${p}）の権限が許可されていません`,
      { permission: p },
    );
}

const inSite = <T>(ctx: ExtApiContext, fn: Parameters<typeof withOrg<T>>[2]) =>
  withOrg(ctx.db, ctx.installation.orgId, fn);

/** GET /installation：導入の情報（secret の設定もここでだけ返す） */
export function installationInfo(ctx: ExtApiContext) {
  const secrets: SettingValues = ctx.installation.secretSettingsEnc
    ? (JSON.parse(openSecret(ctx.installation.secretSettingsEnc)) as SettingValues)
    : {};
  return {
    installationId: ctx.installation.id,
    siteId: ctx.installation.siteId,
    extensionId: ctx.extension.slug,
    version: ctx.version.version,
    status: ctx.installation.status,
    permissions: ctx.installation.permissions,
    settings: { ...ctx.installation.settings, ...secrets },
  };
}

/** GET /site（site.read）：サイト名・公開URL・公開中のページ */
export async function siteInfo(ctx: ExtApiContext) {
  requireExtPermission(ctx, 'site.read');
  return inSite(ctx, async (tx) => {
    const [site] = await tx
      .select({
        id: sites.id,
        name: sites.name,
        pub: sites.publishedPublicationId,
        at: sites.publishedAt,
      })
      .from(sites)
      .where(and(eq(sites.id, ctx.installation.siteId), eq(sites.orgId, ctx.installation.orgId)));
    if (!site) throw notFound('サイト');
    const [p] = site.pub
      ? await tx
          .select({ manifest: sitePublications.manifest })
          .from(sitePublications)
          .where(eq(sitePublications.id, site.pub))
      : [];
    const origin = p?.manifest ? await sitePublicOrigin(tx, site.id) : null;
    return {
      id: site.id,
      name: site.name,
      url: origin ? `${origin}/` : null,
      publishedAt: site.at?.toISOString() ?? null,
      pages: p?.manifest
        ? Object.entries(p.manifest.pages).map(([slug, f]) => ({
            path: pagePath(slug),
            title: f.title,
            url: `${origin}${pagePath(slug)}`,
          }))
        : [],
    };
  });
}

const factView = (f: typeof businessFacts.$inferSelect) => ({
  key: f.key,
  label: f.label,
  value: f.value,
  status: f.status,
  updatedAt: f.updatedAt.toISOString(),
});

/** GET /facts（facts.read）：確認済みの事業情報 */
export async function listFactsForExtension(ctx: ExtApiContext) {
  requireExtPermission(ctx, 'facts.read');
  const rows = await inSite(ctx, (tx) =>
    tx
      .select()
      .from(businessFacts)
      .where(
        and(
          eq(businessFacts.siteId, ctx.installation.siteId),
          eq(businessFacts.orgId, ctx.installation.orgId),
          eq(businessFacts.status, 'verified'),
        ),
      )
      .orderBy(businessFacts.key),
  );
  return { facts: rows.map(factView) };
}

/**
 * PUT /facts/{key}（facts.write）：事業情報を「未確認」として登録・更新する。確認済みの値を変えると
 * 未確認に戻り、担当者が確かめるまで公開ページ・変更の同期には使われない。
 */
export async function putFactFromExtension(ctx: ExtApiContext, key: string, raw: unknown) {
  requireExtPermission(ctx, 'facts.write');
  const k = FactKey.parse(key);
  const input = z
    .object({ label: z.string().trim().min(1).max(100), value: z.string().trim().max(5000) })
    .parse(raw);
  return inSite(ctx, async (tx) => {
    await lockSite(tx, ctx.installation, ctx.installation.siteId);
    const [cur] = await tx
      .select()
      .from(businessFacts)
      .where(and(eq(businessFacts.siteId, ctx.installation.siteId), eq(businessFacts.key, k)))
      .for('update');
    if (cur && cur.value === input.value && cur.label === input.label)
      return { fact: factView(cur) };
    const now = new Date();
    const [fact] = cur
      ? await tx
          .update(businessFacts)
          .set({
            label: input.label,
            value: input.value,
            source: 'extension',
            sourceDetail: ctx.extension.slug,
            status: 'unverified',
            verifiedBy: null,
            verifiedAt: null,
            version: cur.version + 1,
            updatedAt: now,
          })
          .where(eq(businessFacts.id, cur.id))
          .returning()
      : await tx
          .insert(businessFacts)
          .values({
            orgId: ctx.installation.orgId,
            siteId: ctx.installation.siteId,
            key: k,
            category: 'other',
            label: input.label,
            value: input.value,
            source: 'extension',
            sourceDetail: ctx.extension.slug,
          })
          .returning();
    await recordAudit(tx, {
      orgId: ctx.installation.orgId,
      actorUserId: null,
      action: cur ? 'fact.update' : 'fact.create',
      targetType: 'fact',
      targetId: fact!.id,
      data: { key: k, extension: ctx.extension.slug, installationId: ctx.installation.id },
    });
    return { fact: factView(fact!) };
  });
}

/** GET /form-submissions（forms.read）：受信内容（新しい順、最大100件） */
export async function listSubmissionsForExtension(ctx: ExtApiContext, params: URLSearchParams) {
  requireExtPermission(ctx, 'forms.read');
  const q = z
    .object({
      since: z.iso.datetime({ offset: true }).optional(),
      before: z.iso.datetime({ offset: true }).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    })
    .parse(Object.fromEntries(params));
  const rows = await inSite(ctx, (tx) =>
    tx
      .select()
      .from(formSubmissions)
      .where(
        and(
          eq(formSubmissions.siteId, ctx.installation.siteId),
          eq(formSubmissions.orgId, ctx.installation.orgId),
          q.since ? gt(formSubmissions.createdAt, new Date(q.since)) : undefined,
          q.before ? lt(formSubmissions.createdAt, new Date(q.before)) : undefined,
        ),
      )
      .orderBy(desc(formSubmissions.createdAt))
      .limit(q.limit),
  );
  return {
    submissions: rows.map((s) => ({
      id: s.id,
      formId: s.sectionId,
      formHeading: s.formHeading,
      purpose: s.purpose,
      pagePath: pagePath(s.pageSlug),
      fields: s.fields.map((f) => ({ name: f.name, label: f.label, value: f.value })),
      submittedAt: s.createdAt.toISOString(),
    })),
  };
}

/** GET /analytics?days=（analytics.read）：日別の閲覧数（日本時間、最大90日） */
export async function analyticsForExtension(ctx: ExtApiContext, params: URLSearchParams) {
  requireExtPermission(ctx, 'analytics.read');
  const { days } = z
    .object({ days: z.coerce.number().int().min(1).max(90).default(28) })
    .parse(Object.fromEntries(params));
  const start = new Date(Date.now() + 9 * 3600_000 - (days - 1) * 86400_000)
    .toISOString()
    .slice(0, 10);
  const rows = await inSite(ctx, (tx) =>
    tx
      .select({
        day: siteAnalyticsDaily.day,
        path: siteAnalyticsDaily.path,
        source: siteAnalyticsDaily.source,
        pageviews: siteAnalyticsDaily.pageviews,
        entrances: siteAnalyticsDaily.entrances,
      })
      .from(siteAnalyticsDaily)
      .where(
        and(
          eq(siteAnalyticsDaily.siteId, ctx.installation.siteId),
          eq(siteAnalyticsDaily.orgId, ctx.installation.orgId),
          gte(siteAnalyticsDaily.day, start),
        ),
      ),
  );
  const merged = new Map<
    string,
    { date: string; path: string; source: string; pageviews: number; entrances: number }
  >();
  for (const r of rows) {
    const k = `${r.day}|${r.path}|${r.source}`;
    const m = merged.get(k) ?? {
      date: String(r.day),
      path: r.path,
      source: r.source,
      pageviews: 0,
      entrances: 0,
    };
    m.pageviews += r.pageviews;
    m.entrances += r.entrances;
    merged.set(k, m);
  }
  return {
    rows: [...merged.values()].sort(
      (a, b) => a.date.localeCompare(b.date) || a.path.localeCompare(b.path),
    ),
  };
}
