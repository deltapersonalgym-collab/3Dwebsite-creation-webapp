#!/usr/bin/env bash
# CI と同じ検査をローカルで実行する。工程の自己検証・監査の再現に使う。
set -euo pipefail
cd "$(dirname "$0")/.."
step() { echo; echo "=== $* ==="; }
step "format";     pnpm format:check
if command -v actionlint >/dev/null 2>&1; then step "workflows"; actionlint .github/workflows/*.yml; fi
step "lint";       pnpm lint
step "typecheck";  pnpm typecheck
step "migrations"; pnpm db:check
step "unit/integration tests"; pnpm test
step "build";      pnpm build
step "e2e";        pnpm test:e2e
echo; echo "すべての検査に合格しました ($(git rev-parse --short HEAD))"
