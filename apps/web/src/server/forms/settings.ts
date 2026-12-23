/** フォームの受信設定の読み出し（公開前検査・受付で使う。サービス層に依存しない） */
import { and, eq } from 'drizzle-orm';
import { siteFormSettings } from '../db/schema';
import type { Tx } from '../db/tenant';
import type { FormCheckSettings } from '../publish/checks';
import { readAddresses } from './addresses';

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
    documentSections: Object.keys(row?.documents ?? {}),
  };
}
