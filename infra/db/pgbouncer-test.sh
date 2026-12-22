#!/usr/bin/env bash
# Run the tests through a transaction pooler that is configured like Neon's (docs/DATABASE.md).
#
#   infra/db/pgbouncer-test.sh                     the tests of apps/web, except the evaluation of
#                                                  the AI, which does not use the database
#   infra/db/pgbouncer-test.sh <command> [args]    any other command, with TEST_DATABASE_POOL_URL set
#
# Migrations and database creation stay on the direct connection; everything the app does goes
# through PgBouncer. PgBouncer is stopped at the end. Needs:
#   - PgBouncer 1.21 or later (apt-get install pgbouncer)
#   - TEST_DATABASE_ADMIN_URL, the PostgreSQL of the normal tests
#   - optional: TEST_DATABASE_SUPERUSER_URL. Then the tests also use the roles of Neon: the tables
#     belong to voxigon_owner, the app connects as voxigon_app (infra/db/neon-setup.sql)
set -euo pipefail
cd "$(dirname "$0")/../.."

command -v pgbouncer >/dev/null || { echo "PgBouncer がありません（apt-get install pgbouncer）" >&2; exit 1; }
export TEST_DATABASE_ADMIN_URL="${TEST_DATABASE_ADMIN_URL:-postgres://mirai:mirai@localhost:5432/postgres}"
if [ -n "${TEST_DATABASE_SUPERUSER_URL:-}" ]; then export TEST_DATABASE_ROLES=neon; fi
port="${PGBOUNCER_PORT:-6432}"
dir="$(mktemp -d)"
pid=""
cleanup() {
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$dir"
}
trap cleanup EXIT

# Values from https://neon.com/docs/connect/connection-pooling and pgbouncer.ini in
# github.com/neondatabase/neon. Two differences make the test stricter:
#  - server_round_robin: consecutive transactions of a client run on different server connections,
#    so anything that relies on session state fails;
#  - a small pool, so that connections are shared between clients all the time.
node - "$dir" "$port" <<'JS'
const { writeFileSync } = require('node:fs');
const [dir, port] = process.argv.slice(2);
const admin = new URL(process.env.TEST_DATABASE_ADMIN_URL);
const superuser = process.env.TEST_DATABASE_SUPERUSER_URL
  ? new URL(process.env.TEST_DATABASE_SUPERUSER_URL)
  : null;
if (superuser && superuser.host !== admin.host) throw new Error('2つの接続先は同じサーバーにしてください');
const quote = (s) => `"${decodeURIComponent(s).replaceAll('"', '""')}"`;
writeFileSync(
  `${dir}/userlist.txt`,
  [admin, superuser].filter(Boolean).map((u) => `${quote(u.username)} ${quote(u.password)}\n`).join(''),
);
writeFileSync(
  `${dir}/pgbouncer.ini`,
  `[databases]
* = host=${admin.hostname} port=${admin.port || 5432}

[pgbouncer]
listen_addr = 127.0.0.1
listen_port = ${port}
unix_socket_dir =
auth_type = scram-sha-256
auth_file = ${dir}/userlist.txt
${superuser ? `auth_user = ${decodeURIComponent(superuser.username)}\nauth_dbname = postgres\n` : ''}stats_users = ${decodeURIComponent(admin.username)}
pool_mode = transaction
max_client_conn = 1000
default_pool_size = 12
max_prepared_statements = 1000
query_wait_timeout = 120
ignore_startup_parameters = extra_float_digits
server_round_robin = 1
log_connections = 0
log_disconnections = 0
`,
);
JS

# PgBouncer refuses to run as root
as=()
if [ "$(id -u)" = 0 ]; then chown -R nobody "$dir"; as=(-u nobody); fi
pgbouncer -q "${as[@]}" "$dir/pgbouncer.ini" &
pid=$!

stats() {
  (cd apps/web && node --input-type=module - "$port" "$1") <<'JS'
import pg from 'pg';
const [port, mode] = process.argv.slice(2);
const url = new URL(process.env.TEST_DATABASE_ADMIN_URL);
url.hostname = '127.0.0.1';
url.port = port;
url.pathname = '/pgbouncer';
const client = new pg.Client({ connectionString: url.toString() });
await client.connect();
const totals = (await client.query('show stats_totals')).rows.filter((r) => r.database !== 'pgbouncer');
const sum = (k) => totals.reduce((n, r) => n + Number(r[k]), 0);
if (mode === 'report')
  console.log(
    `PgBouncer: ${sum('xact_count') || sum('total_xact_count')} transactions, ` +
      `${sum('query_count') || sum('total_query_count')} queries, ${totals.length} database(s)`,
  );
await client.end();
JS
}

for _ in $(seq 50); do
  kill -0 "$pid" 2>/dev/null || { echo "PgBouncer を起動できません（ポート $port が使用中でないか確認してください）" >&2; exit 1; }
  stats ready 2>/dev/null && ready=1 && break
  sleep 0.1
done
[ -n "${ready:-}" ] || { echo "PgBouncer が応答しません" >&2; exit 1; }

TEST_DATABASE_POOL_URL="$(node -e '
  const u = new URL(process.env.TEST_DATABASE_ADMIN_URL);
  u.hostname = "127.0.0.1"; u.port = process.argv[1]; console.log(u.toString())' "$port")"
export TEST_DATABASE_POOL_URL

if [ $# -eq 0 ]; then set -- pnpm -C apps/web exec vitest run --exclude 'src/server/ai/eval/**'; fi
status=0
"$@" || status=$?
stats report
exit "$status"
