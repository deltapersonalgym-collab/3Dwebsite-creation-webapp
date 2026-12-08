/**
 * 事業情報の変更の同期（M06）。確認済みの事実と本文の差から変更案を作り、承認または
 * 許可された事実だけ自動で、下書きに反映して公開する。反映は版として残り、取り消せる。
 *
 * 書き換えるのは本文が事実に結び付けた値（仕様の表の行の factKey）だけ。自由な文章で事実を
 * 参照している箇所（セクションの factKeys）は書き換えず、確認すべきページとして示す。
 */
import type { EditOp, SiteDocument } from '@mirai/site-schema';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  factSyncs,
  sitePublications,
  sites,
  type FactSync,
  type FactSyncChange,
  type FactSyncReview,
  type FactSyncSettings,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { AppError, conflict, notFound } from '../errors';
import { log } from '../log';
import type { CheckFact } from '../publish/checks';
import { recordAudit } from './audit';
import { inOrg, requirePermission, resolveOrgContext, type OrgContext } from './context';
import { FactKey, reviewFact } from './facts';
import {
  isUuid,
  loadCheckFacts,
  loadDocument,
  requestPublish,
  restorePublication,
} from './publications';
import { applyEdit, getDraft, undoRevision } from './sites';

/** 仕様の表の値の上限（設計データのスキーマと同じ） */
const SPEC_VALUE_MAX = 500;

export interface SyncPlan {
  ops: EditOp[];
  changes: FactSyncChange[];
  reviews: FactSyncReview[];
}

/**
 * 変更案を作る。確認済みの事実と値が違う仕様の行をすべて合わせる（表全体を事実にそろえる）。
 * 自由な文章の参照は、今回変わった事実（triggerKeys）だけを確認対象として挙げる。
 */
export function planSync(doc: SiteDocument, facts: CheckFact[], triggerKeys: string[]): SyncPlan {
  const verified = new Map(facts.filter((f) => f.status === 'verified').map((f) => [f.key, f]));
  const ops: EditOp[] = [];
  const changes: FactSyncChange[] = [];
  const reviews: FactSyncReview[] = [];
  const reviewed = new Set<string>();
  const review = (key: string, pageId: string, pageTitle: string, sectionId: string) => {
    const f = verified.get(key);
    if (!f || reviewed.has(`${key}@${sectionId}`)) return;
    reviewed.add(`${key}@${sectionId}`);
    reviews.push({ factKey: key, factLabel: f.label, pageId, pageTitle, sectionId });
  };
  for (const page of doc.pages) {
    for (const s of page.sections) {
      s.factKeys
        ?.filter((k) => triggerKeys.includes(k))
        .forEach((k) => review(k, page.id, page.title, s.id));
      if (s.type !== 'specs') continue;
      let changed = false;
      const rows = s.props.rows.map((r) => {
        const f = r.factKey ? verified.get(r.factKey) : undefined;
        if (!f) return r;
        const to = f.value.trim();
        if (to === r.value.trim()) return r;
        if (to.length > SPEC_VALUE_MAX) {
          // 表に入らない長さの事実は書き換えず、確認を促す
          review(f.key, page.id, page.title, s.id);
          return r;
        }
        changed = true;
        changes.push({
          factKey: f.key,
          factLabel: f.label,
          pageId: page.id,
          pageTitle: page.title,
          sectionId: s.id,
          rowId: r.id,
          label: r.label,
          from: r.value,
          to,
        });
        return { ...r, value: to };
      });
      if (changed) {
        ops.push({
          op: 'update_section',
          pageId: page.id,
          sectionId: s.id,
          changes: { props: { rows } },
        });
      }
    }
  }
  return { ops, changes, reviews };
}

const sameChanges = (a: FactSyncChange[], b: FactSyncChange[]) =>
  JSON.stringify(a.map((c) => [c.rowId, c.from, c.to])) ===
  JSON.stringify(b.map((c) => [c.rowId, c.from, c.to]));

export interface FactSyncView {
  id: string;
  status: FactSync['status'];
  auto: boolean;
  factKeys: string[];
  changes: FactSyncChange[];
  reviews: FactSyncReview[];
  appliedRevisionId: string | null;
  publicationId: string | null;
  publicationNumber: number | null;
  error: FactSync['error'];
  createdAt: Date;
  decidedAt: Date | null;
}

function toView(s: FactSync, numbers: Map<string, number> = new Map()): FactSyncView {
  return {
    id: s.id,
    status: s.status,
    auto: s.auto,
    factKeys: s.factKeys,
    changes: s.changes,
    reviews: s.reviews,
    appliedRevisionId: s.appliedRevisionId,
    publicationId: s.publicationId,
    publicationNumber: s.publicationId ? (numbers.get(s.publicationId) ?? null) : null,
    error: s.error ?? null,
    createdAt: s.createdAt,
    decidedAt: s.decidedAt,
  };
}

async function lockSite(tx: Tx, ctx: OrgContext, siteId: string) {
  if (!isUuid(siteId)) throw notFound('サイト');
  const [site] = await tx
    .select()
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)))
    .for('update');
  if (!site) throw notFound('サイト');
  return site;
}

/**
 * 今の下書きと事業情報から変更案を作り直す。承認待ちの案は新しい案に置き換える
 * （置き換えた案が確認対象にしていた事実も引き継ぐ）。差がなければ作らない。
 */
export async function createSyncProposal(
  ctx: OrgContext,
  siteId: string,
  triggerKeys: string[],
): Promise<FactSync | null> {
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    if (!site.draftRevisionId) return null;
    const loaded = await loadDocument(tx, ctx.orgId, siteId, site.draftRevisionId);
    if (!loaded) return null;
    const pending = await tx
      .update(factSyncs)
      .set({ status: 'superseded', updatedAt: new Date() })
      .where(and(eq(factSyncs.siteId, siteId), eq(factSyncs.status, 'pending')))
      .returning({ factKeys: factSyncs.factKeys });
    const keys = [...new Set([...triggerKeys, ...pending.flatMap((p) => p.factKeys)])];
    const facts = await loadCheckFacts(tx, ctx.orgId, siteId);
    const plan = planSync(loaded.document, facts, keys);
    if (plan.changes.length === 0 && plan.reviews.length === 0) return null;
    const allowed = new Set(site.factSyncSettings.autoKeys);
    // 自動で反映するのは、許可された事実の表の値だけが変わる案（文章の確認が要らない）
    const auto =
      plan.changes.length > 0 &&
      plan.reviews.length === 0 &&
      plan.changes.every((c) => allowed.has(c.factKey));
    const [sync] = await tx
      .insert(factSyncs)
      .values({
        orgId: ctx.orgId,
        siteId,
        auto,
        factKeys: [...new Set([...keys, ...plan.changes.map((c) => c.factKey)])],
        baseRevisionId: loaded.rev.id,
        ops: plan.ops,
        changes: plan.changes,
        reviews: plan.reviews,
        createdBy: ctx.userId,
      })
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact_sync.create',
      targetType: 'fact_sync',
      targetId: sync!.id,
      data: { siteId, changes: plan.changes.length, reviews: plan.reviews.length, auto },
    });
    return sync!;
  });
}

async function loadSync(ctx: OrgContext, siteId: string, syncId: string) {
  if (!isUuid(siteId) || !isUuid(syncId)) throw notFound('変更案');
  const [row] = await inOrg(ctx, (tx) =>
    tx
      .select()
      .from(factSyncs)
      .where(
        and(eq(factSyncs.id, syncId), eq(factSyncs.siteId, siteId), eq(factSyncs.orgId, ctx.orgId)),
      ),
  );
  if (!row) throw notFound('変更案');
  return row;
}

async function setSync(ctx: OrgContext, syncId: string, values: Partial<FactSync>) {
  await inOrg(ctx, (tx) =>
    tx
      .update(factSyncs)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(factSyncs.id, syncId)),
  );
}

/** 配信中の公開版の元になった下書きの版（未公開なら null） */
async function liveRevision(ctx: OrgContext, siteId: string) {
  const [row] = await inOrg(ctx, (tx) =>
    tx
      .select({ id: sitePublications.id, revisionId: sitePublications.revisionId })
      .from(sites)
      .innerJoin(sitePublications, eq(sitePublications.id, sites.publishedPublicationId))
      .where(eq(sites.id, siteId)),
  );
  return row ?? null;
}

const ApproveInput = z.object({
  /** 下書きへ反映したあと公開する */
  publish: z.boolean().default(false),
  /** 下書きに他の未公開の変更があっても一緒に公開する */
  includeDraftChanges: z.boolean().default(false),
  requestId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,100}$/)
    .optional(),
});

interface ApplyOptions {
  publish: boolean;
  includeDraftChanges: boolean;
  requestId: string;
  /** 下書きへの反映に必要な権限（承認なら site.approve、自動反映なら site.publish） */
  permission: 'site.approve' | 'site.publish';
  auto: boolean;
}

/**
 * 変更案を下書きに反映し、求められれば公開する。案を作った後に下書きや事実が変わっていて
 * 内容が変わるなら、反映せずに案を作り直す（409 sync_outdated）。
 */
async function applySync(
  ctx: OrgContext,
  sync: FactSync,
  opts: ApplyOptions,
): Promise<FactSyncView> {
  if (sync.status !== 'pending')
    throw conflict('sync_not_pending', 'この変更案はすでに処理されています');
  const draft = await getDraft(ctx, sync.siteId);
  const facts = await inOrg(ctx, (tx) => loadCheckFacts(tx, ctx.orgId, sync.siteId));
  const plan = planSync(draft.document, facts, sync.factKeys);
  if (!sameChanges(plan.changes, sync.changes)) {
    const next = await createSyncProposal(ctx, sync.siteId, sync.factKeys);
    throw conflict(
      'sync_outdated',
      '変更案を作った後に下書きか事業情報が変わったため、変更案を作り直しました。内容を確認してください',
      { syncId: next?.id ?? null },
    );
  }
  const live = await liveRevision(ctx, sync.siteId);
  const draftHasOtherChanges = !live || live.revisionId !== draft.revision.id;
  if (opts.publish && !opts.auto) {
    requirePermission(ctx, 'site.publish');
    if (!live)
      throw conflict(
        'site_not_published',
        'まだ公開していないサイトです。公開画面から公開してください',
      );
    if (draftHasOtherChanges && !opts.includeDraftChanges) {
      throw conflict(
        'draft_has_unpublished_changes',
        '下書きに未公開の変更があります。一緒に公開するか、下書きへの反映だけにしてください',
      );
    }
  }

  const now = new Date();
  const summary = `事業情報の反映：${plan.changes
    .slice(0, 3)
    .map((c) => `${c.label} ${c.from}→${c.to}`)
    .join('、')}`;
  let appliedRevisionId: string | null = null;
  const markApplied = async (tx: Tx, revisionId: string | null) => {
    const rows = await tx
      .update(factSyncs)
      .set({
        status: 'applied',
        appliedRevisionId: revisionId,
        ops: plan.ops,
        decidedBy: ctx.userId,
        decidedAt: now,
        error: null,
        updatedAt: now,
      })
      .where(and(eq(factSyncs.id, sync.id), eq(factSyncs.status, 'pending')))
      .returning({ id: factSyncs.id });
    if (rows.length === 0) throw conflict('sync_not_pending', 'この変更案はすでに処理されています');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: opts.auto ? 'fact_sync.auto_apply' : 'fact_sync.apply',
      targetType: 'fact_sync',
      targetId: sync.id,
      data: { siteId: sync.siteId, revisionId, changes: plan.changes.length },
    });
  };
  if (plan.ops.length > 0) {
    const result = await applyEdit(
      ctx,
      sync.siteId,
      { baseRevisionId: draft.revision.id, ops: plan.ops, summary },
      'fact_sync',
      {
        permission: opts.permission,
        within: (tx, r) => markApplied(tx, r.revision.id),
      },
    );
    appliedRevisionId = result.revision.id;
  } else {
    // 確認だけの案（文章の参照）。確認したことを記録する
    requirePermission(ctx, opts.permission);
    await inOrg(ctx, (tx) => markApplied(tx, null));
  }

  if (opts.publish && appliedRevisionId) {
    if (!live) {
      await setSync(ctx, sync.id, {
        error: {
          code: 'site_not_published',
          message: 'サイトが未公開のため、下書きへの反映だけを行いました',
        },
      });
    } else if (draftHasOtherChanges && !opts.includeDraftChanges) {
      // 自動反映：他の未公開の変更を勝手に公開しない
      await setSync(ctx, sync.id, {
        error: {
          code: 'draft_has_unpublished_changes',
          message:
            '下書きに未公開の変更があるため、自動では公開せず下書きへの反映だけを行いました。公開画面から公開してください',
        },
      });
    } else {
      try {
        const { publication } = await requestPublish(ctx, sync.siteId, {
          requestId: opts.requestId,
          revisionId: appliedRevisionId,
        });
        await setSync(ctx, sync.id, {
          status: 'published',
          publicationId: publication.id,
          previousPublicationId: live.id,
        });
      } catch (err) {
        const e = err instanceof AppError ? err : null;
        log.warn('fact_sync.publish_failed', { syncId: sync.id, error: String(err) });
        await setSync(ctx, sync.id, {
          error: {
            code: e?.code ?? 'publish_failed',
            message: `下書きへの反映はできましたが、公開できませんでした：${e?.message ?? '一時的な問題'}`,
          },
        });
      }
    }
  }
  return getSyncView(ctx, sync.siteId, sync.id);
}

async function getSyncView(ctx: OrgContext, siteId: string, syncId: string) {
  const row = await loadSync(ctx, siteId, syncId);
  const numbers = await publicationNumbers(ctx, [row]);
  return toView(row, numbers);
}

async function publicationNumbers(ctx: OrgContext, rows: FactSync[]) {
  const ids = rows.map((r) => r.publicationId).filter((x): x is string => !!x);
  if (ids.length === 0) return new Map<string, number>();
  const pubs = await inOrg(ctx, (tx) =>
    tx
      .select({ id: sitePublications.id, number: sitePublications.number })
      .from(sitePublications)
      .where(inArray(sitePublications.id, ids)),
  );
  return new Map(pubs.map((p) => [p.id, p.number]));
}

/** 承認して下書きへ反映する（publish=true なら公開も依頼する） */
export async function approveFactSync(
  ctx: OrgContext,
  siteId: string,
  syncId: string,
  raw: unknown,
): Promise<FactSyncView> {
  requirePermission(ctx, 'site.approve');
  const input = ApproveInput.parse(raw ?? {});
  const sync = await loadSync(ctx, siteId, syncId);
  return applySync(ctx, sync, {
    publish: input.publish,
    includeDraftChanges: input.includeDraftChanges,
    requestId: input.requestId ?? `factsync-${sync.id}`,
    permission: 'site.approve',
    auto: false,
  });
}

/** 見送る（本文は変えない。公開前検査の不一致の注意は残る） */
export async function dismissFactSync(ctx: OrgContext, siteId: string, syncId: string) {
  requirePermission(ctx, 'site.approve');
  const sync = await loadSync(ctx, siteId, syncId);
  const updated = await inOrg(ctx, async (tx) => {
    const rows = await tx
      .update(factSyncs)
      .set({
        status: 'dismissed',
        decidedBy: ctx.userId,
        decidedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(factSyncs.id, sync.id), eq(factSyncs.status, 'pending')))
      .returning();
    if (rows.length === 0) throw conflict('sync_not_pending', 'この変更案はすでに処理されています');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact_sync.dismiss',
      targetType: 'fact_sync',
      targetId: sync.id,
      data: { siteId },
    });
    return rows[0]!;
  });
  return toView(updated);
}

/**
 * 反映を取り消す。下書きでは反映した版を取り消し、反映で公開した版が配信中なら、
 * 反映前に配信していた公開版へ戻す（公開の権限がなければ下書きだけ戻す）。
 */
export async function revertFactSync(
  ctx: OrgContext,
  siteId: string,
  syncId: string,
): Promise<FactSyncView & { restoredPublication: boolean }> {
  requirePermission(ctx, 'site.approve');
  const sync = await loadSync(ctx, siteId, syncId);
  if (sync.status !== 'applied' && sync.status !== 'published')
    throw conflict('sync_not_applied', '反映していない変更案は取り消せません');
  if (sync.appliedRevisionId) {
    const draft = await getDraft(ctx, siteId);
    await undoRevision(
      ctx,
      siteId,
      sync.appliedRevisionId,
      { baseRevisionId: draft.revision.id },
      { permission: 'site.approve' },
    );
  }
  let restoredPublication = false;
  let note: FactSync['error'] = null;
  if (sync.status === 'published' && sync.publicationId && sync.previousPublicationId) {
    const live = await liveRevision(ctx, siteId);
    if (live?.id === sync.publicationId) {
      try {
        requirePermission(ctx, 'site.publish');
        await restorePublication(ctx, siteId, {
          requestId: `factsync-revert-${sync.id}`,
          publicationId: sync.previousPublicationId,
        });
        restoredPublication = true;
      } catch (err) {
        note = {
          code: err instanceof AppError ? err.code : 'restore_failed',
          message:
            '下書きは戻しましたが、公開ページは戻せませんでした。公開画面の履歴から反映前の公開版へ戻してください',
        };
      }
    }
  }
  await inOrg(ctx, async (tx) => {
    await tx
      .update(factSyncs)
      .set({ status: 'reverted', error: note, updatedAt: new Date() })
      .where(eq(factSyncs.id, sync.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact_sync.revert',
      targetType: 'fact_sync',
      targetId: sync.id,
      data: { siteId, restoredPublication },
    });
  });
  return { ...(await getSyncView(ctx, siteId, syncId)), restoredPublication };
}

/**
 * 事実が確認済みになった後の処理。変更案を作り、自動反映の対象なら、自動公開を設定した利用者の
 * 権限で下書きへ反映して公開を依頼する。失敗しても確認の操作は取り消さない（案は承認待ちに残す）。
 */
export async function onFactVerified(
  ctx: OrgContext,
  siteId: string,
  factKey: string,
): Promise<FactSyncView | null> {
  let sync: FactSync | null;
  try {
    sync = await createSyncProposal(ctx, siteId, [factKey]);
  } catch (err) {
    log.error('fact_sync.plan_failed', { siteId, error: String(err) });
    return null;
  }
  if (!sync) return null;
  if (!sync.auto) return getSyncView(ctx, siteId, sync.id);

  const [site] = await inOrg(ctx, (tx) =>
    tx.select({ settings: sites.factSyncSettings }).from(sites).where(eq(sites.id, siteId)),
  );
  const actorId = site?.settings.updatedBy;
  let actor: OrgContext | null = null;
  if (actorId) {
    actor = await resolveOrgContext(ctx.db, actorId, ctx.orgId, 'site.publish').catch(() => null);
  }
  if (!actor) {
    await setSync(ctx, sync.id, {
      auto: false,
      error: {
        code: 'auto_forbidden',
        message:
          '自動公開を設定した利用者が公開できなくなったため、自動では反映しませんでした。承認して反映してください',
      },
    });
    return getSyncView(ctx, siteId, sync.id);
  }
  try {
    return await applySync(actor, sync, {
      publish: true,
      includeDraftChanges: false,
      requestId: `factsync-${sync.id}`,
      permission: 'site.publish',
      auto: true,
    });
  } catch (err) {
    log.warn('fact_sync.auto_failed', { syncId: sync.id, error: String(err) });
    const e = err instanceof AppError ? err : null;
    if (e?.code !== 'sync_outdated') {
      await setSync(ctx, sync.id, {
        error: {
          code: e?.code ?? 'auto_failed',
          message: `自動では反映できませんでした：${e?.message ?? '一時的な問題'}。承認して反映してください`,
        },
      });
    }
    return getSyncView(ctx, siteId, sync.id).catch(() => null);
  }
}

const SettingsInput = z.object({
  autoKeys: z.array(FactKey).max(200),
});

/** 自動反映の範囲。既定は差分承認（autoKeys が空） */
export async function updateFactSyncSettings(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
): Promise<FactSyncSettings> {
  requirePermission(ctx, 'site.approve');
  requirePermission(ctx, 'site.publish');
  const input = SettingsInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    const site = await lockSite(tx, ctx, siteId);
    const settings: FactSyncSettings = {
      autoKeys: [...new Set(input.autoKeys)].sort(),
      updatedBy: ctx.userId,
      updatedAt: new Date().toISOString(),
    };
    await tx
      .update(sites)
      .set({ factSyncSettings: settings, updatedAt: new Date() })
      .where(eq(sites.id, site.id));
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact_sync.settings',
      targetType: 'site',
      targetId: siteId,
      data: { before: site.factSyncSettings.autoKeys, after: settings.autoKeys },
    });
    return settings;
  });
}

/** 変更案の一覧（新しい順）と自動反映の設定 */
export async function listFactSyncs(ctx: OrgContext, siteId: string) {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId)) throw notFound('サイト');
  const { site, rows } = await inOrg(ctx, async (tx) => {
    const [site] = await tx
      .select({ settings: sites.factSyncSettings })
      .from(sites)
      .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
    if (!site) throw notFound('サイト');
    const rows = await tx
      .select()
      .from(factSyncs)
      .where(and(eq(factSyncs.siteId, siteId), eq(factSyncs.orgId, ctx.orgId)))
      .orderBy(desc(factSyncs.createdAt))
      .limit(20);
    return { site, rows };
  });
  const numbers = await publicationNumbers(ctx, rows);
  return {
    settings: { autoKeys: site.settings.autoKeys },
    syncs: rows.filter((r) => r.status !== 'superseded').map((r) => toView(r, numbers)),
  };
}

/** 事業情報の確認（承認）と、確認済みになった場合の変更案の作成・自動反映 */
export async function reviewFactAndSync(
  ctx: OrgContext,
  siteId: string,
  factId: string,
  raw: unknown,
) {
  const fact = await reviewFact(ctx, siteId, factId, raw);
  const sync = fact.status === 'verified' ? await onFactVerified(ctx, siteId, fact.key) : null;
  return { fact, sync };
}
