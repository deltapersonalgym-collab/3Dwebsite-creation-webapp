/**
 * Pictures of the 3D scenes of a site (T-115). The browser of a member draws them with the engine of the site, because
 * the server has no graphics chip. They stand in for the 3D on the dashboard, on a published page until the 3D runs, and
 * when a page is shared.
 *
 * - The server says which pictures are missing and accepts only those, so a member cannot fill the storage with others.
 * - A picture belongs to the content of a scene, not to its place in time: undoing a change finds the old one again.
 * - A language can have its own settings for the 3D. Its pages show pictures with these settings, or none.
 * - Visitors see only pictures drawn by someone who may publish. An editor whose work needs an approval could otherwise
 *   show visitors something that nobody has approved.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  defaultLang,
  localizeDocument,
  migrateDocument,
  siteLangs,
  type Scene,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, desc, eq, inArray, lt, notInArray } from 'drizzle-orm';
import sharp from 'sharp';
import { z } from 'zod';
import { assetKey, objectAssets } from '@/site-renderer/scene/assets';
import {
  STILL_KINDS,
  stillFrames,
  stillSource,
  type StillColors,
  type Still,
  type StillFrame,
  type StillKind,
  type Stills,
} from '@/site-renderer/scene/stills';
import { detectMedia } from '@/lib/files/media';
import type { TemplateKey } from '@/templates';
import { TEMPLATE_STILLS, templateStill } from '@/templates/stills';
import { can } from '../authz';
import { sceneStills, siteRevisions, sites, type SceneStill, type Site } from '../db/schema';
import type { Tx } from '../db/tenant';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { log } from '../log';
import { resolveVersion, type AssetLookupEntry } from '../publish/checks';
import { getStorage } from '../storage';
import { storedFile, type StoredFile } from '../stored-file';
import {
  assertActive,
  holdOrg,
  inOrg,
  lockSite,
  requirePermission,
  type OrgContext,
} from './context';
import { assetLookup, isUuid } from './publications';

/** Pictures asked for at a time. The browser asks again until none is missing */
const BATCH = 12;
/** A browser without WebP sends PNG, which is several times as large */
export const STILL_MAX_BYTES = 16 * 1024 * 1024;
const MAX_PIXELS = 6_000_000;
/** Pictures kept per scene, so that going back and forth does not draw them again */
const KEEP = 3;
const TYPE = 'image/webp';

/** A picture to draw, with everything the browser needs for it */
export interface StillOrder {
  /** The scene that shows it. siteStills() adds the language to one that looks different there */
  sceneId: string;
  kind: StillKind;
  hash: string;
  frame: StillFrame;
  scene: Scene;
  colors: StillColors;
}

/** The pictures a document needs as it stands. Pages with a chosen image, or with a file that is gone, need none */
export function stillsOf(
  doc: SiteDocument,
  lookup: ReadonlyMap<string, AssetLookupEntry>,
): StillOrder[] {
  const { primary, surface, text } = doc.theme.colors;
  const colors = { primary, surface, text };
  return doc.pages.flatMap(({ scene, sections }) => {
    if (!scene || scene.fallbackImage) return [];
    const files: Record<string, string> = {};
    for (const ref of [...(scene.model ? [scene.model.asset] : []), ...objectAssets(scene)]) {
      const version = resolveVersion(lookup.get(ref.assetId), ref.version);
      if (!version) return [];
      files[assetKey(ref)] = version.sha256;
    }
    const page = { scene, sections };
    const frames = stillFrames(page);
    return STILL_KINDS.map((kind) => ({
      sceneId: scene.id,
      kind,
      hash: createHash('sha256')
        .update(stillSource(page, colors, files, kind))
        .digest('hex'),
      frame: frames[kind],
      scene,
      colors,
    }));
  });
}

const key = (s: { hash: string; kind: string }) => `${s.hash}.${s.kind}`;

/** The pictures a site needs in all of its languages, each of them once */
function siteStills(
  doc: SiteDocument,
  lookup: ReadonlyMap<string, AssetLookupEntry>,
): StillOrder[] {
  const all = new Map<string, StillOrder>();
  // Visitors see the public languages. The others are read in previews and behind shared links
  for (const lang of new Set([...siteLangs(doc, true), ...siteLangs(doc)]))
    for (const o of stillsOf(localizeDocument(doc, lang), lookup))
      if (!all.has(key(o)))
        all.set(key(o), lang === defaultLang(doc) ? o : { ...o, sceneId: `${o.sceneId}:${lang}` });
  return [...all.values()];
}

export type FoundStills = Map<string, Partial<Record<StillKind, SceneStill>>>;

/** Existing pictures for a document, by scene. With `trusted`, only those that visitors may see */
export async function findStills(
  tx: Tx,
  siteId: string,
  orders: StillOrder[],
  opts: { trusted?: boolean } = {},
): Promise<FoundStills> {
  const out: FoundStills = new Map();
  if (orders.length === 0) return out;
  const rows = await tx
    .select()
    .from(sceneStills)
    .where(
      and(
        eq(sceneStills.siteId, siteId),
        inArray(sceneStills.hash, [...new Set(orders.map((o) => o.hash))]),
        ...(opts.trusted ? [eq(sceneStills.trusted, true)] : []),
      ),
    );
  const byKey = new Map(rows.map((r) => [key(r), r]));
  for (const o of orders) {
    const row = byKey.get(key(o));
    if (row) out.set(o.sceneId, { ...out.get(o.sceneId), [o.kind]: row });
  }
  return out;
}

async function ordersFor(
  tx: Tx,
  ctx: OrgContext,
  siteId: string,
  revisionId: string | undefined,
): Promise<{ site: Pick<Site, 'archivedAt'>; orders: StillOrder[] }> {
  if (!isUuid(siteId) || (revisionId !== undefined && !isUuid(revisionId)))
    throw notFound('サイト');
  const [row] = await tx
    .select({ archivedAt: sites.archivedAt, document: siteRevisions.document })
    .from(sites)
    .innerJoin(
      siteRevisions,
      and(
        eq(siteRevisions.siteId, sites.id),
        eq(siteRevisions.id, revisionId ?? sites.draftRevisionId),
      ),
    )
    .where(and(eq(sites.id, siteId), eq(sites.orgId, ctx.orgId)));
  if (!row) throw notFound('サイト');
  const doc = migrateDocument(row.document).document;
  return { site: row, orders: siteStills(doc, await assetLookup(tx, ctx.orgId, doc)) };
}

/** Editors keep the pictures up to date while they work, publishers complete them before they publish */
const mayDraw = (ctx: OrgContext) =>
  !ctx.readOnly && (can(ctx.role, 'site.edit') || can(ctx.role, 'site.publish'));

/** The pictures that the current draft (or a revision) lacks. Empty where nobody or not this member can add any */
export async function missingStills(
  ctx: OrgContext,
  siteId: string,
  revisionId?: string,
): Promise<StillOrder[]> {
  requirePermission(ctx, 'site.view');
  if (!mayDraw(ctx)) return [];
  const trusted = can(ctx.role, 'site.publish');
  return inOrg(ctx, async (tx) => {
    const { site, orders } = await ordersFor(tx, ctx, siteId, revisionId);
    if (site.archivedAt) return [];
    const have = await findStills(tx, siteId, orders, { trusted });
    return orders.filter((o) => !have.get(o.sceneId)?.[o.kind]).slice(0, BATCH);
  });
}

export const StillInput = z.object({
  revisionId: z.uuid().optional(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  kind: z.enum(STILL_KINDS),
});

const unreadable = () => badRequest('3Dの静止画を読み取れません');

/** Takes the picture apart and writes it anew: only pixels are kept of what the browser sent */
async function redraw(body: Buffer, { frame }: StillOrder): Promise<Buffer> {
  // Not for sharp to find out: an SVG can be made so that only reading its size takes hours
  const format = detectMedia(body)?.contentType;
  if (format !== TYPE && format !== 'image/png') throw unreadable();
  try {
    const image = sharp(body, { limitInputPixels: MAX_PIXELS });
    const { width, height } = await image.metadata();
    if (width === frame.width && height === frame.height) {
      const { channels, isOpaque } = await image.stats();
      // A graphics driver that gives up leaves an empty picture behind
      if ((isOpaque ? channels.slice(0, 3) : channels).some((c) => c.stdev >= 0.5))
        return await image
          .webp({ quality: 92, alphaQuality: 90, smartSubsample: true, effort: 5 })
          .toBuffer();
    }
  } catch (err) {
    log.info('still not readable', { error: String(err) });
  }
  throw unreadable();
}

/** What a shared link shows: the middle of the wide picture, where the subject is */
export const sceneCard = (body: Buffer, background: string): Promise<Buffer> =>
  sharp(body, { limitInputPixels: MAX_PIXELS })
    .flatten({ background })
    .resize({ width: 1200, height: 630, fit: 'cover' })
    .jpeg({ quality: 86, mozjpeg: true, progressive: true })
    .toBuffer();

/** Keeps a file. The row for it goes into the transaction that decides whether it is needed */
async function store(
  ctx: OrgContext,
  siteId: string,
  order: StillOrder,
  file: Buffer,
  trusted: boolean,
) {
  const sha256 = createHash('sha256').update(file).digest('hex');
  const storageKey = `org/${ctx.orgId}/stills/${siteId}/${sha256}.webp`;
  await getStorage().put(storageKey, file, TYPE);
  return {
    orgId: ctx.orgId,
    siteId,
    sceneId: order.sceneId,
    kind: order.kind,
    hash: order.hash,
    storageKey,
    sha256,
    size: file.length,
    width: order.frame.width,
    height: order.frame.height,
    trusted,
    createdBy: ctx.userId,
  };
}

/**
 * A new site shows the 3D of its template, so the pictures of the template fit. With them it looks right on the
 * dashboard and to its first visitors, even if no browser of a member can draw. A failure costs only that.
 */
export async function takeTemplateStills(
  ctx: OrgContext,
  siteId: string,
  template: TemplateKey,
  document: SiteDocument,
): Promise<void> {
  try {
    const rows = await Promise.all(
      stillsOf(document, new Map())
        .filter((o) => o.hash.startsWith(TEMPLATE_STILLS[template][o.kind][0]))
        .map(async (o) => {
          const { url } = templateStill(template, o.kind);
          const file = path.join(/*turbopackIgnore: true*/ process.cwd(), 'public', url);
          return store(ctx, siteId, o, await readFile(file), true);
        }),
    );
    if (rows.length > 0)
      await inOrg(ctx, (tx) => tx.insert(sceneStills).values(rows).onConflictDoNothing());
  } catch (err) {
    log.warn('template pictures left out', { siteId, template, error: String(err) });
  }
}

/**
 * Stores a picture that missingStills() asked for. A scene that has changed meanwhile answers with a conflict; the
 * browser then asks again.
 */
export async function saveStill(
  ctx: OrgContext,
  siteId: string,
  raw: unknown,
  body: Buffer,
): Promise<{ saved: boolean }> {
  requirePermission(ctx, 'site.view');
  if (!mayDraw(ctx)) throw forbidden();
  const input = StillInput.parse(raw);
  const trusted = can(ctx.role, 'site.publish');
  const { site, orders } = await inOrg(ctx, (tx) => ordersFor(tx, ctx, siteId, input.revisionId));
  assertActive(site);
  const order = orders.find((o) => key(o) === key(input));
  if (!order) throw conflict('still_outdated', 'この3Dは変更されています');
  const row = await store(ctx, siteId, order, await redraw(body, order), trusted);
  const { saved, gone } = await inOrg(ctx, async (tx) => {
    await holdOrg(tx, ctx.orgId);
    const same = and(
      eq(sceneStills.siteId, siteId),
      eq(sceneStills.hash, order.hash),
      eq(sceneStills.kind, order.kind),
    );
    // One at a time per site, or two members with the same picture would run into each other
    await lockSite(tx, ctx, siteId);
    const [before] = await tx.select().from(sceneStills).where(same);
    if (before && (before.trusted || !trusted)) return { saved: false, gone: [row.storageKey] };
    if (before) await tx.delete(sceneStills).where(same);
    await tx.insert(sceneStills).values(row);
    return { saved: true, gone: [before?.storageKey, ...(await prune(tx, siteId, order, orders))] };
  }).catch(async (err: unknown) => {
    // Without a row nobody would find the file again
    await discard(ctx, siteId, [row.storageKey]).catch(() => undefined);
    throw err;
  });
  await discard(ctx, siteId, gone);
  return { saved };
}

/**
 * Rows of a scene beyond the newest few, and old ones of scenes that are gone from the document. A picture that was
 * drawn for one scene or language can be the one that another needs now
 */
async function prune(tx: Tx, siteId: string, order: StillOrder, orders: StillOrder[]) {
  const unused = notInArray(sceneStills.hash, [...new Set(orders.map((o) => o.hash))]);
  const scene = and(
    eq(sceneStills.siteId, siteId),
    eq(sceneStills.sceneId, order.sceneId),
    eq(sceneStills.kind, order.kind),
  );
  const newest = await tx
    .select({ id: sceneStills.id })
    .from(sceneStills)
    .where(scene)
    .orderBy(desc(sceneStills.createdAt))
    .limit(KEEP);
  const old = await tx
    .delete(sceneStills)
    .where(
      and(
        scene,
        unused,
        notInArray(
          sceneStills.id,
          newest.map((r) => r.id),
        ),
      ),
    )
    .returning({ storageKey: sceneStills.storageKey });
  const left = await tx
    .delete(sceneStills)
    .where(
      and(
        eq(sceneStills.siteId, siteId),
        unused,
        notInArray(sceneStills.sceneId, [...new Set(orders.map((o) => o.sceneId))]),
        lt(sceneStills.createdAt, new Date(Date.now() - 7 * 86_400_000)),
      ),
    )
    .returning({ storageKey: sceneStills.storageKey });
  return [...old, ...left].map((r) => r.storageKey);
}

/** Deletes files that no row names any more. Two scenes that look the same share their file */
async function discard(ctx: OrgContext, siteId: string, keys: (string | undefined)[]) {
  const unique = [...new Set(keys.filter((k): k is string => !!k))];
  if (unique.length === 0) return;
  const used = await inOrg(ctx, (tx) =>
    tx
      .select({ storageKey: sceneStills.storageKey })
      .from(sceneStills)
      .where(and(eq(sceneStills.siteId, siteId), inArray(sceneStills.storageKey, unique))),
  );
  const kept = new Set(used.map((r) => r.storageKey));
  for (const file of unique.filter((k) => !kept.has(k)))
    await getStorage()
      .delete(file)
      .catch((err: unknown) => log.warn('still file left behind', { file, error: String(err) }));
}

/**
 * Pictures for the cards of the dashboard, one document per site. A picture of an earlier state stands in until the
 * current one is drawn: `current` says whether that is still to be done.
 */
export async function cardStills(
  tx: Tx,
  orgId: string,
  cards: { siteId: string; document: SiteDocument }[],
): Promise<Map<string, { stills: Map<string, Stills>; current: boolean }>> {
  const out = new Map<string, { stills: Map<string, Stills>; current: boolean }>();
  if (cards.length === 0) return out;
  const lookup = await assetLookup(
    tx,
    orgId,
    cards.map((c) => c.document),
  );
  const siteIds = cards.map((c) => c.siteId);
  const wide = and(inArray(sceneStills.siteId, siteIds), eq(sceneStills.kind, 'wide'));
  const orders = new Map(
    cards.map((c) => [c.siteId, stillsOf(c.document, lookup).filter((o) => o.kind === 'wide')]),
  );
  const hashes = [...new Set([...orders.values()].flat().map((o) => o.hash))];
  const exact = hashes.length
    ? await tx
        .select()
        .from(sceneStills)
        .where(and(wide, inArray(sceneStills.hash, hashes)))
    : [];
  const newest = await tx
    .selectDistinctOn([sceneStills.siteId, sceneStills.sceneId])
    .from(sceneStills)
    .where(wide)
    .orderBy(sceneStills.siteId, sceneStills.sceneId, desc(sceneStills.createdAt));
  for (const { siteId } of cards) {
    const found: FoundStills = new Map();
    let current = true;
    for (const o of orders.get(siteId)!) {
      const row = exact.find((r) => r.siteId === siteId && r.hash === o.hash);
      if (!row) current = false;
      const wide = row ?? newest.find((r) => r.siteId === siteId && r.sceneId === o.sceneId);
      if (wide) found.set(o.sceneId, { wide });
    }
    out.set(siteId, { stills: shownStills(found, memberBase(orgId, siteId)), current });
  }
  return out;
}

/** Pictures as a page shows them. `base` is the address under which the reader may load them */
export const shownStills = (found: FoundStills, base: string): Map<string, Stills> =>
  new Map(
    [...found].map(([sceneId, { wide, phone }]) => {
      const still = (s: SceneStill): Still => ({
        url: `${base}/stills/${s.id}`,
        width: s.width,
        height: s.height,
      });
      return [
        sceneId,
        { ...(wide && { wide: still(wide) }), ...(phone && { phone: still(phone) }) },
      ];
    }),
  );
const memberBase = (orgId: string, siteId: string) => `/api/v1/orgs/${orgId}/sites/${siteId}`;

/** Pictures for the preview of a draft. The document is the one that is shown, in its language */
export async function draftStills(
  ctx: OrgContext,
  siteId: string,
  document: SiteDocument,
): Promise<Map<string, Stills>> {
  requirePermission(ctx, 'site.view');
  return inOrg(ctx, async (tx) => {
    const lookup = await assetLookup(tx, ctx.orgId, document);
    const found = await findStills(tx, siteId, stillsOf(document, lookup));
    return shownStills(found, memberBase(ctx.orgId, siteId));
  });
}

export async function readStill(ctx: OrgContext, siteId: string, id: string): Promise<StoredFile> {
  requirePermission(ctx, 'site.view');
  if (!isUuid(siteId) || !isUuid(id)) throw notFound('画像');
  const [row] = await inOrg(ctx, (tx) =>
    tx
      .select()
      .from(sceneStills)
      .where(and(eq(sceneStills.id, id), eq(sceneStills.siteId, siteId))),
  );
  if (!row) throw notFound('画像');
  return storedFile(row, TYPE, '画像');
}
