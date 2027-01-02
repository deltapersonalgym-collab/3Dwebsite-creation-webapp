/**
 * アカウントとデータのライフサイクル（M08）。
 *
 * - 契約の終了後、保持期間（BILLING_RETENTION_DAYS）を過ぎたら、サイト・フォームの受信・素材を削除する。
 *   組織・メンバー・契約・請求書の写し・監査履歴・問い合わせ対応の記録は残す（再契約の判断と会計・問い合わせのため）。
 * - 退会：利用者のアカウントを削除する。1人だけで使っている組織は組織ごと削除する。
 *   ほかのメンバーがいる組織の唯一の所有者・有料の契約が続いている組織があれば、先に引き継ぎ・解約を求める。
 * - 消してよいかの判定と行の削除は、1つのトランザクションで行う。関係する行をロックし（lockForDeletion）、すべての条件を
 *   確かめ直してから消すので、断るときは何も変わらない。
 * - ストレージのファイルは、行の削除が確定してからジョブ（storage.delete）が消す。消すファイルの一覧はジョブが持ち、
 *   保存先が止まっていても、消し終わるまで繰り返す。
 */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UiLocale } from '@/i18n/locales';
import { verifyPassword } from '../auth/crypto';
import { loadEntitlements } from '../billing/entitlements';
import { IN_JOB, IN_REQUEST } from '../billing/lease';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  assets,
  assetVersions,
  billingAccounts,
  extensionInstallations,
  extensions,
  invitations,
  memberships,
  organizations,
  orgExports,
  sceneStills,
  siteDomains,
  sitePublications,
  sites,
  users,
  type PublicationManifest,
  type User,
} from '../db/schema';
import { allowAuditPurge, withSystem, type Tx } from '../db/tenant';
import { removeCertificatesLater } from '../domains/cert-removal';
import { AppError, conflict, unauthorized } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { memberLeaves } from '../forms/addresses';
import { queueEmail } from '../mail';
import { withdrawnMail, type DeletionBlock } from '../mail/members';
import { filesOfVersion } from '../storage/asset-files';
import { deleteFilesLater, sweepFoldersLater } from '../storage/deletion';
import { recordAudit } from './audit';
import { BILLING_PURGE_JOB, checkoutIsOpen, closeCheckout, notifyOwners } from './billing';

/** 組織のファイル（素材の各版・公開版のページと素材の写し・データの書き出し）のキー。共有の実行ファイル（runtime/）は含めない */
export async function orgObjectKeys(tx: Tx, orgId: string): Promise<string[]> {
  const keys = new Set<string>();
  const versions = await tx
    .select({ key: assetVersions.storageKey })
    .from(assetVersions)
    .where(eq(assetVersions.orgId, orgId));
  for (const v of versions) for (const key of filesOfVersion(v.key)) keys.add(key);
  const stills = await tx
    .select({ key: sceneStills.storageKey })
    .from(sceneStills)
    .where(eq(sceneStills.orgId, orgId));
  for (const s of stills) keys.add(s.key);
  const pubs = await tx
    .select({ siteId: sitePublications.siteId, manifest: sitePublications.manifest })
    .from(sitePublications)
    .where(eq(sitePublications.orgId, orgId));
  // データの書き出し（M09）の ZIP
  const exports = await tx
    .select({ parts: orgExports.parts })
    .from(orgExports)
    .where(eq(orgExports.orgId, orgId));
  for (const x of exports) for (const part of x.parts ?? []) keys.add(part.key);
  for (const p of pubs) {
    const m = p.manifest as PublicationManifest | null;
    if (!m) continue;
    const files = [
      ...Object.values(m.pages ?? {}),
      m.notFound,
      ...Object.values(m.notFoundIn ?? {}),
      ...Object.values((m as { files?: Record<string, { key: string }> }).files ?? {}),
    ];
    for (const f of files) {
      if (!f?.key) continue;
      if (f.key.startsWith(`published/${p.siteId}/`) || f.key.startsWith(`public/${orgId}/`))
        keys.add(f.key);
    }
  }
  return [...keys];
}

export interface PurgeResult {
  sites: number;
  assets: number;
  objects: number;
}

/**
 * Locks what decides whether organizations may be deleted: until the transaction ends nobody can join them, start a
 * contract or install one of their extensions. Always in this order, so that two transactions never wait for each other.
 */
export async function lockForDeletion(tx: Tx, orgIds: string[]): Promise<void> {
  if (orgIds.length === 0) return;
  await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(inArray(organizations.id, orgIds))
    .orderBy(asc(organizations.id))
    .for('update');
  await tx
    .select({ id: billingAccounts.orgId })
    .from(billingAccounts)
    .where(inArray(billingAccounts.orgId, orgIds))
    .orderBy(asc(billingAccounts.orgId))
    .for('update');
  await tx
    .select({ id: extensions.id })
    .from(extensions)
    .where(inArray(extensions.orgId, orgIds))
    .orderBy(asc(extensions.id))
    .for('update');
}

/** Somebody has opened a payment page since the last one was closed. The next attempt closes this one too */
export const checkoutOpened = () =>
  new JobError('申し込みの決済画面が開かれました', 'checkout_open', true);

/** サイト・フォームの受信・素材（サイトに属するデータ）を削除する。ファイルと証明書は、確定した後にジョブが消す */
async function deleteContent(tx: Tx, orgId: string, orgStays: boolean): Promise<PurgeResult> {
  const files = await orgObjectKeys(tx, orgId);
  // The rows of the domains go with the sites
  const proved = await tx
    .select({ hostname: siteDomains.hostname })
    .from(siteDomains)
    .where(and(eq(siteDomains.orgId, orgId), inArray(siteDomains.status, ['verified', 'active'])));
  const siteRows = await tx.delete(sites).where(eq(sites.orgId, orgId)).returning({ id: sites.id });
  const assetRows = await tx
    .delete(assets)
    .where(eq(assets.orgId, orgId))
    .returning({ id: assets.id });
  await tx.delete(invitations).where(eq(invitations.orgId, orgId));
  await removeCertificatesLater(
    tx,
    proved.map((d) => d.hostname),
  );
  await deleteFilesLater(tx, files);
  await sweepFoldersLater(tx, { orgId, siteIds: siteRows.map((s) => s.id), orgStays });
  return { sites: siteRows.length, assets: assetRows.length, objects: files.length };
}

/** Deletes an organization with everything in it. The caller has locked it (lockForDeletion) and checked that it may go */
export async function deleteOrg(tx: Tx, orgId: string): Promise<PurgeResult> {
  const deleted = await deleteContent(tx, orgId, false);
  await allowAuditPurge(tx);
  await tx.delete(organizations).where(eq(organizations.id, orgId));
  return deleted;
}

/** The contract whose content is due to be deleted, or why there is nothing to delete (yet) */
async function dueForPurge(tx: Tx, orgId: string) {
  const [account] = await tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId));
  const { state } = await loadEntitlements(tx, orgId);
  if (!account?.purgeAfter || state !== 'ended') return { skipped: state };
  if (account.purgedAt) return { skipped: 'already_purged' };
  if (account.purgeAfter.getTime() > Date.now()) return { skipped: 'not_yet' };
  return { account };
}

/** 保持期間を過ぎた契約終了の組織のデータを削除する（予定の時刻に1回。再契約していれば何もしない） */
export function createPurgeHandler(): JobHandler {
  return {
    type: BILLING_PURGE_JOB,
    async run({ db, job }) {
      const orgId = String(job.payload.orgId ?? '');
      const first = await withSystem(db, (tx) => dueForPurge(tx, orgId));
      if ('skipped' in first) return first;
      await closeCheckout(db, orgId, IN_JOB);
      const result = await withSystem(db, async (tx) => {
        await lockForDeletion(tx, [orgId]);
        const due = await dueForPurge(tx, orgId);
        if ('skipped' in due) return due;
        if (await checkoutIsOpen(tx, [orgId])) throw checkoutOpened();
        const deleted = await deleteContent(tx, orgId, true);
        await tx
          .update(billingAccounts)
          .set({ purgedAt: new Date(), updatedAt: new Date() })
          .where(eq(billingAccounts.orgId, orgId));
        await recordAudit(tx, {
          orgId,
          actorUserId: null,
          action: 'billing.purged',
          targetType: 'organization',
          targetId: orgId,
          data: { ...deleted, endedAt: due.account.endedAt?.toISOString() ?? null },
        });
        await notifyOwners(tx, orgId, 'billing.purged', () => ({
          days: getConfig().BILLING_RETENTION_DAYS,
          sites: deleted.sites,
          assets: deleted.assets,
          at: new Date(),
        }));
        return deleted;
      });
      if (!('skipped' in result)) log.info('billing.purged', { orgId, ...result });
      return result;
    },
  };
}

export const billingPurgeHandler = createPurgeHandler();

// ---------------------------------------------------------------------------
// 退会
// ---------------------------------------------------------------------------

const WithdrawInput = z.object({
  password: z.string().min(1, rule('password_missing')).max(200),
});

export interface WithdrawPlan {
  /** 組織ごと削除する（ほかにメンバーがいない） */
  deleteOrgs: { id: string; name: string }[];
  /** 所属を外れるだけの組織 */
  leaveOrgs: { id: string; name: string }[];
  /** 退会の前に必要な対応 */
  blockers: { orgId: string; orgName: string; code: string; message: string }[];
}

/**
 * 組織を削除できない理由（退会で組織ごと消すとき・組織の削除の申請で同じ判定を使う）。なければ null。
 * - 有料・個別の契約が続いている（請求が続くため、先に解約する）
 * - 組織が開発した拡張をほかの組織が導入している（削除で相手の導入まで消えてしまう）
 */
export async function orgDeletionBlocker(
  tx: Tx,
  orgId: string,
  orgName: string,
  doing: '退会' | '削除',
): Promise<{ code: DeletionBlock; message: string } | null> {
  const e = await loadEntitlements(tx, orgId);
  if (['active', 'canceling', 'past_due', 'restricted'].includes(e.state))
    return e.source === 'manual'
      ? {
          code: 'manual_contract',
          message: `「${orgName}」は個別の契約中です。運営者に解約をお問い合わせください`,
        }
      : {
          code: 'subscription_active',
          message: `「${orgName}」の有料の契約が続いています。「契約・請求」から解約し、契約が終わってから${doing}してください`,
        };
  const [inUse] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(extensionInstallations)
    .innerJoin(extensions, eq(extensions.id, extensionInstallations.extensionId))
    .where(and(eq(extensions.orgId, orgId), ne(extensionInstallations.orgId, orgId)));
  if ((inUse?.n ?? 0) > 0)
    return {
      code: 'extensions_in_use',
      message: `「${orgName}」が開発した拡張がほかの組織で使われています。運営者に掲載の終了を依頼してから${doing}してください`,
    };
  return null;
}

/** 退会したときに何が起きるか（画面の確認に出す。退会の実行でも同じ判定を使う） */
export const planWithdrawal = (db: Database, userId: string): Promise<WithdrawPlan> =>
  withSystem(db, (tx) => withdrawalPlan(tx, userId));

async function withdrawalPlan(tx: Tx, userId: string): Promise<WithdrawPlan> {
  const mine = await tx
    .select({ orgId: memberships.orgId, role: memberships.role, name: organizations.name })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(eq(memberships.userId, userId));
  const plan: WithdrawPlan = { deleteOrgs: [], leaveOrgs: [], blockers: [] };
  for (const m of mine) {
    const others = await tx
      .select({ userId: memberships.userId, role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.orgId, m.orgId), ne(memberships.userId, userId)));
    if (others.length > 0) {
      if (m.role === 'owner' && !others.some((o) => o.role === 'owner'))
        plan.blockers.push({
          orgId: m.orgId,
          orgName: m.name,
          code: 'sole_owner',
          message: `「${m.name}」の所有者はあなただけです。ほかのメンバーを所有者にしてから退会してください`,
        });
      else plan.leaveOrgs.push({ id: m.orgId, name: m.name });
      continue;
    }
    const blocker = await orgDeletionBlocker(tx, m.orgId, m.name, '退会');
    if (blocker) {
      plan.blockers.push({ orgId: m.orgId, orgName: m.name, ...blocker });
      continue;
    }
    plan.deleteOrgs.push({ id: m.orgId, name: m.name });
  }
  return plan;
}

function assertNotBlocked({ blockers }: WithdrawPlan): void {
  if (blockers.length > 0)
    throw conflict('withdraw_blocked', blockers.map((b) => b.message).join('。'), { blockers });
}

const idsOf = (orgs: { id: string }[]) => orgs.map((o) => o.id).sort();

/** Two plans that do the same. Names can change without a difference */
const samePlan = (a: WithdrawPlan, b: WithdrawPlan) =>
  [idsOf(a.deleteOrgs), idsOf(a.leaveOrgs)].join('|') ===
  [idsOf(b.deleteOrgs), idsOf(b.leaveOrgs)].join('|');

/**
 * 退会する。パスワードで本人を確かめ、1人だけの組織は組織ごと削除し、アカウントを削除する。
 * 完了の知らせは削除の前に登録したメールで送る（アドレスはメールの送信記録だけに残る）。
 */
export async function withdrawAccount(
  db: Database,
  user: User,
  raw: unknown,
  /** `locale`: language of the page, for people who have not chosen one */
  { locale: requestLocale = 'ja' }: { locale?: UiLocale } = {},
) {
  const { password } = WithdrawInput.parse(raw);
  if (!(await verifyPassword(password, user.passwordHash)))
    throw new AppError(403, 'wrong_password', 'パスワードが違います');
  const plan = await planWithdrawal(db, user.id);
  assertNotBlocked(plan);
  for (const o of plan.deleteOrgs) await closeCheckout(db, o.id, IN_REQUEST);

  await withSystem(db, async (tx) => {
    const [orgIds, leaving] = [idsOf(plan.deleteOrgs), idsOf(plan.leaveOrgs)];
    await lockForDeletion(tx, orgIds);
    if (leaving.length > 0) {
      await tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(inArray(organizations.id, leaving))
        .orderBy(asc(organizations.id))
        .for('key share');
      // Of two owners who leave at once, the second has to see that there is no other owner any more
      await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(inArray(memberships.orgId, leaving), eq(memberships.role, 'owner')))
        .orderBy(asc(memberships.orgId), asc(memberships.userId))
        .for('update');
    }
    // With the person locked, no other organization can be added to theirs
    const [me] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, user.id))
      .for('update');
    if (!me) throw unauthorized();
    // What was true a moment ago may have changed: only from here on does everything stay as it is
    const current = await withdrawalPlan(tx, user.id);
    assertNotBlocked(current);
    if (!samePlan(plan, current) || (await checkoutIsOpen(tx, orgIds)))
      throw refusal(409, 'withdraw_changed');

    for (const id of orgIds) await deleteOrg(tx, id);
    await recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: 'account.withdrawn',
      targetType: 'user',
      targetId: user.id,
      data: { deletedOrgs: orgIds.length, leftOrgs: plan.leaveOrgs.length },
    });
    for (const o of plan.leaveOrgs) {
      await memberLeaves(tx, o.id, user.id);
      await recordAudit(tx, {
        orgId: o.id,
        actorUserId: null,
        action: 'member.withdrawn',
        targetType: 'user',
        targetId: user.id,
      });
    }
    await queueEmail(tx, {
      to: user.email,
      kind: 'account.withdrawn',
      ...withdrawnMail({ name: user.displayName, uiLocale: user.uiLocale }, requestLocale, {
        deleted: plan.deleteOrgs.map((o) => o.name),
        left: plan.leaveOrgs.map((o) => o.name),
      }),
    });
    await tx.delete(users).where(eq(users.id, user.id));
  });
  log.info('account.withdrawn', { deletedOrgs: plan.deleteOrgs.length });
  return { deletedOrgs: plan.deleteOrgs, leftOrgs: plan.leaveOrgs };
}
