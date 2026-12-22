/**
 * `db doctor`: checks the connection strings and the database behind them, before a deployment and
 * when something looks wrong. It only reads. The report is for the operator, so it is in Japanese,
 * and it never contains a password.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import type pg from 'pg';
import { ConfigError, parseDatabaseConfig, type DatabaseConfig } from '../config';
import { createDb, dbOptions } from './client';
import { databaseReadinessProblems, describeConnection, maskConnection } from './connection';
import { databaseErrorCode } from './errors';
import { migrationsFolder } from './migrate';

/** error: the app must not run like this. warn: it works, but something should be changed */
export type CheckLevel = 'ok' | 'info' | 'warn' | 'error';
export interface Check {
  level: CheckLevel;
  name: string;
  detail: string;
}
export interface DoctorReport {
  sections: { title: string; checks: Check[] }[];
  /** No check has the level `error` */
  ok: boolean;
}

/** The versions this repository is tested with (CI) */
const TESTED_MAJOR = 16;
/** Shared by all tenants on purpose: the worker claims jobs of every organization */
const SHARED_TABLES = ['jobs'];

type Add = (level: CheckLevel, name: string, detail: string) => void;
type Pool = ReturnType<typeof createDb>['pool'];
type Client = pg.PoolClient;

export async function runDoctor(
  env: Record<string, string | undefined>,
  options: { now?: () => number } = {},
): Promise<DoctorReport> {
  const sections: DoctorReport['sections'] = [];
  const section = (title: string): Add => {
    const checks: Check[] = [];
    sections.push({ title, checks });
    return (level, name, detail) => checks.push({ level, name, detail });
  };
  const finish = (): DoctorReport => ({
    sections,
    ok: sections.every((s) => s.checks.every((c) => c.level !== 'error')),
  });

  const settings = section('接続文字列の設定');
  let config: DatabaseConfig;
  try {
    config = parseDatabaseConfig(env);
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    for (const problem of err.problems) settings('error', '環境変数', problem);
    return finish();
  }
  const problems = databaseReadinessProblems(config);
  for (const problem of problems) settings('error', '環境変数', problem);
  if (problems.length === 0)
    settings('ok', '環境変数', 'DATABASE_URL と DATABASE_DIRECT_URL の書き方に問題はありません');
  const targets = [config.DATABASE_URL, config.DATABASE_DIRECT_URL ?? config.DATABASE_URL];
  if (targets.some((url) => !describeConnection(url))) return finish();

  const app = await inspect(
    section(`アプリの接続（DATABASE_URL）：${maskConnection(config.DATABASE_URL)}`),
    config,
    config.DATABASE_URL,
    (add, pool, client, pooled) =>
      checkApp(add, { config, pool, client, pooled, now: options.now ?? Date.now }),
  );
  const directUrl = config.DATABASE_DIRECT_URL;
  if (directUrl) {
    await inspect(
      section(`マイグレーションの接続（DATABASE_DIRECT_URL）：${maskConnection(directUrl)}`),
      config,
      directUrl,
      (add, _pool, client, pooled) => checkDirect(add, client, pooled, app?.identity),
    );
  }
  return finish();
}

/** What every connection has to show. Returns what `more` found, or null without a connection */
async function inspect<T>(
  add: Add,
  config: DatabaseConfig,
  url: string,
  more: (add: Add, pool: Pool, client: Client, pooled: boolean) => Promise<T>,
): Promise<T | null> {
  const { pool } = createDb(url, { ...dbOptions(config, 'admin'), max: 2 });
  try {
    const started = performance.now();
    const client = await pool.connect();
    try {
      const seconds = ((performance.now() - started) / 1000).toFixed(2);
      add('ok', '接続', `${seconds} 秒でつながりました`);
      checkTls(add, url, client);
      return await more(add, pool, client, await isPooled(pool, client));
    } finally {
      client.release();
    }
  } catch (err) {
    add('error', '接続', explain(err));
    return null;
  } finally {
    await pool.end();
  }
}

/**
 * TLS as this side sees it. `pg_stat_ssl` is of no use here: Neon ends TLS at its proxy, so the
 * server reports an unencrypted connection.
 */
function checkTls(add: Add, url: string, client: Client) {
  const socket = (client as unknown as { connection: { stream: Socket } }).connection.stream;
  if (socket instanceof TLSSocket) {
    const { issuer, valid_to: validTo } = socket.getPeerCertificate();
    const until = validTo ? new Date(validTo).toISOString().slice(0, 10) : '不明';
    const text = `${socket.getProtocol()}。証明書の発行元は ${issuer?.O ?? issuer?.CN ?? '不明'}、期限は ${until}`;
    if (socket.authorized) add('ok', '暗号化', `${text}（接続先を確認済み）`);
    else add('error', '暗号化', `${text}。接続先の証明書を確かめていません`);
  } else if (describeConnection(url)?.local) {
    add('info', '暗号化', '同じコンピューターの中の接続なので、暗号化していません');
  } else {
    add('error', '暗号化', '暗号化されていません。末尾に ?sslmode=verify-full を付けてください');
  }
}

/**
 * Whether a transaction pooler answers, told by what it does with the server connections. The next
 * query of a client runs on another one (a pooler that takes them in turn), or a second client is
 * given the one that was used last (the default, and Neon). Startup parameters would not tell: a
 * pooler refuses them, but Neon's proxy also drops them, without a word, on direct connections.
 */
async function isPooled(pool: Pool, client: Client): Promise<boolean> {
  const pid = async (c: Client) =>
    (await c.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]!.pid;
  const other = await pool.connect();
  try {
    const own = await pid(client);
    // More than once, because the traffic of the app can get in between
    for (let round = 0; round < 3; round++) {
      if ((await pid(client)) !== own) return true;
      await other.query('begin');
      const shared = (await pid(other)) === own;
      const moved = !shared && (await pid(client)) !== own;
      await other.query('rollback');
      if (shared || moved) return true;
    }
    return false;
  } finally {
    other.release();
  }
}

interface AppContext {
  config: DatabaseConfig;
  pool: Pool;
  client: Client;
  pooled: boolean;
  now: () => number;
}

async function checkApp(add: Add, { config, pool, client, pooled, now }: AppContext) {
  const target = describeConnection(config.DATABASE_URL)!;
  const one = async (text: string, values: unknown[] = []) =>
    (await client.query(text, values)).rows[0] as Record<string, unknown>;

  const server = await one(`
    select current_setting('server_version') as version,
           current_setting('server_version_num')::int / 10000 as major,
           current_setting('server_encoding') as encoding,
           current_setting('max_connections')::int as max_connections,
           current_setting('statement_timeout') as statement_timeout`);
  const major = Number(server.major);
  if (major < TESTED_MAJOR)
    add('error', 'サーバー', `PostgreSQL ${server.version} です。${TESTED_MAJOR} 以上が必要です`);
  else if (major > TESTED_MAJOR)
    add(
      'warn',
      'サーバー',
      `PostgreSQL ${server.version} です。試験しているのは ${TESTED_MAJOR} です`,
    );
  else add('ok', 'サーバー', `PostgreSQL ${server.version}`);
  if (server.encoding !== 'UTF8')
    add('error', '文字コード', `${server.encoding} です。UTF8 のデータベースにしてください`);

  if (pooled) add('ok', '接続の方式', 'プール接続（トランザクションごとに接続を共有）');
  else if (target.neon)
    add(
      'warn',
      '接続の方式',
      '直接の接続です。Neon の画面の Connect で Connection pooling を入れた接続文字列（-pooler）にしてください',
    );
  else add('ok', '接続の方式', '直接の接続（プールなし）');
  add(
    'info',
    '接続の数',
    `サーバーの上限は ${server.max_connections} 本。web と worker は、それぞれ1台あたり最大 ${config.DATABASE_POOL_MAX} 本を使います（DATABASE_POOL_MAX）`,
  );

  await checkRole(add, client, target.local);
  if (!target.local && server.statement_timeout === '0')
    add(
      'warn',
      '時間の上限',
      'ロールに時間の上限がありません。infra/db/neon-setup.sql を実行してください',
    );
  if (await checkPrivileges(add, client)) await checkMigrations(add, client);
  await checkRowSecurity(add, client);
  await checkClock(add, client, now);
  await checkLatency(add, client);
  await checkPreparedStatements(add, pool, client, pooled);
  return { identity: await identityOf(client) };
}

/** Superusers and BYPASSRLS roles see every tenant, also when the app only is a member of one */
async function checkRole(add: Add, client: Client, local: boolean) {
  const { rows } = await client.query<{ name: string; own: boolean; super: boolean }>(`
    select rolname as name, rolname = current_user as own, rolsuper as super
      from pg_roles
     where (rolsuper or rolbypassrls) and pg_has_role(current_user, oid, 'member')`);
  if (rows.length > 0) {
    const why = rows.map((r) =>
      r.own
        ? `このロールは${r.super ? 'スーパーユーザー' : ' BYPASSRLS 付き'}です`
        : `${r.name} のメンバーです`,
    );
    return add(
      'error',
      'ロール',
      `行レベルセキュリティを迂回できます（${why.join('、')}）。組織の間の分離が働かないため、voxigon_app を使ってください（infra/db/neon-setup.sql）`,
    );
  }
  add('ok', 'ロール', '行レベルセキュリティを迂回できません');
  const { rows: owned } = await client.query<{ n: number }>(`
    select count(*)::int as n from pg_class
     where relnamespace = 'public'::regnamespace and relkind = 'r'
       and (pg_has_role(relowner, 'usage') or has_table_privilege(oid, 'truncate'))`);
  if (owned[0]!.n > 0)
    add(
      local ? 'info' : 'warn',
      '表の持ち主',
      'アプリのロールが表の定義を変えられます。本番では、表の持ち主（voxigon_owner）とアプリ（voxigon_app）を分けてください',
    );
}

/** The migrations of this version of the app, or null when the folder is not there */
function knownMigrations(): { tag: string; when: number }[] | null {
  try {
    const file = path.join(migrationsFolder(), 'meta/_journal.json');
    return JSON.parse(readFileSync(file, 'utf8')).entries;
  } catch {
    return null;
  }
}

async function checkMigrations(add: Add, client: Client) {
  const known = knownMigrations();
  if (!known)
    return add(
      'warn',
      'マイグレーション',
      `一覧（${migrationsFolder()}）を読めないため、確かめていません。MIGRATIONS_DIR を確かめてください`,
    );
  const found = await client.query(`select to_regclass('drizzle.__drizzle_migrations') as t`);
  const last = found.rows[0].t
    ? Number(
        (await client.query('select max(created_at) as at from drizzle.__drizzle_migrations'))
          .rows[0].at,
      )
    : 0;
  const pending = known.filter((e) => e.when > last);
  const newest = known.at(-1)!;
  if (!last)
    add(
      'error',
      'マイグレーション',
      'まだ実行されていません。node apps/web/dist/migrate.mjs（開発では pnpm -C apps/web db:migrate）を実行してください',
    );
  else if (pending.length > 0)
    add(
      'error',
      'マイグレーション',
      `未適用が ${pending.length} 件あります（${pending.map((e) => e.tag).join('、')}）`,
    );
  else if (last > newest.when)
    add('warn', 'マイグレーション', 'データベースの方が、このアプリの版より新しい状態です');
  else add('ok', 'マイグレーション', `最新です（${newest.tag}）`);
}

async function checkRowSecurity(add: Add, client: Client) {
  const { rows } = await client.query<{ name: string; forced: boolean; policies: string[] }>(
    `select c.relname as name,
            c.relrowsecurity and c.relforcerowsecurity as forced,
            array(select polname::text from pg_policy where polrelid = c.oid) as policies
       from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and c.relname <> all ($1)
        and (c.relname = 'organizations'
             or exists (select 1 from pg_attribute a
                         where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped))
      order by 1`,
    [SHARED_TABLES],
  );
  if (rows.length === 0) return; // no tables yet, which checkMigrations reports
  const open = rows.filter((t) => !t.forced).map((t) => t.name);
  const odd = rows.filter((t) => t.policies.join() !== 'tenant_isolation').map((t) => t.name);
  if (open.length > 0)
    add(
      'error',
      '組織の分離',
      `行レベルセキュリティが強制されていない表があります：${open.join('、')}`,
    );
  if (odd.length > 0)
    add('error', '組織の分離', `ポリシーが tenant_isolation だけではない表：${odd.join('、')}`);
  if (open.length + odd.length === 0)
    add(
      'ok',
      '組織の分離',
      `組織のデータを持つ ${rows.length} の表すべてで、行レベルセキュリティが強制されています（${SHARED_TABLES.join('、')} は全組織で共用のため対象外）`,
    );
}

/** Asks the catalog, which every role may read. Returns whether the tables can be used */
async function checkPrivileges(add: Add, client: Client): Promise<boolean> {
  const { rows } = await client.query<{ name: string; usable: boolean }>(`
    select c.relname as name,
           has_schema_privilege(n.oid, 'usage') and has_table_privilege(c.oid, 'select')
             and (n.nspname = 'drizzle' or (has_table_privilege(c.oid, 'insert')
               and has_table_privilege(c.oid, 'update') and has_table_privilege(c.oid, 'delete')))
             as usable
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'drizzle') and c.relkind in ('r', 'p')
     order by 1`);
  const locked = rows.filter((t) => !t.usable).map((t) => t.name);
  if (locked.length > 0) {
    const names = `${locked.slice(0, 5).join('、')}${locked.length > 5 ? ' など' : ''}`;
    add(
      'error',
      '権限',
      `読み書きできない表が ${locked.length} あります（${names}）。voxigon_owner 以外のロールでマイグレーションを実行したときに起こります。infra/db/neon-setup.sql をもう一度実行すると直ります`,
    );
  } else if (rows.length > 0) {
    add('ok', '権限', 'すべての表を読み書きできます');
  }
  return locked.length === 0;
}

async function checkClock(add: Add, client: Client, now: () => number) {
  const before = now();
  const r = await client.query<{ ms: string }>(
    'select extract(epoch from clock_timestamp()) * 1000 as ms',
  );
  // The server read its clock about halfway between the two
  const skew = (Number(r.rows[0]!.ms) - (before + now()) / 2) / 1000;
  const text = `サーバーの時計との差は ${Math.abs(skew).toFixed(1)} 秒`;
  if (Math.abs(skew) > 30)
    add(
      'error',
      '時計',
      `${text}。ログインの期限や予約した処理が狂うため、このコンピューターの時計を合わせてください`,
    );
  else add(Math.abs(skew) > 2 ? 'warn' : 'ok', '時計', text);
}

async function checkLatency(add: Add, client: Client) {
  const times: number[] = [];
  for (let i = 0; i < 11; i++) {
    const started = performance.now();
    await client.query('select 1');
    times.push(performance.now() - started);
  }
  const median = times.sort((a, b) => a - b)[5]!;
  const text = `1往復 ${median.toFixed(1)} ミリ秒`;
  if (median > 20)
    add(
      'warn',
      '応答の速さ',
      `${text}。1つの画面で10〜30往復するため、アプリをデータベースと同じ地域で動かしてください（この診断を別の地域から実行しているときは問題ありません）`,
    );
  else add('ok', '応答の速さ', text);
}

/**
 * A named statement has to survive a change of the server connection. The second client takes the
 * connection the first one has just used, so the first one gets another.
 */
async function checkPreparedStatements(add: Add, pool: Pool, client: Client, pooled: boolean) {
  const probe = { name: 'voxigon_doctor', text: 'select pg_backend_pid() as pid, $1::int as n' };
  const other = await pool.connect();
  try {
    const first = await client.query<{ pid: number }>({ ...probe, values: [1] });
    await other.query('begin');
    await other.query('select 1');
    const second = await client.query<{ pid: number }>({ ...probe, values: [2] });
    await other.query('rollback');
    const moved = first.rows[0]!.pid !== second.rows[0]!.pid;
    add(
      'ok',
      'プリペアドステートメント',
      pooled && moved ? 'サーバー側の接続が替わっても使えます' : '使えます',
    );
  } catch (err) {
    add(
      'warn',
      'プリペアドステートメント',
      `プールを通すと使えません（${explain(err)}）。アプリは名前付きのものを使わないため動きますが、プールの max_prepared_statements を設定してください`,
    );
  } finally {
    other.release(true);
  }
}

/** Two connections with the same answer lead to the same database of the same running server */
async function identityOf(client: Client): Promise<string> {
  const r = await client.query<{ id: string }>(`
    select concat_ws(' ', oid, datname, pg_postmaster_start_time()) as id
      from pg_database where datname = current_database()`);
  return r.rows[0]!.id;
}

async function checkDirect(
  add: Add,
  client: Client,
  pooled: boolean,
  appIdentity: string | undefined,
) {
  if (pooled)
    add(
      'error',
      '接続の方式',
      'プールを通しています。マイグレーションには、プールを通さない接続文字列を設定してください',
    );
  else add('ok', '接続の方式', '直接の接続（プールなし）');

  if (appIdentity !== undefined) {
    if ((await identityOf(client)) === appIdentity)
      add('ok', '接続先', 'アプリと同じデータベースです');
    else
      add(
        'error',
        '接続先',
        'アプリと違うデータベースにつながっています。このままでは、別のデータベースにマイグレーションを実行してしまいます',
      );
  }

  const { rows } = await client.query<{
    role: string;
    bypass: boolean;
    can: boolean;
    foreign: number;
  }>(
    `select current_user as role,
            (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) as bypass,
            has_schema_privilege('public', 'create')
              and (to_regnamespace('drizzle') is not null
                   or has_database_privilege(current_database(), 'create')) as can,
            (select count(*)::int from pg_class
              where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')
                and not pg_has_role(relowner, 'usage')) as foreign`,
  );
  const { role, bypass, can, foreign } = rows[0]!;
  if (!can)
    add(
      'error',
      'ロール',
      `${role} では表を作れません。表の持ち主のロール（voxigon_owner）を使ってください`,
    );
  else if (foreign > 0)
    add(
      'error',
      'ロール',
      `持ち主が ${role} ではない表が ${foreign} あり、変更できません。infra/db/neon-setup.sql をもう一度実行すると、持ち主が voxigon_owner に揃います`,
    );
  else if (bypass)
    add(
      'warn',
      'ロール',
      `${role} で作った表には、アプリの権限が付きません。voxigon_owner を使ってください`,
    );
  else add('ok', 'ロール', `${role} で表を作成・変更できます`);
}

/** What the operator can do about an error, by its code and message */
const ADVICE: [RegExp, string][] = [
  [
    /not allowed to connect/i,
    'Neon の接続元の制限（IP Allow）で断られました。このコンピューターのアドレスを許可してください',
  ],
  [
    /ENOTFOUND|EAI_AGAIN|endpoint/i,
    'ホスト名が違います。Neon の画面の Connect から、接続文字列をコピーし直してください',
  ],
  [
    /exceeded/i,
    'Neon のプランか支出の上限に達しました。Neon の画面の Billing で使用量と上限を確かめてください',
  ],
  [
    /28P01|(password|SASL) authentication failed/i,
    'ロール名かパスワードが違います。Neon の画面の Reset password で発行し直した値を使ってください',
  ],
  [/3D000/, 'データベースの名前が違います'],
  [
    /certificate|CERT_|altname|self.signed/i,
    '接続先の証明書を確かめられません。ホスト名が正しいかを確かめてください',
  ],
  [/does not support SSL/i, 'サーバーが暗号化に対応していません'],
  [/53300/, 'サーバーの接続数が上限に達しています'],
  [
    /ECONNREFUSED|ETIMEDOUT|timeout/i,
    'サーバーにつながりません。ホスト名とポート番号を確かめてください',
  ],
  [/42501/, 'ロールの権限が足りません。infra/db/neon-setup.sql を実行してください'],
];

/** The messages of the server and the driver contain no password */
function explain(err: unknown): string {
  const cause = (err as { cause?: unknown }).cause;
  const root = databaseErrorCode(err) === 'database_unavailable' && cause ? cause : err;
  const message = root instanceof Error ? root.message : String(root);
  // Neon names a reached spending limit only in the detail
  const { detail } = root as { detail?: string };
  const reason = [databaseErrorCode(root), message, detail].filter(Boolean).join('：');
  const advice = ADVICE.find(([pattern]) => pattern.test(reason))?.[1] ?? '確認に失敗しました';
  return `${advice}（${reason}）`;
}

const LABELS: Record<CheckLevel, string> = {
  ok: '  OK  ',
  info: ' 情報 ',
  warn: ' 注意 ',
  error: ' 問題 ',
};

export function formatReport(report: DoctorReport): string {
  const count = (level: CheckLevel) =>
    report.sections.flatMap((s) => s.checks).filter((c) => c.level === level).length;
  const lines = ['データベースの診断'];
  for (const { title, checks } of report.sections) {
    lines.push('', title);
    for (const c of checks) lines.push(`  [${LABELS[c.level]}] ${c.name}：${c.detail}`);
  }
  const warnings = count('warn') > 0 ? `注意が ${count('warn')} 件あります。` : '';
  lines.push(
    '',
    report.ok
      ? `結果：問題はありません。${warnings}`
      : `結果：直す必要のある問題が ${count('error')} 件あります。${warnings}`,
  );
  return lines.join('\n');
}
