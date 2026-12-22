import { DrizzleQueryError } from 'drizzle-orm';
import { getConfig } from './config';
import { hideQueryValues } from './db/query-error';

type Level = 'debug' | 'info' | 'warn' | 'error';
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function threshold(): number {
  try {
    return ORDER[getConfig().LOG_LEVEL];
  } catch {
    return ORDER.info;
  }
}

/**
 * drizzle repeats the bound values of a failed query in the error message ("params: ..."). They include names,
 * addresses and form answers, which must not get into the logs. Errors lose them in hideQueryValues; this covers an
 * error that was turned into a text before that.
 */
function withoutQueryValues(text: string): string {
  return text.replace(/\nparams: [\s\S]*?(?=\n {4}at |$)/, '\nparams: (omitted)');
}

function serializeField(key: string, value: unknown): unknown {
  if (typeof value === 'string') return withoutQueryValues(value);
  return key === 'err' ? serializeError(value) : value;
}

function serializeError(err: unknown): unknown {
  if (err instanceof Error) {
    hideQueryValues(err);
    const query = err instanceof DrizzleQueryError ? err.query : undefined;
    const cause = err.cause as { name?: string; message?: string; code?: string } | undefined;
    return {
      name: err.name,
      message: withoutQueryValues(err.message),
      stack: err.stack && withoutQueryValues(err.stack),
      query,
      // What the database says can quote a value ("invalid input syntax for type uuid: …"). hideQueryValues has
      // already put the harmless part of it into the message
      cause: cause && {
        name: cause.name,
        code: cause.code,
        message: query ? undefined : cause.message && withoutQueryValues(cause.message),
      },
    };
  }
  return err;
}

let muted = false;

/** For a command that says everything in a report of its own */
export function muteLog(): void {
  muted = true;
}

function write(level: Level, msg: string, fields?: Record<string, unknown>): void {
  if (muted || ORDER[level] < threshold()) return;
  const entry: Record<string, unknown> = { time: new Date().toISOString(), level, msg };
  if (fields) {
    for (const [k, v] of Object.entries(fields)) entry[k] = serializeField(k, v);
  }
  const line = JSON.stringify(entry);
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
}

/** 構造化ログ（1行1JSON）。機密値・顧客データをフィールドに入れないこと。 */
export const log = {
  debug: (msg: string, fields?: Record<string, unknown>) => write('debug', msg, fields),
  info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
  warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
  error: (msg: string, fields?: Record<string, unknown>) => write('error', msg, fields),
};
