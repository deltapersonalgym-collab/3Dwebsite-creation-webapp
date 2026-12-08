/** フォームの受信設定の読み出し（公開前検査・受付で使う。サービス層に依存しない） */
import { and, eq } from 'drizzle-orm';
import { siteFormSettings } from '../db/schema';
import type { Tx } from '../db/tenant';
import type { FormCheckSettings } from '../publish/checks';

export async function loadFormCheckSettings(
  tx: Tx,
  orgId: string,
  siteId: string,
): Promise<FormCheckSettings> {
  const [row] = await tx
    .select()
    .from(siteFormSettings)
    .where(and(eq(siteFormSettings.siteId, siteId), eq(siteFormSettings.orgId, orgId)));
  return {
    notifyEmails: row?.notifyEmails.length ?? 0,
    webhook: Boolean(row?.webhookUrl),
    documentSections: Object.keys(row?.documents ?? {}),
  };
}
