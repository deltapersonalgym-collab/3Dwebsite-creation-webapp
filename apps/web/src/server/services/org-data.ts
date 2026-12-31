/**
 * 組織のデータの書き出しと、組織の削除（M09）。
 *
 * 書き出し：
 * - 所有者・管理者（org.export）が依頼し、ジョブ（org.export）が ZIP を作って保存先に置く。
 *   大きい組織は ORG_EXPORT_PART_MB ごとに分ける（part-1.zip, part-2.zip, …。1つ目に目録 manifest.json）。
 * - ダウンロードは管理画面のログインを通した経路だけ（保存先の URL は渡さない）。期限
 *   （ORG_EXPORT_RETENTION_DAYS）を過ぎたらファイルを消す（org.export.expire）。
 *
 * 削除：
 * - 所有者（org.delete）がパスワードと組織名の入力で申請する。猶予（ORG_DELETION_GRACE_DAYS）の間は
 *   管理画面を閲覧のみにし、公開サイトを止める（410）。所有者は猶予の間に取り消せる。
 * - 猶予の後にジョブ（org.delete）が、組織をロックして条件を確かめ直し、同じトランザクションで組織（サイト・素材・
 *   メンバー・契約の記録・監査履歴を含む）を削除する。保存先のファイルは、その後にジョブ（storage.delete）が消す
 *   （lifecycle.ts）。有料の契約・個別の契約・ほかの組織が使う拡張があれば申請を断る。
 * - バックアップに残る分は運用の保持期間（D-11）の後に消える。
 */
import { strToU8, zipSync, type Zippable } from 'fflate';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { UiLocale } from '@/i18n/locales';
import { inLanguage } from '@/lib/public-pages';
import { verifyPassword } from '../auth/crypto';
import { loadEntitlements, STATE_LABELS } from '../billing/entitlements';
import { IN_JOB } from '../billing/lease';
import { getConfig } from '../config';
import { csvCell } from '../csv';
import {
  assets,
  assetVersions,
  auditEvents,
  businessFacts,
  formSubmissions,
  invitations,
  memberships,
  organizations,
  orgExports,
  siteDomains,
  siteFormSettings,
  sitePublications,
  siteReviews,
  siteRevisions,
  sites,
  users,
  type ExportPart,
  type OrgExport,
} from '../db/schema';
import { withSystem, type Tx } from '../db/tenant';
import { AppError, conflict, notFound } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { readAddresses } from '../forms/addresses';
import { enqueueJob } from '../jobs/queue';
import { JobError, type JobHandler } from '../jobs/worker';
import { log } from '../log';
import { queueEmail } from '../mail';
import { languageOf, memberMail } from '../mail/members';
import { getStorage, type ObjectStorage } from '../storage';
import { translatorFor } from '../texts';
import { recordAudit } from './audit';
import { byOperator } from './audit-log';
import { checkoutIsOpen, closeCheckout } from './billing';
import { inOrg, requirePermission, type OrgContext } from './context';
import { checkoutOpened, deleteOrg, lockForDeletion, orgDeletionBlocker } from './lifecycle';
import { exportReadme, submissionColumns } from './org-export-texts';

export const ORG_EXPORT_JOB = 'org.export';
export const ORG_EXPORT_EXPIRE_JOB = 'org.export.expire';
export const ORG_DELETE_JOB = 'org.delete';
export const EXPORT_FORMAT = 'voxigon-org-export';
export const EXPORT_FORMAT_VERSION = 1;

const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

async function orgOf(tx: Tx, orgId: string) {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) throw notFound('組織');
  return org;
}

const appUrl = (path: string) => `${getConfig().APP_BASE_URL.replace(/\/$/, '')}${path}`;
const settingsUrl = (slug: string) => appUrl(`/app/${slug}/settings`);

/** 所有者と管理者の宛先（組織の削除・書き出しの知らせ） */
async function managers(tx: Tx, orgId: string) {
  return tx
    .select({
      id: users.id,
      email: users.email,
      name: users.displayName,
      uiLocale: users.uiLocale,
      disabledAt: users.disabledAt,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), inArray(memberships.role, ['owner', 'admin'])));
}

// ---------------------------------------------------------------------------
// 書き出し
// ---------------------------------------------------------------------------

export const EXPORT_STATUS_LABELS: Record<OrgExport['status'], string> = {
  queued: '準備中',
  running: '作成中',
  succeeded: 'ダウンロードできます',
  failed: '失敗しました',
  expired: '期限切れ（削除済み）',
};

export interface ExportView {
  id: string;
  status: OrgExport['status'];
  statusLabel: string;
  requestedByName: string;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  totalBytes: number;
  parts: { index: number; bytes: number; files: number }[];
  error: { code: string; message: string } | null;
}

function toExportView(x: OrgExport): ExportView {
  return {
    id: x.id,
    status: x.status,
    statusLabel: EXPORT_STATUS_LABELS[x.status],
    requestedByName: x.requestedByName,
    createdAt: x.createdAt.toISOString(),
    finishedAt: x.finishedAt?.toISOString() ?? null,
    expiresAt: x.expiresAt?.toISOString() ?? null,
    totalBytes: x.totalBytes,
    parts: (x.parts ?? []).map((p, i) => ({ index: i + 1, bytes: p.bytes, files: p.files })),
    error: x.error ?? null,
  };
}

/** 書き出しの履歴（新しい順に10件） */
export async function listExports(ctx: OrgContext): Promise<ExportView[]> {
  requirePermission(ctx, 'org.export');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(orgExports)
      .where(eq(orgExports.orgId, ctx.orgId))
      .orderBy(desc(orgExports.createdAt))
      .limit(10);
    return rows.map(toExportView);
  });
}

/** 書き出しを依頼する。準備中・作成中のものがあればそれを返す（同時に1件） */
export async function requestExport(
  ctx: OrgContext,
): Promise<{ export: ExportView; created: boolean }> {
  requirePermission(ctx, 'org.export');
  return inOrg(ctx, async (tx) => {
    // 組織の行をロックして、同時の依頼を1件にまとめる
    await tx.execute(sql`select 1 from organizations where id = ${ctx.orgId} for update`);
    const [active] = await tx
      .select()
      .from(orgExports)
      .where(
        and(eq(orgExports.orgId, ctx.orgId), inArray(orgExports.status, ['queued', 'running'])),
      )
      .limit(1);
    if (active) return { export: toExportView(active), created: false };
    const [me] = await tx
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, ctx.userId));
    const [row] = await tx
      .insert(orgExports)
      .values({ orgId: ctx.orgId, requestedBy: ctx.userId, requestedByName: me?.name ?? '' })
      .returning();
    const { job } = await enqueueJob(tx, {
      type: ORG_EXPORT_JOB,
      orgId: ctx.orgId,
      payload: { exportId: row!.id },
      idempotencyKey: `export:${row!.id}`,
      maxAttempts: 3,
      timeoutMs: 30 * 60_000,
    });
    const [updated] = await tx
      .update(orgExports)
      .set({ jobId: job.id })
      .where(eq(orgExports.id, row!.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'org.export.request',
      targetType: 'organization',
      targetId: ctx.orgId,
      data: { exportId: row!.id },
    });
    return { export: toExportView(updated!), created: true };
  });
}

/** 書き出した ZIP を1つ読む（ログインした所有者・管理者だけ。ダウンロードは監査履歴に残す） */
export async function downloadExportPart(
  ctx: OrgContext,
  exportId: string,
  partRaw: string,
  storage: ObjectStorage = getStorage(),
): Promise<{ body: Buffer; filename: string; size: number }> {
  requirePermission(ctx, 'org.export');
  const index = Number(partRaw);
  if (!isUuid(exportId) || !Number.isInteger(index) || index < 1) throw notFound('書き出し');
  const { part, org } = await inOrg(ctx, async (tx) => {
    const [x] = await tx
      .select()
      .from(orgExports)
      .where(and(eq(orgExports.id, exportId), eq(orgExports.orgId, ctx.orgId)));
    if (!x) throw notFound('書き出し');
    if (x.status === 'expired' || (x.expiresAt && x.expiresAt.getTime() <= Date.now()))
      throw refusal(410, 'export_expired');
    if (x.status !== 'succeeded') throw refusal(409, 'export_not_ready');
    const part = x.parts[index - 1];
    if (!part) throw notFound('書き出しのファイル');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'org.export.download',
      targetType: 'organization',
      targetId: ctx.orgId,
      data: { exportId, part: index },
    });
    return { part, org: await orgOf(tx, ctx.orgId) };
  });
  const obj = await storage.get(part.key);
  if (!obj) throw refusal(410, 'export_expired');
  const day = new Date().toISOString().slice(0, 10);
  return {
    body: obj.body,
    filename: `${org.slug}-export-${day}-part-${index}.zip`,
    size: obj.size,
  };
}

/** ZIP に入れる1ファイル。中身は必要になってから読む（大きな素材をまとめて持たない） */
interface Entry {
  path: string;
  /** 区切りの計算に使う大きさ（素材は実際の大きさ、JSON は文字列の長さ） */
  size: number;
  load: () => Promise<Uint8Array>;
  sha256?: string;
}

const json = (v: unknown) => strToU8(`${JSON.stringify(v, null, 2)}\n`);
const jsonEntry = (path: string, v: unknown): Entry => {
  const bytes = json(v);
  return { path, size: bytes.length, load: async () => bytes };
};

/** ZIP の中のファイル名に使えない文字を置き換える */
function safeName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex -- ファイル名の制御文字を除く
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120);
  return cleaned || 'file';
}

/**
 * 組織のデータを、ZIP に入れるファイルの一覧にする。
 * `load` runs after this transaction has ended, so it must not use `tx`: the connection already
 * belongs to somebody else by then. Revisions never change, so reading them later is the same.
 */
async function collectEntries(
  tx: Tx,
  orgId: string,
  locale: UiLocale,
  storage: ObjectStorage,
  readRevision: (id: string) => Promise<unknown>,
): Promise<{ entries: Entry[]; counts: Record<string, number> }> {
  const org = await orgOf(tx, orgId);
  const entries: Entry[] = [];
  const members = await tx
    .select({
      name: users.displayName,
      email: users.email,
      role: memberships.role,
      joinedAt: memberships.createdAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.orgId, orgId))
    .orderBy(asc(memberships.createdAt));
  const pending = await tx
    .select({ email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt })
    .from(invitations)
    .where(
      and(
        eq(invitations.orgId, orgId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    );
  const e = await loadEntitlements(tx, orgId);
  entries.push(
    jsonEntry('organization.json', {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.createdAt,
      requirePublishApproval: org.requirePublishApproval,
      contract: { plan: e.plan, state: e.state, stateLabel: STATE_LABELS[e.state] },
      members,
      pendingInvitations: pending,
    }),
  );

  const siteRows = await tx
    .select()
    .from(sites)
    .where(eq(sites.orgId, orgId))
    .orderBy(asc(sites.createdAt));
  const slugOf = new Map<string, string>();
  let revisionCount = 0;
  let submissionCount = 0;
  for (const s of siteRows) {
    const dir = `sites/${safeName(s.slug)}`;
    slugOf.set(s.id, s.slug);
    const domains = await tx
      .select({
        hostname: siteDomains.hostname,
        status: siteDomains.status,
        isPrimary: siteDomains.isPrimary,
        verifiedAt: siteDomains.verifiedAt,
      })
      .from(siteDomains)
      .where(and(eq(siteDomains.siteId, s.id), isNull(siteDomains.releasedAt)));
    const pubs = await tx
      .select({
        number: sitePublications.number,
        kind: sitePublications.kind,
        status: sitePublications.status,
        revisionNumber: sitePublications.revisionNumber,
        pageCount: sitePublications.pageCount,
        byteSize: sitePublications.byteSize,
        createdAt: sitePublications.createdAt,
        finishedAt: sitePublications.finishedAt,
        live: sql<boolean>`${sitePublications.id} = ${s.publishedPublicationId}`,
      })
      .from(sitePublications)
      .where(eq(sitePublications.siteId, s.id))
      .orderBy(asc(sitePublications.number));
    entries.push(
      jsonEntry(`${dir}/site.json`, {
        id: s.id,
        name: s.name,
        slug: s.slug,
        subdomain: s.subdomain,
        createdAt: s.createdAt,
        draftRevisionNumber: s.draftRevisionNumber,
        brandLocked: !!s.brandLockedAt,
        domains,
        publications: pubs,
      }),
    );
    // 版：一覧と、各版の設計データ（必要になってから読む）
    const revs = await tx
      .select({
        id: siteRevisions.id,
        number: siteRevisions.number,
        source: siteRevisions.source,
        summary: siteRevisions.summary,
        schemaVersion: siteRevisions.schemaVersion,
        createdAt: siteRevisions.createdAt,
        author: users.displayName,
        bytes: sql<number>`octet_length(${siteRevisions.document}::text)`,
      })
      .from(siteRevisions)
      .leftJoin(users, eq(users.id, siteRevisions.authorUserId))
      .where(eq(siteRevisions.siteId, s.id))
      .orderBy(asc(siteRevisions.number));
    revisionCount += revs.length;
    entries.push(
      jsonEntry(
        `${dir}/revisions.json`,
        revs.map(({ id: _id, bytes: _b, ...r }) => ({
          ...r,
          file: `revisions/${String(r.number).padStart(5, '0')}.json`,
          draft: r.number === s.draftRevisionNumber,
        })),
      ),
    );
    for (const r of revs)
      entries.push({
        path: `${dir}/revisions/${String(r.number).padStart(5, '0')}.json`,
        size: Number(r.bytes) + 64,
        load: async () => json(await readRevision(r.id)),
      });
    const facts = await tx
      .select({
        key: businessFacts.key,
        category: businessFacts.category,
        label: businessFacts.label,
        value: businessFacts.value,
        source: businessFacts.source,
        status: businessFacts.status,
        verifiedAt: businessFacts.verifiedAt,
        version: businessFacts.version,
      })
      .from(businessFacts)
      .where(eq(businessFacts.siteId, s.id));
    entries.push(jsonEntry(`${dir}/business-facts.json`, facts));
    const reviews = await tx
      .select({
        revisionNumber: siteReviews.revisionNumber,
        status: siteReviews.status,
        requestNote: siteReviews.requestNote,
        requestedByName: siteReviews.requestedByName,
        decidedByName: siteReviews.decidedByName,
        decidedAt: siteReviews.decidedAt,
        decisionNote: siteReviews.decisionNote,
        createdAt: siteReviews.createdAt,
      })
      .from(siteReviews)
      .where(eq(siteReviews.siteId, s.id))
      .orderBy(asc(siteReviews.createdAt));
    entries.push(jsonEntry(`${dir}/reviews.json`, reviews));
    const [forms] = await tx
      .select()
      .from(siteFormSettings)
      .where(eq(siteFormSettings.siteId, s.id));
    if (forms)
      entries.push(
        jsonEntry(`${dir}/form-settings.json`, {
          recipients: (await readAddresses(tx, orgId, forms.notifyEmails)).map((a) => ({
            email: a.email,
            state: a.state,
          })),
          // Without the key that signs the messages
          webhook: forms.webhookUrl && { url: forms.webhookUrl, paused: forms.webhookPaused },
          documents: forms.documents,
        }),
      );
    // 問い合わせの受信内容（個人情報を含む。書き出しは所有者・管理者だけ）
    const subs = await tx
      .select()
      .from(formSubmissions)
      .where(eq(formSubmissions.siteId, s.id))
      .orderBy(asc(formSubmissions.createdAt));
    submissionCount += subs.length;
    const subViews = subs.map((f) => ({
      id: f.id,
      receivedAt: f.createdAt,
      form: f.formHeading,
      purpose: f.purpose,
      page: f.pageSlug,
      language: f.lang,
      fields: f.fields,
      duplicateCount: f.duplicateCount,
    }));
    entries.push(jsonEntry(`${dir}/form-submissions.json`, subViews));
    const csv = [
      submissionColumns(locale).map(csvCell).join(','),
      ...subViews.map((f) =>
        [
          f.receivedAt.toISOString(),
          f.form,
          f.purpose,
          f.page,
          f.language ?? '',
          (f.fields as { label?: string; value?: unknown }[])
            .map(
              (x) =>
                `${x.label ?? ''}: ${Array.isArray(x.value) ? x.value.join('、') : (x.value ?? '')}`,
            )
            .join('\n'),
        ]
          .map(csvCell)
          .join(','),
      ),
    ].join('\r\n');
    const csvBytes = strToU8(`\uFEFF${csv}\r\n`);
    entries.push({
      path: `${dir}/form-submissions.csv`,
      size: csvBytes.length,
      load: async () => csvBytes,
    });
  }

  // 素材：今の版のファイルと、権利・出典の情報
  const assetRows = await tx
    .select({ asset: assets, version: assetVersions })
    .from(assets)
    .innerJoin(
      assetVersions,
      and(eq(assetVersions.assetId, assets.id), eq(assetVersions.version, assets.currentVersion)),
    )
    .where(and(eq(assets.orgId, orgId), isNull(assets.deletedAt)))
    .orderBy(asc(assets.createdAt));
  const assetList = assetRows.map(({ asset: a, version: v }) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    site: a.siteId ? (slugOf.get(a.siteId) ?? null) : null,
    rights: a.rights,
    source: a.source,
    credit: a.credit,
    usageTerms: a.usageTerms,
    version: v.version,
    contentType: v.contentType,
    bytes: v.size,
    sha256: v.sha256,
    originalFilename: v.originalFilename,
    file: `assets/${a.id}-${safeName(v.originalFilename)}`,
  }));
  entries.push(jsonEntry('assets/assets.json', assetList));
  assetRows.forEach(({ version: v }, i) =>
    entries.push({
      path: assetList[i]!.file,
      size: v.size,
      sha256: v.sha256,
      load: async () => {
        const obj = await storage.get(v.storageKey);
        if (!obj)
          throw new JobError(
            `素材のファイルが見つかりません（${assetList[i]!.id}）`,
            'export_file_missing',
            true,
          );
        return new Uint8Array(obj.body);
      },
    }),
  );

  // 監査履歴（JSON Lines。すべての記録）
  const audit = await tx
    .select({
      at: auditEvents.createdAt,
      action: auditEvents.action,
      actorName: auditEvents.actorName,
      actorEmail: auditEvents.actorEmail,
      targetType: auditEvents.targetType,
      targetId: auditEvents.targetId,
      data: auditEvents.data,
      byOperator,
    })
    .from(auditEvents)
    .where(eq(auditEvents.orgId, orgId))
    .orderBy(asc(auditEvents.createdAt));
  const team = translatorFor(locale)('org.support.operator');
  const auditLines = audit.map(({ byOperator, ...a }) =>
    JSON.stringify(byOperator ? { ...a, actorName: team, actorEmail: null } : a),
  );
  const auditBytes = strToU8(auditLines.join('\n') + (audit.length ? '\n' : ''));
  entries.push({
    path: 'audit-events.jsonl',
    size: auditBytes.length,
    load: async () => auditBytes,
  });

  return {
    entries,
    counts: {
      sites: siteRows.length,
      revisions: revisionCount,
      assets: assetRows.length,
      formSubmissions: submissionCount,
      auditEvents: audit.length,
      members: members.length,
    },
  };
}

/** Null after that person has closed their account */
async function requesterOf(tx: Tx, x: OrgExport) {
  if (!x.requestedBy) return null;
  const [user] = await tx
    .select({ email: users.email, name: users.displayName, uiLocale: users.uiLocale })
    .from(users)
    .where(eq(users.id, x.requestedBy));
  return user ?? null;
}

/** 書き出しの ZIP を作って保存先に置く */
export function createExportHandler(
  opts: { storage?: () => ObjectStorage; partBytes?: number } = {},
): JobHandler {
  return {
    type: ORG_EXPORT_JOB,
    async run({ db, job, signal }) {
      const exportId = String(job.payload.exportId ?? '');
      const storage = (opts.storage ?? getStorage)();
      const [x] = await withSystem(db, (tx) =>
        tx.select().from(orgExports).where(eq(orgExports.id, exportId)),
      );
      if (!x) return { skipped: 'not_found' };
      if (x.status === 'succeeded' || x.status === 'expired') return { skipped: x.status };
      await withSystem(db, (tx) =>
        tx
          .update(orgExports)
          .set({ status: 'running', updatedAt: new Date() })
          .where(eq(orgExports.id, exportId)),
      );
      const partBytes = opts.partBytes ?? getConfig().ORG_EXPORT_PART_MB * 1024 * 1024;
      const keyOf = (n: number) => `exports/${x.orgId}/${x.id}/part-${n}.zip`;
      const written: string[] = [];
      const readRevision = async (id: string): Promise<unknown> => {
        const [row] = await withSystem(db, (tx) =>
          tx
            .select({ document: siteRevisions.document })
            .from(siteRevisions)
            .where(and(eq(siteRevisions.id, id), eq(siteRevisions.orgId, x.orgId))),
        );
        // Only possible when the site was deleted after the list was read; the next try leaves it out
        if (!row) throw new JobError('書き出しの途中で版が削除されました', 'export_failed', true);
        return row.document;
      };
      try {
        // 一覧は読み取り専用のトランザクションで読む（作成中の変更は次の書き出しに入る）
        const { org, locale, entries, counts } = await withSystem(
          db,
          async (tx) => {
            const by = await requesterOf(tx, x);
            const locale = by ? languageOf(by) : 'ja';
            return {
              org: await orgOf(tx, x.orgId),
              locale,
              ...(await collectEntries(tx, x.orgId, locale, storage, readRevision)),
            };
          },
          { accessMode: 'read only', isolationLevel: 'repeatable read' },
        );
        // Building the ZIP files mostly waits for the storage and can take minutes, so the
        // transaction is closed first. Otherwise it would hold a connection of the pooler the whole
        // time and be ended by the server for being idle (after five minutes on Neon).

        // ZIP の区切りを先に決める（目録に、どのファイルが何番目の ZIP にあるかを書くため）
        const groups: Entry[][] = [[]];
        let size = 0;
        for (const e of entries) {
          const cur = groups[groups.length - 1]!;
          if (cur.length > 0 && size + e.size > partBytes) {
            groups.push([e]);
            size = e.size;
          } else {
            cur.push(e);
            size += e.size;
          }
        }
        const at = new Date();
        const manifest = {
          format: EXPORT_FORMAT,
          version: EXPORT_FORMAT_VERSION,
          exportedAt: at.toISOString(),
          organization: { id: org.id, name: org.name, slug: org.slug },
          counts,
          parts: groups.length,
          files: groups.flatMap((g, i) =>
            g.map((e) => ({
              path: e.path,
              part: i + 1,
              ...(e.sha256 ? { sha256: e.sha256 } : {}),
            })),
          ),
        };
        groups[0]!.unshift(jsonEntry('manifest.json', manifest), {
          path: 'README.txt',
          size: 0,
          load: async () => strToU8(exportReadme(locale, org.name, at, groups.length)),
        });
        const parts: ExportPart[] = [];
        for (const [i, group] of groups.entries()) {
          if (signal.aborted) throw signal.reason;
          const files: Zippable = {};
          for (const e of group) files[e.path] = await e.load();
          const zip = zipSync(files, { level: 6, mtime: at });
          const key = keyOf(i + 1);
          await storage.put(key, zip, 'application/zip');
          written.push(key);
          parts.push({ key, bytes: zip.length, files: group.length });
        }
        const expiresAt = new Date(Date.now() + getConfig().ORG_EXPORT_RETENTION_DAYS * 86_400_000);
        const totalBytes = parts.reduce((n, p) => n + p.bytes, 0);
        await withSystem(db, async (tx) => {
          await tx
            .update(orgExports)
            .set({
              status: 'succeeded',
              parts,
              totalBytes,
              error: null,
              expiresAt,
              finishedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(orgExports.id, exportId));
          await enqueueJob(tx, {
            type: ORG_EXPORT_EXPIRE_JOB,
            orgId: x.orgId,
            payload: { exportId },
            idempotencyKey: `export-expire:${exportId}`,
            runAt: expiresAt,
            maxAttempts: 5,
          });
          const to = await requesterOf(tx, x);
          if (to)
            await queueEmail(tx, {
              to: to.email,
              kind: 'org.export.ready',
              until: expiresAt,
              ...memberMail('org.export.ready', to, org.name, {
                org: org.name,
                files: parts.length,
                bytes: totalBytes,
                until: expiresAt,
                url: settingsUrl(org.slug),
              }),
            });
        });
        log.info('org.export.succeeded', { exportId, parts: parts.length, totalBytes });
        return { parts: parts.length, totalBytes, ...counts };
      } catch (err) {
        const final =
          job.attempts >= job.maxAttempts ||
          (err instanceof JobError && !err.retryable) ||
          signal.aborted;
        if (final) {
          // 途中まで書いたファイルは残さない
          for (const key of written) await storage.delete(key).catch(() => undefined);
          const message =
            err instanceof JobError ? err.message : '書き出しの途中でエラーが発生しました';
          await withSystem(db, (tx) =>
            tx
              .update(orgExports)
              .set({
                status: 'failed',
                error: { code: err instanceof JobError ? err.code : 'export_failed', message },
                finishedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(orgExports.id, exportId)),
          );
        }
        throw err;
      }
    },
  };
}

/** 期限を過ぎた書き出しのファイルを消す */
export function createExportExpireHandler(
  opts: { storage?: () => ObjectStorage } = {},
): JobHandler {
  return {
    type: ORG_EXPORT_EXPIRE_JOB,
    async run({ db, job }) {
      const exportId = String(job.payload.exportId ?? '');
      const storage = (opts.storage ?? getStorage)();
      const [x] = await withSystem(db, (tx) =>
        tx.select().from(orgExports).where(eq(orgExports.id, exportId)),
      );
      if (!x) return { skipped: 'not_found' };
      if (x.status !== 'succeeded') return { skipped: x.status };
      if (x.expiresAt && x.expiresAt.getTime() > Date.now()) return { skipped: 'not_yet' };
      for (const p of x.parts) await storage.delete(p.key);
      await withSystem(db, (tx) =>
        tx
          .update(orgExports)
          .set({ status: 'expired', updatedAt: new Date() })
          .where(eq(orgExports.id, exportId)),
      );
      return { deleted: x.parts.length };
    },
  };
}

export const orgExportHandler = createExportHandler();
export const orgExportExpireHandler = createExportExpireHandler();

// ---------------------------------------------------------------------------
// 組織の削除
// ---------------------------------------------------------------------------

export interface DeletionStatus {
  scheduledFor: string | null;
  requestedAt: string | null;
  requestedByName: string | null;
  graceDays: number;
  /** 申請できない理由（なければ null） */
  blocker: { code: string; message: string } | null;
  canRequest: boolean;
}

/** 組織の削除の状態（組織の設定の画面） */
export async function getDeletionStatus(ctx: OrgContext): Promise<DeletionStatus> {
  requirePermission(ctx, 'org.view');
  return inOrg(ctx, async (tx) => {
    const org = await orgOf(tx, ctx.orgId);
    const blocker = await orgDeletionBlocker(tx, ctx.orgId, org.name, '削除');
    const [by] = org.deletionRequestedBy
      ? await tx
          .select({ name: users.displayName })
          .from(users)
          .where(eq(users.id, org.deletionRequestedBy))
      : [];
    return {
      scheduledFor: org.deletionScheduledFor?.toISOString() ?? null,
      requestedAt: org.deletionRequestedAt?.toISOString() ?? null,
      requestedByName: by?.name ?? null,
      graceDays: getConfig().ORG_DELETION_GRACE_DAYS,
      blocker,
      canRequest: ctx.role === 'owner' && !blocker && !org.deletionScheduledFor,
    };
  });
}

const DeleteInput = z.object({
  password: z.string().min(1, rule('password_missing')).max(200),
  confirmName: z.string().max(200),
});

/**
 * 組織の削除を申請する（所有者だけ）。パスワードと組織名の入力で確かめ、猶予の後に削除する。
 * 猶予の間は閲覧のみ・公開サイトは停止。すでに申請済みなら同じ予定を返す。
 */
export async function requestOrgDeletion(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'org.delete');
  const input = DeleteInput.parse(raw);
  const [me] = await withSystem(ctx.db, (tx) =>
    tx.select().from(users).where(eq(users.id, ctx.userId)),
  );
  if (!me || !(await verifyPassword(input.password, me.passwordHash)))
    throw new AppError(403, 'wrong_password', 'パスワードが違います');
  return inOrg(ctx, async (tx) => {
    await tx.execute(sql`select 1 from organizations where id = ${ctx.orgId} for update`);
    const org = await orgOf(tx, ctx.orgId);
    if (org.deletionScheduledFor)
      return { scheduledFor: org.deletionScheduledFor.toISOString(), created: false };
    if (input.confirmName.trim() !== org.name) throw refusal(422, 'confirm_name_mismatch');
    const blocker = await orgDeletionBlocker(tx, ctx.orgId, org.name, '削除');
    if (blocker) throw conflict('deletion_blocked', blocker.message, { blocker });
    const now = new Date();
    const scheduledFor = new Date(now.getTime() + getConfig().ORG_DELETION_GRACE_DAYS * 86_400_000);
    await tx
      .update(organizations)
      .set({
        deletionRequestedAt: now,
        deletionScheduledFor: scheduledFor,
        deletionRequestedBy: ctx.userId,
        updatedAt: now,
      })
      .where(eq(organizations.id, ctx.orgId));
    // ジョブは組織に結び付けない（組織の削除でジョブの行まで消えないように）
    await enqueueJob(tx, {
      type: ORG_DELETE_JOB,
      payload: { orgId: ctx.orgId, scheduledFor: scheduledFor.toISOString() },
      idempotencyKey: `org-delete:${ctx.orgId}:${scheduledFor.toISOString()}`,
      runAt: scheduledFor,
      // About an hour: a payment page may have to be closed at Stripe first
      maxAttempts: 20,
      timeoutMs: 30 * 60_000,
    });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'org.deletion.request',
      targetType: 'organization',
      targetId: ctx.orgId,
      data: { scheduledFor: scheduledFor.toISOString() },
    });
    for (const m of await managers(tx, ctx.orgId))
      await queueEmail(tx, {
        to: m.email,
        kind: 'org.deletion.requested',
        ...memberMail('org.deletion.requested', m, org.name, {
          org: org.name,
          by: me.displayName,
          at: scheduledFor,
          url: m.disabledAt ? appUrl(inLanguage(languageOf(m), '/legal')) : settingsUrl(org.slug),
          stopped: !!m.disabledAt,
        }),
      });
    return { scheduledFor: scheduledFor.toISOString(), created: true };
  });
}

/** 組織の削除を取り消す（所有者だけ。猶予の間） */
export async function cancelOrgDeletion(ctx: OrgContext) {
  requirePermission(ctx, 'org.delete');
  return inOrg(ctx, async (tx) => {
    await tx.execute(sql`select 1 from organizations where id = ${ctx.orgId} for update`);
    const org = await orgOf(tx, ctx.orgId);
    if (!org.deletionScheduledFor) return { cancelled: false };
    await tx
      .update(organizations)
      .set({
        deletionRequestedAt: null,
        deletionScheduledFor: null,
        deletionRequestedBy: null,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, ctx.orgId));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'org.deletion.cancel',
      targetType: 'organization',
      targetId: ctx.orgId,
      data: { scheduledFor: org.deletionScheduledFor.toISOString() },
    });
    const [me] = await tx
      .select({ name: users.displayName })
      .from(users)
      .where(eq(users.id, ctx.userId));
    for (const m of await managers(tx, ctx.orgId))
      await queueEmail(tx, {
        to: m.email,
        kind: 'org.deletion.cancelled',
        ...memberMail('org.deletion.cancelled', m, org.name, {
          org: org.name,
          by: me!.name,
          url: settingsUrl(org.slug),
        }),
      });
    return { cancelled: true };
  });
}

/** The organization whose planned deletion is due, or why there is nothing to delete (yet) */
async function dueForDeletion(tx: Tx, orgId: string, planned: string) {
  const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId));
  if (!org) return { skipped: 'already_deleted' };
  if (org.deletionScheduledFor?.toISOString() !== planned) return { skipped: 'cancelled' };
  if (org.deletionScheduledFor.getTime() > Date.now()) return { skipped: 'not_yet' };
  return { org };
}

/** 予定の時刻に組織を削除する（取り消し・予定の変更があれば何もしない） */
export function createOrgDeleteHandler(): JobHandler {
  return {
    type: ORG_DELETE_JOB,
    async run({ db, job }) {
      const orgId = String(job.payload.orgId ?? '');
      const planned = String(job.payload.scheduledFor ?? '');
      const first = await withSystem(db, (tx) => dueForDeletion(tx, orgId, planned));
      if ('skipped' in first) return first;
      await closeCheckout(db, orgId, IN_JOB);
      const result = await withSystem(db, async (tx) => {
        await lockForDeletion(tx, [orgId]);
        const due = await dueForDeletion(tx, orgId, planned);
        if ('skipped' in due) return due;
        if (await checkoutIsOpen(tx, [orgId])) throw checkoutOpened();
        const { org } = due;
        const recipients = await managers(tx, orgId);
        const blocker = await orgDeletionBlocker(tx, orgId, org.name, '削除');
        if (blocker) {
          // 猶予の間に状況が変わった（拡張が導入された等）。削除を止めて所有者に知らせる
          await tx
            .update(organizations)
            .set({
              deletionRequestedAt: null,
              deletionScheduledFor: null,
              deletionRequestedBy: null,
            })
            .where(eq(organizations.id, orgId));
          await recordAudit(tx, {
            orgId,
            actorUserId: null,
            action: 'org.deletion.blocked',
            targetType: 'organization',
            targetId: orgId,
            data: { code: blocker.code },
          });
          for (const m of recipients.filter((r) => r.role === 'owner'))
            await queueEmail(tx, {
              to: m.email,
              kind: 'org.deletion.blocked',
              ...memberMail('org.deletion.blocked', m, org.name, {
                org: org.name,
                reason: blocker.code,
                url: settingsUrl(org.slug),
              }),
            });
          return { blocked: blocker.code };
        }

        const deleted = await deleteOrg(tx, orgId);
        // 組織に属さない記録（運営者の確認用。組織名などの内容は残さない）
        await recordAudit(tx, {
          orgId: null,
          actorUserId: null,
          action: 'org.deleted',
          targetType: 'organization',
          targetId: orgId,
          data: { ...deleted },
        });
        for (const m of recipients)
          await queueEmail(tx, {
            to: m.email,
            kind: 'org.deleted',
            ...memberMail('org.deleted', m, org.name, {
              org: org.name,
              at: new Date(),
              sites: deleted.sites,
              assets: deleted.assets,
            }),
          });
        return deleted;
      });
      if ('blocked' in result) log.warn('org.deletion.blocked', { orgId, code: result.blocked });
      else if ('sites' in result) log.info('org.deleted', { orgId, ...result });
      return result;
    },
  };
}

export const orgDeleteHandler = createOrgDeleteHandler();
