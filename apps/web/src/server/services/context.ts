import { and, eq, isNull } from 'drizzle-orm';
import { can, type Permission } from '../authz';
import { growthBlockedError, loadEntitlements } from '../billing/entitlements';
import type { Database } from '../db/client';
import {
  memberships,
  organizations,
  sites,
  users,
  userTwoFactor,
  type MemberRole,
  type Organization,
  type Site,
} from '../db/schema';
import { withOrg, withSystem, type Tx } from '../db/tenant';
import { AppError, forbidden, notFound } from '../errors';
import { refusal } from '../i18n-errors';

const UUID = /^[0-9a-f-]{36}$/i;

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
  /** The organization demands two-factor login and this member does not have it (see openOrg) */
  twoFactorMissing?: boolean;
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

/**
 * 組織への所属を確認する。所属していなければ組織の存在を明かさず 404。
 * For somebody who is at the screen, use openOrg() instead: this function also serves background jobs, which finish
 * what a member started and therefore only report `twoFactorMissing`. Nothing goes on in the name of a member whose
 * account the operator has stopped.
 */
export async function resolveOrgContext(
  db: Database,
  userId: string,
  orgId: string,
  permission: Permission,
): Promise<OrgContext> {
  if (!UUID.test(orgId)) throw notFound('組織');
  const { m, blocked } = await withSystem(db, async (tx) => {
    const [m] = await tx
      .select({
        role: memberships.role,
        twoFactorFrom: organizations.requireTwoFactorFrom,
        twoFactorSince: userTwoFactor.confirmedAt,
      })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(userTwoFactor, eq(userTwoFactor.userId, memberships.userId))
      .where(
        and(eq(memberships.orgId, orgId), eq(memberships.userId, userId), isNull(users.disabledAt)),
      );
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
    twoFactorMissing: !!m.twoFactorFrom && m.twoFactorFrom <= new Date() && !m.twoFactorSince,
  };
}

/** For every request of a person: like resolveOrgContext(), but keeps out members who still have to set up two-factor login */
export async function openOrg(
  db: Database,
  userId: string,
  orgId: string,
  permission: Permission,
): Promise<OrgContext> {
  const ctx = await resolveOrgContext(db, userId, orgId, permission);
  if (ctx.twoFactorMissing)
    throw new AppError(
      403,
      'two_factor_required',
      'この組織を開くには、2段階認証の設定が必要です。アカウントの画面で設定してください',
    );
  return ctx;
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

/**
 * Keeps an organization from being deleted until the transaction ends, for work that adds something to it or decides
 * about it. Has to come before every other lock: the deletion begins with the organization too, and in another order two
 * transactions could wait for each other.
 */
export async function holdOrg(
  tx: Tx,
  orgId: string,
  gone: () => AppError = () => notFound('組織'),
): Promise<void> {
  const [org] = await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .for('key share');
  if (!org) throw gone();
}

/**
 * An archived site rests: it can be looked at, restored and emptied. This refuses whatever changes it, adds something
 * to it or sends something out for it.
 */
export function assertActive(site: Pick<Site, 'archivedAt'>): void {
  if (site.archivedAt) throw refusal(409, 'site_archived');
}

/**
 * The operator has stopped the site (services/suspension.ts). Whatever would put something of it before the public has
 * to ask here, with the site locked, and only the operator can lift the stop.
 */
export function assertNotStopped(site: Pick<Site, 'suspendedAt' | 'suspendedReason'>): void {
  if (site.suspendedAt) throw refusal(409, 'site_suspended', { reason: site.suspendedReason });
}

function siteOf(tx: Tx, ctx: Pick<OrgContext, 'orgId'>, siteId: string) {
  if (!UUID.test(siteId)) throw notFound('サイト');
  return tx
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
}

export async function activeSite(tx: Tx, ctx: OrgContext, siteId: string): Promise<Site> {
  const [site] = await siteOf(tx, ctx, siteId);
  if (!site) throw notFound('サイト');
  assertActive(site);
  return site;
}

/**
 * The site that is about to change, locked until the transaction ends.
 * @param opts.evenArchived for what only takes something away, such as a share or a recipient
 */
export async function lockSite(
  tx: Tx,
  ctx: Pick<OrgContext, 'orgId'>,
  siteId: string,
  opts: { evenArchived?: boolean } = {},
): Promise<Site> {
  const [site] = await siteOf(tx, ctx, siteId).for('update');
  if (!site) throw notFound('サイト');
  if (!opts.evenArchived) assertActive(site);
  return site;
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
