#!/usr/bin/env bash
# 新規チェックアウトからローカル開発環境を用意する。
#   1) 依存導入  2) .env 作成  3) PostgreSQL 起動確認  4) マイグレーション
set -euo pipefail
cd "$(dirname "$0")/.."

need() { command -v "$1" >/dev/null 2>&1 || { echo "必要なコマンドがありません: $1" >&2; exit 1; }; }
need node
need pnpm

node -e 'const [maj,min]=process.versions.node.split(".").map(Number); if (maj<22||(maj===22&&min<12)) { console.error("Node.js 22.12 以上が必要です: "+process.version); process.exit(1) }'

pnpm install --frozen-lockfile

if [ ! -f apps/web/.env ]; then
  cp apps/web/.env.example apps/web/.env
  echo "apps/web/.env を作成しました（開発用の値）"
fi

set -a; . apps/web/.env; set +a

if ! node -e "const pg=require('./apps/web/node_modules/pg'); const c=new pg.Client({connectionString:process.env.DATABASE_URL}); c.connect().then(()=>c.end()).catch(()=>process.exit(1))" 2>/dev/null; then
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "PostgreSQL に接続できないため docker compose で起動します"
    docker compose up -d --wait db
  else
    echo "PostgreSQL($DATABASE_URL) に接続できません。docker compose up -d db か、ローカルの PostgreSQL 16 で" >&2
    echo "  create role mirai login createdb password 'mirai'; create database mirai_dev owner mirai;" >&2
    echo "を実行してから再試行してください。" >&2
    exit 1
  fi
fi

# 組織間の分離はRLSに依存する。superuser / BYPASSRLS のロールでは分離が効かないため止める。
if ! node -e "const pg=require('./apps/web/node_modules/pg'); const c=new pg.Client({connectionString:process.env.DATABASE_URL}); c.connect().then(()=>c.query('select rolsuper or rolbypassrls as bad from pg_roles where rolname=current_user')).then(r=>{c.end(); process.exit(r.rows[0].bad?1:0)}).catch(()=>process.exit(1))"; then
  echo "DATABASE_URL のロールが superuser または BYPASSRLS です。組織間の分離（RLS）が働きません。" >&2
  echo "  docker compose の場合（M01時点のボリュームを含む）: docker compose down -v && docker compose up -d --wait db" >&2
  echo "  手元の PostgreSQL の場合: infra/db/init-app-role.sql を管理ロールで実行し、mirai ロールで接続してください。" >&2
  exit 1
fi

pnpm db:migrate
echo
echo "準備完了: pnpm dev（管理画面 http://localhost:3000） / pnpm dev:worker（ジョブ処理）"
