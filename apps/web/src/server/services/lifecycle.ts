/**
 * アカウントとデータのライフサイクル（M08）。
 *
 * - 契約の終了後、保持期間（BILLING_RETENTION_DAYS）を過ぎたら、サイト・フォームの受信・素材を削除する。
 *   組織・メンバー・契約・請求書の写し・監査履歴・問い合わせ対応の記録は残す（再契約の判断と会計・問い合わせのため）。
 * - 退会：利用者のアカウントを削除する。1人だけで使っている組織は組織ごと削除する。
 *   ほかのメンバーがいる組織の唯一の所有者・有料の契約が続いている組織があれば、先に引き継ぎ・解約を求める。
 * - ストレージのファイルを先に消し、DB の行を後で消す（途中で止まっても再実行で残りを消せる）。
 */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { verifyPassword } from '../auth/crypto';
import { loadEntitlements } from '../billing/entitlements';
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
  sitePublications,
  sites,
  users,
  type PublicationManifest,
  type User,
} from '../db/schema';
import { allowAuditPurge, withSystem, type Tx } from '../db/tenant';
import { AppError, conflict } from '../errors';
import type { JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';
import { thumbnailKey } from '../publish/images';
import { getStorage, type ObjectStorage } from '../storage';
import { recordAudit } from './audit';
import { BILLING_PURGE_JOB, notifyOwners } from './billing';

/** 組織のファイル（素材の各版・公開版のページと素材の写し・データの書き出し）のキー。共有の実行ファイル（runtime/）は含めない */
export async function orgObjectKeys(tx: Tx, orgId: string): Promise<string[]> {
  const keys = new Set<string>();
  const versions = await tx
    .select({ key: assetVersions.storageKey })
    .from(assetVersions)
    .where(eq(assetVersions.orgId, orgId));
  for (const v of versions) {
    keys.add(v.key);
    // Deleting a key that does not exist is not an error, and most images have a thumbnail
    keys.add(thumbnailKey(v.key));
  }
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

/** サイト・フォームの受信・素材（サイトに属するデータ）を削除する。何度実行しても同じ結果になる */
export async function purgeOrgContent(
  db: Database,
  orgId: string,
  storage: ObjectStorage = getStorage(),
): Promise<PurgeResult> {
  const keys = await withSystem(db, (tx) => orgObjectKeys(tx, orgId));
  let objects = 0;
  for (const key of keys) {
    await storage.delete(key);
    objects++;
  }
  return withSystem(db, async (tx) => {
    const siteRows = await tx
      .delete(sites)
      .where(eq(sites.orgId, orgId))
      .returning({ id: sites.id });
    const assetRows = await tx
      .delete(assets)
      .where(eq(assets.orgId, orgId))
      .returning({ id: assets.id });
    await tx.delete(invitations).where(eq(invitations.orgId, orgId));
    return { sites: siteRows.length, assets: assetRows.length, objects };
  });
}

const dateJa = (d: Date) =>
  d.toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

/** 保持期間を過ぎた契約終了の組織のデータを削除する（予定の時刻に1回。再契約していれば何もしない） */
export function createPurgeHandler(opts: { storage?: () => ObjectStorage } = {}): JobHandler {
  return {
    type: BILLING_PURGE_JOB,
    async run({ db, job }) {
      const orgId = String(job.payload.orgId ?? '');
      const check = await withSystem(db, async (tx) => {
        const [a] = await tx.select().from(billingAccounts).where(eq(billingAccounts.orgId, orgId));
        const e = await loadEntitlements(tx, orgId);
        return { a, e };
      });
      const { a, e } = check;
      if (!a || e.state !== 'ended' || !a.purgeAfter) return { skipped: e.state };
      if (a.purgedAt) return { skipped: 'already_purged' };
      if (a.purgeAfter.getTime() > Date.now()) return { skipped: 'not_yet' };
      const r = await purgeOrgContent(db, orgId, (opts.storage ?? getStorage)());
      await withSystem(db, async (tx) => {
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
          data: { ...r, endedAt: a.endedAt?.toISOString() ?? null },
        });
        await notifyOwners(tx, orgId, 'billing.purged', 'データを削除しました', (org) =>
          [
            `「${org.name}」は契約の終了から保持期間（${getConfig().BILLING_RETENTION_DAYS}日）が過ぎたため、${dateJa(new Date())}にサイト・フォームの受信・素材を削除しました。`,
            `削除したもの：サイト ${r.sites}件、素材 ${r.assets}件`,
            '請求書と契約の記録は「契約・請求」から引き続き確認できます。',
          ].join('\n'),
        );
      });
      log.info('billing.purged', { orgId, ...r });
      return r;
    },
  };
}

export const billingPurgeHandler = createPurgeHandler();

// ---------------------------------------------------------------------------
// 退会
// ---------------------------------------------------------------------------

const WithdrawInput = z.object({
  password: z.string().min(1, 'パスワードを入力してください').max(200),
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
): Promise<{ code: string; message: string } | null> {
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
export async function planWithdrawal(db: Database, userId: string): Promise<WithdrawPlan> {
  return withSystem(db, async (tx) => {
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
  });
}

/**
 * 退会する。パスワードで本人を確かめ、1人だけの組織は組織ごと削除し、アカウントを削除する。
 * 完了の知らせは削除の前に登録したメールで送る（アドレスはメールの送信記録だけに残る）。
 */
export async function withdrawAccount(
  db: Database,
  user: User,
  raw: unknown,
  storage: ObjectStorage = getStorage(),
) {
  const { password } = WithdrawInput.parse(raw);
  if (!(await verifyPassword(password, user.passwordHash)))
    throw new AppError(403, 'wrong_password', 'パスワードが違います');
  const plan = await planWithdrawal(db, user.id);
  if (plan.blockers.length)
    throw conflict('withdraw_blocked', plan.blockers.map((b) => b.message).join('。'), {
      blockers: plan.blockers,
    });

  // ファイルを先に消す（DB の削除の後で止まると、ファイルの場所が分からなくなるため）
  for (const o of plan.deleteOrgs) await purgeOrgContent(db, o.id, storage);
  await withSystem(db, async (tx) => {
    // 判定の後に状況が変わっていないか、同じトランザクションで確かめ直す
    const ids = plan.deleteOrgs.map((o) => o.id);
    if (ids.length) {
      const [{ n }] = (await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(memberships)
        .where(and(inArray(memberships.orgId, ids), ne(memberships.userId, user.id)))) as [
        { n: number },
      ];
      if (n > 0)
        throw conflict('withdraw_changed', '組織のメンバーが変わりました。もう一度お試しください');
      await allowAuditPurge(tx);
      await tx.delete(organizations).where(inArray(organizations.id, ids));
    }
    await recordAudit(tx, {
      orgId: null,
      actorUserId: null,
      action: 'account.withdrawn',
      targetType: 'user',
      targetId: user.id,
      data: { deletedOrgs: ids.length, leftOrgs: plan.leaveOrgs.length },
    });
    for (const o of plan.leaveOrgs)
      await recordAudit(tx, {
        orgId: o.id,
        actorUserId: null,
        action: 'member.withdrawn',
        targetType: 'user',
        targetId: user.id,
      });
    await queueEmail(tx, {
      to: user.email,
      subject: '退会の手続きが完了しました',
      text: [
        `${user.displayName} 様`,
        '',
        'アカウントを削除し、退会の手続きが完了しました。',
        plan.deleteOrgs.length
          ? `削除した組織：${plan.deleteOrgs.map((o) => o.name).join('、')}（サイト・フォームの受信・素材を含む）`
          : '',
        plan.leaveOrgs.length
          ? `所属を外れた組織：${plan.leaveOrgs.map((o) => o.name).join('、')}（組織のデータはほかのメンバーが引き続き使います）`
          : '',
        'バックアップに残るデータは、運用の保持期間の後に自動で消去されます。',
        '心当たりがない場合は、このメールに返信せず運営者にお問い合わせください。',
        '',
      ]
        .filter((l, i, a) => l !== '' || a[i - 1] !== '')
        .join('\n'),
      kind: 'account.withdrawn',
    });
    await tx.delete(users).where(eq(users.id, user.id));
  });
  log.info('account.withdrawn', { deletedOrgs: plan.deleteOrgs.length });
  return { deletedOrgs: plan.deleteOrgs, leftOrgs: plan.leaveOrgs };
}
