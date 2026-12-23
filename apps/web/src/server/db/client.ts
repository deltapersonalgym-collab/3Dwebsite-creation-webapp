import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { getConfig, type DatabaseConfig } from '../config';
import { describeConnection, normalizeConnectionString } from './connection';
import { ResilientPool, type TransactionSettings } from './pool';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

type DbState = { pool: ResilientPool; db: Database };

/**
 * Who uses the connection. It decides the time limits and the name shown in pg_stat_activity.
 * web: people wait for the answer. worker: publishing, exports and AI runs take longer.
 * admin: one-off commands, same limits as the worker. migrate: no limits from here; a schema
 * change may take long, and the role settings of the migration owner bound its lock waits.
 */
export type DbProfile = 'web' | 'worker' | 'admin' | 'migrate';

/**
 * Lock waits end before statements do, so that the log names the real reason. A transaction may be
 * idle while a file is stored (asset upload), hence more than a statement gets.
 */
const LIMITS = {
  web: { lockMs: 15_000, idleInTransactionMs: 60_000 },
  worker: { lockMs: 60_000, idleInTransactionMs: 300_000 },
} as const;

/** The client gives up this much later than the server, for when the network is gone */
const READ_TIMEOUT_MARGIN_MS = 10_000;

export interface DbOptions {
  /** Maximum number of connections in the pool */
  max?: number;
  profile?: DbProfile;
  /** Time to connect, and to wait for a free connection when the pool is full */
  connectTimeoutMs?: number;
  /** How long connecting is retried while the server is starting (0: no retries) */
  retryWindowMs?: number;
  idleTimeoutMs?: number;
  /** 0: no limit */
  maxLifetimeSeconds?: number;
  /** TCP keep-alive after this much silence (0: off) */
  keepAliveMs?: number;
  applicationName?: string;
  /** Overrides the limit of the profile (0: no limit) */
  statementTimeoutMs?: number;
}

const DEFAULTS = {
  max: 10,
  profile: 'web' as DbProfile,
  connectTimeoutMs: 10_000,
  retryWindowMs: 10_000,
  idleTimeoutMs: 30_000,
  maxLifetimeSeconds: 1_800,
  keepAliveMs: 10_000,
  applicationName: 'voxigon',
};

const STATEMENT_TIMEOUT_MS: Record<DbProfile, number> = {
  web: 30_000,
  worker: 300_000,
  admin: 300_000,
  migrate: 0,
};

/**
 * Time limits are set inside each transaction. As startup parameters they are refused by Neon's
 * pooler and dropped by its proxy, and a session-level SET would leak to other clients of the pooler.
 * Statements outside a transaction are bounded by the role settings (infra/db/neon-setup.sql) and
 * by the client-side read timeout.
 */
function transactionSettings(profile: DbProfile, statementMs: number): TransactionSettings {
  if (profile === 'migrate') return {};
  const limits = LIMITS[profile === 'web' ? 'web' : 'worker'];
  return {
    statement_timeout: String(statementMs),
    lock_timeout: String(limits.lockMs),
    idle_in_transaction_session_timeout: String(limits.idleInTransactionMs),
  };
}

export function createDb(connectionString: string, options: number | DbOptions = {}): DbState {
  const given = typeof options === 'number' ? { max: options } : options;
  const o = { ...DEFAULTS, ...given };
  const statementMs = o.statementTimeoutMs ?? STATEMENT_TIMEOUT_MS[o.profile];
  const pool = new ResilientPool({
    connectionString: normalizeConnectionString(connectionString),
    max: o.max,
    connectionTimeoutMillis: o.connectTimeoutMs,
    idleTimeoutMillis: o.idleTimeoutMs,
    maxLifetimeSeconds: o.maxLifetimeSeconds,
    keepAlive: o.keepAliveMs > 0,
    keepAliveInitialDelayMillis: o.keepAliveMs,
    application_name: `${o.applicationName}-${o.profile}`,
    enableChannelBinding: describeConnection(connectionString)?.channelBinding ?? false,
    ...(statementMs > 0 ? { query_timeout: statementMs + READ_TIMEOUT_MARGIN_MS } : {}),
    retryWindowMs: o.retryWindowMs,
    transactionSettings: transactionSettings(o.profile, statementMs),
  });
  return { pool, db: drizzle(pool, { schema }) };
}

/** The pool options that come from the environment */
export function dbOptions(config: DatabaseConfig, profile: DbProfile): DbOptions {
  return {
    max: config.DATABASE_POOL_MAX,
    profile,
    connectTimeoutMs: config.DATABASE_CONNECT_TIMEOUT_MS,
    retryWindowMs: config.DATABASE_CONNECT_RETRY_MS,
    idleTimeoutMs: config.DATABASE_IDLE_TIMEOUT_MS,
    maxLifetimeSeconds: config.DATABASE_MAX_LIFETIME_SECONDS,
    keepAliveMs: config.DATABASE_KEEPALIVE_MS,
    applicationName: config.DATABASE_APPLICATION_NAME,
    ...(profile === 'web' ? { statementTimeoutMs: config.DATABASE_STATEMENT_TIMEOUT_MS } : {}),
    ...(profile === 'worker'
      ? { statementTimeoutMs: config.DATABASE_WORKER_STATEMENT_TIMEOUT_MS }
      : {}),
  };
}

// Kept on globalThis so that hot reloading in development does not add connections
const globalForDb = globalThis as unknown as {
  __voxigonDb?: DbState;
  __voxigonDbProfile?: DbProfile;
};

/** Called once by the entry point of a process, before the first getDb(). The default is web */
export function setDbProfile(profile: DbProfile): void {
  if (globalForDb.__voxigonDb) throw new Error('setDbProfile must be called before getDb');
  globalForDb.__voxigonDbProfile = profile;
}

export function getDbState(): DbState {
  if (!globalForDb.__voxigonDb) {
    const config = getConfig();
    const profile = globalForDb.__voxigonDbProfile ?? 'web';
    globalForDb.__voxigonDb = createDb(config.DATABASE_URL, dbOptions(config, profile));
  }
  return globalForDb.__voxigonDb;
}

export function getDb(): Database {
  return getDbState().db;
}

/** Close idle connections and stop keeping used ones; requests in progress can still finish */
export async function drainDb(): Promise<void> {
  await globalForDb.__voxigonDb?.pool.drain();
}

const CLOSE_TIMEOUT_MS = 10_000;

/** Close the pool. Work still in progress gets ten seconds to finish before it is cut off */
export async function closeDb(): Promise<void> {
  const state = globalForDb.__voxigonDb;
  globalForDb.__voxigonDb = undefined;
  await state?.pool.close(CLOSE_TIMEOUT_MS);
}
