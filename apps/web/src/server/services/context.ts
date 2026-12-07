import { and, eq } from 'drizzle-orm';
import { can, type Permission } from '../authz';
import type { Database } from '../db/client';
import { memberships, organizations, type MemberRole, type Organization } from '../db/schema';
import { withOrg, withSystem, type Tx } from '../db/tenant';
import { forbidden, notFound } from '../errors';

/** 認可済みの組織コンテキスト。サービス関数はこれを受け取り、組織スコープで処理する。 */
export interface OrgContext {
  db: Database;
  orgId: string;
  userId: string;
  role: MemberRole;
}

/** 組織への所属を確認する。所属していなければ組織の存在を明かさず 404。 */
export async function resolveOrgContext(
  db: Database,
  userId: string,
  orgId: string,
  permission: Permission,
): Promise<OrgContext> {
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw notFound('組織');
  const [m] = await withSystem(db, (tx) =>
    tx
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId))),
  );
  if (!m) throw notFound('組織');
  if (!can(m.role, permission)) throw forbidden();
  return { db, orgId, userId, role: m.role };
}

export function requirePermission(ctx: OrgContext, permission: Permission): void {
  if (!can(ctx.role, permission)) throw forbidden();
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
