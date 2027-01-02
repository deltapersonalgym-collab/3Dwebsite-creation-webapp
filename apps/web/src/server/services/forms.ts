/**
 * フォームの受信設定と受信一覧（M06）。通知メールの宛先、CRM などへの Webhook、資料請求で送る資料を
 * サイトごとに設定する。受信内容は個人情報を含むので、閲覧は forms.view、設定・再送・削除は forms.manage。
 */
import { defaultLang, oneLine, type SiteDocument, type SiteLang } from '@mirai/site-schema';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newSigningSecret, sealSecret } from '../crypto/secrets';
import {
  assets,
  assetVersions,
  emailOutbox,
  formDeliveries,
  formSubmissions,
  jobs,
  siteFormSettings,
  sites,
  type FormDelivery,
  type FormDocuments,
  type PublicationManifest,
  type PublishedForm,
  type SiteFormSettings,
} from '../db/schema';
import { exactTime, readExactTime } from '../db/exact-time';
import type { Tx } from '../db/tenant';
import type { UiLocale } from '@/i18n/locales';
import { AppError, notFound, tooManyRequests } from '../errors';
import { refusal, rule } from '../i18n-errors';
import {
  askOwner,
  ASKS_PER_ADDRESS,
  ASKS_PER_DAY,
  readAddresses,
  recipientsChanged,
  type AddressState,
} from '../forms/addresses';
import { EMAIL, pageOfForm, PURPOSE_LABELS } from '../forms/definition';
import { enqueueDelivery } from '../forms/queue';
import { formsWithDocument } from '../forms/settings';
import { webhookUrlProblem } from '../forms/webhook';
import { pagePath } from '../publish/seo';
import { recordAudit } from './audit';
import { assertActive, inOrg, lockSite, requirePermission, type OrgContext } from './context';
import { isUuid, liveManifest, loadDocument } from './publications';

const SECTION_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_NOTIFY = 10;

export interface FormInfo {
  sectionId: string;
  pageId: string;
  pageTitle: string;
  heading: string;
  purpose: keyof typeof PURPOSE_LABELS;
  purposeLabel: string;
  /** 必須のメールアドレスの項目がある（資料の送付先になる） */
  hasRequiredEmail: boolean;
  /** Visitors can fill it in, although the draft has lost it or asks for something else there */
  onlineOnly?: true;
}

/** What a form asks for, and whether an address for a document is certain to be among it */
const purposeOf = (form: Pick<PublishedForm, 'purpose' | 'fields'>) => ({
  purpose: form.purpose,
  purposeLabel: PURPOSE_LABELS[form.purpose],
  hasRequiredEmail: form.fields.some((f) => f.type === 'email' && f.required),
});

/** 下書きにあるフォーム */
export function formsOf(doc: SiteDocument): FormInfo[] {
  const out: FormInfo[] = [];
  for (const page of doc.pages) {
    for (const s of page.sections) {
      if (s.type !== 'contact_form') continue;
      out.push({
        sectionId: s.id,
        pageId: page.id,
        pageTitle: page.title,
        heading: oneLine(s.props.heading),
        ...purposeOf(s.props),
      });
    }
  }
  return out;
}

/** The forms that visitors can fill in now */
function formsOnline(manifest: PublicationManifest): FormInfo[] {
  return Object.entries(manifest.forms ?? {}).map(([sectionId, form]) => {
    const page = pageOfForm(manifest, form);
    return {
      sectionId,
      pageId: page.id,
      pageTitle: page.title,
      heading: oneLine(form.heading),
      ...purposeOf(form),
    };
  });
}

export interface FormDocumentView {
  sectionId: string;
  assetId: string;
  version: number;
  filename: string;
  /** 素材に新しい版がある（保存し直すと新しい版を送る） */
  latestVersion: number | null;
  /** 素材が削除された・見つからない */
  missing: boolean;
}

/** An address that is told about messages, and whether its owner agrees with that */
export interface Recipient {
  id: string;
  email: string;
  state: AddressState;
  askedAt: string | null;
  /** Its owner can be asked by mail (again) */
  canAsk: boolean;
}

export interface FormSettingsView {
  notifyEmails: string[];
  recipients: Recipient[];
  webhook: { url: string; host: string; paused: boolean; hasSecret: boolean } | null;
  documents: FormDocumentView[];
  forms: FormInfo[];
  /** Default language of the site */
  lang: SiteLang;
  /** 一時停止中で、再開を待っている CRM への送信 */
  pausedDeliveries: number;
  updatedAt: string | null;
}

/** A second mail to somebody who has not answered yet has to wait this long */
const ASK_AGAIN_AFTER_MS = 10 * 60_000;
const askableFrom = (askedAt: Date | null) =>
  askedAt ? askedAt.getTime() + ASK_AGAIN_AFTER_MS : 0;

async function recipientsOf(tx: Tx, orgId: string, emails: string[]): Promise<Recipient[]> {
  const known = await readAddresses(tx, orgId, emails);
  return emails.flatMap((email) => {
    const a = known.find((k) => k.email === email);
    if (!a) return [];
    return {
      id: a.id,
      email,
      state: a.state,
      askedAt: a.askedAt?.toISOString() ?? null,
      canAsk: a.state === 'waiting' && askableFrom(a.askedAt) <= Date.now(),
    };
  });
}

async function loadSettings(tx: Tx, orgId: string, siteId: string) {
  const [row] = await tx
    .select()
    .from(siteFormSettings)
    .where(and(eq(siteFormSettings.siteId, siteId), eq(siteFormSettings.orgId, orgId)));
  return row ?? null;
}

/** The forms of the draft, and those that are only online */
async function formsOfSite(
  tx: Tx,
  orgId: string,
  site: { id: string; draftRevisionId: string | null },
): Promise<{ forms: FormInfo[]; lang: SiteLang }> {
  const loaded =
    site.draftRevisionId && (await loadDocument(tx, orgId, site.id, site.draftRevisionId));
  const draft = loaded ? formsOf(loaded.document) : [];
  const manifest = await liveManifest(tx, orgId, site.id);
  const onlineOnly = (manifest ? formsOnline(manifest) : []).filter(
    (f) =>
      !draft.some(
        (d) =>
          d.sectionId === f.sectionId &&
          // A request for a document gets it until the site is published again
          (d.purpose === f.purpose || f.purpose !== 'document_request'),
      ),
  );
  return {
    forms: [...draft, ...onlineOnly.map((f) => ({ ...f, onlineOnly: true as const }))],
    lang: loaded ? defaultLang(loaded.document) : 'ja',
  };
}

/** Messages that wait until the connection to the CRM goes on. Those for an address wait for its owner instead */
const heldForCrm = and(eq(formDeliveries.status, 'paused'), eq(formDeliveries.channel, 'webhook'));

async function view(
  tx: Tx,
  ctx: OrgContext,
  site: { id: string; draftRevisionId: string | null },
  row: SiteFormSettings | null,
): Promise<FormSettingsView> {
  const docs = row?.documents ?? {};
  const assetIds = [...new Set(Object.values(docs).map((d) => d.assetId))];
  const found = assetIds.length
    ? await tx
        .select({ asset: assets, version: assetVersions })
        .from(assets)
        .innerJoin(assetVersions, eq(assetVersions.assetId, assets.id))
        .where(and(eq(assets.orgId, ctx.orgId), inArray(assets.id, assetIds)))
    : [];
  const documents: FormDocumentView[] = Object.entries(docs).map(([sectionId, d]) => {
    const pinned = found.find((f) => f.asset.id === d.assetId && f.version.version === d.version);
    const asset = found.find((f) => f.asset.id === d.assetId)?.asset;
    return {
      sectionId,
      assetId: d.assetId,
      version: d.version,
      filename: pinned?.version.originalFilename ?? '',
      latestVersion:
        asset && !asset.deletedAt && asset.currentVersion !== d.version
          ? asset.currentVersion
          : null,
      missing: !pinned || Boolean(pinned.asset.deletedAt ?? pinned.version.deletedAt),
    };
  });
  const paused = await tx
    .select({ id: formDeliveries.id })
    .from(formDeliveries)
    .where(and(eq(formDeliveries.siteId, site.id), heldForCrm));
  const notifyEmails = row?.notifyEmails ?? [];
  return {
    notifyEmails,
    recipients: await recipientsOf(tx, ctx.orgId, notifyEmails),
    webhook: row?.webhookUrl
      ? {
          url: row.webhookUrl,
          host: new URL(row.webhookUrl).host,
          paused: row.webhookPaused,
          hasSecret: Boolean(row.webhookSecretEnc),
        }
      : null,
    documents,
    ...(await formsOfSite(tx, ctx.orgId, site)),
    pausedDeliveries: paused.length,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

export async function getFormSettings(ctx: OrgContext, siteId: string): Promise<FormSettingsView> {
  requirePermission(ctx, 'forms.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  return inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select({ id: sites.id, draftRevisionId: sites.draftRevisionId })
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site) throw notFound('サイト');
    return view(tx, ctx, site, await loadSettings(tx, ctx.orgId, siteId));
  });
}

const Email = z.string().trim().toLowerCase().max(254).regex(EMAIL, rule('email_format'));

/** What is left out stays as it is */
const SettingsInput = z.object({
  notifyEmails: z.array(Email).max(MAX_NOTIFY, `通知先は${MAX_NOTIFY}件までです`).optional(),
  webhookUrl: z.string().trim().max(2000).nullable().optional(),
  /**
   * フォーム（セクションID）ごとの資料の素材。保存時点の素材の版を送る。
   * Null sends nothing. Neither do forms of the draft that are not named, but one that is only online stays as it is.
   */
  documents: z.record(z.string().regex(SECTION_ID), z.uuid().nullable()).optional(),
});

/** Whether somebody or something would get messages or a document that did not before */
function addsTo(before: SiteFormSettings | null, input: z.infer<typeof SettingsInput>): boolean {
  return (
    (input.notifyEmails ?? []).some((email) => !before?.notifyEmails.includes(email)) ||
    (!!input.webhookUrl && input.webhookUrl !== before?.webhookUrl) ||
    Object.entries(input.documents ?? {}).some(
      ([sectionId, assetId]) => assetId && before?.documents[sectionId]?.assetId !== assetId,
    )
  );
}

/**
 * 受信設定を保存する。Webhook を初めて設定したときは署名用の鍵を作り、この応答でだけ返す。
 * @param locale Language of the mails to addresses whose owners have to be asked
 * @returns 設定と、作った鍵（作っていなければ null）
 */
export async function updateFormSettings(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
  locale: UiLocale = 'ja',
): Promise<{ settings: FormSettingsView; webhookSecret: string | null }> {
  requirePermission(ctx, 'forms.manage');
  const input = SettingsInput.parse(raw);
  if (input.webhookUrl) {
    const webhookUrl = input.webhookUrl;
    const problem = webhookUrlProblem(webhookUrl);
    if (problem) throw new AppError(400, 'webhook_url_invalid', `CRM連携のURL：${problem}`);
  }
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId, { evenArchived: true });
    const before = await loadSettings(tx, ctx.orgId, siteId);
    if (addsTo(before, input)) assertActive(site);
    const webhookUrl =
      input.webhookUrl === undefined ? (before?.webhookUrl ?? null) : input.webhookUrl || null;
    const { forms } = await formsOfSite(tx, ctx.orgId, site);
    const requests = forms.filter((f) => f.purpose === 'document_request');

    // A form that is gone from the draft may still be online, and goes on sending its document
    const documents: FormDocuments = Object.fromEntries(
      Object.entries(before?.documents ?? {}).filter(
        ([id]) =>
          !input.documents ||
          (input.documents[id] !== null &&
            !requests.some((f) => f.sectionId === id && !f.onlineOnly)),
      ),
    );
    const there = await formsWithDocument(tx, ctx.orgId, before?.documents ?? {});
    for (const [sectionId, assetId] of Object.entries(input.documents ?? {})) {
      if (!assetId) continue;
      const known = requests.some((f) => f.sectionId === sectionId);
      const stored = before?.documents[sectionId];
      const prev = stored?.assetId === assetId ? stored : null;
      if (!known && !prev) throw refusal(400, 'form_not_found');
      const [asset] = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.id, assetId), eq(assets.orgId, ctx.orgId), isNull(assets.deletedAt)));
      // The page names the documents of all forms. One that is gone, or whose form is, stays as it is: it must not keep
      // the others from being chosen
      if (prev && (!asset || !known)) {
        documents[sectionId] = prev;
        continue;
      }
      if (!asset || (asset.siteId && asset.siteId !== siteId)) throw notFound('素材');
      if (asset.kind !== 'document') throw refusal(400, 'asset_not_document');
      documents[sectionId] = {
        assetId,
        // 同じ素材のままなら、明示して選び直したときだけ新しい版にする（下の refresh を参照）。
        // A version that has been deleted cannot be sent any more, so the current one takes its place
        version: prev && there.includes(sectionId) ? prev.version : asset.currentVersion,
      };
    }

    let webhookSecret: string | null = null;
    let webhookSecretEnc = before?.webhookSecretEnc ?? null;
    if (!webhookUrl) webhookSecretEnc = null;
    else if (!webhookSecretEnc) {
      webhookSecret = newSigningSecret();
      webhookSecretEnc = sealSecret(webhookSecret);
    }
    const notifyEmails = input.notifyEmails
      ? [...new Set(input.notifyEmails)]
      : (before?.notifyEmails ?? []);
    const values = {
      notifyEmails,
      webhookUrl,
      webhookSecretEnc,
      webhookPaused: webhookUrl ? (before?.webhookPaused ?? false) : false,
      documents,
      updatedBy: ctx.userId,
      updatedAt: new Date(),
    };
    const [row] = await tx
      .insert(siteFormSettings)
      .values({ siteId, orgId: ctx.orgId, ...values })
      .onConflictDoUpdate({ target: siteFormSettings.siteId, set: values })
      .returning();
    if (input.notifyEmails)
      await recipientsChanged(
        tx,
        { orgId: ctx.orgId, userId: ctx.userId, siteId },
        notifyEmails,
        locale,
      );
    // Nothing goes on once the connection is gone, so what waited for it is not going to be sent
    if (before?.webhookUrl && !webhookUrl)
      await tx
        .update(formDeliveries)
        .set({
          status: 'skipped',
          lastError: { code: 'webhook_not_set', message: 'CRM連携が設定されていません' },
          updatedAt: new Date(),
        })
        .where(and(eq(formDeliveries.siteId, siteId), heldForCrm));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.settings',
      targetType: 'site',
      targetId: siteId,
      // 宛先・URL は個人情報や秘密を含みうるので件数とホスト名だけ残す
      data: {
        notifyEmails: notifyEmails.length,
        webhookHost: webhookUrl ? new URL(webhookUrl).host : null,
        webhookSecretCreated: Boolean(webhookSecret),
        documents: Object.keys(documents).length,
      },
    });
    return { settings: await view(tx, ctx, site, row!), webhookSecret };
  });
}

/** Runs `change` on the recipients of a site and saves what it returns */
async function changeRecipients(
  ctx: OrgContext,
  siteId: string,
  locale: UiLocale,
  change: (tx: Tx, emails: string[]) => Promise<string[]>,
  opts: { evenArchived?: boolean } = {},
): Promise<FormSettingsView> {
  requirePermission(ctx, 'forms.manage');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId, opts);
    const before = await loadSettings(tx, ctx.orgId, siteId);
    const notifyEmails = await change(tx, before?.notifyEmails ?? []);
    const values = { notifyEmails, updatedBy: ctx.userId, updatedAt: new Date() };
    const [row] = await tx
      .insert(siteFormSettings)
      .values({ siteId, orgId: ctx.orgId, ...values })
      .onConflictDoUpdate({ target: siteFormSettings.siteId, set: values })
      .returning();
    await recipientsChanged(
      tx,
      { orgId: ctx.orgId, userId: ctx.userId, siteId },
      notifyEmails,
      locale,
    );
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.settings',
      targetType: 'site',
      targetId: siteId,
      data: { notifyEmails: notifyEmails.length },
    });
    return view(tx, ctx, site, row!);
  });
}

/** Tells one more address about messages. Its owner is asked first, unless it belongs to a member */
export async function addRecipient(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
  locale: UiLocale,
): Promise<FormSettingsView> {
  const { email } = z.object({ email: Email }).parse(raw);
  return changeRecipients(ctx, siteId, locale, async (_tx, emails) => {
    if (emails.includes(email)) return emails;
    if (emails.length >= MAX_NOTIFY)
      throw new AppError(400, 'too_many_recipients', `通知先は${MAX_NOTIFY}件までです`, {
        max: MAX_NOTIFY,
      });
    return [...emails, email];
  });
}

export async function removeRecipient(
  ctx: OrgContext,
  siteId: string,
  addressId: string,
): Promise<FormSettingsView> {
  const remove = async (tx: Tx, emails: string[]) => {
    const gone = (await readAddresses(tx, ctx.orgId, emails)).find((a) => a.id === addressId);
    return emails.filter((email) => email !== gone?.email);
  };
  return changeRecipients(ctx, siteId, 'ja', remove, { evenArchived: true });
}

/** Asks the owner of an address once more */
export async function askRecipient(
  ctx: OrgContext,
  siteId: string,
  addressId: string,
  locale: UiLocale,
): Promise<FormSettingsView> {
  requirePermission(ctx, 'forms.manage');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const row = await loadSettings(tx, ctx.orgId, siteId);
    const addresses = await readAddresses(tx, ctx.orgId, row?.notifyEmails ?? [], { lock: true });
    const address = addresses.find((a) => a.id === addressId);
    if (!row || !address) throw notFound('通知先');
    // The owner may have answered while the button was still on the screen
    if (address.state === 'waiting') {
      const wait = askableFrom(address.askedAt) - Date.now();
      if (wait > 0) throw tooManyRequests(Math.ceil(wait / 1000));
      const retryAfterSeconds = await askOwner(tx, ctx, address, locale);
      if (retryAfterSeconds !== null)
        throw new AppError(
          429,
          'ask_limit',
          `確認メールは、1つのアドレスに1日${ASKS_PER_ADDRESS}通、組織全体で1日${ASKS_PER_DAY}通まで送れます。時間をおいて、もう一度送ってください`,
          { retryAfterSeconds },
        );
      await recordAudit(tx, {
        orgId: ctx.orgId,
        actorUserId: ctx.userId,
        action: 'forms.address_asked',
        targetType: 'notification_address',
        targetId: address.id,
      });
    }
    return view(tx, ctx, site, row);
  });
}

/** 資料を素材の最新版に差し替える */
export async function refreshFormDocument(
  ctx: OrgContext,
  siteId: string,
  sectionId: string,
): Promise<FormSettingsView> {
  requirePermission(ctx, 'forms.manage');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const row = await loadSettings(tx, ctx.orgId, siteId);
    const doc = row?.documents[sectionId];
    if (!row || !doc) throw notFound('資料の設定');
    const [asset] = await tx
      .select()
      .from(assets)
      .where(
        and(eq(assets.id, doc.assetId), eq(assets.orgId, ctx.orgId), isNull(assets.deletedAt)),
      );
    if (!asset) throw notFound('素材');
    const documents = { ...row.documents, [sectionId]: { ...doc, version: asset.currentVersion } };
    const [updated] = await tx
      .update(siteFormSettings)
      .set({ documents, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(siteFormSettings.siteId, siteId))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.document_refresh',
      targetType: 'site',
      targetId: siteId,
      data: { sectionId, assetId: doc.assetId, from: doc.version, to: asset.currentVersion },
    });
    return view(tx, ctx, site, updated!);
  });
}

/** Webhook の署名用の鍵を作り直す（新しい鍵はこの応答でだけ返す） */
export async function rotateWebhookSecret(
  ctx: OrgContext,
  siteId: string,
): Promise<{ webhookSecret: string }> {
  requirePermission(ctx, 'forms.manage');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const row = await loadSettings(tx, ctx.orgId, siteId);
    if (!row?.webhookUrl) throw refusal(409, 'webhook_not_set');
    const webhookSecret = newSigningSecret();
    await tx
      .update(siteFormSettings)
      .set({
        webhookSecretEnc: sealSecret(webhookSecret),
        updatedBy: ctx.userId,
        updatedAt: new Date(),
      })
      .where(eq(siteFormSettings.siteId, siteId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.webhook_secret_rotated',
      targetType: 'site',
      targetId: siteId,
    });
    return { webhookSecret };
  });
}

/**
 * CRM への送信を一時停止・再開する。停止中に届いた受信は保留し、再開したときに受信順に送る。
 * @returns 再開で送り直す件数
 */
export async function setWebhookPaused(
  ctx: OrgContext,
  siteId: string,
  paused: boolean,
): Promise<{ paused: boolean; resumed: number }> {
  requirePermission(ctx, 'forms.manage');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId, { evenArchived: paused });
    const row = await loadSettings(tx, ctx.orgId, siteId);
    if (!row?.webhookUrl) throw refusal(409, 'webhook_not_set');
    await tx
      .update(siteFormSettings)
      .set({ webhookPaused: paused, updatedBy: ctx.userId, updatedAt: new Date() })
      .where(eq(siteFormSettings.siteId, siteId));
    let resumed = 0;
    if (!paused) {
      const held = await tx
        .select()
        .from(formDeliveries)
        .where(and(eq(formDeliveries.siteId, siteId), heldForCrm))
        .orderBy(formDeliveries.createdAt);
      const key = `resume:${randomUUID()}`;
      for (const d of held) await enqueueDelivery(tx, d, null, key);
      resumed = held.length;
    }
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: paused ? 'forms.webhook_paused' : 'forms.webhook_resumed',
      targetType: 'site',
      targetId: siteId,
      data: { resumed },
    });
    return { paused, resumed };
  });
}

export interface DeliveryView {
  id: string;
  channel: FormDelivery['channel'];
  target: string;
  status: FormDelivery['status'];
  attempts: number;
  lastError: FormDelivery['lastError'];
  sentAt: string | null;
  /** メールの送信状況（通知・資料）。模擬送信は実際には届いていない */
  mail: {
    status: 'pending' | 'sent' | 'failed';
    simulated: boolean;
    /** It was given up: the address is not accepted, or the mail could not be handed over. What the mail system said stays with us */
    problem: 'refused' | 'unsent' | null;
  } | null;
  canRetry: boolean;
}

export interface SubmissionView {
  id: string;
  sectionId: string;
  formHeading: string;
  purpose: string;
  purposeLabel: string;
  pagePath: string;
  /** Language of the page. Null: received before it was recorded */
  lang: SiteLang | null;
  fields: { name: string; label: string; value: string }[];
  duplicateCount: number;
  createdAt: string;
  deliveries: DeliveryView[];
}

function mailView(
  mail: Pick<typeof emailOutbox.$inferSelect, 'status' | 'simulated' | 'refused'> | null,
): DeliveryView['mail'] {
  if (!mail) return null;
  // One that waits for the next attempt has an error as well. It may still arrive, for about a day
  return {
    status: mail.status,
    simulated: mail.simulated,
    problem: mail.status === 'failed' ? (mail.refused ? 'refused' : 'unsent') : null,
  };
}

function canRetry(d: FormDelivery, mail: DeliveryView['mail']): boolean {
  // メールは送信の段階で失敗していれば送り直せる
  return d.status === 'failed' || (d.status === 'sent' && Boolean(mail?.problem));
}

/** 受信一覧（新しい順）。before（ISO 日時）より前を limit 件 */
export async function listSubmissions(
  ctx: OrgContext,
  siteId: string,
  opts: { limit?: number; before?: string | null } = {},
): Promise<{ submissions: SubmissionView[]; nextBefore: string | null }> {
  requirePermission(ctx, 'forms.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const before = opts.before ? readExactTime(opts.before) : null;
  if (opts.before && !before) throw new AppError(400, 'bad_cursor', '日時の形式が正しくありません');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({ ...getTableColumns(formSubmissions), at: exactTime(formSubmissions.createdAt) })
      .from(formSubmissions)
      .where(
        and(
          eq(formSubmissions.siteId, siteId),
          eq(formSubmissions.orgId, ctx.orgId),
          before ? sql`${formSubmissions.createdAt} < ${before}::timestamptz` : undefined,
        ),
      )
      .orderBy(desc(formSubmissions.createdAt))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const ids = page.map((r) => r.id);
    const deliveries = ids.length
      ? await tx
          .select({
            d: formDeliveries,
            mail: {
              status: emailOutbox.status,
              simulated: emailOutbox.simulated,
              refused: emailOutbox.refused,
            },
          })
          .from(formDeliveries)
          .leftJoin(emailOutbox, eq(emailOutbox.id, formDeliveries.outboxId))
          .where(inArray(formDeliveries.submissionId, ids))
          .orderBy(formDeliveries.createdAt)
      : [];
    const submissions = page.map((s) => ({
      id: s.id,
      sectionId: s.sectionId,
      formHeading: s.formHeading,
      purpose: s.purpose,
      purposeLabel: PURPOSE_LABELS[s.purpose as keyof typeof PURPOSE_LABELS] ?? s.purpose,
      pagePath: pagePath(s.pageSlug),
      lang: s.lang,
      fields: s.fields,
      duplicateCount: s.duplicateCount,
      createdAt: s.createdAt.toISOString(),
      deliveries: deliveries
        .filter((x) => x.d.submissionId === s.id)
        .map(({ d, mail: sent }) => {
          const mail = mailView(sent);
          return {
            id: d.id,
            channel: d.channel,
            target: d.target,
            status: d.status,
            attempts: d.attempts,
            lastError: d.lastError,
            sentAt: d.sentAt?.toISOString() ?? null,
            mail,
            canRetry: canRetry(d, mail),
          };
        }),
    }));
    return {
      submissions,
      nextBefore: rows.length > limit ? page[page.length - 1]!.at : null,
    };
  });
}

/** 失敗した配送を手動で送り直す */
export async function retryDelivery(
  ctx: OrgContext,
  siteId: string,
  deliveryId: string,
): Promise<DeliveryView['status']> {
  requirePermission(ctx, 'forms.manage');
  if (!isUuid(siteId) || !isUuid(deliveryId)) throw notFound('配送');
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [row] = await tx
      .select({ d: formDeliveries, mail: emailOutbox })
      .from(formDeliveries)
      .leftJoin(emailOutbox, eq(emailOutbox.id, formDeliveries.outboxId))
      .where(
        and(
          eq(formDeliveries.id, deliveryId),
          eq(formDeliveries.siteId, siteId),
          eq(formDeliveries.orgId, ctx.orgId),
        ),
      )
      .for('update', { of: formDeliveries });
    if (!row) throw notFound('配送');
    if (!canRetry(row.d, mailView(row.mail))) throw refusal(409, 'delivery_not_failed');
    const settings = await loadSettings(tx, ctx.orgId, siteId);
    if (row.d.channel === 'webhook' && settings?.webhookPaused)
      throw refusal(409, 'webhook_paused');
    // メールは新しい送信として作り直す（前回の送信記録は残る）
    if (row.d.channel !== 'webhook')
      await tx
        .update(formDeliveries)
        .set({ outboxId: null })
        .where(eq(formDeliveries.id, row.d.id));
    // 資料のリンクは、申込を受けた公開サイトの URL で作る（最初の配送のジョブに記録してある）
    let origin: string | null = null;
    if (row.d.jobId) {
      const [job] = await tx
        .select({ payload: jobs.payload })
        .from(jobs)
        .where(eq(jobs.id, row.d.jobId));
      origin = typeof job?.payload.origin === 'string' ? job.payload.origin : null;
    }
    await enqueueDelivery(tx, row.d, origin, `retry:${randomUUID()}`);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.delivery_retry',
      targetType: 'form_delivery',
      targetId: row.d.id,
      data: { channel: row.d.channel },
    });
    return 'pending' as const;
  });
}

/** 受信を削除する（本人からの削除依頼など）。配送の記録も消える */
export async function deleteSubmission(
  ctx: OrgContext,
  siteId: string,
  submissionId: string,
): Promise<void> {
  requirePermission(ctx, 'forms.manage');
  if (!isUuid(siteId) || !isUuid(submissionId)) throw notFound('受信');
  await inOrg(ctx, async (tx) => {
    // The mails about it hold the same personal data
    const mails = await tx
      .select({ id: formDeliveries.outboxId })
      .from(formDeliveries)
      .where(and(eq(formDeliveries.submissionId, submissionId), eq(formDeliveries.siteId, siteId)));
    const deleted = await tx
      .delete(formSubmissions)
      .where(
        and(
          eq(formSubmissions.id, submissionId),
          eq(formSubmissions.siteId, siteId),
          eq(formSubmissions.orgId, ctx.orgId),
        ),
      )
      .returning({ id: formSubmissions.id });
    if (deleted.length === 0) throw notFound('受信');
    const mailIds = mails.flatMap((m) => m.id ?? []);
    if (mailIds.length) await tx.delete(emailOutbox).where(inArray(emailOutbox.id, mailIds));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'forms.submission_deleted',
      targetType: 'form_submission',
      targetId: submissionId,
    });
  });
}
