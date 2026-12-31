/**
 * 拡張へのイベントの配送ジョブ（extension.deliver）。本文は送るときに DB から作り（個人情報を配送の記録に
 * 保存しない）、拡張の秘密鍵で署名して拡張のサーバーへ POST する。公式の拡張（HubSpot・Slack）は
 * それぞれの送り先へ送る。
 *
 * 送らないとき（skipped）：導入の削除、版の停止、権限の取り消し、対象（受信・公開版）の削除、
 * 無効の間のサイトのイベント（導入の状態の知らせは無効の間も送る）。
 * 5xx・408・429・接続の失敗は間隔をあけて送り直し、4xx は拡張側の誤りとして送り直さない。
 */
import {
  EXTENSION_API_VERSION,
  signWebhook,
  type ExtensionEvent,
  type SettingValues,
} from '@voxigon/extension-sdk';
import { and, eq } from 'drizzle-orm';
import { getConfig } from '../config';
import { openSecret } from '../crypto/secrets';
import {
  extensionDeliveries,
  extensionInstallations,
  extensions,
  extensionVersions,
  formSubmissions,
  sitePublications,
  sites,
  type ExtensionDelivery,
} from '../db/schema';
import { asSystemWithin, withOrg } from '../db/tenant';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { sitePublicOrigin } from '../services/domains';
import { postWebhook, WebhookNetworkError, type WebhookSender } from '../forms/webhook';
import { EXTENSION_DELIVER_JOB } from './events';
import { officialByBuiltin, storedManifest, type BuiltinKind } from './platform';

const pagePath = (slug: string) => (slug ? `/${slug}` : '/');

/** Slack reads `<!channel>` as a call to everybody, and `<address|text>` as a link that hides where it leads */
const slackText = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 公式の拡張の送り先と本文 */
function builtinRequest(
  kind: BuiltinKind,
  settings: SettingValues,
  secrets: SettingValues,
  event: ExtensionEvent,
  siteName: string,
): { url: string; body: string; target: string } | null {
  if (event.type !== 'form.submitted') return null;
  const d = event.data;
  if (kind === 'hubspot_forms') {
    const map = new Map<string, string>();
    for (const line of String(settings.fieldMap ?? '').split('\n')) {
      const [from, to] = line.split('=').map((s) => s.trim());
      if (from && to) map.set(from, to);
    }
    const base = getConfig().HUBSPOT_FORMS_API_URL.replace(/\/$/, '');
    return {
      target: 'HubSpot',
      url: `${base}/submissions/v3/integration/submit/${encodeURIComponent(String(settings.portalId))}/${encodeURIComponent(String(settings.formGuid))}`,
      body: JSON.stringify({
        submittedAt: Date.parse(d.submittedAt),
        fields: d.fields
          .filter((f) => f.value !== '')
          .map((f) => ({ objectTypeId: '0-1', name: map.get(f.name) ?? f.name, value: f.value })),
        context: { pageName: `${siteName}：${d.formHeading}` },
      }),
    };
  }
  if (kind === 'slack_notify') {
    const url = String(secrets.webhookUrl ?? '');
    if (!url) return null;
    // Visitors and customers write all of this, also the path of the page
    const t = slackText;
    const lines = [
      `*${t(siteName)}* のフォーム「${t(d.formHeading)}」（${t(d.pagePath)}）に送信がありました。`,
      `受付番号：${d.submissionId.slice(0, 8)}`,
    ];
    if (settings.includeFields === true) {
      lines.push('', ...d.fields.map((f) => `• ${t(f.label)}：${t(f.value) || '（未入力）'}`));
    } else {
      lines.push('内容は管理画面のサイトの「フォーム」で確認してください。');
    }
    return { target: 'Slack', url, body: JSON.stringify({ text: lines.join('\n') }) };
  }
  return null;
}

export function createExtensionDeliverHandler(opts: { send?: WebhookSender } = {}): JobHandler {
  const send = opts.send ?? postWebhook;
  return {
    type: EXTENSION_DELIVER_JOB,
    async run({ job, db }) {
      const deliveryId = String(job.payload.deliveryId ?? '');
      const orgId = job.orgId;
      if (!orgId) throw new JobError('ジョブの内容が不正です', 'bad_payload');
      const loaded = await withOrg(db, orgId, async (tx) => {
        const [delivery] = await tx
          .select()
          .from(extensionDeliveries)
          .where(and(eq(extensionDeliveries.id, deliveryId), eq(extensionDeliveries.orgId, orgId)));
        if (!delivery) return null;
        const [inst] = delivery.installationId
          ? await tx
              .select()
              .from(extensionInstallations)
              .where(eq(extensionInstallations.id, delivery.installationId))
          : [];
        const versionId = inst?.versionId ?? delivery.versionId;
        const { ext, version } = await asSystemWithin(tx, async () => {
          const [ext] = await tx
            .select()
            .from(extensions)
            .where(eq(extensions.id, delivery.extensionId));
          const [version] = versionId
            ? await tx.select().from(extensionVersions).where(eq(extensionVersions.id, versionId))
            : [];
          return { ext, version };
        });
        const [site] = await tx
          .select({ name: sites.name, archivedAt: sites.archivedAt })
          .from(sites)
          .where(eq(sites.id, delivery.siteId));
        return {
          delivery,
          inst: inst ?? null,
          ext: ext ?? null,
          version: version ?? null,
          siteName: site?.name ?? '',
          archived: !!site?.archivedAt,
        };
      });
      if (!loaded) return { skipped: 'not_found' };
      const { delivery, inst, ext, version, siteName, archived } = loaded;
      if (delivery.status === 'sent' || delivery.status === 'skipped')
        return { status: delivery.status };

      const update = (values: Partial<ExtensionDelivery>) =>
        withOrg(db, orgId, (tx) =>
          tx
            .update(extensionDeliveries)
            .set({ ...values, updatedAt: new Date() })
            .where(eq(extensionDeliveries.id, delivery.id)),
        );
      const skip = (code: string, message: string) =>
        update({ status: 'skipped', lastError: { code, message } }).then(() => ({ skipped: code }));
      const fail = async (
        code: string,
        message: string,
        retryable: boolean,
        response?: { httpStatus: number; answer?: string },
      ): Promise<never> => {
        const willRetry = retryable && job.attempts < job.maxAttempts;
        await update({
          status: willRetry ? 'retrying' : 'failed',
          attempts: delivery.attempts + 1,
          lastError: { code, message, ...response },
        });
        log.warn('extension.delivery_failed', {
          deliveryId: delivery.id,
          extensionId: delivery.extensionId,
          eventType: delivery.eventType,
          code,
          willRetry,
        });
        throw new JobError(message, code, retryable);
      };

      if (!ext || !version) return skip('extension_missing', '拡張または版が見つかりません');
      const isDeleted = delivery.eventType === 'installation.deleted';
      if (!inst && !isDeleted) return skip('uninstalled', '拡張は削除されました');
      if (version.status === 'suspended')
        return skip('version_suspended', `版${version.version}は運営者により停止されています`);
      // 導入の状態の知らせ（installation.*）は無効の間も送る（拡張が導入の状態を正しく持てるように）。
      // サイトのイベントは、無効の間もサイトのアーカイブ中も送らない
      const isSiteEvent =
        delivery.eventType === 'site.published' || delivery.eventType === 'form.submitted';
      if (inst?.status === 'disabled' && isSiteEvent)
        return skip('disabled', '拡張は無効になっています');
      if (archived && isSiteEvent) return skip('site_archived', 'サイトはアーカイブ中です');

      // 本文（送るときの状態から作る）
      const base = {
        id: delivery.eventId,
        createdAt: delivery.createdAt.toISOString(),
        apiVersion: EXTENSION_API_VERSION,
        extensionId: ext.slug,
        installationId: delivery.installationId ?? delivery.subjectId ?? '',
        siteId: delivery.siteId,
      };
      let event: ExtensionEvent;
      if (isSiteEvent) {
        const need = delivery.eventType === 'form.submitted' ? 'forms.read' : 'site.read';
        if (!inst!.permissions.includes(need))
          return skip('permission_revoked', `${need}の権限が許可されていません`);
        const built = await withOrg(db, orgId, async (tx) => {
          if (delivery.eventType === 'form.submitted') {
            const [s] = await tx
              .select()
              .from(formSubmissions)
              .where(
                and(
                  eq(formSubmissions.id, delivery.subjectId ?? ''),
                  eq(formSubmissions.orgId, orgId),
                ),
              );
            if (!s) return null;
            return {
              ...base,
              type: 'form.submitted' as const,
              data: {
                submissionId: s.id,
                formId: s.sectionId,
                formHeading: s.formHeading,
                purpose: s.purpose,
                pagePath: pagePath(s.pageSlug),
                fields: s.fields.map((f) => ({ name: f.name, label: f.label, value: f.value })),
                submittedAt: s.createdAt.toISOString(),
              },
            };
          }
          const [p] = await tx
            .select()
            .from(sitePublications)
            .where(
              and(
                eq(sitePublications.id, delivery.subjectId ?? ''),
                eq(sitePublications.orgId, orgId),
              ),
            );
          if (!p?.manifest) return null;
          const origin = (await sitePublicOrigin(tx, delivery.siteId)) ?? '';
          return {
            ...base,
            type: 'site.published' as const,
            data: {
              publicationId: p.id,
              number: p.number,
              url: `${origin}/`,
              publishedAt: (p.finishedAt ?? p.createdAt).toISOString(),
              pages: Object.entries(p.manifest.pages).map(([slug, f]) => ({
                path: pagePath(slug),
                title: f.title,
                url: `${origin}${pagePath(slug)}`,
              })),
            },
          };
        });
        if (!built)
          return skip('subject_missing', 'イベントの対象（受信・公開版）が削除されました');
        event = built;
      } else {
        event = { ...base, type: delivery.eventType, data: delivery.data ?? {} } as ExtensionEvent;
      }

      // 送り先と本文
      let url: string;
      let body: string;
      let headers: Record<string, string>;
      let target = '拡張のサーバー';
      const official = officialByBuiltin(ext.builtin);
      if (official) {
        const secrets: SettingValues = inst?.secretSettingsEnc
          ? (JSON.parse(openSecret(inst.secretSettingsEnc)) as SettingValues)
          : {};
        const req = builtinRequest(
          official.builtin,
          inst?.settings ?? {},
          secrets,
          event,
          siteName,
        );
        if (!req) return skip('not_applicable', 'この拡張には送る内容がありません');
        ({ url, body, target } = req);
        headers = {};
      } else {
        const manifest = storedManifest(version.manifest);
        if (!manifest.webhook) return skip('no_webhook', 'この版はイベントを受け取りません');
        if (!ext.secretEnc) return skip('no_secret', '拡張の秘密鍵がありません');
        url = manifest.webhook.url;
        body = JSON.stringify(event);
        headers = {
          'x-voxigon-event': event.type,
          'x-voxigon-delivery': delivery.id,
          'idempotency-key': delivery.eventId,
          'x-voxigon-signature': signWebhook(openSecret(ext.secretEnc), body),
        };
      }

      let res;
      try {
        res = await send(url, body, headers);
      } catch (err) {
        const e = err instanceof WebhookNetworkError ? err : null;
        return fail(
          e?.code ?? 'network',
          `${target}に接続できませんでした：${e?.message ?? String(err)}`,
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
        return { sent: true, httpStatus: res.status };
      }
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      const answer = res.body.slice(0, 200);
      return fail(
        'http_error',
        `${target}が${res.status}を返しました${answer ? `：${answer}` : ''}`,
        retryable,
        { httpStatus: res.status, ...(answer ? { answer } : {}) },
      );
    },
  };
}

export const extensionDeliverHandler = createExtensionDeliverHandler();
