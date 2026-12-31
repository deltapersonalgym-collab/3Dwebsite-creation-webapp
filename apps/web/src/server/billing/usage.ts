import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { assetVersions, invitations, memberships, siteDomains, sites } from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError } from '../errors';
import {
  assertCanGrow,
  assertFeature,
  assertWithinLimit,
  loadEntitlements,
  type Entitlements,
  type LimitKey,
  type PlanLimitDetails,
} from './entitlements';
import type { PlanFeature } from './plans';

/**
 * 利用量と上限の適用（M08）。追加の前に、同じ組織の追加を順番に処理するロックを取ってから数える
 * （同時に2件追加して上限を超えることがないように）。数え方は契約の画面の表示と同じ。
 */

export interface UsageCounts {
  sites: number;
  customDomains: number;
  /** 所属しているメンバーと、有効な招待の合計 */
  members: number;
  storageBytes: number;
}

export async function usageCounts(tx: Tx, orgId: string): Promise<UsageCounts> {
  const [s] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(sites)
    .where(and(eq(sites.orgId, orgId), isNull(sites.archivedAt)));
  const [d] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(siteDomains)
    .where(and(eq(siteDomains.orgId, orgId), ne(siteDomains.status, 'released')));
  const [m] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(memberships)
    .where(eq(memberships.orgId, orgId));
  const [i] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(invitations)
    .where(
      and(
        eq(invitations.orgId, orgId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        sql`${invitations.expiresAt} > now()`,
      ),
    );
  const [b] = await tx
    .select({ n: sql<string>`coalesce(sum(${assetVersions.size}), 0)` })
    .from(assetVersions)
    // Those without their file take up nothing
    .where(and(eq(assetVersions.orgId, orgId), isNull(assetVersions.deletedAt)));
  return {
    sites: s?.n ?? 0,
    customDomains: d?.n ?? 0,
    members: (m?.n ?? 0) + (i?.n ?? 0),
    storageBytes: Number(b?.n ?? 0),
  };
}

/** 同じ組織の追加を順番に処理する（トランザクションの終わりまで） */
async function lockOrgUsage(tx: Tx, orgId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`org-usage:${orgId}`}))`);
}

const MB = 1024 * 1024;

/**
 * 追加の前に呼ぶ。上限を超える・未払いで制限中・契約の終了後なら業務エラー（402）を投げる。
 * adding は追加する量（素材は バイト）。
 */
export async function enforceLimit(
  tx: Tx,
  orgId: string,
  key: Exclude<LimitKey, 'languages'>,
  adding = 1,
): Promise<Entitlements> {
  const e = await loadEntitlements(tx, orgId);
  if (e.state === 'unmanaged') return e;
  assertCanGrow(e);
  await lockOrgUsage(tx, orgId);
  const u = await usageCounts(tx, orgId);
  if (key === 'storageMb') assertWithinLimit(e, key, u.storageBytes / MB, adding / MB);
  else assertWithinLimit(e, key, u[key], adding);
  return e;
}

/** The limit that one more would exceed, for pages that say so before somebody tries. Null while there is room */
export async function limitReached(
  tx: Tx,
  orgId: string,
  key: 'sites' | 'customDomains' | 'members',
): Promise<PlanLimitDetails | null> {
  const e = await loadEntitlements(tx, orgId);
  if (e.state === 'unmanaged') return null;
  try {
    assertWithinLimit(e, key, (await usageCounts(tx, orgId))[key], 1);
    return null;
  } catch (err) {
    if (err instanceof AppError && err.code === 'plan_limit')
      return err.details as PlanLimitDetails;
    throw err;
  }
}

/** 公開・AI など、量の上限はないが未払い・契約の終了で止める操作の前に呼ぶ */
export async function enforceCanGrow(tx: Tx, orgId: string): Promise<Entitlements> {
  const e = await loadEntitlements(tx, orgId);
  assertCanGrow(e);
  return e;
}

/** Before a plan feature is switched on (approvals, extensions). A 402 `plan_feature` if the plan does not include it */
export async function enforceFeature(
  tx: Tx,
  orgId: string,
  feature: PlanFeature,
): Promise<Entitlements> {
  const e = await loadEntitlements(tx, orgId);
  assertFeature(e, feature);
  return e;
}
