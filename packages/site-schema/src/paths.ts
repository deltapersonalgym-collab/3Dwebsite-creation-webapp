/** ドット区切りのパスで入れ子のオブジェクトを読み書きする小道具。配列は葉（値）として扱う。 */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

/** 部分オブジェクトを葉のパス一覧に展開する（配列・プリミティブ・空オブジェクトが葉）。 */
export function leafPaths(
  partial: Record<string, unknown>,
  prefix = '',
): { path: string; value: unknown }[] {
  const out: { path: string; value: unknown }[] = [];
  for (const [k, v] of Object.entries(partial)) {
    if (v === undefined) continue;
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v) && Object.keys(v).length > 0) out.push(...leafPaths(v, path));
    else out.push({ path, value: v });
  }
  return out;
}

export function getAt(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split('.')) {
    if (!isPlainObject(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

export function setAt(obj: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  if (keys.some((k) => FORBIDDEN.has(k) || k === '')) throw new Error(`不正なパスです: ${path}`);
  let cur: Record<string, unknown> = obj;
  for (const key of keys.slice(0, -1)) {
    if (!isPlainObject(cur[key])) cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]!] = clone(value);
}

export function unsetAt(obj: Record<string, unknown>, path: string): void {
  const keys = path.split('.');
  let cur: unknown = obj;
  for (const key of keys.slice(0, -1)) {
    if (!isPlainObject(cur)) return;
    cur = cur[key];
  }
  if (isPlainObject(cur)) delete cur[keys[keys.length - 1]!];
}

/** path のうち、target に存在しない最上位の接頭辞を返す。 */
export function firstMissingPrefix(target: unknown, path: string): string {
  const keys = path.split('.');
  for (let i = 1; i <= keys.length; i++) {
    const prefix = keys.slice(0, i).join('.');
    if (getAt(target, prefix) === undefined) return prefix;
  }
  return path;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined);
    const kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return ka.length === kb.length && ka.every((k) => deepEqual(a[k], b[k]));
  }
  return false;
}

/**
 * What an object loses when a change turns it into another `type`: a link to a section that becomes
 * a link to a page has no section any more. The schema drops these keys when it reads the document,
 * so they have to go into the inverse here, or the old link could never come back.
 */
function staleLeaves(target: Record<string, unknown>, changes: Record<string, unknown>): string[] {
  return leafPaths(changes).flatMap(({ path, value }) => {
    if (!path.endsWith('.type')) return [];
    const at = path.slice(0, -'.type'.length);
    const old = getAt(target, at);
    if (!isPlainObject(old) || typeof old.type !== 'string' || old.type === value) return [];
    const next = getAt(changes, at) as Record<string, unknown>;
    return Object.keys(old)
      .filter((key) => next[key] === undefined && old[key] !== undefined)
      .map((key) => `${at}.${key}`);
  });
}

/**
 * 部分変更を適用し、元に戻すための変更（changes/unset）を返す。
 * unset は削除するパスの一覧。
 */
export function applyPartial(
  target: Record<string, unknown>,
  changes: Record<string, unknown>,
  unset: string[] = [],
): { inverseChanges: Record<string, unknown>; inverseUnset: string[]; paths: string[] } {
  const inverseChanges: Record<string, unknown> = {};
  const inverseUnset: string[] = [];
  const paths: string[] = [];
  for (const path of staleLeaves(target, changes)) {
    setAt(inverseChanges, path, getAt(target, path));
    unsetAt(target, path);
    paths.push(path);
  }
  for (const { path, value } of leafPaths(changes)) {
    const old = getAt(target, path);
    if (old === undefined) {
      // 親から存在しなかった場合は、存在しなかった最上位のパスごと削除して戻す
      const missing = firstMissingPrefix(target, path);
      if (!inverseUnset.includes(missing)) inverseUnset.push(missing);
    } else if (!inverseUnset.some((u) => path.startsWith(`${u}.`))) {
      setAt(inverseChanges, path, old);
    }
    setAt(target, path, value);
    paths.push(path);
  }
  for (const path of unset) {
    const old = getAt(target, path);
    if (old === undefined) continue;
    setAt(inverseChanges, path, old);
    unsetAt(target, path);
    paths.push(path);
  }
  return { inverseChanges, inverseUnset, paths };
}
