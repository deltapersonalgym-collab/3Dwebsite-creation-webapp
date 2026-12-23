#!/usr/bin/env bash
# CI と同じ検査をローカルで実行する。工程の自己検証・監査の再現に使う。
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo; echo "=== $* ==="; }
step "format";     pnpm format:check
if command -v actionlint >/dev/null 2>&1; then
  step "workflows"
  # CI の actionlint は shellcheck でも検査する。未導入だと CI より緩い結果になるため知らせる
  command -v shellcheck >/dev/null 2>&1 || echo "注意: shellcheck が未導入のため run: スクリプトの検査を省略しています（CI では検査されます）"
  actionlint .github/workflows/*.yml
else
  echo "注意: actionlint が未導入のためワークフローの検査を省略しています（CI では検査されます）"
fi
step "lint";       pnpm lint
step "typecheck";  pnpm typecheck
step "migrations"; pnpm db:check
step "unit/integration tests"; pnpm test
step "build";      pnpm build
step "render-review browser tests"
REQUIRE_BROWSER_TESTS=1 pnpm --filter @voxigon/web exec vitest run src/server/ai/p1/browser-reviewer.test.ts
step "e2e";        pnpm test:e2e
echo; echo "すべての検査に合格しました ($(git rev-parse --short HEAD))"
