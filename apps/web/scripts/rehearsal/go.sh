#!/bin/bash
# Goes through chapters 5 to 11 of docs/LAUNCH.md for the staging environment on one Linux machine, with stand-ins for
# the outside services: no account and no costs. Then browse.sh goes through chapters 12 and 13 in a browser, and
# stop.sh takes everything away again.
#
# Needs a finished `pnpm build`, openssl, python3, root (ports 80 and 443, an address on the loopback interface) and a
# superuser of a local PostgreSQL in TEST_DATABASE_SUPERUSER_URL.
cd "$(dirname "$0")" || exit 1
HERE=$PWD
WEB=$(cd ../.. && pwd)
export REHEARSAL_DIR=${REHEARSAL_DIR:-/tmp/voxigon-rehearsal}
W=$REHEARSAL_DIR
[ -n "$TEST_DATABASE_SUPERUSER_URL" ] || { echo "TEST_DATABASE_SUPERUSER_URL is not set"; exit 1; }
[ -f "$WEB/.next/standalone/apps/web/server.js" ] || { echo "run pnpm build first"; exit 1; }
[ -e "$W" ] && { echo "$W exists: run stop.sh first"; exit 1; }
step() { echo; echo "=== $*"; }
admin() { node exec.mjs "$@"; }
until_ok() { for _ in $(seq 1 60); do "$@" > /dev/null 2>&1 && return; sleep 0.5; done; echo "no answer: $*"; exit 1; }

step "the image, laid out as in the Dockerfile"
mkdir -p "$W/app"
(cd "$W" && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -subj "/CN=voxigon rehearsal" -days 2 2> /dev/null)
cp -a "$WEB/.next/standalone/." "$W/app/"
rm -rf "$W/app/apps/web/dist" "$W/app/apps/web/drizzle"
cp -a "$WEB/dist" "$WEB/drizzle" "$W/app/apps/web/"
python3 address.py

step "5, 6, 8: servers, addresses, storage, mail, database"
(cd "$WEB" && npx tsx "$HERE/database.ts" create) || exit 1
(cd "$WEB" && exec env -i PATH="$PATH" HOME="$HOME" REHEARSAL_DIR="$W" NODE_OPTIONS=--import="$HERE/names.mjs" \
  NODE_EXTRA_CA_CERTS="$W/ca.pem" node --import tsx "$HERE/services.ts") > "$W/services.log" 2>&1 &
echo $! > "$W/services.pid"
until_ok grep -q ready "$W/services.log"

step "4 to 7: the file with the settings"
node settings.mjs

step "9: billing setup"
admin STRIPE_SETUP_KEY=rk_test_setup apps/web/dist/admin.mjs billing setup | tail -n 1
admin STRIPE_SETUP_KEY=rk_test_setup apps/web/dist/admin.mjs billing setup --apply > "$W/stripe.txt"; echo "exit $?"
admin STRIPE_SETUP_KEY=rk_test_setup apps/web/dist/admin.mjs billing setup | tail -n 1
node settings.mjs "$W/stripe.txt" > /dev/null

step "10: doctor --mail, before the deployment"
admin apps/web/dist/admin.mjs doctor --mail owner@voxigon.test > "$W/doctor-before.txt"; echo "exit $?"
grep "問題\|注意\|結果" "$W/doctor-before.txt"

step "11: the release command, web and worker"
admin apps/web/dist/migrate.mjs; echo "exit $?"
node exec.mjs apps/web/server.js > "$W/web.log" 2>&1 &
echo $! > "$W/web.pid"
node exec.mjs apps/web/dist/worker.mjs > "$W/worker.log" 2>&1 &
echo $! > "$W/worker.pid"
ask() { curl -s --noproxy '*' --cacert "$W/ca.pem" --resolve staging.voxigon.test:443:203.0.113.10 "$@"; }
until_ok ask -f https://staging.voxigon.test/api/health/live
ask https://staging.voxigon.test/api/health; echo
curl -s --noproxy '*' http://127.0.0.1:3001/health; echo

step "11: doctor, inside of what runs"
admin apps/web/dist/admin.mjs doctor > "$W/doctor-after.txt"; echo "exit $?"
grep "問題\|注意\|結果" "$W/doctor-after.txt"
