/**
 * 公開ページのフォーム送信の受付（JavaScript なしの通常のフォーム送信と、JSON の両方）、
 * 送信後の案内ページ、資料のダウンロード。
 */
import { queueSiteEvent } from '../extensions/events';
import { createHash } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { consumeRateLimit } from '../auth/rate-limit';
import { getConfig } from '../config';
import type { Database } from '../db/client';
import {
  assets,
  assetVersions,
  formDeliveries,
  formSubmissions,
  siteFormSettings,
  type FormChannel,
  type FormSubmission,
  type PublishedForm,
} from '../db/schema';
import { withOrg } from '../db/tenant';
import { clientIpFrom } from '../http';
import { enqueueJob } from '../jobs/queue';
import { log } from '../log';
import type { ObjectStorage } from '../storage';
import { pagePath } from '../publish/seo';
import { verifyToken } from '../crypto/secrets';
import { validateSubmission, type ValidatedSubmission } from './definition';
import { DOCUMENT_TOKEN, FORM_DELIVER_JOB, type DocumentToken } from './deliver';

/** 同じ内容の再送をまとめる期間 */
const DEDUPE_HOURS = 24;
const MAX_BODY = 64 * 1024;
/** スパム対策の空欄の項目（人には見えない） */
export const HONEYPOT = '_hp';

export interface FormSite {
  siteId: string;
  orgId: string;
  publicationId: string;
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** 送信の案内・誤りの表示（公開サイトの上に出す簡素なページ。検索に載せない） */
export function formPage(
  status: number,
  title: string,
  paragraphs: string[],
  link: { href: string; label: string } | null,
  extraHeaders: Record<string, string> = {},
): Response {
  const body =
    `<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>` +
    `<style>body{font-family:system-ui,sans-serif;margin:0;padding:12vh 24px;color:#1c1f23;background:#f7f7f5;line-height:1.8}main{max-width:560px;margin:0 auto}h1{font-size:1.4rem}a{color:#0b57d0}li{margin:4px 0}</style>` +
    `</head><body><main><h1>${escapeHtml(title)}</h1>` +
    paragraphs.map((p) => (p.startsWith('<ul>') ? p : `<p>${escapeHtml(p)}</p>`)).join('') +
    (link ? `<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>` : '') +
    `</main></body></html>`;
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'",
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
      ...extraHeaders,
    },
  });
}

export function dedupeKeyOf(siteId: string, sectionId: string, v: ValidatedSubmission): string {
  return createHash('sha256')
    .update(JSON.stringify([siteId, sectionId, v.fields.map((f) => [f.name, f.value])]))
    .digest('hex');
}

/**
 * 受信を記録し、配送（通知メール・Webhook・資料）をジョブに積む。
 * 同じフォームに同じ内容が24時間以内に届いたら、新しく登録せず前の受信を返す。
 */
export async function recordSubmission(
  db: Database,
  site: FormSite,
  sectionId: string,
  form: PublishedForm,
  v: ValidatedSubmission,
  origin: string,
): Promise<{ submission: FormSubmission; duplicate: boolean }> {
  const dedupeKey = dedupeKeyOf(site.siteId, sectionId, v);
  return withOrg(db, site.orgId, async (tx) => {
    // 同時に届いた同じ内容の送信を直列にする
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${dedupeKey}, 0))`);
    const [existing] = await tx
      .select()
      .from(formSubmissions)
      .where(
        and(
          eq(formSubmissions.siteId, site.siteId),
          eq(formSubmissions.dedupeKey, dedupeKey),
          gt(formSubmissions.createdAt, sql`now() - (${DEDUPE_HOURS} * interval '1 hour')`),
        ),
      )
      .limit(1);
    if (existing) {
      await tx
        .update(formSubmissions)
        .set({ duplicateCount: sql`${formSubmissions.duplicateCount} + 1` })
        .where(eq(formSubmissions.id, existing.id));
      return { submission: existing, duplicate: true };
    }
    const [submission] = await tx
      .insert(formSubmissions)
      .values({
        orgId: site.orgId,
        siteId: site.siteId,
        publicationId: site.publicationId,
        sectionId,
        pageSlug: form.pageSlug,
        formHeading: form.heading,
        purpose: form.purpose,
        fields: v.fields,
        requesterEmail: v.requesterEmail,
        dedupeKey,
      })
      .returning();
    const [settings] = await tx
      .select()
      .from(siteFormSettings)
      .where(eq(siteFormSettings.siteId, site.siteId));
    const targets: { channel: FormChannel; target: string }[] = [];
    for (const email of settings?.notifyEmails ?? [])
      targets.push({ channel: 'notify_email', target: email });
    if (settings?.webhookUrl)
      targets.push({ channel: 'webhook', target: new URL(settings.webhookUrl).host });
    if (form.purpose === 'document_request' && settings?.documents[sectionId] && v.requesterEmail) {
      targets.push({ channel: 'document_email', target: v.requesterEmail });
    }
    for (const t of targets) {
      const [d] = await tx
        .insert(formDeliveries)
        .values({
          orgId: site.orgId,
          siteId: site.siteId,
          submissionId: submission!.id,
          channel: t.channel,
          target: t.target,
          status: settings?.webhookPaused && t.channel === 'webhook' ? 'paused' : 'pending',
        })
        .returning();
      if (d!.status === 'paused') continue;
      const { job } = await enqueueJob(tx, {
        type: FORM_DELIVER_JOB,
        orgId: site.orgId,
        payload: { deliveryId: d!.id, origin },
        idempotencyKey: `form:${d!.id}:0`,
        priority: 30,
        maxAttempts: t.channel === 'webhook' ? 8 : 3,
        timeoutMs: 30_000,
      });
      await tx.update(formDeliveries).set({ jobId: job.id }).where(eq(formDeliveries.id, d!.id));
    }
    // 受信を受け取る拡張（forms.read を許可したもの）に知らせる
    await queueSiteEvent(tx, {
      orgId: site.orgId,
      siteId: site.siteId,
      type: 'form.submitted',
      subjectId: submission!.id,
    });
    return { submission: submission!, duplicate: false };
  });
}

async function readValues(req: Request): Promise<((name: string) => string | null) | null> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY) return null;
  const text = await req.text();
  if (text.length > MAX_BODY) return null;
  const type = req.headers.get('content-type') ?? '';
  if (type.startsWith('application/json')) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return null;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    return (name) => {
      const v = obj[name];
      if (v === undefined || v === null || v === false) return null;
      return v === true ? 'on' : String(v);
    };
  }
  if (type.startsWith('application/x-www-form-urlencoded') || type === '') {
    const params = new URLSearchParams(text);
    return (name) => params.get(name);
  }
  return null;
}

export interface FormRequestDeps {
  db: Database;
  storage: ObjectStorage;
}

/**
 * /_m/f/<セクションID> への送信（POST）と、/_m/f/<セクションID>/done（送信後の案内）。
 * JSON（Accept: application/json）なら JSON で応答する。
 */
export async function handleFormRequest(
  req: Request,
  pathname: string,
  site: FormSite,
  forms: Record<string, PublishedForm> | undefined,
  origin: string,
  deps: FormRequestDeps,
): Promise<Response> {
  const m = /^\/_m\/f\/([A-Za-z0-9_-]{1,80})(\/done)?$/.exec(pathname);
  const form = m ? forms?.[m[1]!] : undefined;
  if (!m || !form) {
    return formPage(404, 'フォームが見つかりません', ['ページを読み込み直してください。'], {
      href: '/',
      label: 'トップページへ',
    });
  }
  const sectionId = m[1]!;
  const back = { href: `${pagePath(form.pageSlug)}#${sectionId}`, label: 'ページに戻る' };
  if (m[2]) {
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET' } });
    return formPage(200, '送信しました', [form.successMessage || 'ありがとうございました。'], back);
  }
  if (req.method !== 'POST')
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });

  const json = (req.headers.get('accept') ?? '').includes('application/json');
  const ip = clientIpFrom(req.headers, getConfig().CLIENT_IP_HEADER);
  const ipHash = createHash('sha256').update(`${site.siteId}:${ip}`).digest('hex').slice(0, 16);
  const perVisitor = await consumeRateLimit(deps.db, `form:${site.siteId}:${ipHash}`, 10, 600);
  const perSite = await consumeRateLimit(deps.db, `form-site:${site.siteId}`, 300, 3600);
  if (!perVisitor.allowed || !perSite.allowed) {
    const retry = String(Math.max(perVisitor.retryAfterSeconds, perSite.retryAfterSeconds, 60));
    const message = '送信が集中しています。しばらくしてから、もう一度お試しください。';
    return json
      ? Response.json({ ok: false, message }, { status: 429, headers: { 'retry-after': retry } })
      : formPage(429, '送信できませんでした', [message], back, { 'retry-after': retry });
  }

  const values = await readValues(req);
  if (!values) {
    const message = '送信内容を読み取れませんでした。';
    return json
      ? Response.json({ ok: false, message }, { status: 400 })
      : formPage(400, '送信できませんでした', [message], back);
  }
  const done = () =>
    json
      ? Response.json({ ok: true, message: form.successMessage })
      : new Response(null, {
          status: 303,
          headers: { location: `${origin}/_m/f/${sectionId}/done`, 'cache-control': 'no-store' },
        });
  // 人に見えない項目が埋まっていれば自動送信とみなし、登録せずに同じ応答を返す
  if (values(HONEYPOT)) {
    log.info('form.honeypot', { siteId: site.siteId, sectionId });
    return done();
  }
  const v = validateSubmission(form, values);
  if (!v.ok) {
    return json
      ? Response.json({ ok: false, errors: v.errors }, { status: 400 })
      : formPage(
          400,
          '入力内容を確認してください',
          [
            `<ul>${v.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`,
            'ブラウザの「戻る」で入力内容に戻れます。',
          ],
          back,
        );
  }
  try {
    const r = await recordSubmission(deps.db, site, sectionId, form, v.value, origin);
    log.info('form.received', {
      siteId: site.siteId,
      sectionId,
      submissionId: r.submission.id,
      duplicate: r.duplicate,
    });
  } catch (err) {
    log.error('form.record_failed', { siteId: site.siteId, sectionId, error: String(err) });
    const message = '一時的に送信できません。しばらくしてから、もう一度お試しください。';
    return json
      ? Response.json({ ok: false, message }, { status: 503 })
      : formPage(503, '送信できませんでした', [message], back, { 'retry-after': '30' });
  }
  return done();
}

/** /_m/d/<トークン>：資料請求で送ったリンクから資料を返す（申込のあったサイトのホスト名だけ） */
export async function handleDocumentDownload(
  req: Request,
  pathname: string,
  site: FormSite,
  deps: FormRequestDeps,
): Promise<Response> {
  const notFound = () =>
    formPage(404, '資料が見つかりません', ['リンクが正しいかご確認ください。'], {
      href: '/',
      label: 'トップページへ',
    });
  const token = decodeURIComponent(pathname.slice('/_m/d/'.length));
  const t = verifyToken<DocumentToken>(DOCUMENT_TOKEN, token);
  if (!t || typeof t.s !== 'string' || typeof t.a !== 'string') return notFound();
  if (t.e * 1000 < Date.now()) {
    return formPage(
      410,
      'リンクの有効期限が切れました',
      ['お手数ですが、もう一度資料請求のフォームからお申し込みください。'],
      { href: '/', label: 'トップページへ' },
    );
  }
  const found = await withOrg(deps.db, site.orgId, async (tx) => {
    const [sub] = await tx
      .select({ id: formSubmissions.id })
      .from(formSubmissions)
      .where(and(eq(formSubmissions.id, t.s), eq(formSubmissions.siteId, site.siteId)));
    if (!sub) return null;
    // 素材を削除したら、送ったリンクからも取り出せない
    const [row] = await tx
      .select({ v: assetVersions })
      .from(assetVersions)
      .innerJoin(assets, eq(assets.id, assetVersions.assetId))
      .where(
        and(
          eq(assetVersions.assetId, t.a),
          eq(assetVersions.version, t.v),
          eq(assetVersions.orgId, site.orgId),
          isNull(assets.deletedAt),
        ),
      );
    return row?.v ?? null;
  }).catch(() => null);
  if (!found) return notFound();
  const obj = await deps.storage.get(found.storageKey);
  if (!obj) return notFound();
  const filename = encodeURIComponent(found.originalFilename);
  return new Response(req.method === 'HEAD' ? null : new Uint8Array(obj.body), {
    status: 200,
    headers: {
      'content-type': found.contentType,
      'content-length': String(obj.body.length),
      'content-disposition': `attachment; filename*=UTF-8''${filename}`,
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}
