import type { SiteDocument } from '@mirai/site-schema';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { businessFacts, factCategory, factSource, sites } from '../db/schema';
import type { Tx } from '../db/tenant';
import { notFound } from '../errors';
import { refusal, rule } from '../i18n-errors';
import { recordAudit } from './audit';
import { inOrg, lockSite, requirePermission, type OrgContext } from './context';

export const FACT_CATEGORY_LABELS: Record<(typeof factCategory.enumValues)[number], string> = {
  company: '会社情報',
  contact: '連絡先',
  location: '所在地',
  audience: '訪問者像',
  offering: '製品・サービス',
  goal: '目標',
  proof: '実績・事例',
  pricing: '価格',
  other: 'その他',
};

export const FactKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,5}$/, rule('fact_key_format'))
  .max(120);

const CreateFactInput = z.object({
  key: FactKey.optional(),
  category: z.enum(factCategory.enumValues),
  label: z.string().trim().min(1).max(100),
  value: z.string().trim().max(5000),
  source: z.enum(factSource.enumValues).default('user'),
  sourceDetail: z.string().trim().max(500).optional(),
});

const UpdateFactInput = z.object({
  label: z.string().trim().min(1).max(100).optional(),
  value: z.string().trim().max(5000).optional(),
  category: z.enum(factCategory.enumValues).optional(),
  source: z.enum(factSource.enumValues).optional(),
  sourceDetail: z.string().trim().max(500).nullable().optional(),
});

async function assertSite(tx: Tx, ctx: OrgContext, siteId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) throw notFound('サイト');
  const [site] = await tx
    .select({ id: sites.id })
    .from(sites)
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
  if (!site) throw notFound('サイト');
}

export async function listFacts(ctx: OrgContext, siteId: string) {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    await assertSite(tx, ctx, siteId);
    return tx
      .select()
      .from(businessFacts)
      .where(and(eq(businessFacts.siteId, siteId), eq(businessFacts.orgId, ctx.orgId)))
      .orderBy(asc(businessFacts.category), asc(businessFacts.createdAt));
  });
}

export async function createFact(ctx: OrgContext, siteId: string, raw: unknown) {
  requirePermission(ctx, 'site.edit');
  const input = CreateFactInput.parse(raw);
  const key =
    input.key ??
    `${input.category}.f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [fact] = await tx
      .insert(businessFacts)
      .values({
        ...input,
        key,
        orgId: ctx.orgId,
        siteId,
        createdBy: ctx.userId,
        status: 'unverified',
      })
      .onConflictDoNothing({ target: [businessFacts.siteId, businessFacts.key] })
      .returning();
    if (!fact) throw refusal(409, 'fact_key_taken', { key });
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact.create',
      targetType: 'business_fact',
      targetId: fact.id,
      data: { key },
    });
    return fact;
  });
}

/** 値が変わると確認状態を「未確認」に戻し、版を上げる。 */
export async function updateFact(ctx: OrgContext, siteId: string, factId: string, raw: unknown) {
  requirePermission(ctx, 'site.edit');
  const input = UpdateFactInput.parse(raw);
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [current] = await tx
      .select()
      .from(businessFacts)
      .where(
        and(
          eq(businessFacts.id, factId),
          eq(businessFacts.siteId, siteId),
          eq(businessFacts.orgId, ctx.orgId),
        ),
      );
    if (!current) throw notFound('事業情報');
    const valueChanged = input.value !== undefined && input.value !== current.value;
    const [fact] = await tx
      .update(businessFacts)
      .set({
        ...input,
        ...(valueChanged
          ? {
              version: current.version + 1,
              status: 'unverified' as const,
              verifiedBy: null,
              verifiedAt: null,
            }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(businessFacts.id, factId))
      .returning();
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact.update',
      targetType: 'business_fact',
      targetId: factId,
      data: { key: current.key, valueChanged, fromVersion: current.version },
    });
    return fact!;
  });
}

/** 確認（verified）または却下（rejected）。承認者・管理者が行う。 */
export async function reviewFact(ctx: OrgContext, siteId: string, factId: string, raw: unknown) {
  requirePermission(ctx, 'facts.verify');
  const { status } = z
    .object({ status: z.enum(['verified', 'rejected', 'unverified']) })
    .parse(raw);
  return inOrg(ctx, async (tx) => {
    await lockSite(tx, ctx, siteId);
    const [fact] = await tx
      .update(businessFacts)
      .set({
        status,
        verifiedBy: status === 'unverified' ? null : ctx.userId,
        verifiedAt: status === 'unverified' ? null : new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(businessFacts.id, factId),
          eq(businessFacts.siteId, siteId),
          eq(businessFacts.orgId, ctx.orgId),
        ),
      )
      .returning();
    if (!fact) throw notFound('事業情報');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: `fact.${status}`,
      targetType: 'business_fact',
      targetId: factId,
      data: { key: fact.key, version: fact.version },
    });
    return fact;
  });
}

export async function deleteFact(ctx: OrgContext, siteId: string, factId: string) {
  requirePermission(ctx, 'site.edit');
  return inOrg(ctx, async (tx) => {
    const [fact] = await tx
      .delete(businessFacts)
      .where(
        and(
          eq(businessFacts.id, factId),
          eq(businessFacts.siteId, siteId),
          eq(businessFacts.orgId, ctx.orgId),
        ),
      )
      .returning();
    if (!fact) throw notFound('事業情報');
    await recordAudit(tx, {
      orgId: ctx.orgId,
      actorUserId: ctx.userId,
      action: 'fact.delete',
      targetType: 'business_fact',
      targetId: factId,
      data: { key: fact.key },
    });
  });
}

export interface FactUsage {
  pageId: string;
  pageTitle: string;
  sectionId: string;
}

/** 設計データの中で事業情報キーを参照している箇所（参照ページ）を求める。 */
export function factUsage(doc: SiteDocument): Map<string, FactUsage[]> {
  const map = new Map<string, FactUsage[]>();
  const add = (key: string, u: FactUsage) => {
    const list = map.get(key) ?? [];
    if (!list.some((x) => x.sectionId === u.sectionId)) list.push(u);
    map.set(key, list);
  };
  for (const page of doc.pages) {
    for (const section of page.sections) {
      const u = { pageId: page.id, pageTitle: page.title, sectionId: section.id };
      section.factKeys?.forEach((k) => add(k, u));
      if (section.type === 'specs')
        section.props.rows.forEach((r) => r.factKey && add(r.factKey, u));
    }
  }
  return map;
}
