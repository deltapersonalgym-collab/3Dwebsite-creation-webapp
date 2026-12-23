/**
 * 運営者による拡張の審査（M07）：審査待ちの版の承認・却下、問題のある版の停止と解除、カタログから外す。
 * 運営者は組織をまたいで操作するため、利用者の platform_role が operator であることを確かめ、
 * 組織をまたぐ処理（withSystem）で読み書きする。操作は監査履歴に残し、関係する組織にメールで知らせる。
 */
import {
  compareVersions,
  EXTENSION_PERMISSIONS,
  isCompatibleEngine,
  type ExtensionPermission,
} from '@voxigon/extension-sdk';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { getConfig, operatorsNeedTwoFactor } from '../config';
import type { Database } from '../db/client';
import {
  extensionInstallations,
  extensions,
  extensionVersions,
  memberships,
  organizations,
  sites,
  users,
  type Extension,
  type ExtensionVersion,
  type User,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, badRequest, conflict, forbidden, notFound } from '../errors';
import { readableManifest } from '../extensions/platform';
import { queueEmail } from '../mail';
import { memberMail, type Reader } from '../mail/members';
import { recordAudit } from './audit';
import { ensureOfficialExtensions, type VersionView } from './extensions';

export interface OperatorContext {
  db: Database;
  user: User;
}

/** `user` comes from currentUser(). A user read in another way counts as one without two-factor login */
export function requireOperator(
  db: Database,
  user: (User & { twoFactorEnabled?: boolean }) | null,
): OperatorContext {
  if (!user || user.platformRole !== 'operator' || user.disabledAt)
    throw forbidden('運営者だけが行える操作です');
  if (operatorsNeedTwoFactor(getConfig()) && !user.twoFactorEnabled)
    throw new AppError(
      403,
      'two_factor_required',
      '運営者の操作には、2段階認証の設定が必要です。アカウントの画面で設定してください',
    );
  return { db, user };
}

const isUuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

export interface ReviewVersionView extends VersionView {
  manifest: Record<string, unknown>;
  /** 直前に承認された版。初めての版には無い */
  comparedWith: string | null;
  /** その版から増えた権限（比べる版が無ければ、求める権限のすべて） */
  addedPermissions: { key: string; label: string }[];
  installs: number;
  /** 保存済みの manifest が読めない（承認できない。停止はできる） */
  unreadable: boolean;
}

export interface ReviewExtensionView {
  id: string;
  slug: string;
  name: string;
  official: boolean;
  status: Extension['status'];
  delistedReason: string | null;
  developer: { orgId: string | null; orgName: string | null };
  versions: ReviewVersionView[];
}

function reviewVersion(
  v: ExtensionVersion,
  prevApproved: ExtensionVersion | undefined,
  installs: number,
): ReviewVersionView {
  // 読めない manifest（保存後の不具合）でも、運営者が一覧で見て停止できるようにする
  const m = readableManifest(v.manifest);
  const before = (prevApproved && readableManifest(prevApproved.manifest)?.permissions) || [];
  const comparedWith = prevApproved?.version ?? null;
  if (!m)
    return {
      id: v.id,
      version: v.version,
      status: v.status,
      reviewNote: v.reviewNote,
      suspendedReason: v.suspendedReason,
      submittedAt: v.createdAt.toISOString(),
      reviewedAt: v.reviewedAt?.toISOString() ?? null,
      engine: '',
      compatible: false,
      permissions: [],
      events: [],
      blocks: [],
      manifest: v.manifest,
      comparedWith,
      addedPermissions: [],
      installs,
      unreadable: true,
    };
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
    events: m.webhook?.events ?? [],
    blocks: m.blocks.map((b) => ({ id: b.id, name: b.name })),
    manifest: v.manifest,
    comparedWith,
    addedPermissions: m.permissions
      .filter((p) => !before.includes(p))
      .map((p) => ({ key: p, label: EXTENSION_PERMISSIONS[p as ExtensionPermission].label })),
    installs,
    unreadable: false,
  };
}

async function buildView(tx: Tx, ext: Extension): Promise<ReviewExtensionView> {
  const vers = (
    await tx.select().from(extensionVersions).where(eq(extensionVersions.extensionId, ext.id))
  ).sort((a, b) => compareVersions(b.version, a.version));
  const inst = await tx
    .select({ versionId: extensionInstallations.versionId })
    .from(extensionInstallations)
    .where(eq(extensionInstallations.extensionId, ext.id));
  const [org] = ext.orgId
    ? await tx
        .select({ name: organizations.name })
        .from(organizations)
        .where(eq(organizations.id, ext.orgId))
    : [];
  return {
    id: ext.id,
    slug: ext.slug,
    name: ext.name,
    official: ext.builtin !== null,
    status: ext.status,
    delistedReason: ext.delistedReason,
    developer: { orgId: ext.orgId, orgName: org?.name ?? null },
    versions: vers.map((v, i) =>
      reviewVersion(
        v,
        vers.slice(i + 1).find((p) => p.status === 'approved' || p.status === 'suspended'),
        inst.filter((x) => x.versionId === v.id).length,
      ),
    ),
  };
}

/** 審査の一覧（審査待ちがある拡張を先に） */
export async function listExtensionsForReview(op: OperatorContext): Promise<ReviewExtensionView[]> {
  await ensureOfficialExtensions(op.db);
  return withSystem(op.db, async (tx) => {
    const rows = await tx.select().from(extensions).orderBy(desc(extensions.updatedAt));
    // 1つのトランザクションの接続で、問い合わせは順に行う
    const views: ReviewExtensionView[] = [];
    for (const e of rows) views.push(await buildView(tx, e));
    const pending = (v: ReviewExtensionView) => v.versions.some((x) => x.status === 'submitted');
    return views.sort((a, b) => Number(pending(b)) - Number(pending(a)));
  });
}

async function loadVersion(tx: Tx, versionId: string) {
  if (!isUuid(versionId)) throw notFound('拡張の版');
  const [v] = await tx
    .select()
    .from(extensionVersions)
    .where(eq(extensionVersions.id, versionId))
    .for('update');
  if (!v) throw notFound('拡張の版');
  const [ext] = await tx.select().from(extensions).where(eq(extensions.id, v.extensionId));
  return { v, ext: ext! };
}

/** 組織の所有者・管理者のメールアドレス */
async function orgAdmins(
  tx: Tx,
  orgIds: string[],
): Promise<(Reader & { orgId: string; org: string; email: string })[]> {
  if (orgIds.length === 0) return [];
  return tx
    .select({
      orgId: memberships.orgId,
      org: organizations.name,
      email: users.email,
      name: users.displayName,
      uiLocale: users.uiLocale,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(inArray(memberships.orgId, orgIds), inArray(memberships.role, ['owner', 'admin'])));
}

const ReviewInput = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(2000).optional(),
});

/**
 * 審査待ちの版を承認・却下する。却下には理由が必要。結果は開発した組織の所有者・管理者に知らせる。
 */
export async function reviewExtensionVersion(op: OperatorContext, versionId: string, raw: unknown) {
  const input = ReviewInput.parse(raw);
  if (input.decision === 'reject' && !input.note)
    throw badRequest('却下する理由を書いてください（開発者に伝わります）');
  return withSystem(op.db, async (tx) => {
    const { v, ext } = await loadVersion(tx, versionId);
    if (v.status !== 'submitted') throw conflict('not_submitted', 'この版は審査待ちではありません');
    const m = readableManifest(v.manifest) ?? {
      name: ext.name,
      engine: '',
    };
    if (input.decision === 'approve' && !isCompatibleEngine(m.engine))
      throw new AppError(
        422,
        'incompatible_engine',
        'この版はこのプラットフォームの拡張APIと互換ではないため承認できません',
      );
    const status = input.decision === 'approve' ? 'approved' : 'rejected';
    const now = new Date();
    await tx
      .update(extensionVersions)
      .set({
        status,
        reviewNote: input.note ?? null,
        reviewedBy: op.user.id,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(extensionVersions.id, v.id));
    await recordAudit(tx, {
      orgId: ext.orgId,
      actorUserId: op.user.id,
      action: input.decision === 'approve' ? 'extension.approve' : 'extension.reject',
      targetType: 'extension_version',
      targetId: v.id,
      data: { extension: ext.slug, version: v.version, note: input.note ?? null },
    });
    for (const a of await orgAdmins(tx, ext.orgId ? [ext.orgId] : [])) {
      await queueEmail(tx, {
        kind: 'extension_review',
        to: a.email,
        ...memberMail(
          status === 'approved' ? 'extension.approved' : 'extension.rejected',
          a,
          a.org,
          { name: m.name, version: v.version, note: input.note || null },
        ),
      });
    }
    return { status };
  });
}

/**
 * 承認済みの版を停止する。導入済みのサイトでも、公開ページのブロック・イベント・API がすぐ止まる。
 * 導入している組織の所有者・管理者に、動く版へ戻すよう知らせる。
 */
export async function suspendExtensionVersion(
  op: OperatorContext,
  versionId: string,
  raw: unknown,
) {
  const { reason } = z
    .object({ reason: z.string().trim().min(1, '停止する理由を書いてください').max(2000) })
    .parse(raw);
  return withSystem(op.db, async (tx) => {
    const { v, ext } = await loadVersion(tx, versionId);
    if (v.status !== 'approved')
      throw conflict('not_approved', '停止できるのは承認済みの版だけです');
    const now = new Date();
    await tx
      .update(extensionVersions)
      .set({ status: 'suspended', suspendedReason: reason, suspendedAt: now, updatedAt: now })
      .where(eq(extensionVersions.id, v.id));
    const affected = await tx
      .select({ orgId: extensionInstallations.orgId, siteName: sites.name })
      .from(extensionInstallations)
      .innerJoin(sites, eq(sites.id, extensionInstallations.siteId))
      .where(eq(extensionInstallations.versionId, v.id));
    await recordAudit(tx, {
      orgId: ext.orgId,
      actorUserId: op.user.id,
      action: 'extension.suspend',
      targetType: 'extension_version',
      targetId: v.id,
      data: { extension: ext.slug, version: v.version, reason, installations: affected.length },
    });
    const m = { name: readableManifest(v.manifest)?.name ?? ext.name };
    const orgIds = [...new Set(affected.map((a) => a.orgId))];
    for (const a of await orgAdmins(tx, orgIds)) {
      const names = affected.filter((x) => x.orgId === a.orgId).map((x) => x.siteName);
      await queueEmail(tx, {
        kind: 'extension_suspended',
        to: a.email,
        ...memberMail('extension.stopped', a, a.org, {
          name: m.name,
          version: v.version,
          reason,
          sites: names,
        }),
      });
    }
    if (ext.orgId) {
      for (const a of await orgAdmins(tx, [ext.orgId])) {
        await queueEmail(tx, {
          kind: 'extension_suspended',
          to: a.email,
          ...memberMail('extension.stopped.developer', a, a.org, {
            name: m.name,
            version: v.version,
            reason,
          }),
        });
      }
    }
    return { status: 'suspended' as const, installations: affected.length };
  });
}

/** 停止を解除する（承認済みに戻す） */
export async function unsuspendExtensionVersion(op: OperatorContext, versionId: string) {
  return withSystem(op.db, async (tx) => {
    const { v, ext } = await loadVersion(tx, versionId);
    if (v.status !== 'suspended') throw conflict('not_suspended', 'この版は停止されていません');
    await tx
      .update(extensionVersions)
      .set({ status: 'approved', suspendedReason: null, suspendedAt: null, updatedAt: new Date() })
      .where(eq(extensionVersions.id, v.id));
    await recordAudit(tx, {
      orgId: ext.orgId,
      actorUserId: op.user.id,
      action: 'extension.unsuspend',
      targetType: 'extension_version',
      targetId: v.id,
      data: { extension: ext.slug, version: v.version },
    });
    return { status: 'approved' as const };
  });
}

/** カタログから外す・戻す（外しても導入済みのサイトは動き続ける。新しい導入だけ止まる） */
export async function setExtensionListing(op: OperatorContext, extensionId: string, raw: unknown) {
  const input = z
    .object({ listed: z.boolean(), reason: z.string().trim().max(2000).optional() })
    .parse(raw);
  if (!input.listed && !input.reason) throw badRequest('カタログから外す理由を書いてください');
  if (!isUuid(extensionId)) throw notFound('拡張');
  return withSystem(op.db, async (tx) => {
    const [ext] = await tx
      .select()
      .from(extensions)
      .where(eq(extensions.id, extensionId))
      .for('update');
    if (!ext) throw notFound('拡張');
    await tx
      .update(extensions)
      .set({
        status: input.listed ? 'listed' : 'delisted',
        delistedReason: input.listed ? null : input.reason!,
        updatedAt: new Date(),
      })
      .where(eq(extensions.id, ext.id));
    await recordAudit(tx, {
      orgId: ext.orgId,
      actorUserId: op.user.id,
      action: input.listed ? 'extension.relist' : 'extension.delist',
      targetType: 'extension',
      targetId: ext.id,
      data: { extension: ext.slug, reason: input.reason ?? null },
    });
    return { status: input.listed ? 'listed' : 'delisted' };
  });
}
