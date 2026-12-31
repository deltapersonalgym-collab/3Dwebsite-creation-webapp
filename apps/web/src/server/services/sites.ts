import { randomUUID } from 'node:crypto';
import {
  applyOps,
  changedTargets,
  clashingTargets,
  collectAssetRefs,
  createStarterDocument,
  defaultLang,
  diffDocuments,
  EditError,
  migrateDocument,
  MigrationError,
  overlappingTargets,
  SITE_LANGS,
  type Change,
  type EditOp,
  type SiteDocument,
  hasForbiddenKey,
} from '@mirai/site-schema';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Stills } from '@/site-renderer/scene/stills';
import { buildTemplate, TEMPLATE_KEYS } from '@/templates';
import { assertWithinLimit, loadEntitlements, type Entitlements } from '../billing/entitlements';
import { enforceLimit, limitReached } from '../billing/usage';
import type { Permission } from '../authz';
import {
  aiRuns,
  assets,
  sitePublications,
  siteRevisions,
  sites,
  type Site,
  type SiteRevision,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError, badRequest, conflict, notFound } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { requestJobCancel } from '../jobs/queue';
import { log } from '../log';
import { resolveVersion } from '../publish/checks';
import { recordAudit } from './audit';
import { assertActive, inOrg, lockSite, requirePermission, type OrgContext } from './context';
import { resumeCertificates } from './domains';
import { ACTIVE, assetLookup, RequestId } from './publications';
import { supersedeReviews } from './reviews';
import { cardStills, takeTemplateStills } from './stills';

export const SiteSlug = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, rule('site_slug_format'));

export const CreateSiteInput = z.object({
  /** 既定の言語（原文の言語）。英語だけ・韓国語だけのサイトも作れる。省略時は日本語 */
  lang: z.enum(SITE_LANGS).optional(),
  name: z.string().trim().min(1, rule('site_name_missing')).max(100),
  slug: SiteSlug.optional(),
  /** Layout to start from. Left out, the site starts with one plain page */
  template: z.enum(TEMPLATE_KEYS).optional(),
  /**
   * The site itself, made without an account (`/try`). Its files belong to the organization by now. It has its own
   * language, and `template` only says what it began from
   */
  document: z.unknown().optional(),
  /** The same request sent again gets the site that it made */
  requestId: RequestId.optional(),
});

const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/**
 * 公開用サブドメインの初期値。サイトID（組織内で一意）に内部IDの先頭6文字を付けて全体で一意にする。
 * 0005 のマイグレーションで既存サイトに付けた値と同じ規則。公開設定で変更できる。
 */
export function defaultSubdomain(slug: string, id: string) {
  return `${slug}-${id.replace(/-/g, '').slice(0, 6)}`;
}

function randomSlug() {
  return `site-${Math.random().toString(36).slice(2, 8)}`;
}

/** 文書を現在のスキーマ版で読む（旧版は読み込み時に移行。保存は次の編集で行う）。 */
function readDocument(rev: Pick<SiteRevision, 'number' | 'document'>): {
  document: SiteDocument;
  migratedFrom: number | null;
} {
  try {
    const r = migrateDocument(rev.document);
    return { document: r.document, migratedFrom: r.migrated ? r.fromVersion : null };
  } catch (err) {
    if (err instanceof MigrationError) {
      log.error('site.document_unreadable', { version: rev.number, issues: err.issues, err });
      throw refusal(500, 'document_unreadable', { number: rev.number });
    }
    throw err;
  }
}

/**
 * A document that comes from a browser as a whole. It has to pass what the edits of a site pass, and it can use the
 * files of this organization only.
 */
async function checkedDocument(
  tx: Tx,
  ctx: OrgContext,
  raw: unknown,
  plan: Entitlements,
): Promise<SiteDocument> {
  // zod drops an own property __proto__ without a word, so it is refused before
  if (hasForbiddenKey(raw))
    throw badRequest('使えない名前（__proto__ など）を含む設計データは受け付けません');
  let document: SiteDocument;
  try {
    ({ document } = migrateDocument(raw));
  } catch (err) {
    if (!(err instanceof MigrationError)) throw err;
    throw new AppError(
      400,
      'document_invalid',
      'サイトのデータに読み取れない部分があるため、作成できませんでした',
      err.issues ?? err.message,
    );
  }
  const added = languageCount(document) - 1;
  if (added > 0) assertWithinLimit(plan, 'languages', 1, added);
  const uses = collectAssetRefs(document);
  // Held until the site is there: whoever deletes one of them now could not see yet that the site uses it
  await tx
    .select({ id: assets.id })
    .from(assets)
    .where(
      and(
        eq(assets.orgId, ctx.orgId),
        inArray(
          assets.id,
          uses.map((use) => use.assetId),
        ),
      ),
    )
    .orderBy(asc(assets.id))
    .for('share');
  const files = await assetLookup(tx, ctx.orgId, document);
  const missing = uses
    .filter((use) => !resolveVersion(files.get(use.assetId), use.version))
    .map((use) => use.assetId);
  if (missing.length > 0)
    throw new AppError(
      400,
      'asset_missing',
      'サイトで使っている素材の一部が見つからないため、作成できませんでした。もう一度お試しください',
      { assetIds: [...new Set(missing)] },
    );
  return document;
}

/** The site that this request has made already. An answer can get lost, and then somebody sends it again */
async function siteOfRequest(tx: Tx, ctx: OrgContext, requestId: string) {
  // The first attempt may still be on its way
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`site-request:${ctx.orgId}:${requestId}`}, 0))`,
  );
  const [site] = await tx
    .select()
    .from(sites)
    .where(and(eq(sites.orgId, ctx.orgId), eq(sites.requestId, requestId)));
  if (!site) return null;
  if (site.createdBy !== ctx.userId)
    throw conflict('request_id_conflict', 'このrequestIdは使われています');
  return { site, revision: await loadRevision(tx, ctx, site.id, site.draftRevisionId!) };
}

export async function createSite(ctx: OrgContext, raw: unknown) {
  requirePermission(ctx, 'site.create');
  const input = CreateSiteInput.parse(raw);
  const created = await inOrg(ctx, async (tx) => {
    // Before the limit, which counts the site of the first attempt
    const before = input.requestId ? await siteOfRequest(tx, ctx, input.requestId) : null;
    if (before) return { ...before, document: null };
    const plan = await enforceLimit(tx, ctx.orgId, 'sites');
    const slug = input.slug ?? randomSlug();
    const id = randomUUID();
    const [site] = await tx
      .insert(sites)
      .values({
        id,
        orgId: ctx.orgId,
        name: input.name,
        slug,
        subdomain: defaultSubdomain(slug, id),
        createdBy: ctx.userId,
        requestId: input.requestId,
      })
      .onConflictDoNothing({ target: [sites.orgId, sites.slug] })
      .returning();
    if (!site) throw refusal(409, 'slug_taken', { slug });
    const { name, template } = input;
    const given = input.document !== undefined;
    const document = given
      ? await checkedDocument(tx, ctx, input.document, plan)
      : template
        ? buildTemplate(template, { name, lang: input.lang })
        : createStarterDocument({ name, lang: input.lang });
    document.meta.name = name;
    const lang = defaultLang(document);
    const [rev] = await tx
      .insert(siteRevisions)
      .values({
        siteId: site.id,
        orgId: ctx.orgId,
        number: 1,
        schemaVersion: document.schemaVersion,
        document,
        source: 'create',
        summary: lang === 'ja' ? 'サイトを作成' : `サイトを作成（${lang}）`,
        authorUserId: ctx.userId,
      })
      .returning();
    const [updated] = await tx
      .update(sites)
      .set({ draftRevisionId: rev!.id, draftRevisionNumber: 1 })
      .where(eq(sites.id, site.id))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.create',
      targetType: 'site',
      targetId: site.id,
      data: { ...(template ? { template } : {}), ...(given ? { from: 'document' } : {}) },
    });
    return { site: updated!, revision: rev!, document };
  });
  const { document, ...result } = created;
  if (document && input.template)
    await takeTemplateStills(ctx, result.site.id, input.template, document);
  return result;
}

export async function listSites(ctx: OrgContext) {
  return inOrg(ctx, (tx) =>
    tx
      .select()
      .from(sites)
      .where(and(eq(sites.orgId, ctx.orgId), isNull(sites.archivedAt)))
      .orderBy(desc(sites.updatedAt)),
  );
}

/** What the screen for a new site has to know before somebody fills it in */
export async function newSiteState(ctx: OrgContext) {
  requirePermission(ctx, 'site.create');
  return inOrg(ctx, async (tx) => {
    const [any] = await tx
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.orgId, ctx.orgId))
      .limit(1);
    return { first: !any, full: await limitReached(tx, ctx.orgId, 'sites') };
  });
}

/** How many languages a site of this organization can have */
export async function languageLimit(ctx: OrgContext): Promise<number> {
  return inOrg(ctx, async (tx) => (await loadEntitlements(tx, ctx.orgId)).limits.languages);
}

/** Archived sites: offline, not counted by the plan, and kept until someone restores them */
export async function listArchivedSites(ctx: OrgContext) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, (tx) =>
    tx
      .select({ id: sites.id, name: sites.name, archivedAt: sites.archivedAt })
      .from(sites)
      .where(and(eq(sites.orgId, ctx.orgId), isNotNull(sites.archivedAt)))
      .orderBy(desc(sites.archivedAt)),
  );
}

export type SiteCardStatus = 'draft' | 'published' | 'changed' | 'suspended';
export interface SiteCard {
  site: Site;
  /** 縮小表示に使う下書き（トップページだけ） */
  document: SiteDocument | null;
  status: SiteCardStatus;
  /** Pictures of the 3D on that page, by scene */
  stills: Map<string, Stills>;
  /** False while a picture shows an earlier state of the 3D, or is missing */
  stillsCurrent: boolean;
}

/**
 * サイト一覧のカード（下書きのトップページ・公開の状態）。状態：draft＝未公開、
 * published＝公開中で下書きと同じ版、changed＝公開中だが下書きに未公開の変更がある。
 * suspended: the operator has stopped it (services/suspension.ts), whatever is published.
 */
export async function listSiteCards(ctx: OrgContext): Promise<SiteCard[]> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const rows = await tx
      .select({
        site: sites,
        // Not the whole row: the operations of a revision can be as large as its document
        rev: { number: siteRevisions.number, document: siteRevisions.document },
        publishedRevisionId: sitePublications.revisionId,
      })
      .from(sites)
      .leftJoin(siteRevisions, eq(siteRevisions.id, sites.draftRevisionId))
      .leftJoin(sitePublications, eq(sitePublications.id, sites.publishedPublicationId))
      .where(and(eq(sites.orgId, ctx.orgId), isNull(sites.archivedAt)))
      .orderBy(desc(sites.updatedAt));
    const cards = rows.map(({ site, rev, publishedRevisionId }) => {
      let document: SiteDocument | null = null;
      if (rev) {
        try {
          const full = readDocument(rev).document;
          const home = full.pages.find((p) => p.slug === '') ?? full.pages[0]!;
          document = { ...full, pages: [home] };
        } catch {
          document = null;
        }
      }
      const status: SiteCardStatus = site.suspendedAt
        ? 'suspended'
        : !site.publishedPublicationId
          ? 'draft'
          : publishedRevisionId === site.draftRevisionId
            ? 'published'
            : 'changed';
      return { site, document, status };
    });
    const pictures = await cardStills(
      tx,
      ctx.orgId,
      cards.flatMap((c) => (c.document ? [{ siteId: c.site.id, document: c.document }] : [])),
    );
    return cards.map((c) => {
      const p = pictures.get(c.site.id);
      return { ...c, stills: p?.stills ?? new Map(), stillsCurrent: p?.current ?? true };
    });
  });
}

async function loadSite(tx: Tx, ctx: OrgContext, siteId: string): Promise<Site> {
  if (!isUuid(siteId)) throw notFound('サイト');
  const [site] = await tx
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
  if (!site) throw notFound('サイト');
  return site;
}

async function loadRevision(
  tx: Tx,
  ctx: OrgContext,
  siteId: string,
  revisionId: string,
): Promise<SiteRevision> {
  if (!isUuid(revisionId)) throw notFound('版');
  const [rev] = await tx
    .select()
    .from(siteRevisions)
    .where(
      and(
        eq(siteRevisions.id, revisionId),
        eq(siteRevisions.siteId, siteId),
        eq(siteRevisions.orgId, ctx.orgId),
      ),
    );
  if (!rev) throw notFound('版');
  return rev;
}

export async function getSite(ctx: OrgContext, siteId: string) {
  return inOrg(ctx, (tx) => loadSite(tx, ctx, siteId));
}

export interface DraftView {
  site: Site;
  revision: Omit<SiteRevision, 'document' | 'ops' | 'inverseOps'>;
  document: SiteDocument;
  /** 旧スキーマから読み込み時に移行した場合の元の版 */
  migratedFrom: number | null;
}

function revisionMeta(rev: SiteRevision) {
  const { document: _d, ops: _o, inverseOps: _i, ...meta } = rev;
  return meta;
}

/** 編集中の最新版（下書き）を取得する。 */
export async function getDraft(ctx: OrgContext, siteId: string): Promise<DraftView> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const site = await loadSite(tx, ctx, siteId);
    if (!site.draftRevisionId) throw notFound('版');
    const rev = await loadRevision(tx, ctx, siteId, site.draftRevisionId);
    const { document, migratedFrom } = readDocument(rev);
    return { site, revision: revisionMeta(rev), document, migratedFrom };
  });
}

export const EditInput = z.object({
  baseRevisionId: z.uuid(),
  ops: z.array(z.unknown()).min(1).max(200),
  summary: z.string().trim().max(200).optional(),
  /** true のとき、基準版が古くても最新版へ操作を再適用する（利用者が競合を確認した後） */
  rebase: z.boolean().optional(),
});

/** 型付き差分で版を作る操作の出所 */
export type EditSource = 'manual' | 'ai' | 'fact_sync' | 'insight';

export interface EditResult {
  revision: Omit<SiteRevision, 'document' | 'ops' | 'inverseOps'>;
  document: SiteDocument;
  changes: Change[];
  changed: boolean;
  rebased: boolean;
}

interface CommitInput {
  site: Site;
  head: SiteRevision;
  document: SiteDocument;
  ops: EditOp[];
  inverseOps: EditOp[];
  targets: string[];
  source: SiteRevision['source'];
  summary: string;
  restoredFromRevisionId?: string;
  undoOfRevisionId?: string;
}

/**
 * ブランドとして固定する項目（サイト全体の色・書体・ロゴ・アイコン）。余白・角の丸みは固定しない。
 * セクションごとの背景と文字の色、3Dの色も、デザインの一部として、固定中も手でも AI でも変えられる
 */
export function brandOf(doc: SiteDocument) {
  return {
    colors: doc.theme.colors,
    typography: doc.theme.typography,
    logo: doc.theme.logo ?? null,
    icon: doc.theme.icon ?? null,
  };
}

export function brandChanged(before: SiteDocument, after: SiteDocument): boolean {
  return JSON.stringify(brandOf(before)) !== JSON.stringify(brandOf(after));
}

export const brandLockedError = () =>
  conflict(
    'brand_locked',
    'このサイトのブランド（色・書体・ロゴ・アイコン）は固定されています。変更するには、管理者が固定を解除してください',
  );

const languageCount = (doc: SiteDocument) => 1 + (doc.meta.languages?.length ?? 0);

/**
 * A language beyond the limit of the plan cannot be added (T-97). The languages a site has stay and can be edited and
 * published, after a downgrade too. Going back to earlier content (restore, undo) may bring one of them back.
 */
async function assertLanguagesWithinPlan(tx: Tx, ctx: OrgContext, input: CommitInput) {
  if (input.source === 'restore' || input.source === 'undo') return;
  const after = languageCount(input.document);
  if (after === 1) return;
  const before = languageCount(readDocument(input.head).document);
  if (after > before)
    assertWithinLimit(await loadEntitlements(tx, ctx.orgId), 'languages', before, after - before);
}

async function commitRevision(tx: Tx, ctx: OrgContext, input: CommitInput) {
  // ブランドの固定：手動の編集・AI・版の復元・取り消しのどれでも、色・書体・ロゴ・アイコンを変えない（M09）
  if (input.site.brandLockedAt && brandChanged(readDocument(input.head).document, input.document))
    throw brandLockedError();
  await assertLanguagesWithinPlan(tx, ctx, input);
  const number = input.site.draftRevisionNumber + 1;
  const [rev] = await tx
    .insert(siteRevisions)
    .values({
      siteId: input.site.id,
      orgId: ctx.orgId,
      number,
      parentRevisionId: input.head.id,
      schemaVersion: input.document.schemaVersion,
      document: input.document,
      ops: input.ops,
      inverseOps: input.inverseOps,
      targets: input.targets,
      source: input.source,
      summary: input.summary,
      authorUserId: ctx.userId,
      restoredFromRevisionId: input.restoredFromRevisionId ?? null,
      undoOfRevisionId: input.undoOfRevisionId ?? null,
    })
    .returning();
  // The list of sites, mails and share links call the site by its name in the document
  const { name } = input.document.meta;
  const renamed = name !== readDocument(input.head).document.meta.name;
  // 楽観的排他：基準にした先頭版のままの場合だけ先頭を進める（行ロックと二重の防御）
  const moved = await tx
    .update(sites)
    .set({
      draftRevisionId: rev!.id,
      draftRevisionNumber: number,
      updatedAt: new Date(),
      ...(renamed ? { name } : {}),
    })
    .where(and(eq(sites.id, input.site.id), eq(sites.draftRevisionId, input.head.id)))
    .returning({ id: sites.id });
  if (moved.length === 0)
    throw conflict('revision_conflict', '他の編集が先に保存されました。再読込してください');
  // 下書きが進んだので、前の版への承認待ち・未公開の承認は無効にする（古い承認で公開させない）
  await supersedeReviews(tx, input.site.id, rev!.id);
  await recordAudit(tx, {
    orgId: ctx.orgId,
    actorUserId: ctx.userId,
    action: `site.revision.${input.source}`,
    targetType: 'site_revision',
    targetId: rev!.id,
    data: { siteId: input.site.id, number, targets: input.targets.slice(0, 50) },
  });
  return rev!;
}

/** 基準版より後に作られた版が変更した対象。 */
async function targetsSince(
  tx: Tx,
  siteId: string,
  afterNumber: number,
): Promise<{ number: number; targets: string[]; source: string }[]> {
  return tx
    .select({
      number: siteRevisions.number,
      targets: siteRevisions.targets,
      source: siteRevisions.source,
    })
    .from(siteRevisions)
    .where(and(eq(siteRevisions.siteId, siteId), gt(siteRevisions.number, afterNumber)))
    .orderBy(siteRevisions.number);
}

function toEditFailure(err: unknown): never {
  if (err instanceof EditError) {
    throw new AppError(
      err.code === 'not_found' ? 409 : 400,
      `edit_${err.code}`,
      err.message,
      err.details,
    );
  }
  throw err;
}

/**
 * 型付き差分を基準版に対して適用し、新しい版を保存する。
 * 基準版が先頭でなければ競合（409）を返す。rebase=true なら先頭へ再適用する。
 */
export async function applyEdit(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
  source: EditSource = 'manual',
  opts: {
    /** 同じトランザクションの最後に実行する（AI実行の完了記録など、版の保存と同時に確定させる処理） */
    within?: (tx: Tx, result: EditResult, before: SiteDocument) => Promise<void>;
    /** 必要な権限（既定は編集。事業情報の反映の承認は site.approve で行う） */
    permission?: Permission;
  } = {},
): Promise<EditResult> {
  requirePermission(ctx, opts.permission ?? 'site.edit');
  // 検証（zod）は own property の __proto__ を黙って捨てるため、その前に断る（AI の提案・内部の呼び出しも同じ入口）
  if (hasForbiddenKey(raw))
    throw badRequest('使えない名前（__proto__ など）を含む編集は保存できません');
  const input = EditInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const result = await applyEditIn(tx, ctx, siteId, input, source);
    await opts.within?.(tx, result.edit, result.before);
    return result.edit;
  });
}

/** `before` is the draft that the edit went on top of. */
async function applyEditIn(
  tx: Tx,
  ctx: OrgContext,
  siteId: string,
  input: z.infer<typeof EditInput>,
  source: EditSource,
): Promise<{ edit: EditResult; before: SiteDocument }> {
  const site = await lockSite(tx, ctx, siteId);
  const head = await loadRevision(tx, ctx, site.id, site.draftRevisionId!);
  const headDoc = readDocument(head).document;
  let rebased = false;

  if (input.baseRevisionId !== head.id) {
    const base = await loadRevision(tx, ctx, site.id, input.baseRevisionId).catch(() => {
      throw badRequest('基準版が見つかりません');
    });
    const since = await targetsSince(tx, site.id, base.number);
    let myTargets: string[] = [];
    try {
      myTargets = applyOps(readDocument(base).document, input.ops).targets;
    } catch {
      // 基準版にも適用できない操作は、下の再適用で検出する
    }
    if (!input.rebase) {
      const theirs = since.flatMap((s) => s.targets);
      let overlapping;
      try {
        const after = applyOps(headDoc, input.ops).document;
        overlapping = clashingTargets(myTargets, theirs, headDoc, after);
      } catch {
        overlapping = overlappingTargets(myTargets, theirs);
      }
      throw conflict(
        'revision_conflict',
        '編集中に他の変更が保存されました。最新を読み込むか、変更を最新版に再適用してください',
        {
          baseRevisionId: base.id,
          baseNumber: base.number,
          headRevisionId: head.id,
          headNumber: head.number,
          overlappingTargets: overlapping,
          laterRevisions: since.map((s) => ({ number: s.number, source: s.source })),
        },
      );
    }
    rebased = true;
  }

  let result;
  try {
    result = applyOps(headDoc, input.ops);
  } catch (err) {
    if (rebased && err instanceof EditError) {
      throw conflict(
        'rebase_failed',
        `最新版に再適用できませんでした: ${err.message}`,
        err.details,
      );
    }
    toEditFailure(err);
  }
  const changes = diffDocuments(headDoc, result.document);
  if (changes.length === 0) {
    const same = { revision: revisionMeta(head), document: headDoc, changes };
    return { edit: { ...same, changed: false, rebased }, before: headDoc };
  }
  const rev = await commitRevision(tx, ctx, {
    site,
    head,
    document: result.document,
    ops: input.ops as EditOp[],
    inverseOps: result.inverse,
    targets: result.targets,
    source,
    summary:
      input.summary ||
      changes
        .slice(0, 3)
        .map((c) => c.label)
        .join('、'),
  });
  const edit = {
    revision: revisionMeta(rev),
    document: result.document,
    changes,
    changed: true,
    rebased,
  };
  return { edit, before: headDoc };
}

export async function listRevisions(
  ctx: OrgContext,
  siteId: string,
  opts: { limit?: number; beforeNumber?: number } = {},
) {
  requirePermission(ctx, 'site.view');
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  return inOrg(ctx, async (tx) => {
    const site = await loadSite(tx, ctx, siteId);
    const undone = await tx
      .select({ id: siteRevisions.undoOfRevisionId })
      .from(siteRevisions)
      .where(
        and(eq(siteRevisions.siteId, site.id), sql`${siteRevisions.undoOfRevisionId} is not null`),
      );
    const undoneIds = new Set(undone.map((u) => u.id));
    const rows = await tx
      .select({
        id: siteRevisions.id,
        number: siteRevisions.number,
        source: siteRevisions.source,
        summary: siteRevisions.summary,
        authorUserId: siteRevisions.authorUserId,
        createdAt: siteRevisions.createdAt,
        parentRevisionId: siteRevisions.parentRevisionId,
        restoredFromRevisionId: siteRevisions.restoredFromRevisionId,
        undoOfRevisionId: siteRevisions.undoOfRevisionId,
        schemaVersion: siteRevisions.schemaVersion,
        undoable: sql<boolean>`jsonb_array_length(${siteRevisions.inverseOps}) > 0`,
      })
      .from(siteRevisions)
      .where(
        and(
          eq(siteRevisions.siteId, site.id),
          opts.beforeNumber ? lt(siteRevisions.number, opts.beforeNumber) : undefined,
        ),
      )
      .orderBy(desc(siteRevisions.number))
      .limit(limit);
    return {
      headRevisionId: site.draftRevisionId,
      revisions: rows.map((r) => ({ ...r, undone: undoneIds.has(r.id) })),
    };
  });
}

/** 版の内容と、直前の版からの差分。 */
export async function getRevision(ctx: OrgContext, siteId: string, revisionId: string) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const site = await loadSite(tx, ctx, siteId);
    const rev = await loadRevision(tx, ctx, site.id, revisionId);
    const { document } = readDocument(rev);
    let changes: Change[] = [];
    if (rev.parentRevisionId) {
      const parent = await loadRevision(tx, ctx, site.id, rev.parentRevisionId);
      changes = diffDocuments(readDocument(parent).document, document);
    }
    return { revision: revisionMeta(rev), document, changes, ops: rev.ops };
  });
}

/** 任意の2版の差分（公開版との比較などに使う）。 */
export async function compareRevisions(
  ctx: OrgContext,
  siteId: string,
  fromId: string,
  toId: string,
) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const site = await loadSite(tx, ctx, siteId);
    const from = await loadRevision(tx, ctx, site.id, fromId);
    const to = await loadRevision(tx, ctx, site.id, toId);
    return {
      from: revisionMeta(from),
      to: revisionMeta(to),
      changes: diffDocuments(readDocument(from).document, readDocument(to).document),
    };
  });
}

const BaseInput = z.object({ baseRevisionId: z.uuid() });

/** 過去の版の内容を新しい版として復元する（履歴は消さない）。 */
export async function restoreRevision(
  ctx: OrgContext,
  siteId: string,
  revisionId: string,
  raw: unknown,
) {
  requirePermission(ctx, 'site.edit');
  const { baseRevisionId } = BaseInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const head = await loadRevision(tx, ctx, site.id, site.draftRevisionId!);
    if (head.id !== baseRevisionId) {
      throw conflict(
        'revision_conflict',
        '編集中に他の変更が保存されました。最新を読み込んでから復元してください',
        { headRevisionId: head.id, headNumber: head.number },
      );
    }
    const target = await loadRevision(tx, ctx, site.id, revisionId);
    const { document } = readDocument(target);
    const headDoc = readDocument(head).document;
    const changes = diffDocuments(headDoc, document);
    if (changes.length === 0)
      return { revision: revisionMeta(head), document, changes, changed: false };
    const rev = await commitRevision(tx, ctx, {
      site,
      head,
      document,
      ops: [],
      inverseOps: [],
      // Later edits and undos are compared with these, so that they do not run over it unnoticed
      targets: changedTargets(headDoc, document),
      source: 'restore',
      summary: `版${target.number}を復元`,
      restoredFromRevisionId: target.id,
    });
    return { revision: revisionMeta(rev), document, changes, changed: true };
  });
}

/**
 * 特定の版の変更だけを取り消す（後の版の変更は残す）。
 * 取り消しで変わる箇所を後の版も変更していれば、競合として止める。force=true で上書きして取り消す。
 */
export async function undoRevision(
  ctx: OrgContext,
  siteId: string,
  revisionId: string,
  raw: unknown,
  opts: { permission?: Permission } = {},
) {
  requirePermission(ctx, opts.permission ?? 'site.edit');
  const input = BaseInput.extend({ force: z.boolean().optional() }).parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const head = await loadRevision(tx, ctx, site.id, site.draftRevisionId!);
    if (head.id !== input.baseRevisionId) {
      throw conflict(
        'revision_conflict',
        '編集中に他の変更が保存されました。最新を読み込んでから取り消してください',
        { headRevisionId: head.id, headNumber: head.number },
      );
    }
    const target = await loadRevision(tx, ctx, site.id, revisionId);
    if (target.inverseOps.length === 0) throw refusal(400, 'not_undoable');
    const [already] = await tx
      .select({ id: siteRevisions.id })
      .from(siteRevisions)
      .where(and(eq(siteRevisions.siteId, site.id), eq(siteRevisions.undoOfRevisionId, target.id)));
    if (already) throw conflict('already_undone', 'この版はすでに取り消されています');

    const headDoc = readDocument(head).document;
    let result: ReturnType<typeof applyOps> | EditError;
    try {
      result = applyOps(headDoc, target.inverseOps);
    } catch (err) {
      if (!(err instanceof EditError)) throw err;
      result = err;
    }
    const later = await targetsSince(tx, site.id, target.number);
    const since = later.flatMap((l) => l.targets);
    const overlapping =
      result instanceof EditError
        ? overlappingTargets(target.targets, since)
        : // Only what would change now. A restored version may have taken it back already
          clashingTargets(
            changedTargets(headDoc, result.document),
            since,
            headDoc,
            result.document,
          );
    if (overlapping.length > 0 && !input.force) {
      throw conflict(
        'undo_conflict',
        '後の版が同じ箇所を変更しているため、そのままでは取り消せません',
        {
          overlappingTargets: overlapping,
          laterRevisions: later.map((l) => l.number),
        },
      );
    }
    if (result instanceof EditError)
      throw conflict(
        'undo_failed',
        `取り消しを適用できませんでした: ${result.message}`,
        result.details,
      );
    const changes = diffDocuments(headDoc, result.document);
    const rev = await commitRevision(tx, ctx, {
      site,
      head,
      document: result.document,
      ops: target.inverseOps,
      inverseOps: result.inverse,
      targets: result.targets,
      source: 'undo',
      summary: `版${target.number}の変更を取り消し`,
      undoOfRevisionId: target.id,
    });
    return {
      revision: revisionMeta(rev),
      document: result.document,
      changes,
      changed: changes.length > 0,
    };
  });
}

/** What is being made for a site ends with its archiving, as if somebody had cancelled it */
async function endWork(tx: Tx, siteId: string) {
  const ended = { status: 'cancelled', finishedAt: new Date(), updatedAt: new Date() } as const;
  const publications = await tx
    .update(sitePublications)
    .set(ended)
    .where(and(eq(sitePublications.siteId, siteId), inArray(sitePublications.status, ACTIVE)))
    .returning({ jobId: sitePublications.jobId });
  const runs = await tx
    .update(aiRuns)
    .set({
      ...ended,
      error: {
        code: 'ai_cancelled',
        message: 'サイトをアーカイブしたため、中止しました',
        retryable: true,
      },
    })
    .where(and(eq(aiRuns.siteId, siteId), inArray(aiRuns.status, ['queued', 'running'])))
    .returning({ jobId: aiRuns.jobId });
  for (const { jobId } of [...publications, ...runs]) if (jobId) await requestJobCancel(tx, jobId);
}

export async function updateSite(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'site.view');
  const input = z
    .object({
      name: z.string().trim().min(1).max(100).optional(),
      archived: z.boolean().optional(),
    })
    .parse(raw);
  // 名前の変更は編集の権限。アーカイブ（公開サイトの配信を止める・再開する）は公開と同じ権限
  if (input.name !== undefined || input.archived === undefined) requirePermission(ctx, 'site.edit');
  if (input.archived !== undefined) requirePermission(ctx, 'site.publish');
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId, { evenArchived: input.archived !== undefined });
    const archive = input.archived === true && !site.archivedAt;
    const restore = input.archived === false && !!site.archivedAt;
    if (input.name !== undefined && !restore) assertActive(site);
    // アーカイブから戻すと、サイトの数（プランの上限）に再び数える。上限を超えるなら戻さない
    if (restore) await enforceLimit(tx, ctx.orgId, 'sites');
    const [updated] = await tx
      .update(sites)
      .set({
        ...(input.name ? { name: input.name } : {}),
        ...(archive || restore ? { archivedAt: archive ? new Date() : null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(sites.id, site.id))
      .returning();
    if (archive) await endWork(tx, site.id);
    if (restore) await resumeCertificates(tx, site.id);
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'site.update',
      targetType: 'site',
      targetId: site.id,
      data: input,
    });
    return updated!;
  });
}

/**
 * ブランド（色・書体・ロゴ・アイコン）の固定と解除（M09）。固定中は誰の編集・AI・版の復元でも変更しない。
 * 変えるときは、管理者が解除 → 変更 → 固定し直す（それぞれ監査履歴に残る）。
 */
export async function setBrandLock(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'brand.manage');
  const { locked } = z.object({ locked: z.boolean() }).parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    if (!!site.brandLockedAt === locked) return site;
    const [updated] = await tx
      .update(sites)
      .set({
        brandLockedAt: locked ? new Date() : null,
        brandLockedBy: locked ? ctx.userId : null,
        updatedAt: new Date(),
      })
      .where(eq(sites.id, site.id))
      .returning();
    const head = site.draftRevisionId
      ? await loadRevision(tx, ctx, site.id, site.draftRevisionId)
      : null;
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: locked ? 'site.brand.lock' : 'site.brand.unlock',
      targetType: 'site',
      targetId: site.id,
      data: {
        revisionNumber: site.draftRevisionNumber,
        ...(head ? { brand: brandOf(readDocument(head).document) } : {}),
      },
    });
    return updated!;
  });
}
