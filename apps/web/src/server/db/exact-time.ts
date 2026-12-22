/**
 * Positions in lists that are ordered by time. The database keeps microseconds and a Date only
 * milliseconds: with a Date as the position, the next page would leave out the rows of the same
 * millisecond (events that one transaction records even share the exact time).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

export const exactTime = (column: AnyPgColumn): SQL<string> =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Reads a position (or any other ISO time) back. Null when it is not a time */
export function readExactTime(text: string): string | null {
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return null;
  const micros = /\.\d{3}(\d{1,3})Z$/.exec(text)?.[1] ?? '';
  return date.toISOString().replace('Z', `${micros}Z`);
}
