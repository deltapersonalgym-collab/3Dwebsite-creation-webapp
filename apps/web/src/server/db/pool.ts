import pg from 'pg';
import { log } from '../log';
import {
  databaseErrorCode,
  DatabaseUnavailableError,
  isConnectionFailure,
  isPoolExhausted,
  isReadTimeout,
} from './errors';

/**
 * A connection pool for a server that can go away for a moment: Neon suspends idle computes,
 * restarts them for maintenance and drops the connections when it does.
 *
 * The rule for retries: a failure is retried only while no statement of the caller has been sent.
 * That covers connecting, checking a connection that was idle, and (in tenant.ts) BEGIN plus the
 * tenant context. Anything later may have been committed and is reported to the caller instead.
 */

/** Settings applied to every transaction through set_config(..., true). See tenant.ts */
export type TransactionSettings = Readonly<Record<string, string>>;

export interface ResilientPoolConfig extends pg.PoolConfig {
  /** How long connecting is retried after the first failure. 0 turns retries off */
  retryWindowMs?: number;
  /** Connections idle for longer than this are checked before use */
  checkAfterIdleMs?: number;
  transactionSettings?: TransactionSettings;
}

const RETRY_BASE_MS = 100;
const RETRY_CAP_MS = 2_000;
/** After a failed retry window, fail fast for this long instead of making every request wait */
const OUTAGE_MS = 15_000;
const CHECK_AFTER_IDLE_MS = 10_000;
const CHECK_TIMEOUT_MS = 5_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with jitter: between half of the step and the full step */
export function retryDelay(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** (attempt - 1));
  return Math.round(step / 2 + (step / 2) * random());
}

type Query = (...args: unknown[]) => unknown;

function statementText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  const text = (arg as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text : '';
}

const EMPTY_RESULT = { command: 'ROLLBACK', rowCount: 0, oid: 0, rows: [], fields: [] };

/**
 * pg.Client with three gaps closed. They only show when a connection dies at a bad moment:
 *  - an `error` event between two statements of a transaction has no listener (pg-pool listens to
 *    idle clients only) and would stop the process;
 *  - drizzle sends BEGIN outside its try block, so a failed BEGIN would never return the client to
 *    the pool; and it sends ROLLBACK on a dead connection, which hides the original error;
 *  - after a client-side read timeout the statement is still running, so the client cannot be used.
 */
export class GuardedClient extends pg.Client {
  release?: (err?: Error | boolean) => void;
  /** When the client was last returned to the pool */
  idleSince = Date.now();

  constructor(config?: string | pg.ClientConfig) {
    super(config);
    // The next statement on this client fails, so nothing is hidden by not acting here
    this.on('error', (err) =>
      log.debug('db.connection_error', { code: databaseErrorCode(err), err: err.message }),
    );
    const query = this.query.bind(this) as Query;
    this.query = ((...args: unknown[]) => this.guard(query, args)) as typeof this.query;
  }

  private guard(query: Query, args: unknown[]): unknown {
    const result = query(...args);
    // The callback form is used by pool.query(), which drops the client after any error by itself
    if (!(result instanceof Promise)) return result;
    return result.catch((err: unknown) => {
      const text = statementText(args[0]);
      const timedOut = isReadTimeout(err);
      // The statement is still active, so end() closes the socket instead of waiting for it
      if (timedOut) void this.end();
      if (/^\s*begin\b/i.test(text)) {
        const release = this.release;
        // A caller that manages the client itself releases it once more in its finally block
        this.release = () => undefined;
        release?.(err instanceof Error ? err : true);
      } else if (timedOut || isConnectionFailure(err)) {
        if (/^\s*rollback\b/i.test(text)) return EMPTY_RESULT;
        if (/^\s*commit\b/i.test(text))
          log.error('db.commit_outcome_unknown', { code: databaseErrorCode(err) });
      }
      throw err;
    });
  }
}

type ConnectCallback = Parameters<typeof pg.Pool.prototype.connect>[0];

export class ResilientPool extends pg.Pool {
  readonly transactionSettings: TransactionSettings;
  private readonly retryWindowMs: number;
  private readonly checkAfterIdleMs: number;
  private readonly checkTimeoutMs: number;
  /** While in the future, connection failures are reported without retrying */
  private outageUntil = 0;
  /** Connections that were idle at this time are as dead as the one that failed the check */
  private suspectBefore = 0;
  private draining = false;
  private readonly busy = new Set<GuardedClient>();

  constructor(config: ResilientPoolConfig) {
    const { retryWindowMs, checkAfterIdleMs, transactionSettings, ...poolConfig } = config;
    super({
      ...poolConfig,
      Client: GuardedClient as unknown as NonNullable<pg.PoolConfig['Client']>,
    });
    this.transactionSettings = transactionSettings ?? {};
    this.retryWindowMs = retryWindowMs ?? 0;
    this.checkAfterIdleMs = checkAfterIdleMs ?? CHECK_AFTER_IDLE_MS;
    this.checkTimeoutMs = Math.min(
      CHECK_TIMEOUT_MS,
      poolConfig.connectionTimeoutMillis || CHECK_TIMEOUT_MS,
    );
    const guarded = (client: unknown) => client as GuardedClient;
    this.on('connect', (client) => {
      guarded(client).idleSince = Date.now();
    });
    this.on('acquire', (client) => this.busy.add(guarded(client)));
    this.on('release', (_err, client) => {
      guarded(client).idleSince = Date.now();
      this.busy.delete(guarded(client));
    });
    // pg-pool has already removed the client; the next request opens a new connection
    this.on('error', (err) =>
      log.warn('db.idle_connection_lost', { code: databaseErrorCode(err), err: err.message }),
    );
  }

  override connect(): Promise<pg.PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<pg.PoolClient> | void {
    const acquired = this.acquire();
    if (!callback) return acquired;
    // On the next tick, so that an exception in the callback is not turned into a rejection here
    acquired.then(
      (client) => process.nextTick(callback, undefined, client, client.release),
      (err: Error) => process.nextTick(callback, err, undefined, () => undefined),
    );
  }

  private async acquire(): Promise<pg.PoolClient> {
    const started = Date.now();
    let failures = 0;
    for (;;) {
      try {
        const client = await super.connect();
        // A dead connection has been closed by the check. Every round removes one from the pool,
        // and a new connection needs no check, so this ends
        if (!(await this.isAlive(client))) continue;
        this.outageUntil = 0;
        if (failures > 0) log.info('db.connected', { failures, ms: Date.now() - started });
        return this.draining ? closeOnRelease(client) : client;
      } catch (err) {
        failures++;
        if (isPoolExhausted(err)) {
          log.warn('db.pool_exhausted', { size: this.totalCount, waiting: this.waitingCount });
          throw new DatabaseUnavailableError(err, failures);
        }
        if (!isConnectionFailure(err)) throw err;
        const code = databaseErrorCode(err);
        const delay = retryDelay(failures);
        const elapsed = Date.now() - started;
        if (Date.now() < this.outageUntil || elapsed + delay > this.retryWindowMs) {
          if (this.retryWindowMs > 0) this.outageUntil = Date.now() + OUTAGE_MS;
          log.error('db.unavailable', { failures, ms: elapsed, code });
          throw new DatabaseUnavailableError(err, failures);
        }
        log.warn('db.connect_retry', { failures, delay, code });
        await sleep(delay);
      }
    }
  }

  /**
   * A statement sent on a dead connection cannot be repeated safely, so a connection that was idle
   * for a while is checked first. Closes the client and returns false when it is dead.
   */
  private async isAlive(client: pg.PoolClient): Promise<boolean> {
    const { idleSince } = client as unknown as GuardedClient;
    if (idleSince < this.suspectBefore) {
      client.release(true);
      return false;
    }
    if (Date.now() - idleSince < this.checkAfterIdleMs) return true;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('no answer')), this.checkTimeoutMs);
    });
    try {
      await Promise.race([client.query('select 1'), timeout]);
      return true;
    } catch (err) {
      this.suspectBefore = Date.now();
      client.release(true);
      log.warn('db.stale_connection', { code: databaseErrorCode(err) });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Shutdown, first half: close idle connections now and busy ones when they are returned.
   * Requests that are still being answered can keep using the pool.
   */
  async drain(): Promise<void> {
    if (this.draining || this.ending) return;
    this.draining = true;
    const idle = Array.from({ length: this.idleCount }, () => super.connect());
    for (const r of await Promise.allSettled(idle))
      if (r.status === 'fulfilled') r.value.release(true);
  }

  /** Close everything. Waits for work in progress, but not longer than `timeoutMs`. */
  async close(timeoutMs: number): Promise<void> {
    if (this.ending) return;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([this.end(), timeout]);
    clearTimeout(timer);
    if (outcome !== 'timeout') return;
    log.warn('db.close_timeout', { busy: this.busy.size });
    // With a running statement end() closes the socket at once; the server rolls back
    for (const client of this.busy) void client.end();
  }
}

function closeOnRelease(client: pg.PoolClient): pg.PoolClient {
  const release = client.release;
  client.release = (err) => release(err ?? true);
  return client;
}
