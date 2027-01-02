/**
 * Returns `next`, but with every part that equals its counterpart in `prev` replaced by that
 * counterpart. Applying an edit copies the whole document; with this, React and the 3D engine still
 * see that only one section changed. List entries are matched by their ID, so that moving a section
 * does not make the others look new.
 */
export function share<T>(prev: T, next: T): T {
  if (Object.is(prev, next)) return prev;
  if (Array.isArray(prev) && Array.isArray(next)) {
    const byId = new Map<unknown, unknown>();
    for (const v of prev as unknown[]) {
      const id = idOf(v);
      if (id !== undefined) byId.set(id, v);
    }
    let same = prev.length === next.length;
    const out = next.map((v: unknown, i) => {
      const id = idOf(v);
      const old = id !== undefined ? byId.get(id) : prev[i];
      const kept = old === undefined ? v : share(old, v);
      if (kept !== prev[i]) same = false;
      return kept;
    });
    return same ? prev : (out as T);
  }
  if (isRecord(prev) && isRecord(next)) {
    const keys = Object.keys(next);
    let same = keys.length === Object.keys(prev).length;
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      out[k] = k in prev ? share(prev[k], next[k]) : next[k];
      if (out[k] !== prev[k] || !(k in prev)) same = false;
    }
    return same ? prev : (out as T);
  }
  return next;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function idOf(v: unknown): unknown {
  return isRecord(v) ? v.id : undefined;
}
