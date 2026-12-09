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
 * 人の特定には、記録にある信頼できる来歴を使う：版・AI の実行・素材の版の利用者 ID と、追記だけの監査履歴
 * （ai.run.requested・ai.proposal.applied・asset.upload・asset.replace の操作者の ID とメールアドレス）。
 * 利用者が退会して ID が消えても、監査履歴のメールアドレスで照合する（同じメールアドレスで登録し直した人も担当者）。
 *
 * 差分の外の過去の編集（基準より前の編集・後で元に戻した編集）をした人は担当者にしない。
 * どの記録からも人を特定できない変更（記録者が分からない変更）のうち、候補の中身として今も残るもの
 * （その項目を最後に変えた版・使う素材の版）は unknown に数える。unknown があるとき、承認者の確認では承認を
 * 認めない（独立した承認を確かめられないため。再監査の指摘 2）。特定できる人が該当の項目を編集し直す・公開中の
 * 内容に戻す・素材を差し替え直すと、その中身の最後の書き手が特定でき、承認を依頼し直せる。
 */
import {
  changedLeafPaths,
  collectAssetRefs,
  migrateDocument,
  type SiteDocument,
} from '@mirai/site-schema';
import { and, asc, eq, gte, inArray, lte, max, or } from 'drizzle-orm';
import {
  aiRuns,
  assets,
  assetVersions,
  auditEvents,
  sitePublications,
  siteRevisions,
  sites,
  users,
} from '../db/schema';
import { asSystemWithin, type Tx } from '../db/tenant';

/** 記録者が分からない、候補に残る変更 */
export interface UnknownChange {
  kind: 'revision' | 'asset';
  /** 版の番号・素材の ID */
  ref: string;
  /** 日本語の文言の名前（例：版 7「見出しを変更」・素材「logo.png」の版 2） */
  label: string;
  /** 版の要約・素材の名前（画面で利用者の言語の文言に入れる） */
  name: string;
  /** 素材の版の番号 */
  version?: number;
}

export interface CandidateContributors {
  /** 差分に関わった利用者（承認できない） */
  userIds: Set<string>;
  /** 差分に関わった人のメールアドレス（小文字。退会で ID が消えた人も監査履歴から照合する） */
  emails: Set<string>;
  /** 記録者が分からない、候補に残る変更 */
  unknown: UnknownChange[];
  /** 比べた基準 */
  baseline: {
    publicationId: string | null;
    publicationNumber: number | null;
    revisionNumber: number;
  };
  /** 差分の項目の数（0 なら基準と同じ中身） */
  diffPaths: number;
}

/** 利用者が差分の担当者か（ID かメールアドレスで照合） */
export function isContributor(
  c: CandidateContributors,
  user: { id: string; email: string | null },
): boolean {
  return c.userIds.has(user.id) || (!!user.email && c.emails.has(user.email.toLowerCase()));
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

const related = (a: string, b: string) =>
  a === b ||
  a === '(root)' ||
  b === '(root)' ||
  a.startsWith(`${b}.`) ||
  a.startsWith(`${b}[`) ||
  b.startsWith(`${a}.`) ||
  b.startsWith(`${a}[`);

/** p が q と同じか、q の中（q を接頭辞に持つ） */
const within = (q: string, p: string) => q === p || q.startsWith(`${p}.`) || q.startsWith(`${p}[`);

/** 版の変更（c）が候補の差分（diff）に関わるか。追加された要素の中の変更も含める */
function touchesDiff(c: string, diff: string[], added: Set<string>): boolean {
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

/** 人の手がかり（利用者 ID・メールアドレス）。どちらもなければ記録者が分からない */
interface Who {
  ids: Set<string>;
  emails: Set<string>;
}
const emptyWho = (): Who => ({ ids: new Set(), emails: new Set() });
const known = (w: Who) => w.ids.size > 0 || w.emails.size > 0;

/** 監査履歴の操作者（追記だけの記録。退会で ID が消えてもメールアドレスが残る） */
async function auditActors(
  tx: Tx,
  actions: string[],
  targetIds: string[],
): Promise<
  { targetId: string | null; userId: string | null; email: string | null; data: unknown }[]
> {
  if (targetIds.length === 0) return [];
  return asSystemWithin(tx, () =>
    tx
      .select({
        targetId: auditEvents.targetId,
        userId: auditEvents.actorUserId,
        email: auditEvents.actorEmail,
        data: auditEvents.data,
      })
      .from(auditEvents)
      .where(and(inArray(auditEvents.action, actions), inArray(auditEvents.targetId, targetIds))),
  );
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
  const emails = new Set<string>();
  const unknown: UnknownChange[] = [];
  if (!cand || !base) {
    // 比べられない（記録の欠け）：記録者が分からない変更として扱う
    unknown.push({
      kind: 'revision',
      ref: candidateRevisionId,
      label: '比べる版が見つかりません',
      name: '',
    });
    return {
      userIds,
      emails,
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

  // 基準の後〜候補の版：差分の項目を変えた版（担当者：控えめに、関わった版すべて）と、
  // 項目ごとの最後の書き手（記録者が分からない変更が候補に残るかの判定）。50件ずつ読む
  const touching = new Map<string, { number: number; summary: string; author: string | null }>();
  const lastWriter = new Map<string, string>();
  if (diff.length > 0 && cand.number > base.rev.number) {
    let prev: SiteDocument = baseDoc;
    for (let from = base.rev.number + 1; from <= cand.number; from += 50) {
      const rows = await tx
        .select({
          id: siteRevisions.id,
          number: siteRevisions.number,
          summary: siteRevisions.summary,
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
        const changes = changedLeafPaths(prev, cur);
        if (changes.some((c) => touchesDiff(c, diff, added)))
          touching.set(r.id, { number: r.number, summary: r.summary, author: r.author });
        for (const c of changes) {
          // この版が丸ごと書き直した項目（同じ項目・その中）の前の書き手は、候補に残らない
          for (const k of [...lastWriter.keys()]) if (within(k, c)) lastWriter.delete(k);
          lastWriter.set(c, r.id);
        }
        prev = cur;
      }
    }
  }

  // 版ごとの人：作成者、AI の依頼者・提案を適用した人、その監査履歴
  const who = new Map<string, Who>();
  for (const [id, t] of touching) {
    const w = emptyWho();
    if (t.author) w.ids.add(t.author);
    who.set(id, w);
  }
  if (touching.size > 0) {
    const runs = await tx
      .select({
        id: aiRuns.id,
        revisionId: aiRuns.resultRevisionId,
        createdBy: aiRuns.createdBy,
        decidedBy: aiRuns.decidedBy,
      })
      .from(aiRuns)
      .where(
        and(eq(aiRuns.siteId, siteId), inArray(aiRuns.resultRevisionId, [...touching.keys()])),
      );
    const runRevision = new Map(runs.map((r) => [r.id, r.revisionId!]));
    for (const r of runs) {
      const w = who.get(r.revisionId!)!;
      if (r.createdBy) w.ids.add(r.createdBy);
      if (r.decidedBy) w.ids.add(r.decidedBy);
    }
    for (const a of await auditActors(
      tx,
      ['ai.run.requested', 'ai.proposal.applied'],
      runs.map((r) => r.id),
    )) {
      const w = who.get(runRevision.get(a.targetId ?? '') ?? '');
      if (!w) continue;
      if (a.userId) w.ids.add(a.userId);
      if (a.email) w.emails.add(a.email.toLowerCase());
    }
  }
  for (const w of who.values()) {
    for (const id of w.ids) userIds.add(id);
    for (const e of w.emails) emails.add(e);
  }
  // 記録者が分からない版のうち、差分の項目の最後の書き手として候補に残るもの
  const surviving = new Set(
    [...lastWriter.entries()].filter(([c]) => touchesDiff(c, diff, added)).map(([, id]) => id),
  );
  for (const [id, t] of touching) {
    if (known(who.get(id)!) || !surviving.has(id)) continue;
    unknown.push({
      kind: 'revision',
      ref: String(t.number),
      label: t.summary ? `版 ${t.number}「${t.summary}」` : `版 ${t.number}`,
      name: t.summary,
    });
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
        createdAt: assetVersions.createdAt,
        filename: assetVersions.originalFilename,
      })
      .from(assetVersions)
      .where(inArray(assetVersions.assetId, ids));
    const latest = new Map(
      (
        await tx
          .select({ id: assetVersions.assetId, v: max(assetVersions.version) })
          .from(assetVersions)
          .where(inArray(assetVersions.assetId, ids))
          .groupBy(assetVersions.assetId)
      ).map((r) => [r.id, r.v ?? 0]),
    );
    const after = versions.filter(
      (v) =>
        v.createdAt > base.at &&
        refs.some(
          (u) => u.assetId === v.assetId && (u.version === undefined || u.version === v.version),
        ),
    );
    const audit = await auditActors(
      tx,
      ['asset.upload', 'asset.replace'],
      [...new Set(after.map((v) => v.assetId))],
    );
    const names = new Map(
      (
        await tx
          .select({ id: assets.id, name: assets.name })
          .from(assets)
          .where(inArray(assets.id, ids))
      ).map((a) => [a.id, a.name]),
    );
    for (const v of after) {
      const w = emptyWho();
      if (v.createdBy) w.ids.add(v.createdBy);
      for (const a of audit) {
        const ver = (a.data as { version?: number } | null)?.version ?? 1;
        if (a.targetId !== v.assetId || ver !== v.version) continue;
        if (a.userId) w.ids.add(a.userId);
        if (a.email) w.emails.add(a.email.toLowerCase());
      }
      for (const id of w.ids) userIds.add(id);
      for (const e of w.emails) emails.add(e);
      // 候補で実際に使う版（版を固定しない参照は最新の版）の記録者が分からなければ unknown
      const used = refs.some(
        (u) =>
          u.assetId === v.assetId &&
          (u.version === undefined ? latest.get(v.assetId) === v.version : u.version === v.version),
      );
      if (used && !known(w))
        unknown.push({
          kind: 'asset',
          ref: v.assetId,
          label: `素材「${names.get(v.assetId) ?? v.filename}」の版 ${v.version}`,
          name: names.get(v.assetId) ?? v.filename,
          version: v.version,
        });
    }
  }

  // 監査履歴のメールアドレスでしか分からない人も、ID で照合できるようにする
  if (userIds.size > 0) {
    const rows = await asSystemWithin(tx, () =>
      tx
        .select({ email: users.email })
        .from(users)
        .where(inArray(users.id, [...userIds])),
    );
    for (const r of rows) emails.add(r.email.toLowerCase());
  }
  return {
    userIds,
    emails,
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
export async function contributorNames(tx: Tx, c: CandidateContributors): Promise<string[]> {
  if (c.userIds.size === 0 && c.emails.size === 0) return [];
  const rows = await asSystemWithin(tx, () =>
    tx
      .select({ id: users.id, name: users.displayName, email: users.email })
      .from(users)
      .where(
        or(
          c.userIds.size > 0 ? inArray(users.id, [...c.userIds]) : undefined,
          c.emails.size > 0 ? inArray(users.email, [...c.emails]) : undefined,
        ),
      ),
  );
  const names = new Set(rows.map((r) => r.name));
  // ID が消えた（退会した）人は、監査履歴のメールアドレスで示す
  const seen = new Set(rows.map((r) => r.email.toLowerCase()));
  for (const e of c.emails) if (!seen.has(e)) names.add(e);
  return [...names].sort();
}
