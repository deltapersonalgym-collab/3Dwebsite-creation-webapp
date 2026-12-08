/**
 * 編集前後のオブジェクトから、変わった葉だけを持つ部分更新（changes）と削除パス（unset）を作る。
 * 配列は値として比較する。対象を最小にし、同時編集の競合判定と差分表示を正確にする。
 */
export function partialDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  prefix = '',
): { changes: Record<string, unknown>; unset: string[] } {
  const changes: Record<string, unknown> = {};
  const unset: string[] = [];
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[key];
    const b = after[key];
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (b === undefined) unset.push(path);
    else if (isObj(a) && isObj(b)) {
      const inner = partialDiff(a, b, path);
      if (Object.keys(inner.changes).length) changes[key] = inner.changes;
      unset.push(...inner.unset);
    } else changes[key] = b;
  }
  return { changes, unset };
}
