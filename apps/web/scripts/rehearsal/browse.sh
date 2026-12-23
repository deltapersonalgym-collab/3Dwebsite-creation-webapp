#!/bin/bash
# Chapters 12 and 13 of docs/LAUNCH.md in a browser. The environment stays out, or the browser would take a proxy from it
cd "$(dirname "$0")" || exit 1
exec env -i PATH="$PATH" HOME="$HOME" ${PLAYWRIGHT_BROWSERS_PATH:+PLAYWRIGHT_BROWSERS_PATH="$PLAYWRIGHT_BROWSERS_PATH"} \
  REHEARSAL_DIR="${REHEARSAL_DIR:-/tmp/voxigon-rehearsal}" npx playwright test -c playwright.config.ts --trace off "$@"
