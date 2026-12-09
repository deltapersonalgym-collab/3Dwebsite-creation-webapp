import { sql } from 'drizzle-orm';
import type { PublicationManifest } from '../db/schema';
import type { Tx } from '../db/tenant';
import { langKeyOf, needsRedirectEvidence, type RedirectEvidence } from './seo';

/** 1回の公開・復元で調べる以前の書き手の値の上限（転送表の上限と同じ） */
const MAX_LOOKUPS = 500;

type Manifest = Pick<PublicationManifest, 'pages' | 'redirects' | 'redirectsVersion'>;

/**
 * 以前の書き手の値（言語なしで、旧URLの先頭が言語のコード）の、その旧URLが「転送先と同じページ」の、どの言語のページだったか。
 * このサイトの成功した公開版のうち、その旧URLがそのページだった最も新しい版の記録を使う（転送と転送先に固有の証拠）。
 * 記録がなければ undefined（呼び出し側は言語を確かめられないとして転送しない）。
 */
export async function lookupRedirectEvidence(
  tx: Tx,
  siteId: string,
  path: string,
  pageId: string,
): Promise<string | undefined> {
  const r = await tx.execute<{
    entry: Pick<PublicationManifest['pages'][string], 'lang' | 'baseSlug'> | null;
  }>(sql`
    select manifest->'pages'->${path} as entry
      from site_publications
     where site_id = ${siteId}::uuid
       and status = 'succeeded'
       and manifest->'pages'->${path}->>'pageId' = ${pageId}
     order by number desc
     limit 1
  `);
  const entry = r.rows[0]?.entry;
  return entry ? langKeyOf(path, entry) : undefined;
}

/** 公開・復元の作り直しで使う証拠（引き継ぐ公開版の、証拠が要る値だけを先に調べる） */
export async function loadRedirectEvidence(
  tx: Tx,
  siteId: string,
  manifests: (Manifest | null | undefined)[],
): Promise<RedirectEvidence> {
  const found = new Map<string, string | undefined>();
  for (const m of manifests) {
    if (!m) continue;
    for (const [path, value] of Object.entries(m.redirects ?? {})) {
      const key = `${path}\u0000${value}`;
      if (found.has(key) || found.size >= MAX_LOOKUPS || !needsRedirectEvidence(m, path, value))
        continue;
      found.set(key, await lookupRedirectEvidence(tx, siteId, path, value));
    }
  }
  return (path, pageId) => found.get(`${path}\u0000${pageId}`);
}
