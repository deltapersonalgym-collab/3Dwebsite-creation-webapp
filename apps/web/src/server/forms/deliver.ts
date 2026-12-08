/**
 * フォームの配送ジョブ。担当者への通知メール、CRM などへの Webhook、資料請求者への資料のリンクを送る。
 * 失敗は配送ごとに記録し、運営者が受信一覧で追える。一時停止中の Webhook は保留し、再開時に送る。
 */
import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { getConfig } from '../config';
import { signToken, openSecret } from '../crypto/secrets';
import {
  formDeliveries,
  formSubmissions,
  siteFormSettings,
  sites,
  type FormDelivery,
} from '../db/schema';
import { withOrg } from '../db/tenant';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';
import { pagePath } from '../publish/seo';
import { PURPOSE_LABELS } from './definition';
import { postWebhook, WebhookNetworkError, type WebhookSender } from './webhook';

export const FORM_DELIVER_JOB = 'form.deliver';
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

const fmtDate = (d: Date) =>
  d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' });

/** Webhook の署名（受け手は X-Mirai-Signature の t と本文から同じ値を計算して照合する） */
export function webhookSignature(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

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
          .select({ name: sites.name })
          .from(sites)
          .where(eq(sites.id, delivery.siteId));
        return submission ? { delivery, submission, settings, siteName: site?.name ?? '' } : null;
      });
      if (!loaded) return { skipped: 'not_found' };
      const { delivery, submission, settings, siteName } = loaded;
      if (delivery.status === 'sent' || delivery.status === 'skipped')
        return { status: delivery.status };

      const update = (values: Partial<FormDelivery>) =>
        withOrg(db, orgId, (tx) =>
          tx
            .update(formDeliveries)
            .set({ ...values, updatedAt: new Date() })
            .where(and(eq(formDeliveries.id, delivery.id))),
        );
      const skip = (code: string, message: string) =>
        update({ status: 'skipped', lastError: { code, message } }).then(() => ({ skipped: code }));
      const fail = async (
        code: string,
        message: string,
        retryable: boolean,
        httpStatus?: number,
      ): Promise<never> => {
        const willRetry = retryable && job.attempts < job.maxAttempts;
        await update({
          status: willRetry ? 'retrying' : 'failed',
          attempts: delivery.attempts + 1,
          lastError: { code, message, ...(httpStatus ? { httpStatus } : {}) },
        });
        log.warn('form.delivery_failed', {
          deliveryId: delivery.id,
          channel: delivery.channel,
          code,
          willRetry,
        });
        throw new JobError(message, code, retryable);
      };
      const purpose =
        PURPOSE_LABELS[submission.purpose as keyof typeof PURPOSE_LABELS] ?? 'フォーム';

      if (delivery.channel === 'notify_email') {
        const lines = submission.fields.map((f) => `${f.label}：${f.value || '（未入力）'}`);
        await withOrg(db, orgId, async (tx) => {
          const outboxId = await queueEmail(tx, {
            kind: 'form_notify',
            to: delivery.target,
            subject: `【${siteName}】${purpose}がありました：${submission.formHeading}`,
            text: [
              `${siteName} の公開ページから${purpose}がありました。`,
              '',
              `フォーム：${submission.formHeading}（${pagePath(submission.pageSlug)}）`,
              `受付日時：${fmtDate(submission.createdAt)}`,
              `受付番号：${submission.id.slice(0, 8)}`,
              '',
              '--- 送信内容 ---',
              ...lines,
              '',
              '受信一覧は管理画面のサイトの「フォーム」から確認できます。',
            ].join('\n'),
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
        return { sent: 'notify_email' };
      }

      if (delivery.channel === 'document_email') {
        const doc = settings?.documents[submission.sectionId];
        if (!doc) return skip('document_not_set', 'このフォームの資料が設定されていません');
        const origin = String(job.payload.origin ?? '');
        if (!/^https?:\/\/[^/]+$/.test(origin))
          return skip('origin_missing', '公開サイトの URL が分からないため送れません');
        const token = signToken(DOCUMENT_TOKEN, {
          s: submission.id,
          a: doc.assetId,
          v: doc.version,
          e: Math.floor(Date.now() / 1000) + DOCUMENT_LINK_DAYS * 86_400,
        } satisfies DocumentToken);
        await withOrg(db, orgId, async (tx) => {
          const outboxId = await queueEmail(tx, {
            kind: 'form_document',
            to: delivery.target,
            subject: `【${siteName}】資料をお送りします`,
            text: [
              `${siteName} の資料請求を受け付けました。ありがとうございます。`,
              '',
              `下記のリンクから資料をダウンロードできます（${DOCUMENT_LINK_DAYS}日間有効）。`,
              `${origin}/_m/d/${token}`,
              '',
              'このメールに心当たりがない場合は、お手数ですが破棄してください。',
            ].join('\n'),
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
        return skip('webhook_not_set', 'CRM 連携が設定されていません');
      if (settings.webhookPaused) {
        await update({ status: 'paused' });
        return { paused: true };
      }
      const body = JSON.stringify({
        event: 'form.submitted',
        id: submission.id,
        submittedAt: submission.createdAt.toISOString(),
        site: { id: submission.siteId, name: siteName },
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
          'x-mirai-event': 'form.submitted',
          'x-mirai-signature': `t=${ts},v1=${webhookSignature(openSecret(settings.webhookSecretEnc), ts, body)}`,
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
      return fail(
        'webhook_http',
        `CRM が ${res.status} を返しました${res.body ? `：${res.body.slice(0, 200)}` : ''}`,
        retryable,
        res.status,
      );
    },
  };
}

export const formDeliverHandler = createFormDeliverHandler();
