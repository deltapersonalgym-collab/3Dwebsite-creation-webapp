#!/usr/bin/env bash
# Installs Playwright's Chromium, the packages it needs, and the packages given as arguments.
# Now and then a download stalls without an error and would use up the time of the whole job. Therefore every step
# gets three minutes, and is started again when they are over.
set -uo pipefail
cd "$(dirname "$0")/../../apps/web" || exit 1

again() {
  for n in 1 2 3; do
    "$@" && return
    echo "::warning::Attempt $n failed or took too long: $*"
  done
  return 1
}

playwright=(node node_modules/@playwright/test/cli.js)
again timeout --kill-after=10 180 "${playwright[@]}" install chromium || exit 1
# As root from the start, so that the limit also reaches apt
root=(sudo env "PATH=$PATH" DEBIAN_FRONTEND=noninteractive timeout --kill-after=10 180)
again "${root[@]}" "${playwright[@]}" install-deps chromium || exit 1
if (($#)); then
  again "${root[@]}" apt-get install -y --no-install-recommends "$@" || exit 1
fi
