/**
 * Value stored under a key that comes from a request. A plain `record[key]` also finds what every object inherits
 * ("constructor", "toString", "__proto__"), which is neither missing nor a stored value.
 */
export function own<T>(
  record: Readonly<Record<string, T>> | undefined,
  key: string,
): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}
