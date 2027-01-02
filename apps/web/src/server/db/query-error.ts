import { DrizzleQueryError } from 'drizzle-orm';

interface DatabaseCause {
  /** SQLSTATE, or a system code such as ECONNREFUSED */
  code?: string;
  constraint?: string;
  message?: string;
  /** e.g. "Key (email)=(a@example.com) already exists." */
  detail?: string;
  where?: string;
}

const causeOf = (err: DrizzleQueryError) => (err.cause ?? {}) as DatabaseCause;

/** Classes 22 (wrong data) and 23 (constraints): the message of the database may quote the value */
const QUOTES_THE_VALUE = /^2[23]/;

/**
 * drizzle puts the query with all its values into the message of an error: addresses, password hashes, what visitors
 * typed into a form. Messages end up in logs, in `jobs.last_error`, on screens and in mails to operators. The values
 * are therefore taken out as soon as an error leaves the database layer; what stays says which rule was broken.
 *
 * The error is changed in place, so `instanceof` and `cause` keep working for whoever catches it.
 */
export function hideQueryValues(err: unknown): void {
  if (!(err instanceof DrizzleQueryError) || !err.message.startsWith('Failed query:')) return;
  const cause = causeOf(err);
  const { code = '', constraint, message } = cause;
  const reason = constraint ?? (QUOTES_THE_VALUE.test(code) ? undefined : message);
  const safe = `データベースの処理に失敗しました（${[code, reason].filter(Boolean).join('：') || '原因は不明'}）`;
  const at = err.stack?.indexOf(err.message) ?? -1;
  const frames = at < 0 ? '' : err.stack!.slice(at + err.message.length);
  err.message = safe;
  err.stack = `${err.name}: ${safe}${frames}`;
  err.params = [];
  if (cause.detail) cause.detail = undefined;
  if (cause.where) cause.where = undefined;
}

/**
 * The request holds something the database cannot store or compare: a NUL character, an ID that is none, a number or
 * a date out of range. The request is wrong then, not the server.
 */
const WRONG_VALUE = new Set(['22P02', '22P05', '22021', '22003', '22007', '22008']);
export const isWrongValue = (err: unknown): boolean =>
  err instanceof DrizzleQueryError && WRONG_VALUE.has(causeOf(err).code ?? '');

/** The organization was deleted while a request was adding something to it */
export const isOrgGone = (err: unknown): boolean =>
  err instanceof DrizzleQueryError &&
  causeOf(err).code === '23503' &&
  !!causeOf(err).constraint?.endsWith('_org_id_organizations_id_fk');
