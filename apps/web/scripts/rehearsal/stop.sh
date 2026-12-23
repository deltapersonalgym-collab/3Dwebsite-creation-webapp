#!/bin/bash
# Stops what go.sh has started and removes its database, its files and its address
cd "$(dirname "$0")" || exit 1
HERE=$PWD
[ -n "$TEST_DATABASE_SUPERUSER_URL" ] || { echo "TEST_DATABASE_SUPERUSER_URL is not set"; exit 1; }
export REHEARSAL_DIR=${REHEARSAL_DIR:-/tmp/voxigon-rehearsal}
for name in web worker services; do
  [ -f "$REHEARSAL_DIR/$name.pid" ] && kill "$(cat "$REHEARSAL_DIR/$name.pid")" 2> /dev/null
done
sleep 2
(cd ../.. && npx tsx "$HERE/database.ts" drop)
python3 address.py remove
rm -rf "$REHEARSAL_DIR"
