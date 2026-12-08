/**
 * 拡張 API の版と、manifest の engine（互換範囲）の判定。
 * 範囲の書き方は npm と同じ一部（^1.2.0・~1.2.0・>=1.0.0 <2.0.0・1.x・* ・|| で区切った複数）。
 */

/** このプラットフォームが提供する拡張 API の版。manifest の engine がこの版を含まなければ非互換 */
export const EXTENSION_API_VERSION = '1.0.0';

export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const VERSION_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** 版を読む（1.2.3、1.2.3-beta.1）。読めなければ null */
export function parseVersion(v: string): SemVer | null {
  const m = VERSION_RE.exec(v.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split('.') : [],
  };
}

export const isValidVersion = (v: string) => parseVersion(v) !== null;

function comparePre(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const d = Number(x) - Number(y);
      if (d !== 0) return Math.sign(d);
    } else if (nx !== ny) {
      return nx ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** a と b を比べる（a が新しければ 1、同じなら 0、古ければ -1） */
export function compareVersions(a: string | SemVer, b: string | SemVer): number {
  const x = typeof a === 'string' ? parseVersion(a) : a;
  const y = typeof b === 'string' ? parseVersion(b) : b;
  if (!x || !y) throw new Error(`版の形式が正しくありません: ${String(x ? b : a)}`);
  return (
    Math.sign(x.major - y.major) ||
    Math.sign(x.minor - y.minor) ||
    Math.sign(x.patch - y.patch) ||
    comparePre(x.prerelease, y.prerelease)
  );
}

type Op = '>=' | '>' | '<=' | '<' | '=';
interface Comparator {
  op: Op;
  v: SemVer;
}

const PARTIAL_RE =
  /^v?(\*|x|X|0|[1-9]\d*)(?:\.(\*|x|X|0|[1-9]\d*))?(?:\.(\*|x|X|0|[1-9]\d*))?(?:-([0-9A-Za-z.-]+))?$/;

interface Partial {
  major: number | null;
  minor: number | null;
  patch: number | null;
  prerelease: string[];
}

function parsePartial(s: string): Partial | null {
  const m = PARTIAL_RE.exec(s);
  if (!m) return null;
  const n = (x: string | undefined) => (x === undefined || /^[*xX]$/.test(x) ? null : Number(x));
  const major = n(m[1]);
  const minor = major === null ? null : n(m[2]);
  const patch = minor === null ? null : n(m[3]);
  return { major, minor, patch, prerelease: m[4] && patch !== null ? m[4].split('.') : [] };
}

const sv = (major: number, minor: number, patch: number, prerelease: string[] = []): SemVer => ({
  major,
  minor,
  patch,
  prerelease,
});

/** 1つの比較（^1.2・~1.2.3・>=1.0.0・1.x など）を比較の組に直す。読めなければ null */
function comparators(token: string): Comparator[] | null {
  const m = /^(\^|~|>=|<=|>|<|=)?(.*)$/.exec(token)!;
  const prefix = m[1] ?? '';
  const p = parsePartial(m[2]!);
  if (!p) return null;
  if (p.major === null) return prefix === '' || prefix === '>=' ? [] : null;
  const lo = sv(p.major, p.minor ?? 0, p.patch ?? 0, p.prerelease);
  switch (prefix) {
    case '^': {
      let hi: SemVer;
      if (p.major > 0 || p.minor === null) hi = sv(p.major + 1, 0, 0);
      else if (p.minor > 0 || p.patch === null) hi = sv(0, p.minor + 1, 0);
      else hi = sv(0, 0, p.patch + 1);
      return [
        { op: '>=', v: lo },
        { op: '<', v: hi },
      ];
    }
    case '~': {
      const hi = p.minor === null ? sv(p.major + 1, 0, 0) : sv(p.major, p.minor + 1, 0);
      return [
        { op: '>=', v: lo },
        { op: '<', v: hi },
      ];
    }
    case '':
    case '=': {
      if (p.minor === null)
        return [
          { op: '>=', v: lo },
          { op: '<', v: sv(p.major + 1, 0, 0) },
        ];
      if (p.patch === null)
        return [
          { op: '>=', v: lo },
          { op: '<', v: sv(p.major, p.minor + 1, 0) },
        ];
      return [{ op: '=', v: lo }];
    }
    case '>':
      if (p.minor === null) return [{ op: '>=', v: sv(p.major + 1, 0, 0) }];
      if (p.patch === null) return [{ op: '>=', v: sv(p.major, p.minor + 1, 0) }];
      return [{ op: '>', v: lo }];
    case '<=':
      if (p.minor === null) return [{ op: '<', v: sv(p.major + 1, 0, 0) }];
      if (p.patch === null) return [{ op: '<', v: sv(p.major, p.minor + 1, 0) }];
      return [{ op: '<=', v: lo }];
    default:
      return [{ op: prefix as Op, v: lo }];
  }
}

function parseRange(range: string): Comparator[][] | null {
  const sets = range.trim().split('||');
  const out: Comparator[][] = [];
  for (const set of sets) {
    const tokens = set
      .trim()
      .replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1')
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) {
      if (sets.length > 1) return null;
      out.push([]);
      continue;
    }
    const cs: Comparator[] = [];
    for (const t of tokens) {
      const c = comparators(t);
      if (!c) return null;
      cs.push(...c);
    }
    out.push(cs);
  }
  return out;
}

export const isValidRange = (range: string) =>
  range.trim().length > 0 && parseRange(range) !== null;

function test(c: Comparator, v: SemVer): boolean {
  const d = compareVersions(v, c.v);
  switch (c.op) {
    case '>=':
      return d >= 0;
    case '>':
      return d > 0;
    case '<=':
      return d <= 0;
    case '<':
      return d < 0;
    default:
      return d === 0;
  }
}

/**
 * 版が範囲に含まれるか。試験版（1.0.0-beta）は、範囲が同じ 1.0.0 の試験版を明示したときだけ含む（npm と同じ）。
 */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  const sets = parseRange(range);
  if (!v || !sets) return false;
  return sets.some((set) => {
    if (!set.every((c) => test(c, v))) return false;
    if (v.prerelease.length === 0) return true;
    return set.some(
      (c) =>
        c.v.prerelease.length > 0 &&
        c.v.major === v.major &&
        c.v.minor === v.minor &&
        c.v.patch === v.patch,
    );
  });
}

/** manifest の engine がこのプラットフォームの拡張 API の版と互換か */
export const isCompatibleEngine = (engine: string, apiVersion: string = EXTENSION_API_VERSION) =>
  satisfies(apiVersion, engine);
