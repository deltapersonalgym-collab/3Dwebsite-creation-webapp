#!/usr/bin/env bash
# schema.ts と コミット済みマイグレーションが一致しているかを検査する。
# 差分があれば `pnpm db:generate --name <変更名>` で生成してコミットする。
set -euo pipefail
cd "$(dirname "$0")/.."
npx drizzle-kit check
before=$(git status --porcelain -- drizzle)
npx drizzle-kit generate --name drift_check >/dev/null
after=$(git status --porcelain -- drizzle)
if [ "$before" != "$after" ]; then
  echo "schema.ts に対応するマイグレーションが未生成です:" >&2
  git status --porcelain -- drizzle >&2
  # 検査で生成したファイルを戻す
  git checkout -- drizzle 2>/dev/null || true
  git clean -fdq -- drizzle
  exit 1
fi
echo "マイグレーションは schema.ts と一致しています"
