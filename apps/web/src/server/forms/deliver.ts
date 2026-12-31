/**
 * フォームの配送ジョブ。担当者への通知メール、CRM などへの Webhook、資料請求者への資料のリンクを送る。
 * 失敗は配送ごとに記録し、運営者が受信一覧で追える。一時停止中の Webhook は保留し、再開時に送る。
 */
import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getConfig } from '../config';
import { signToken, openSecret } from '../crypto/secrets';
import {
  emailOutbox,
  formDeliveries,
  formSubmissions,
  organizations,
  siteFormSettings,
  sites,
  type FormDelivery,
  type PublishedForm,
} from '../db/schema';
import { withOrg, type Tx } from '../db/tenant';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail, type MailCheck } from '../mail';
import { formDocumentMail, formNotifyMail } from '../mail/forms';
import { pagePath } from '../publish/seo';
import {
  addAddresses,
  addressLink,
  heldBecause,
  readAddresses,
  type Address,
  type HeldCode,
} from './addresses';
import { FORM_DELIVER_JOB } from './queue';
import { formsWithDocument } from './settings';
import { postWebhook, WebhookNetworkError, type WebhookSender } from './webhook';

/** 資料のリンクの有効期間 */
export const DOCUMENT_LINK_DAYS = 7;
export const DOCUMENT_TOKEN = 'form-document';

export interface DocumentToken {
  /** 受信ID */
  s: string;
  a: string;
  v: number;
  /** 有効期限（UNIX 秒） */
  e: number;
}

/** Webhook の署名（受け手は X-Voxigon-Signature の t と本文から同じ値を計算して照合する） */
export function webhookSignature(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** Whether a notification may go to its recipient at this moment. If not, the delivery is kept back or closed */
async function recipientNow(
  tx: Tx,
  delivery: FormDelivery,
): Promise<{ address: Address; held: HeldCode | null }> {
  const emails = [delivery.target];
  await addAddresses(tx, delivery.orgId, emails, 'ja');
  // Locked: if its owner agreed between this look and the note that the message is kept back, it would stay back
  const [address] = await readAddresses(tx, delivery.orgId, emails, { lock: true });
  const [now] = await tx
    .select({ emails: siteFormSettings.notifyEmails })
    .from(siteFormSettings)
    .where(eq(siteFormSettings.siteId, delivery.siteId));
  const state = now?.emails.includes(delivery.target) ? address!.state : 'removed';
  if (state === 'member' || state === 'accepted') return { address: address!, held: null };
  const held = `address_${state}` as const;
  await tx
    .update(formDeliveries)
    .set({
      status: state === 'waiting' ? 'paused' : 'skipped',
      lastError: heldBecause(held),
      outboxId: null,
      sentAt: null,
      updatedAt: new Date(),
    })
    .where(eq(formDeliveries.id, delivery.id));
  return { address: address!, held };
}

/**
 * A mail about a form message can wait for a day. In that time its recipient may have been removed, have said no or
 * have left, and the message may have been deleted. So this looks again right before the mail goes out. A mail that is
 * not wanted any more is deleted, because it holds what the visitor wrote.
 */
export const withholdFormMail: MailCheck = (db, outboxId, ref) =>
  withOrg(db, ref.orgId, async (tx) => {
    const [delivery] = await tx
      .select()
      .from(formDeliveries)
      .where(and(eq(formDeliveries.id, ref.id), eq(formDeliveries.outboxId, outboxId)));
    let held: HeldCode | 'replaced' | null = null;
    if (!delivery) held = 'replaced';
    else if (delivery.channel === 'notify_email') held = (await recipientNow(tx, delivery)).held;
    if (held) await tx.delete(emailOutbox).where(eq(emailOutbox.id, outboxId));
    return held;
  });

export function createFormDeliverHandler(opts: { send?: WebhookSender } = {}): JobHandler {
  const send = opts.send ?? postWebhook;
  return {
    type: FORM_DELIVER_JOB,
    async run({ job, db }) {
      const deliveryId = String(job.payload.deliveryId ?? '');
      const orgId = job.orgId;
      if (!orgId) throw new JobError('ジョブの内容が不正です', 'bad_payload');
      const loaded = await withOrg(db, orgId, async (tx) => {
        const [delivery] = await tx
          .select()
          .from(formDeliveries)
          .where(eq(formDeliveries.id, deliveryId));
        if (!delivery) return null;
        const [submission] = await tx
          .select()
          .from(formSubmissions)
          .where(eq(formSubmissions.id, delivery.submissionId));
        const [settings] = await tx
          .select()
          .from(siteFormSettings)
          .where(eq(siteFormSettings.siteId, delivery.siteId));
        const [site] = await tx
          .select({
            name: sites.name,
            orgSlug: organizations.slug,
            org: organizations.settings,
          })
          .from(sites)
          .innerJoin(organizations, eq(organizations.id, sites.orgId))
          .where(eq(sites.id, delivery.siteId));
        return submission && site ? { delivery, submission, settings, site } : null;
      });
      if (!loaded) return { skipped: 'not_found' };
      const { delivery, submission, settings, site } = loaded;
      if (delivery.status === 'sent' || delivery.status === 'skipped')
        return { status: delivery.status };

      const update = (values: Partial<FormDelivery>) =>
        withOrg(db, orgId, (tx) =>
          tx
            .update(formDeliveries)
            .set({ ...values, updatedAt: new Date() })
            .where(eq(formDeliveries.id, delivery.id)),
        );
      const skip = (code: string, message: string) =>
        update({ status: 'skipped', lastError: { code, message } }).then(() => ({ skipped: code }));
      const fail = async (
        code: string,
        message: string,
        retryable: boolean,
        answer: { httpStatus?: number; detail?: string } = {},
      ): Promise<never> => {
        const willRetry = retryable && job.attempts < job.maxAttempts;
        await update({
          status: willRetry ? 'retrying' : 'failed',
          attempts: delivery.attempts + 1,
          lastError: { code, message, ...answer },
        });
        log.warn('form.delivery_failed', {
          deliveryId: delivery.id,
          channel: delivery.channel,
          code,
          willRetry,
        });
        throw new JobError(message, code, retryable);
      };
      if (delivery.channel === 'notify_email')
        return withOrg(db, orgId, async (tx) => {
          const { address, held } = await recipientNow(tx, delivery);
          if (held) return { held };
          const mail = formNotifyMail(address.locale, {
            siteName: site.name,
            purpose: submission.purpose as PublishedForm['purpose'],
            heading: submission.formHeading,
            page: pagePath(submission.pageSlug),
            lang: submission.lang,
            receivedAt: submission.createdAt,
            timeZone: site.org.timezone,
            number: submission.id.slice(0, 8),
            fields: submission.fields,
            replyTo: submission.requesterEmail,
            inbox: address.member
              ? `${getConfig().APP_BASE_URL}/app/${site.orgSlug}/sites/${delivery.siteId}/forms`
              : null,
            stop: addressLink(orgId, address.id),
          });
          const outboxId = await queueEmail(tx, {
            kind: 'form_notify',
            to: delivery.target,
            delivery: { orgId, id: delivery.id },
            replyTo: submission.requesterEmail,
            ...mail,
          });
          await tx
            .update(formDeliveries)
            .set({
              status: 'sent',
              outboxId,
              attempts: delivery.attempts + 1,
              sentAt: new Date(),
              lastError: null,
              updatedAt: new Date(),
            })
            .where(eq(formDeliveries.id, delivery.id));
          return { sent: 'notify_email' };
        });

      if (delivery.channel === 'document_email') {
        const doc = settings?.documents[submission.sectionId];
        if (!doc) return skip('document_not_set', 'このフォームの資料が設定されていません');
        // Not skipped: once another document is chosen, the inbox can send it to whoever asked
        const there = await withOrg(db, orgId, (tx) =>
          formsWithDocument(tx, orgId, { [submission.sectionId]: doc }),
        );
        if (there.length === 0)
          return fail('document_missing', '送る資料が削除されています', false);
        const origin = String(job.payload.origin ?? '');
        if (!/^https?:\/\/[^/]+$/.test(origin))
          return skip('origin_missing', '公開サイトのURLが分からないため送れません');
        const until = Math.floor(Date.now() / 1000) + DOCUMENT_LINK_DAYS * 86_400;
        const token = signToken(DOCUMENT_TOKEN, {
          s: submission.id,
          a: doc.assetId,
          v: doc.version,
          e: until,
        } satisfies DocumentToken);
        await withOrg(db, orgId, async (tx) => {
          const outboxId = await queueEmail(tx, {
            kind: 'form_document',
            to: delivery.target,
            delivery: { orgId, id: delivery.id },
            until: new Date(until * 1000),
            ...formDocumentMail(
              submission.lang ?? 'ja',
              site.name,
              `${origin}/_m/d/${token}`,
              DOCUMENT_LINK_DAYS,
            ),
          });
          await tx
            .update(formDeliveries)
            .set({
              status: 'sent',
              outboxId,
              attempts: delivery.attempts + 1,
              sentAt: new Date(),
              lastError: null,
              updatedAt: new Date(),
            })
            .where(eq(formDeliveries.id, delivery.id));
        });
        return { sent: 'document_email' };
      }

      // webhook
      if (!settings?.webhookUrl || !settings.webhookSecretEnc)
        return skip('webhook_not_set', 'CRM連携が設定されていません');
      if (settings.webhookPaused) {
        await update({ status: 'paused' });
        return { paused: true };
      }
      const body = JSON.stringify({
        event: 'form.submitted',
        id: submission.id,
        submittedAt: submission.createdAt.toISOString(),
        site: { id: submission.siteId, name: site.name },
        form: {
          id: submission.sectionId,
          heading: submission.formHeading,
          purpose: submission.purpose,
          page: pagePath(submission.pageSlug),
        },
        fields: Object.fromEntries(submission.fields.map((f) => [f.name, f.value])),
        labels: Object.fromEntries(submission.fields.map((f) => [f.name, f.label])),
        environment: getConfig().APP_ENV,
      });
      const ts = Math.floor(Date.now() / 1000);
      let res;
      try {
        res = await send(settings.webhookUrl, body, {
          'x-voxigon-event': 'form.submitted',
          'x-voxigon-signature': `t=${ts},v1=${webhookSignature(openSecret(settings.webhookSecretEnc), ts, body)}`,
          // 受け手が再送を見分けられるように（同じ受信は同じ値）
          'idempotency-key': submission.id,
        });
      } catch (err) {
        const e = err instanceof WebhookNetworkError ? err : null;
        return fail(
          e?.code ?? 'webhook_network',
          e?.message ?? String(err),
          e?.code !== 'webhook_url_invalid' && e?.code !== 'webhook_private',
        );
      }
      if (res.status >= 200 && res.status < 300) {
        await update({
          status: 'sent',
          attempts: delivery.attempts + 1,
          sentAt: new Date(),
          lastError: null,
        });
        return { sent: 'webhook', httpStatus: res.status };
      }
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      return fail('webhook_http', `CRMが${res.status}を返しました`, retryable, {
        httpStatus: res.status,
        ...(res.body ? { detail: res.body.slice(0, 200) } : {}),
      });
    },
  };
}

export const formDeliverHandler = createFormDeliverHandler();
