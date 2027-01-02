/**
 * 拡張へのイベントを積む。元の処理（公開・フォームの受付・導入の変更）と同じトランザクションで、
 * 配送の記録とジョブを作る（元の処理が取り消されればイベントも残らない）。
 */
import type { ExtensionPermission, SubscribableEvent } from '@voxigon/extension-sdk';
import { and, eq, inArray } from 'drizzle-orm';
import {
  extensionDeliveries,
  extensionInstallations,
  extensions,
  extensionVersions,
} from '../db/schema';
import { asSystemWithin, type Tx } from '../db/tenant';
import { enqueueJob } from '../jobs/queue';
import { officialByBuiltin, storedManifest } from './platform';

export const EXTENSION_DELIVER_JOB = 'extension.deliver';
/** 外部の拡張のサーバーへの送信の試行回数（5xx・接続の失敗は間隔をあけて送り直す） */
export const EXTENSION_DELIVER_ATTEMPTS = 8;

export type InstallationEventType =
  | 'installation.created'
  | 'installation.updated'
  | 'installation.disabled'
  | 'installation.enabled'
  | 'installation.deleted';

async function enqueue(tx: Tx, orgId: string, deliveryId: string) {
  const { job } = await enqueueJob(tx, {
    type: EXTENSION_DELIVER_JOB,
    orgId,
    payload: { deliveryId },
    idempotencyKey: `ext:${deliveryId}:0`,
    priority: 40,
    maxAttempts: EXTENSION_DELIVER_ATTEMPTS,
    timeoutMs: 30_000,
  });
  await tx
    .update(extensionDeliveries)
    .set({ jobId: job.id })
    .where(eq(extensionDeliveries.id, deliveryId));
}

/** 導入の変更を、その拡張だけに知らせる（公式の拡張は Webhook がないので積まない） */
export async function queueInstallationEvent(
  tx: Tx,
  input: {
    orgId: string;
    siteId: string;
    installationId: string;
    extensionId: string;
    versionId: string;
    builtin: string | null;
    type: InstallationEventType;
    data: Record<string, unknown>;
  },
): Promise<void> {
  if (input.builtin) return;
  const [d] = await tx
    .insert(extensionDeliveries)
    .values({
      orgId: input.orgId,
      siteId: input.siteId,
      installationId: input.installationId,
      extensionId: input.extensionId,
      versionId: input.versionId,
      eventType: input.type,
      subjectId: input.installationId,
      data: input.data,
    })
    .returning({ id: extensionDeliveries.id });
  await enqueue(tx, input.orgId, d!.id);
}

/**
 * サイトのイベント（公開・フォームの受信）を、受け取りを選び、必要な権限を許可された有効な導入に積む。
 * 停止された版・無効の導入には積まない。
 * @returns 積んだ配送の数
 */
export async function queueSiteEvent(
  tx: Tx,
  input: { orgId: string; siteId: string; type: SubscribableEvent; subjectId: string },
): Promise<number> {
  // 版・拡張の表は開発した組織のデータなので、運営の処理として読む（導入は顧客の組織の行だけ）
  const rows = await asSystemWithin(tx, () =>
    tx
      .select({
        installationId: extensionInstallations.id,
        permissions: extensionInstallations.permissions,
        extensionId: extensions.id,
        builtin: extensions.builtin,
        versionId: extensionVersions.id,
        manifest: extensionVersions.manifest,
      })
      .from(extensionInstallations)
      .innerJoin(extensions, eq(extensions.id, extensionInstallations.extensionId))
      .innerJoin(extensionVersions, eq(extensionVersions.id, extensionInstallations.versionId))
      .where(
        and(
          eq(extensionInstallations.orgId, input.orgId),
          eq(extensionInstallations.siteId, input.siteId),
          eq(extensionInstallations.status, 'active'),
          inArray(extensionVersions.status, ['approved']),
        ),
      ),
  );
  let n = 0;
  for (const r of rows) {
    const official = officialByBuiltin(r.builtin);
    const manifest = storedManifest(r.manifest);
    const subscribed = official
      ? official.events.includes(input.type)
      : (manifest.webhook?.events ?? []).includes(input.type);
    if (!subscribed) continue;
    const need: ExtensionPermission = input.type === 'form.submitted' ? 'forms.read' : 'site.read';
    if (!r.permissions.includes(need)) continue;
    const [d] = await tx
      .insert(extensionDeliveries)
      .values({
        orgId: input.orgId,
        siteId: input.siteId,
        installationId: r.installationId,
        extensionId: r.extensionId,
        versionId: r.versionId,
        eventType: input.type,
        subjectId: input.subjectId,
      })
      .returning({ id: extensionDeliveries.id });
    await enqueue(tx, input.orgId, d!.id);
    n++;
  }
  return n;
}

/** 失敗した配送を送り直す（同じイベントの id で送る） */
export async function requeueDelivery(tx: Tx, orgId: string, deliveryId: string, attempt: number) {
  const { job } = await enqueueJob(tx, {
    type: EXTENSION_DELIVER_JOB,
    orgId,
    payload: { deliveryId },
    idempotencyKey: `ext:${deliveryId}:${attempt}`,
    priority: 40,
    maxAttempts: EXTENSION_DELIVER_ATTEMPTS,
    timeoutMs: 30_000,
  });
  await tx
    .update(extensionDeliveries)
    .set({ jobId: job.id, status: 'pending', lastError: null, updatedAt: new Date() })
    .where(eq(extensionDeliveries.id, deliveryId));
}
