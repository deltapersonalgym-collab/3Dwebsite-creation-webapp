#!/usr/bin/env bash
# Installs a browser of Playwright (Chromium, or the one named in BROWSER), the packages it needs, and the packages
# given as arguments.
# Now and then a download stalls without an error and would use up the time of the whole job. Therefore every step
# gets three minutes, and is started again when they are over.
set -uo pipefail
cd "$(dirname "$0")/../../apps/web" || exit 1

# The runners get Ubuntu's packages from a list of mirrors, the first one first. A mirror that is too slow now is
# likely to be as slow in a minute, so the next attempt asks the one after it.
MIRRORS="${APT_MIRRORS:-/etc/apt/apt-mirrors.txt}"
next_mirror() {
  if [[ -f $MIRRORS ]] && (($(wc -l <"$MIRRORS") > 1)); then
    sudo sed -i 1d "$MIRRORS"
    echo "Next mirror: $(head -n 1 "$MIRRORS")"
  fi
}

again() {
  for n in 1 2 3; do
    "$@" && return
    echo "::warning::Attempt $n failed or took too long: $*"
    [[ $1 != sudo ]] || next_mirror
  done
  return 1
}

browser=${BROWSER:-chromium}
playwright=(node node_modules/@playwright/test/cli.js)
again timeout --kill-after=10 180 "${playwright[@]}" install "$browser" || exit 1
# As root from the start, so that the limit also reaches apt
root=(sudo env "PATH=$PATH" DEBIAN_FRONTEND=noninteractive timeout --kill-after=10 180)
again "${root[@]}" "${playwright[@]}" install-deps "$browser" || exit 1
# Firefox draws 3D with the libraries of the system and needs a screen, the other two bring their own
[[ $browser != firefox ]] || set -- "$@" xvfb libegl1 libegl-mesa0 libgles2 libgl1-mesa-dri
if (($#)); then
  again "${root[@]}" apt-get install -y --no-install-recommends "$@" || exit 1
fi
