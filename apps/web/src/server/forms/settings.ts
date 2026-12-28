/** フォームの受信設定の読み出し（公開前検査・受付で使う。サービス層に依存しない） */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { assets, assetVersions, siteFormSettings, type FormDocuments } from '../db/schema';
import type { Tx } from '../db/tenant';
import type { FormCheckSettings } from '../publish/checks';
import { readAddresses } from './addresses';

/**
 * The forms (by section ID) whose document is still there. A form that is in use holds on to its document, but one that
 * was taken out of the site and has come back may find it deleted.
 */
export async function formsWithDocument(
  tx: Tx,
  orgId: string,
  documents: FormDocuments,
): Promise<string[]> {
  const pinned = Object.entries(documents);
  if (pinned.length === 0) return [];
  const kept = await tx
    .select({ assetId: assetVersions.assetId, version: assetVersions.version })
    .from(assetVersions)
    .innerJoin(assets, eq(assets.id, assetVersions.assetId))
    .where(
      and(
        eq(assetVersions.orgId, orgId),
        inArray(
          assetVersions.assetId,
          pinned.map(([, d]) => d.assetId),
        ),
        isNull(assets.deletedAt),
        isNull(assetVersions.deletedAt),
      ),
    );
  return pinned.flatMap(([sectionId, d]) =>
    kept.some((k) => k.assetId === d.assetId && k.version === d.version) ? sectionId : [],
  );
}

export async function loadFormCheckSettings(
  tx: Tx,
  orgId: string,
  siteId: string,
): Promise<FormCheckSettings> {
  const [row] = await tx
    .select()
    .from(siteFormSettings)
    .where(and(eq(siteFormSettings.siteId, siteId), eq(siteFormSettings.orgId, orgId)));
  const emails = row?.notifyEmails ?? [];
  const addresses = await readAddresses(tx, orgId, emails);
  const receiving = addresses.filter((a) => a.state === 'member' || a.state === 'accepted').length;
  return {
    notifyEmails: receiving,
    waitingEmails:
      emails.length - receiving - addresses.filter((a) => a.state === 'declined').length,
    webhook: Boolean(row?.webhookUrl),
    documentSections: await formsWithDocument(tx, orgId, row?.documents ?? {}),
  };
}
