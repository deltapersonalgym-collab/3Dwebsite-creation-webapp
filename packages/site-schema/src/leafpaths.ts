import { isPlainObject } from './paths';

/**
 * 2つの値の違う葉のパスを列挙する。ID を持つオブジェクトの配列は位置ではなく ID で対応づけ、
 * `items[it_xxx].title` の形で表す（並べ替えは `items` の順序の変更として表す）。
 * 部品単位の AI 編集で「許可した項目だけが変わったか」を検証するのに使う。
 */
export function changedLeafPaths(before: unknown, after: unknown, prefix = ''): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  if (isPlainObject(before) && isPlainObject(after)) {
    const out: string[] = [];
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      out.push(...changedLeafPaths(before[k], after[k], prefix ? `${prefix}.${k}` : k));
    }
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after) && hasIds(before) && hasIds(after)) {
    const out: string[] = [];
    const a = new Map(before.map((x) => [x.id, x]));
    const b = new Map(after.map((x) => [x.id, x]));
    const orderA = before.map((x) => x.id).filter((id) => b.has(id));
    const orderB = after.map((x) => x.id).filter((id) => a.has(id));
    if (
      orderA.join('\n') !== orderB.join('\n') ||
      a.size !== b.size ||
      [...a.keys()].some((k) => !b.has(k))
    )
      out.push(`${prefix}[]`);
    for (const [id, x] of b) {
      const old = a.get(id);
      if (old !== undefined) out.push(...changedLeafPaths(old, x, `${prefix}[${id}]`));
    }
    return out;
  }
  return [prefix || '(root)'];
}

function hasIds(arr: unknown[]): arr is { id: string }[] {
  return arr.length > 0 && arr.every((x) => isPlainObject(x) && typeof x.id === 'string');
}

/**
 * パスが許可された項目の中か。許可は接頭辞で書く（`props.heading`、`props.items`、`motion`）。
 * 配列の要素の変更 `props.items[it_1].title` は `props.items` の許可に含まれる。
 * `props.items[it_1]` を許可すると、その要素の中だけを許す（追加・削除・並べ替え `props.items[]` は含まない）。
 */
export function pathAllowed(path: string, allowed: readonly string[]): boolean {
  return allowed.some((a) => {
    if (path === a) return true;
    if (path.startsWith(`${a}.`) || path.startsWith(`${a}[`)) return true;
    return false;
  });
}

/** 許可の書き方（`props.heading`、`props.items[it_1].title`、`motion.rotateSpeed`） */
export const ALLOWED_PATH =
  /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*|\[[A-Za-z0-9_-]{1,64}\])*$/;

interface DocLike {
  pages: { id: string; sections: { id: string }[] }[];
}

/**
 * 部品単位の編集で、許可した部品・項目の外が変わっていないかを文書全体で調べる。
 * scope：`section:<id>` / `scene:<pageId>` / `page:<id>`。allowed：部品の中の項目の接頭辞（null は部品の中すべて）。
 * 返り値：許可の外で変わったパス（文書全体の表記 `pages[pg].sections[sec].props.x`）。
 */
export function partEditViolations(
  before: DocLike,
  after: DocLike,
  scope: readonly string[],
  allowed: readonly string[] | null,
): string[] {
  const prefixes: string[] = [];
  const pageOfSection = new Map<string, string>();
  for (const d of [before, after])
    for (const p of d.pages) for (const s of p.sections) pageOfSection.set(s.id, p.id);
  for (const ref of scope) {
    const [kind, id] = ref.split(':') as [string, string | undefined];
    if (!id) continue;
    let base: string | null = null;
    if (kind === 'section') {
      const pageId = pageOfSection.get(id);
      if (pageId) base = `pages[${pageId}].sections[${id}]`;
    } else if (kind === 'scene') base = `pages[${id}].scene`;
    else if (kind === 'page') base = `pages[${id}]`;
    if (!base) continue;
    if (allowed && allowed.length) for (const a of allowed) prefixes.push(`${base}.${a}`);
    else prefixes.push(base);
  }
  return changedLeafPaths(before, after).filter((p) => !pathAllowed(p, prefixes));
}
