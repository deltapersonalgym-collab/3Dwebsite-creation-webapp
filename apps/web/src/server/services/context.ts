import { and, eq } from 'drizzle-orm';
import { can, type Permission } from '../authz';
import { growthBlockedError, loadEntitlements } from '../billing/entitlements';
import type { Database } from '../db/client';
import { memberships, organizations, type MemberRole, type Organization } from '../db/schema';
import { withOrg, withSystem, type Tx } from '../db/tenant';
import { AppError, forbidden, notFound } from '../errors';

/** 認可済みの組織コンテキスト。サービス関数はこれを受け取り、組織スコープで処理する。 */
export interface OrgContext {
  db: Database;
  orgId: string;
  userId: string;
  role: MemberRole;
  /** 契約の終了後（M08）・組織の削除の予定中（M09）で閲覧のみ。変更の権限を要する操作を断る */
  readOnly?: boolean;
  /** 閲覧のみの理由に合わせたエラー */
  readOnlyError?: AppError;
}

/**
 * 契約の終了後（閲覧のみ）に断る権限。閲覧・書き出し・契約の再開・メンバーの削除・組織の設定は続けられる
 * （メンバーの招待は上限の確認で断る）。
 */
export const READ_ONLY_BLOCKED: ReadonlySet<Permission> = new Set<Permission>([
  'site.create',
  'site.edit',
  'site.approve',
  'site.publish',
  'facts.verify',
  'asset.upload',
  'forms.manage',
  'analytics.manage',
  'extensions.manage',
  'extensions.develop',
  'brand.manage',
]);

/** 組織への所属を確認する。所属していなければ組織の存在を明かさず 404。 */
export async function resolveOrgContext(
  db: Database,
  userId: string,
  orgId: string,
  permission: Permission,
): Promise<OrgContext> {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw notFound('組織');
  const { m, blocked } = await withSystem(db, async (tx) => {
    const [m] = await tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
    if (!m) return { m, blocked: null };
    // 契約を管理しない配備でも、組織の削除の予定中は閲覧のみにする（M09）
    const e = await loadEntitlements(tx, orgId);
    return { m, blocked: e.readOnly ? growthBlockedError(e) : null };
  });
  if (!m) throw notFound('組織');
  if (!can(m.role, permission)) throw forbidden();
  if (blocked && READ_ONLY_BLOCKED.has(permission)) throw blocked;
  return {
    db,
    orgId,
    userId,
    role: m.role,
    readOnly: !!blocked,
    readOnlyError: blocked ?? undefined,
  };
}

export function requirePermission(ctx: OrgContext, permission: Permission): void {
  if (!can(ctx.role, permission)) throw forbidden();
  if (ctx.readOnly && READ_ONLY_BLOCKED.has(permission))
    throw (
      ctx.readOnlyError ??
      new AppError(
        402,
        'contract_ended',
        '契約が終了しているため、この操作はできません。再開するには「契約・請求」からお申し込みください',
      )
    );
}

export function inOrg<T>(ctx: OrgContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withOrg(ctx.db, ctx.orgId, fn);
}

export interface MyOrg {
  org: Organization;
  role: MemberRole;
}

/** 利用者が所属する組織の一覧（組織をまたぐため system で読む）。 */
export async function listMyOrgs(db: Database, userId: string): Promise<MyOrg[]> {
  return withSystem(db, async (tx) => {
    const rows = await tx
      .select({ org: organizations, role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .where(eq(memberships.userId, userId))
      .orderBy(organizations.createdAt);
    return rows;
  });
}

export async function findMyOrgBySlug(
  db: Database,
  userId: string,
  slug: string,
): Promise<MyOrg | null> {
  const all = await listMyOrgs(db, userId);
  return all.find((o) => o.org.slug === slug) ?? null;
}
