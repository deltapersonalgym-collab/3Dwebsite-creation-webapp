/**
 * What a PostgreSQL connection string says about its target, without opening a connection.
 * The rules follow node-postgres (pg-connection-string), which differs from libpq: query parameters
 * win over the URL parts, and `sslmode=require` verifies the certificate and the host name.
 */

/** verified: certificate and host name are checked. unverified: encrypted only. off: plain text */
export type TlsMode = 'verified' | 'unverified' | 'off';

export interface ConnectionTarget {
  /** '' means the driver default (localhost) */
  host: string;
  port: string;
  database: string;
  user: string;
  /** Loopback address or unix socket: the traffic never leaves the machine */
  local: boolean;
  tls: TlsMode;
  /** `channel_binding=require|prefer`: node-postgres ignores the parameter, so createDb turns it on */
  channelBinding: boolean;
  /** Neon endpoint id (without `-pooler`), or null for other providers */
  neon: { endpoint: string; pooled: boolean } | null;
}

const NEON_HOST = /^(ep-[a-z0-9-]+?)(-pooler)?\.(?:[a-z0-9-]+\.)*neon\.(?:tech|build)$/i;

function parseUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'postgres:' || url.protocol === 'postgresql:' ? url : null;
  } catch {
    return null;
  }
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function isLocalHost(host: string): boolean {
  return (
    host === '' ||
    host === 'localhost' ||
    host === '::1' ||
    host.startsWith('/') ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  );
}

function tlsMode(params: URLSearchParams): TlsMode {
  const mode = params.get('sslmode');
  const files = ['sslcert', 'sslkey', 'sslrootcert'].some((k) => params.get(k));
  if (mode === 'disable') return 'off';
  if (params.get('uselibpqcompat') === 'true') {
    // libpq rules: only verify-full checks who is on the other side
    if (mode === 'verify-full') return 'verified';
    return mode || files ? 'unverified' : 'off';
  }
  if (mode === 'no-verify') return 'unverified';
  if (mode || files) return 'verified';
  const ssl = params.get('ssl');
  if (ssl === 'no-verify') return 'unverified';
  if (ssl === 'true' || ssl === '1') return 'verified';
  if (ssl === null && params.get('sslnegotiation') === 'direct') return 'verified';
  return 'off';
}

/** null when the string is not a postgres:// URL (for example a pasted `psql '...'` command) */
export function describeConnection(raw: string): ConnectionTarget | null {
  const url = parseUrl(raw);
  if (!url) return null;
  const q = url.searchParams;
  const host = (q.get('host') || decode(url.hostname)).replace(/^\[(.+)\]$/, '$1');
  const neon = NEON_HOST.exec(host);
  const binding = q.get('channel_binding');
  return {
    host,
    port: q.get('port') || url.port || '5432',
    database: decode(url.pathname.slice(1)),
    user: q.get('user') || decode(url.username),
    local: isLocalHost(host),
    tls: tlsMode(q),
    channelBinding: binding === 'require' || binding === 'prefer',
    neon: neon ? { endpoint: neon[1]!.toLowerCase(), pooled: neon[2] !== undefined } : null,
  };
}

/**
 * Spell out what node-postgres does today, so that a driver upgrade cannot weaken it: pg announces
 * that `sslmode=require` will stop verifying the server in its next major version.
 * `sslrootcert=system` (a psql setting) would be read as a file name; Node already trusts the
 * public certificate authorities, so it is dropped.
 */
export function normalizeConnectionString(raw: string): string {
  const url = parseUrl(raw);
  if (!url) return raw;
  const q = url.searchParams;
  let changed = false;
  if (q.get('sslrootcert') === 'system') {
    q.delete('sslrootcert');
    if (!q.get('sslmode')) q.set('sslmode', 'verify-full');
    changed = true;
  }
  const mode = q.get('sslmode');
  if (
    q.get('uselibpqcompat') !== 'true' &&
    (mode === 'require' || mode === 'prefer' || mode === 'verify-ca')
  ) {
    q.set('sslmode', 'verify-full');
    changed = true;
  }
  return changed ? url.toString() : raw;
}

/** `user@host:port/database` for logs and reports. Never contains the password or the parameters. */
export function maskConnection(raw: string): string {
  const t = describeConnection(raw);
  if (!t) return '(接続文字列の形式が不正)';
  return `${t.user || '(既定)'}@${t.host || 'localhost'}:${t.port}/${t.database || t.user}`;
}

interface DatabaseUrls {
  DATABASE_URL: string;
  DATABASE_DIRECT_URL?: string | undefined;
}

/** The connection for migrations and other work that needs its own session (never the pooler) */
export function directDatabaseUrl(config: DatabaseUrls): string {
  return config.DATABASE_DIRECT_URL ?? config.DATABASE_URL;
}

/**
 * Problems in the connection strings that must stop staging and production from starting.
 * The messages are read by the operator, so they are in Japanese and never contain the values.
 */
export function databaseReadinessProblems(config: DatabaseUrls): string[] {
  const problems: string[] = [];
  const app = describeConnection(config.DATABASE_URL);
  const direct = config.DATABASE_DIRECT_URL ? describeConnection(config.DATABASE_DIRECT_URL) : null;

  const checkTarget = (name: string, target: ConnectionTarget | null) => {
    if (!target) {
      problems.push(
        `${name} は postgresql:// で始まる接続文字列にしてください（psql '...' のコマンドごと貼り付けていないか、パスワードの記号を % で符号化しているかを確認してください）`,
      );
      return;
    }
    if (target.local || target.tls === 'verified') return;
    problems.push(
      target.tls === 'off'
        ? `${name} の接続が暗号化されません。末尾に ?sslmode=verify-full を付けてください`
        : `${name} は接続先の証明書を確かめません。sslmode=verify-full にしてください（no-verify と uselibpqcompat は使えません）`,
    );
  };
  checkTarget('DATABASE_URL', app);
  if (config.DATABASE_DIRECT_URL) checkTarget('DATABASE_DIRECT_URL', direct);

  if (app?.neon && app.user === 'neondb_owner') {
    problems.push(
      'DATABASE_URL のロールが neondb_owner です。行レベルセキュリティを迂回できるため、アプリ用のロール（voxigon_app）にしてください（infra/db/neon-setup.sql）',
    );
  }
  if (app?.neon?.pooled && !config.DATABASE_DIRECT_URL) {
    problems.push(
      'DATABASE_URL が Neon のプール接続（-pooler）です。マイグレーション用に、プールを通さない接続文字列を DATABASE_DIRECT_URL に設定してください',
    );
  }
  if (direct?.neon?.pooled) {
    problems.push(
      'DATABASE_DIRECT_URL に Neon のプール接続（-pooler）が設定されています。Connection pooling を切った接続文字列にしてください',
    );
  }
  if (app && direct) {
    // Migrating another database than the one the app uses is the costliest mistake to make here
    const otherEndpoint = app.neon && direct.neon && app.neon.endpoint !== direct.neon.endpoint;
    const otherProvider = Boolean(app.neon) !== Boolean(direct.neon);
    const otherDatabase = (app.database || app.user) !== (direct.database || direct.user);
    if (otherEndpoint || otherProvider || otherDatabase) {
      problems.push(
        'DATABASE_URL と DATABASE_DIRECT_URL の接続先が違います。同じプロジェクト・同じブランチ・同じデータベースの接続文字列にしてください',
      );
    }
  }
  return problems;
}
