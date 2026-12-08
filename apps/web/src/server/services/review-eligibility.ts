/**
 * D-14（製品責任者の承認済みの方針）：承認者の資格（自分の変更を承認しない）。
 *
 * 公開の候補（承認を依頼した版）と基準（配信中の公開版の中身の版。未公開ならサイトの作成の版）の
 * 実際の差分を求め、その差分に関わった人を「変更の担当者」として承認できない人にする。
 *
 * - 差分の項目を変えた版（基準の後〜候補）の作成者（authorUserId。手の編集・提案の適用・取り消し・版の復元など）
 * - その版を作った AI の依頼者と、提案を適用した人（ai_runs.created_by・decided_by）
 * - 候補で使う素材を基準の後に差し替えた・追加した人（asset_versions.created_by）
 *
 * 差分の外の過去の編集（基準より前の編集・後で元に戻した編集）をした人は担当者にしない。
 * 記録者が分からない変更（作成者の記録のない版・素材の版。退会した利用者の変更など）は unknown に数える。
 * unknown があるとき、承認者に明示の確認を求め、確認したことを監査履歴に残す（黙って承認させない。reviews.ts）。
 */
import {
  changedLeafPaths,
  collectAssetRefs,
  migrateDocument,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, asc, eq, gt, gte, inArray, lte } from 'drizzle-orm';
import { aiRuns, assetVersions, sitePublications, siteRevisions, sites, users } from '../db/schema';
import type { Tx } from '../db/tenant';

export interface CandidateContributors {
  /** 差分に関わった利用者（承認できない） */
  userIds: Set<string>;
  /** 記録者が分からない、差分に関わる変更 */
  unknown: { kind: 'revision' | 'asset'; ref: string }[];
  /** 比べた基準 */
  baseline: {
    publicationId: string | null;
    publicationNumber: number | null;
    revisionNumber: number;
  };
  /** 差分の項目の数（0 なら基準と同じ中身） */
  diffPaths: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const doc = (d: unknown): SiteDocument => migrateDocument(d).document;

/** 文書の中の id を持つ要素（ページ・セクション・項目など）の id */
function elementIds(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) {
    for (const x of v) {
      if (x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')
        out.add((x as { id: string }).id);
      elementIds(x, out);
    }
  } else if (v && typeof v === 'object') {
    for (const x of Object.values(v)) elementIds(x, out);
  }
  return out;
}

/** 版の変更（c）が候補の差分（diff）に関わるか。追加された要素の中の変更も含める */
function touchesDiff(c: string, diff: string[], added: Set<string>): boolean {
  const related = (a: string, b: string) =>
    a === b ||
    a === '(root)' ||
    b === '(root)' ||
    a.startsWith(`${b}.`) ||
    a.startsWith(`${b}[`) ||
    b.startsWith(`${a}.`) ||
    b.startsWith(`${a}[`);
  if (diff.some((d) => related(c, d))) return true;
  for (const m of c.matchAll(/\[([A-Za-z0-9_-]{1,64})\]/g)) if (added.has(m[1]!)) return true;
  return false;
}

/** 配信中の公開版（基準）の中身の版と、中身を作った時刻（素材の差し替えの比べ先） */
async function baselineOf(tx: Tx, siteId: string) {
  const [site] = await tx
    .select({ live: sites.publishedPublicationId })
    .from(sites)
    .where(eq(sites.id, siteId));
  if (site?.live) {
    const [pub] = await tx
      .select()
      .from(sitePublications)
      .where(eq(sitePublications.id, site.live));
    if (pub) {
      // 復元の公開版は、元の公開版のビルドの中身をそのまま使う
      let builtAt = pub.startedAt ?? pub.createdAt;
      if (pub.kind === 'restore' && pub.sourcePublicationId) {
        const [src] = await tx
          .select({ startedAt: sitePublications.startedAt, createdAt: sitePublications.createdAt })
          .from(sitePublications)
          .where(eq(sitePublications.id, pub.sourcePublicationId));
        if (src) builtAt = src.startedAt ?? src.createdAt;
      }
      const [rev] = await tx
        .select()
        .from(siteRevisions)
        .where(and(eq(siteRevisions.id, pub.revisionId), eq(siteRevisions.siteId, siteId)));
      if (rev) return { rev, at: builtAt, publicationId: pub.id, publicationNumber: pub.number };
    }
  }
  const [first] = await tx
    .select()
    .from(siteRevisions)
    .where(eq(siteRevisions.siteId, siteId))
    .orderBy(asc(siteRevisions.number))
    .limit(1);
  return first
    ? { rev: first, at: first.createdAt, publicationId: null, publicationNumber: null }
    : null;
}

/** 候補の版の差分に関わった人 */
export async function candidateContributors(
  tx: Tx,
  siteId: string,
  candidateRevisionId: string,
): Promise<CandidateContributors> {
  const [cand] = await tx
    .select()
    .from(siteRevisions)
    .where(and(eq(siteRevisions.id, candidateRevisionId), eq(siteRevisions.siteId, siteId)));
  const base = await baselineOf(tx, siteId);
  const userIds = new Set<string>();
  const unknown: CandidateContributors['unknown'] = [];
  if (!cand || !base) {
    // 比べられない（記録の欠け）：記録者が分からない変更として扱う
    unknown.push({ kind: 'revision', ref: candidateRevisionId });
    return {
      userIds,
      unknown,
      baseline: { publicationId: null, publicationNumber: null, revisionNumber: 0 },
      diffPaths: 0,
    };
  }
  const baseDoc = doc(base.rev.document);
  const candDoc = doc(cand.document);
  const diff = changedLeafPaths(baseDoc, candDoc);
  const baseIds = elementIds(baseDoc);
  const added = new Set([...elementIds(candDoc)].filter((id) => !baseIds.has(id)));

  // 基準の後〜候補の版のうち、差分の項目を変えた版（50件ずつ読む）
  if (diff.length > 0 && cand.number > base.rev.number) {
    const touching: { id: string; number: number; author: string | null }[] = [];
    let prev: SiteDocument = baseDoc;
    for (let from = base.rev.number + 1; from <= cand.number; from += 50) {
      const rows = await tx
        .select({
          id: siteRevisions.id,
          number: siteRevisions.number,
          author: siteRevisions.authorUserId,
          document: siteRevisions.document,
        })
        .from(siteRevisions)
        .where(
          and(
            eq(siteRevisions.siteId, siteId),
            gte(siteRevisions.number, from),
            lte(siteRevisions.number, Math.min(from + 49, cand.number)),
          ),
        )
        .orderBy(asc(siteRevisions.number));
      for (const r of rows) {
        const cur = doc(r.document);
        if (changedLeafPaths(prev, cur).some((c) => touchesDiff(c, diff, added)))
          touching.push({ id: r.id, number: r.number, author: r.author });
        prev = cur;
      }
    }
    for (const t of touching) {
      if (t.author) userIds.add(t.author);
      else unknown.push({ kind: 'revision', ref: `版 ${t.number}` });
    }
    // AI が作った版：依頼した人と、提案を適用した人
    if (touching.length > 0) {
      const runs = await tx
        .select({ createdBy: aiRuns.createdBy, decidedBy: aiRuns.decidedBy })
        .from(aiRuns)
        .where(
          and(
            eq(aiRuns.siteId, siteId),
            inArray(
              aiRuns.resultRevisionId,
              touching.map((t) => t.id),
            ),
          ),
        );
      for (const r of runs) {
        if (r.createdBy) userIds.add(r.createdBy);
        if (r.decidedBy) userIds.add(r.decidedBy);
      }
    }
  }

  // 候補で使う素材のうち、基準の中身を作った後に差し替え・追加された版
  const refs = collectAssetRefs(candDoc).filter((u) => UUID.test(u.assetId));
  const ids = [...new Set(refs.map((u) => u.assetId))];
  if (ids.length > 0) {
    const versions = await tx
      .select({
        assetId: assetVersions.assetId,
        version: assetVersions.version,
        createdBy: assetVersions.createdBy,
      })
      .from(assetVersions)
      .where(and(inArray(assetVersions.assetId, ids), gt(assetVersions.createdAt, base.at)));
    for (const v of versions) {
      const used = refs.some(
        (u) => u.assetId === v.assetId && (u.version === undefined || u.version === v.version),
      );
      if (!used) continue;
      if (v.createdBy) userIds.add(v.createdBy);
      else unknown.push({ kind: 'asset', ref: v.assetId });
    }
  }
  return {
    userIds,
    unknown,
    baseline: {
      publicationId: base.publicationId,
      publicationNumber: base.publicationNumber,
      revisionNumber: base.rev.number,
    },
    diffPaths: diff.length,
  };
}

/** 担当者の表示名（承認の画面で、承認できない人を示す） */
export async function contributorNames(tx: Tx, ids: Set<string>): Promise<string[]> {
  if (ids.size === 0) return [];
  const rows = await tx
    .select({ name: users.displayName })
    .from(users)
    .where(inArray(users.id, [...ids]));
  return rows.map((r) => r.name).sort();
}
