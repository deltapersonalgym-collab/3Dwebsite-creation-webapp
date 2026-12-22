/**
 * Puts every string of a value through a function. What stays the same stays the same object, so that
 * a page drawn from it changes only where it has to.
 */
export function mapStrings<T>(value: T, change: (text: string) => string): T {
  if (typeof value === 'string') return change(value) as T;
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  const inner = (v: unknown) => {
    const next = mapStrings(v, change);
    if (next !== v) changed = true;
    return next;
  };
  const copy = Array.isArray(value)
    ? value.map(inner)
    : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, inner(v)]));
  return changed ? (copy as T) : value;
}
