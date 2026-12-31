import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import {
  collectAssetRefs,
  localizeDocument,
  migrateDocument,
  siteLangs,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UiLocale } from '@/i18n/locales';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  assets,
  assetVersions,
  previewShareCodes,
  previewShares,
  siteRevisions,
  sites,
  type AssetVersion,
  type PreviewShare,
} from '../db/schema';
import { withSystem } from '../db/tenant';
import { AppError, notFound } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { queueEmail } from '../mail';
import { shareCodeMail } from '../mail/members';
import { canClean, cleanKey, makeCleanCopy, makeTexture, textureKey } from '../publish/images';
import { getStorage } from '../storage';
import { storedFile, type StoredFile } from '../stored-file';
import { nameText } from './accounts';
import { recordAudit } from './audit';
import {
  assertNotStopped,
  inOrg,
  lockSite,
  openOrg,
  requirePermission,
  type OrgContext,
} from './context';
import { assetLookup } from './publications';
import { findStills, shownStills, stillsOf, type FoundStills } from './stills';

/**
 * 下書きの限定共有（限定プレビュー）。
 * リンク（推測できない識別子）に加え、許可したメールアドレスで確認コードを受け取った人、
 * または組織のメンバーだけが閲覧できる。取り消し・期限切れ・許可の削除は次の表示から効く。
 */

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const Email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email(rule('email_format')));

export const ShareInput = z.object({
  label: nameText(100, rule('share_name_missing')),
  emails: z.array(Email).min(1, rule('share_emails_missing')).max(20),
  expiresInDays: z.number().int().min(1).max(90).default(14),
  /** true: 今の下書きの版に固定。false: 最新の下書きを見せる（共有後の編集も見える） */
  pinRevision: z.boolean().default(true),
});

export const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;
const GRANT_DAYS = 7;

export interface ShareView {
  id: string;
  label: string;
  emails: string[];
  revisionId: string | null;
  revisionNumber: number | null;
  url: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastViewedAt: Date | null;
  active: boolean;
  createdAt: Date;
}

function shareUrl(token: string) {
  return `${getConfig().APP_BASE_URL.replace(/\/$/, '')}/share/${token}`;
}

function toView(s: PreviewShare, revisionNumber: number | null): ShareView {
  return {
    id: s.id,
    label: s.label,
    emails: s.allowedEmails,
    revisionId: s.revisionId,
    revisionNumber,
    url: shareUrl(s.token),
    expiresAt: s.expiresAt,
    revokedAt: s.revokedAt,
    lastViewedAt: s.lastViewedAt,
    active: !s.revokedAt && s.expiresAt > new Date(),
    createdAt: s.createdAt,
  };
}

export async function createShare(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'site.edit');
  const input = ShareInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    assertNotStopped(site);
    const emails = [...new Set(input.emails)];
    const [share] = await tx
      .insert(previewShares)
      .values({
        orgId: ctx.orgId,
        siteId,
        revisionId: input.pinRevision ? site.draftRevisionId : null,
        label: input.label,
        allowedEmails: emails,
        token: randomBytes(24).toString('base64url'),
        expiresAt: new Date(Date.now() + input.expiresInDays * 86_400_000),
        createdBy: ctx.userId,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'share.create',
      targetType: 'site',
      targetId: siteId,
      data: {
        shareId: share!.id,
        emails: emails.length,
        revisionNumber: input.pinRevision ? site.draftRevisionNumber : null,
        expiresAt: share!.expiresAt.toISOString(),
      },
    });
    return toView(share!, input.pinRevision ? site.draftRevisionNumber : null);
  });
}

export async function listShares(ctx: OrgContext, siteId: string): Promise<ShareView[]> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({ share: previewShares, number: siteRevisions.number })
      .from(previewShares)
      .leftJoin(siteRevisions, eq(siteRevisions.id, previewShares.revisionId))
      .where(and(eq(previewShares.siteId, siteId), eq(previewShares.orgId, ctx.orgId)))
      .orderBy(desc(previewShares.createdAt))
      .limit(50);
    return rows.map((r) => toView(r.share, r.number));
  });
}

export async function revokeShare(ctx: OrgContext, siteId: string, shareId: string) {
  requirePermission(ctx, 'site.edit');
  if (!isUuid(shareId)) throw notFound('共有');
  return inOrg(ctx, async (tx) => {
    const [share] = await tx
      .update(previewShares)
      .set({ revokedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(previewShares.id, shareId),
          eq(previewShares.siteId, siteId),
          isNull(previewShares.revokedAt),
        ),
      )
      .returning();
    if (!share) throw notFound('共有');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'share.revoke',
      targetType: 'site',
      targetId: siteId,
      data: { shareId },
    });
    return toView(share, null);
  });
}

// ---------------------------------------------------------------------------
// 閲覧する側（ログイン不要）
// ---------------------------------------------------------------------------

/** 有効な共有（取り消し・期限切れ・サイトの保管済み・運営者によるサイトの停止は無効） */
export async function findShare(db: Database, token: string): Promise<PreviewShare | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await withSystem(db, (tx) =>
    tx
      .select({ share: previewShares })
      .from(previewShares)
      .innerJoin(sites, eq(sites.id, previewShares.siteId))
      .where(
        and(
          eq(previewShares.token, token),
          isNull(previewShares.revokedAt),
          gt(previewShares.expiresAt, new Date()),
          isNull(sites.archivedAt),
          isNull(sites.suspendedAt),
        ),
      ),
  );
  return row?.share ?? null;
}

const codeHash = (shareId: string, email: string, code: string) =>
  createHash('sha256').update(`${shareId}:${email}:${code}`).digest('hex');

/**
 * 確認コードを送る。許可されていないメールアドレスには送らないが、応答は同じにする
 * （誰が許可されているかを推測させない）。
 */
export async function requestShareCode(
  db: Database,
  token: string,
  raw: unknown,
  /** Language of the page on which the visitor asks for the code */
  locale: UiLocale = 'ja',
) {
  const { email } = z.object({ email: Email }).parse(raw);
  const share = await findShare(db, token);
  if (!share) throw notFound('共有');
  if (!share.allowedEmails.includes(email)) return { sent: true };
  await withSystem(db, async (tx) => {
    const [recent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(previewShareCodes)
      .where(
        and(
          eq(previewShareCodes.shareId, share.id),
          eq(previewShareCodes.email, email),
          gt(previewShareCodes.createdAt, new Date(Date.now() - 3600_000)),
        ),
      );
    if ((recent?.n ?? 0) >= MAX_CODES_PER_HOUR) return;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + CODE_TTL_MS);
    await tx.insert(previewShareCodes).values({
      shareId: share.id,
      orgId: share.orgId,
      email,
      codeHash: codeHash(share.id, email, code),
      expiresAt,
    });
    await queueEmail(tx, {
      to: email,
      kind: 'share_code',
      until: expiresAt,
      ...shareCodeMail(locale, share.label, code),
    });
  });
  return { sent: true };
}

function sign(payload: string) {
  return createHmac('sha256', `share-view:${getConfig().SESSION_SECRET}`)
    .update(payload)
    .digest('base64url');
}

export function shareCookieName(shareId: string) {
  return `vx_share_${shareId.replace(/-/g, '').slice(0, 12)}`;
}

/** 確認コードを照合し、閲覧の許可（署名付きの値）を返す。間違いが続けばコードを無効にする */
export async function verifyShareCode(
  db: Database,
  token: string,
  raw: unknown,
): Promise<{ cookie: { name: string; value: string; expires: Date } }> {
  const { email, code } = z
    .object({
      email: Email,
      code: z
        .string()
        .trim()
        .regex(/^\d{6}$/, rule('share_code_format')),
    })
    .parse(raw);
  const share = await findShare(db, token);
  if (!share) throw notFound('共有');
  const ok = await withSystem(db, async (tx) => {
    const [row] = await tx
      .select()
      .from(previewShareCodes)
      .where(
        and(
          eq(previewShareCodes.shareId, share.id),
          eq(previewShareCodes.email, email),
          isNull(previewShareCodes.consumedAt),
          gt(previewShareCodes.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(previewShareCodes.createdAt))
      .limit(1)
      .for('update');
    if (!row || row.attempts >= MAX_CODE_ATTEMPTS) return false;
    const a = Buffer.from(row.codeHash, 'hex');
    const b = Buffer.from(codeHash(share.id, email, code), 'hex');
    const match = a.length === b.length && timingSafeEqual(a, b);
    await tx
      .update(previewShareCodes)
      .set(match ? { consumedAt: new Date() } : { attempts: row.attempts + 1 })
      .where(eq(previewShareCodes.id, row.id));
    return match && share.allowedEmails.includes(email);
  });
  if (!ok) throw refusal(400, 'share_code_wrong');
  const expires = new Date(
    Math.min(share.expiresAt.getTime(), Date.now() + GRANT_DAYS * 86_400_000),
  );
  const payload = `${share.id}.${Buffer.from(email).toString('base64url')}.${expires.getTime()}`;
  await withSystem(db, (tx) =>
    recordAudit(tx, {
      orgId: share.orgId,
      actorUserId: null,
      action: 'share.grant',
      targetType: 'site',
      targetId: share.siteId,
      data: { shareId: share.id },
    }),
  );
  return {
    cookie: { name: shareCookieName(share.id), value: `${payload}.${sign(payload)}`, expires },
  };
}

export type ShareViewer = { kind: 'email'; email: string } | { kind: 'member'; userId: string };

/** 閲覧者を判定する（署名付きの許可、または組織のメンバー）。許可がなければ null */
export async function shareViewer(
  db: Database,
  share: PreviewShare,
  cookieValue: string | undefined,
  userId: string | null,
): Promise<ShareViewer | null> {
  if (cookieValue) {
    const parts = cookieValue.split('.');
    if (parts.length === 4) {
      const [id, emailB64, exp, sig] = parts as [string, string, string, string];
      const payload = `${id}.${emailB64}.${exp}`;
      const expected = Buffer.from(sign(payload));
      const given = Buffer.from(sig);
      const email = Buffer.from(emailB64, 'base64url').toString();
      if (
        id === share.id &&
        given.length === expected.length &&
        timingSafeEqual(given, expected) &&
        Number(exp) > Date.now() &&
        share.allowedEmails.includes(email)
      ) {
        return { kind: 'email', email };
      }
    }
  }
  if (userId) {
    // 2段階認証を必須にした組織では、未設定のメンバーは組織を開けない。ここでも、ほかの閲覧者と同じく確認コードを求める
    const member = await openOrg(db, userId, share.orgId, 'site.view').catch((err: unknown) => {
      if (err instanceof AppError) return null;
      throw err;
    });
    if (member) return { kind: 'member', userId };
  }
  return null;
}

export interface SharedDocument {
  document: SiteDocument;
  revisionNumber: number;
  illustrative: Set<string>;
  siteName: string;
}

/** 共有された版（固定していなければ最新の下書き）を読む */
export async function loadSharedDocument(
  db: Database,
  share: PreviewShare,
): Promise<SharedDocument> {
  return withSystem(db, async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, share.siteId));
    const revisionId = share.revisionId ?? site?.draftRevisionId;
    if (!site || !revisionId) throw notFound('版');
    const [rev] = await tx
      .select()
      .from(siteRevisions)
      .where(
        and(
          eq(siteRevisions.id, revisionId),
          eq(siteRevisions.siteId, share.siteId),
          eq(siteRevisions.orgId, share.orgId),
        ),
      );
    if (!rev) throw notFound('版');
    const document = migrateDocument(rev.document).document;
    const ids = [...new Set(collectAssetRefs(document).map((u) => u.assetId))].filter(isUuid);
    const generic =
      ids.length > 0
        ? await tx
            .select({ id: assets.id })
            .from(assets)
            .where(
              and(
                eq(assets.orgId, share.orgId),
                inArray(assets.id, ids),
                eq(assets.rights, 'generic'),
              ),
            )
        : [];
    // 最終閲覧（1分に1回まで更新）
    await tx
      .update(previewShares)
      .set({ lastViewedAt: new Date() })
      .where(
        and(
          eq(previewShares.id, share.id),
          sql`(${previewShares.lastViewedAt} is null or ${previewShares.lastViewedAt} < now() - interval '1 minute')`,
        ),
      );
    return {
      document,
      revisionNumber: rev.number,
      illustrative: new Set(generic.map((g) => g.id)),
      siteName: site.name,
    };
  });
}

/**
 * A picture for somebody outside the organization: like a visitor of the published site, they get the clean copy
 * (publish/images.ts). It is made when somebody asks for it first, and kept next to the original.
 */
const cleanFile = (v: AssetVersion, texture: boolean): StoredFile => ({
  contentType: v.contentType,
  etag: `"${v.sha256}-${texture ? 'texture' : 'clean'}"`,
  read: async () => {
    const storage = getStorage();
    const key = (texture ? textureKey : cleanKey)(v.storageKey);
    const kept = await storage.get(key);
    if (kept) return kept.body;
    const original = await storage.get(v.storageKey);
    const make = texture ? makeTexture : makeCleanCopy;
    const body = original && (await make(original.body, v.contentType));
    if (!body) throw notFound('素材');
    await storage.put(key, body, v.contentType);
    return body;
  },
});

/** 共有された版が参照している素材だけを返す。`texture`: a picture for an object of the 3D */
export async function readSharedAsset(
  db: Database,
  share: PreviewShare,
  assetId: string,
  version: number | undefined,
  texture = false,
) {
  if (!isUuid(assetId)) throw notFound('素材');
  const { document } = await loadSharedDocument(db, share);
  const uses = collectAssetRefs(document).filter((u) => u.assetId === assetId);
  if (uses.length === 0) throw notFound('素材');
  const v = await withSystem(db, async (tx) => {
    const [a] = await tx
      .select()
      .from(assets)
      .where(and(eq(assets.id, assetId), eq(assets.orgId, share.orgId), isNull(assets.deletedAt)));
    // Nothing else has a place on a page. A video, for one, can tell where it was taken
    if (!a || !['image', 'model'].includes(a.kind)) return null;
    // 共有された版が参照している版だけ（固定がなければ現在の版）
    const allowed = new Set(uses.map((u) => u.version ?? a.currentVersion));
    const wanted = version ?? a.currentVersion;
    if (!allowed.has(wanted)) return null;
    const [row] = await tx
      .select()
      .from(assetVersions)
      .where(
        and(
          eq(assetVersions.assetId, assetId),
          eq(assetVersions.version, wanted),
          isNull(assetVersions.deletedAt),
        ),
      );
    return row ?? null;
  });
  if (!v) throw notFound('素材');
  const file = canClean(v.contentType)
    ? cleanFile(v, texture)
    : storedFile(v, v.contentType, '素材');
  return { version: v, file };
}

/** Pictures of the 3D in a shared document, in the language that is shown. The page has them until the 3D runs */
const stillsFor = (db: Database, share: PreviewShare, document: SiteDocument) =>
  withSystem(db, async (tx): Promise<FoundStills> => {
    const lookup = await assetLookup(tx, share.orgId, document);
    return findStills(tx, share.siteId, stillsOf(document, lookup));
  });

export async function sharedStills(db: Database, share: PreviewShare, document: SiteDocument) {
  return shownStills(await stillsFor(db, share, document), `/api/v1/share/${share.token}`);
}

/** Only pictures that the shared document needs in one of its languages, like its files */
export async function readSharedStill(db: Database, share: PreviewShare, id: string) {
  const { document } = await loadSharedDocument(db, share);
  for (const lang of siteLangs(document)) {
    const found = [...(await stillsFor(db, share, localizeDocument(document, lang))).values()];
    const still = found.flatMap((s) => [s.wide, s.phone]).find((s) => s?.id === id);
    if (still) return storedFile(still, 'image/webp', '画像');
  }
  throw notFound('画像');
}
