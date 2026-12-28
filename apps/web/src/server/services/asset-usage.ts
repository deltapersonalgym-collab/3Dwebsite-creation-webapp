/** Where the sites of an organization use an asset. Whoever takes files away from an asset asks here first. */
import {
  collectAssetRefs,
  migrateDocument,
  oneLine,
  type AssetUse,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, asc, eq, or, sql, type SQLWrapper } from 'drizzle-orm';
import {
  siteFormSettings,
  sitePublications,
  siteRevisions,
  sites,
  type PublishedForm,
} from '../db/schema';
import type { Tx } from '../db/tenant';
import { own } from '../own';
import { formsOf } from './forms';

export interface AssetUsage extends AssetUse {
  siteId: string;
  siteName: string;
  /** The site is archived: nobody can take the asset out of it before it is restored */
  archived: boolean;
  /** Heading of the form that sends the asset to people who ask for it */
  form?: string;
  /** 次の差し替えで表示が変わるか（版を固定していない参照） */
  followsLatest: boolean;
}

/** Null for a document that this version of the product cannot read, for example after going back to an earlier one */
function readable(raw: unknown): SiteDocument | null {
  try {
    return migrateDocument(raw).document;
  } catch {
    return null;
  }
}

/**
 * The drafts of all sites, archived ones too, and the documents that their forms send. Published pages have copies of
 * their own, so they do not count.
 */
export async function usageOf(tx: Tx, orgId: string, assetId: string): Promise<AssetUsage[]> {
  const mentions = (column: SQLWrapper) => sql`strpos(${column}::text, ${assetId}) > 0`;
  const rows = await tx
    .select({
      siteId: sites.id,
      siteName: sites.name,
      archivedAt: sites.archivedAt,
      draft: siteRevisions.document,
      documents: siteFormSettings.documents,
      online: sql<Record<string, PublishedForm> | null>`${sitePublications.manifest} -> 'forms'`,
    })
    .from(sites)
    .innerJoin(siteRevisions, eq(siteRevisions.id, sites.draftRevisionId))
    .leftJoin(siteFormSettings, eq(siteFormSettings.siteId, sites.id))
    .leftJoin(sitePublications, eq(sitePublications.id, sites.publishedPublicationId))
    // Archived sites have no limit, and drafts are large: only those that matter are read
    .where(
      and(
        eq(sites.orgId, orgId),
        or(mentions(siteRevisions.document), mentions(siteFormSettings.documents)),
      ),
    )
    .orderBy(sql`${sites.archivedAt} nulls first`, asc(sites.createdAt));

  return rows.flatMap(({ siteId, siteName, archivedAt, draft, documents, online }) => {
    const site = { assetId, siteId, siteName, archived: archivedAt !== null };
    const doc = readable(draft);
    // It names the asset, and nobody can say where
    if (!doc) return [{ ...site, location: '下書き', followsLatest: false }];
    const shown = collectAssetRefs(doc)
      .filter((use) => use.assetId === assetId)
      .map((use) => ({ ...use, ...site, followsLatest: use.version === undefined }));

    const requests = formsOf(doc).filter((f) => f.purpose === 'document_request');
    const sent = Object.entries(documents ?? {}).flatMap(([sectionId, pinned]): AssetUsage[] => {
      if (pinned.assetId !== assetId) return [];
      const use = { ...site, sectionId, version: pinned.version, followsLatest: false };
      const form = requests.find((f) => f.sectionId === sectionId);
      if (form) {
        const { pageId, pageTitle, heading } = form;
        return [{ ...use, location: 'フォームで送る資料', pageId, pageTitle, form: heading }];
      }
      // Gone from the draft, but visitors can fill it in until the site is published again
      const live = own(online ?? undefined, sectionId);
      if (live?.purpose === 'document_request')
        return [{ ...use, location: '公開中のフォームで送る資料', form: oneLine(live.heading) }];
      // The setting outlives its form, in case that comes back. By itself it sends nothing
      return [];
    });
    return [...shown, ...sent];
  });
}
