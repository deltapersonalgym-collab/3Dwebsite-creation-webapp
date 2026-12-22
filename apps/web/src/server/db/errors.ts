/**
 * Which database errors mean "the connection failed" rather than "the statement failed".
 * Only the former may be retried, and only while no statement of the caller has been sent.
 */

/** SQLSTATEs that end the session or refuse a new one, and that go away on their own */
const CONNECTION_STATES = new Set([
  '57P01', // admin_shutdown: the compute was suspended, restarted or resized
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now: starting up or recovering
  '57P05', // idle_session_timeout
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '08P01', // PgBouncer uses protocol_violation for nearly all of its own errors
  '53300', // too_many_connections
]);

const SOCKET_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTCONN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EAI_AGAIN',
]);

/** Errors raised by node-postgres itself have no code */
const DRIVER_MESSAGES =
  /^(?:Connection terminated|Client has encountered a connection error|Client was closed|timeout expired)/;

/** Neon's proxy reports its own temporary failures as internal_error (XX000) */
const NEON_TEMPORARY =
  /couldn't connect to compute node|control plane request failed|failed to acquire permit|too many connections? attempts/i;

/** Pooler errors that a retry cannot fix, although they carry a connection SQLSTATE */
const PERMANENT =
  /unsupported startup parameter|no such (?:database|user)|not allowed|does not exist|authentication failed/i;

interface ErrorLike {
  code?: unknown;
  message?: unknown;
  cause?: unknown;
}

/** The error and its causes, outermost first (drizzle wraps driver errors) */
function* chain(err: unknown): Generator<ErrorLike> {
  let current = err;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth++) {
    yield current as ErrorLike;
    current = (current as ErrorLike).cause;
  }
}

function connectionFailure(e: ErrorLike): boolean {
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message : '';
  if (PERMANENT.test(message)) return false;
  if (SOCKET_CODES.has(code) || CONNECTION_STATES.has(code)) return true;
  if (code === 'XX000') return NEON_TEMPORARY.test(message);
  return code === '' && DRIVER_MESSAGES.test(message);
}

/** The connection could not be made or was lost. False for errors about the statement itself. */
export function isConnectionFailure(err: unknown): boolean {
  if (isDatabaseUnavailable(err)) return true;
  for (const e of chain(err)) if (connectionFailure(e)) return true;
  return false;
}

/** pg's client-side `query_timeout`. The server may still be working on the statement. */
export function isReadTimeout(err: unknown): boolean {
  for (const e of chain(err)) if (e.message === 'Query read timeout') return true;
  return false;
}

/** SQLSTATE or system error code, for logs */
export function databaseErrorCode(err: unknown): string | undefined {
  for (const e of chain(err)) if (typeof e.code === 'string') return e.code;
  return undefined;
}

/** Every connection of the pool stayed busy for the whole connection timeout */
export function isPoolExhausted(err: unknown): boolean {
  return err instanceof Error && err.message === 'timeout exceeded when trying to connect';
}

/**
 * No connection could be obtained: the server cannot be reached, or the pool stayed full. No
 * statement of the caller was sent, so the whole operation can be tried again later.
 */
export class DatabaseUnavailableError extends Error {
  readonly code = 'database_unavailable';
  constructor(
    cause: unknown,
    readonly attempts: number,
  ) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`database unavailable after ${attempts} attempt(s): ${reason}`, { cause });
    this.name = 'DatabaseUnavailableError';
  }
}

/** By code, not instanceof: Next.js can load this module more than once in the same process */
export function isDatabaseUnavailable(err: unknown): boolean {
  for (const e of chain(err)) if (e.code === 'database_unavailable') return true;
  return false;
}
