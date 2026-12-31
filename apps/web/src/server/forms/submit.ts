import { oneLine, type SiteLang } from '@mirai/site-schema';
import { FORM_STRINGS } from './strings';
/**
 * 公開ページのフォーム送信の受付（JavaScript なしの通常のフォーム送信と、JSON の両方）、
 * 送信後の案内ページ、資料のダウンロード。
 */
import { queueSiteEvent } from '../extensions/events';
import { createHash } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { negotiateUiLocale } from '@/i18n/locales';
import { consumeRateLimit } from '../auth/rate-limit';
import { readTextLimited } from '../body-limit';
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
import { AppError } from '../errors';
import { clientIpFrom } from '../http';
import { visitorNetwork } from '../net/public-request';
import { log } from '../log';
import { own } from '../own';
import { NOTICE_CSP } from '../publish/csp';
import type { ObjectStorage } from '../storage';
import { pagePath } from '../publish/seo';
import { verifyToken } from '../crypto/secrets';
import { validateSubmission, type ValidatedSubmission } from './definition';
import { DOCUMENT_TOKEN, type DocumentToken } from './deliver';
import { enqueueDelivery } from './queue';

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

/** For a visitor of whose page nothing is known */
const browserLang = (req: Request): SiteLang =>
  negotiateUiLocale(req.headers.get('accept-language'));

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
  /** 段落。配列は箇条書きにする */
  paragraphs: (string | string[])[],
  link: { href: string; label: string } | null,
  extraHeaders: Record<string, string> = {},
  lang: SiteLang = 'ja',
): Response {
  const body =
    `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(title)}</title>` +
    `<style>body{font-family:system-ui,sans-serif;margin:0;padding:12vh 24px;color:#1c1f23;background:#f7f7f5;line-height:1.8}main{max-width:560px;margin:0 auto}h1{font-size:1.4rem}a{color:#0b57d0}li{margin:4px 0}</style>` +
    `</head><body><main><h1>${escapeHtml(title)}</h1>` +
    paragraphs
      .map((p) =>
        typeof p === 'string'
          ? `<p>${escapeHtml(p)}</p>`
          : `<ul>${p.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`,
      )
      .join('') +
    (link ? `<p><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></p>` : '') +
    `</main></body></html>`;
  return new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': NOTICE_CSP,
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
  lang: SiteLang,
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
        formHeading: oneLine(form.heading),
        purpose: form.purpose,
        lang,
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
      if (d!.status !== 'paused') await enqueueDelivery(tx, d!, origin, '0');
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

/** NUL は DB の文字列に保存できない。入力欄からは送れない文字なので、黙って除く */
const withoutNul = (v: string) => v.replaceAll('\0', '');

async function readValues(req: Request): Promise<((name: string) => string | null) | null> {
  let text: string;
  try {
    text = await readTextLimited(req, MAX_BODY);
  } catch (err) {
    if (err instanceof AppError) return null;
    throw err;
  }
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
      const v = own(obj, name);
      if (v === undefined || v === null || v === false) return null;
      return v === true ? 'on' : withoutNul(String(v));
    };
  }
  if (type.startsWith('application/x-www-form-urlencoded') || type === '') {
    const params = new URLSearchParams(text);
    return (name) => {
      const v = params.get(name);
      return v === null ? null : withoutNul(v);
    };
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
  const form = m ? own(forms, m[1]!) : undefined;
  // 訪問者が見ていたページの言語（?l=ko）。その言語の版がないフォームは既定の言語で応答する
  const qLang = new URL(req.url).searchParams.get('l');
  const asked: SiteLang | undefined =
    qLang === 'ja' || qLang === 'en' || qLang === 'ko' ? qLang : undefined;
  const lang = asked && form?.langs?.[asked] ? asked : undefined;
  const pageLang: SiteLang = form ? (lang ?? form.lang ?? 'ja') : (asked ?? browserLang(req));
  const S = FORM_STRINGS[pageLang];
  const local = lang ? form?.langs?.[lang] : undefined;
  const fp = (
    status: number,
    title: string,
    paragraphs: (string | string[])[],
    link: { href: string; label: string } | null,
    extra: Record<string, string> = {},
  ) => formPage(status, title, paragraphs, link, extra, pageLang);
  if (!m || !form) {
    return fp(404, S.notFoundTitle, [S.notFoundBody], { href: '/', label: S.toTop });
  }
  const sectionId = m[1]!;
  const back = {
    href: `${pagePath(local?.pageSlug ?? form.pageSlug)}#${sectionId}`,
    label: S.back,
  };
  const successMessage = local?.successMessage ?? form.successMessage;
  if (m[2]) {
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET' } });
    return fp(200, S.sentTitle, [successMessage || S.thanks], back);
  }
  if (req.method !== 'POST')
    return new Response('Method Not Allowed', { status: 405, headers: { allow: 'POST' } });

  const json = (req.headers.get('accept') ?? '').includes('application/json');
  const ip = visitorNetwork(clientIpFrom(req.headers, getConfig().CLIENT_IP_HEADER));
  const ipHash = createHash('sha256').update(`${site.siteId}:${ip}`).digest('hex').slice(0, 16);
  const perVisitor = await consumeRateLimit(deps.db, `form:${site.siteId}:${ipHash}`, 10, 600);
  const perSite = await consumeRateLimit(deps.db, `form-site:${site.siteId}`, 300, 3600);
  if (!perVisitor.allowed || !perSite.allowed) {
    const retry = String(Math.max(perVisitor.retryAfterSeconds, perSite.retryAfterSeconds, 60));
    const message = S.busy;
    return json
      ? Response.json({ ok: false, message }, { status: 429, headers: { 'retry-after': retry } })
      : fp(429, S.failedTitle, [message], back, { 'retry-after': retry });
  }

  const values = await readValues(req);
  if (!values) {
    const message = S.unreadable;
    return json
      ? Response.json({ ok: false, message }, { status: 400 })
      : fp(400, S.failedTitle, [message], back);
  }
  const done = () =>
    json
      ? Response.json({ ok: true, message: successMessage })
      : new Response(null, {
          status: 303,
          headers: {
            location: `${origin}/_m/f/${sectionId}/done${lang ? `?l=${lang}` : ''}`,
            'cache-control': 'no-store',
          },
        });
  // 人に見えない項目が埋まっていれば自動送信とみなし、登録せずに同じ応答を返す
  if (values(HONEYPOT)) {
    log.info('form.honeypot', { siteId: site.siteId, sectionId });
    return done();
  }
  const v = validateSubmission(form, values, lang);
  if (!v.ok) {
    return json
      ? Response.json({ ok: false, errors: v.errors }, { status: 400 })
      : fp(400, S.checkTitle, [v.errors, S.backHint], back);
  }
  try {
    const r = await recordSubmission(deps.db, site, sectionId, form, v.value, origin, pageLang);
    log.info('form.received', {
      siteId: site.siteId,
      sectionId,
      submissionId: r.submission.id,
      duplicate: r.duplicate,
    });
  } catch (err) {
    log.error('form.record_failed', { siteId: site.siteId, sectionId, error: String(err) });
    const message = S.unavailable;
    return json
      ? Response.json({ ok: false, message }, { status: 503 })
      : fp(503, S.failedTitle, [message], back, { 'retry-after': '30' });
  }
  return done();
}

/** A link that leads to no document (any more). In the language of the request, like the mail with the link */
function noDocument(
  req: Request,
  why: 'missing' | 'gone' | 'expired',
  requested?: SiteLang | null,
) {
  const lang = requested ?? browserLang(req);
  const S = FORM_STRINGS[lang];
  const [status, title, body] = (
    {
      missing: [404, S.noDocumentTitle, S.noDocumentBody],
      gone: [404, S.goneTitle, S.requestAgain],
      expired: [410, S.expiredTitle, S.requestAgain],
    } as const
  )[why];
  return formPage(status, title, [body], { href: '/', label: S.toTop }, {}, lang);
}

/** /_m/d/<トークン>：資料請求で送ったリンクから資料を返す（申込のあったサイトのホスト名だけ） */
export async function handleDocumentDownload(
  req: Request,
  pathname: string,
  site: FormSite,
  deps: FormRequestDeps,
): Promise<Response> {
  let token: string;
  try {
    token = decodeURIComponent(pathname.slice('/_m/d/'.length));
  } catch {
    return noDocument(req, 'missing'); // 壊れた % の並び
  }
  const t = verifyToken<DocumentToken>(DOCUMENT_TOKEN, token);
  if (!t || typeof t.s !== 'string' || typeof t.a !== 'string') return noDocument(req, 'missing');
  const expired = t.e * 1000 < Date.now();
  const found = await withOrg(deps.db, site.orgId, async (tx) => {
    const [sub] = await tx
      .select({ lang: formSubmissions.lang })
      .from(formSubmissions)
      .where(and(eq(formSubmissions.id, t.s), eq(formSubmissions.siteId, site.siteId)));
    if (!sub || expired) return { lang: sub?.lang };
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
          isNull(assetVersions.deletedAt),
        ),
      );
    return { lang: sub.lang, requested: true, file: row?.v };
  }).catch(() => null);
  if (expired) return noDocument(req, 'expired', found?.lang);
  const file = found?.file;
  const obj = file && (await deps.storage.get(file.storageKey));
  if (!obj) return noDocument(req, found?.requested ? 'gone' : 'missing', found?.lang);
  const filename = encodeURIComponent(file.originalFilename);
  return new Response(req.method === 'HEAD' ? null : new Uint8Array(obj.body), {
    status: 200,
    headers: {
      'content-type': file.contentType,
      'content-length': String(obj.body.length),
      'content-disposition': `attachment; filename*=UTF-8''${filename}`,
      'cache-control': 'private, no-store',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    },
  });
}
