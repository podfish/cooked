#!/bin/sh
# End-to-end test of the relay on any machine with Docker and ffmpeg:
# publishes a 1080p60 test pattern for 20 s and checks both stand-in
# platforms receive it, that a wrong ingest name is refused, and that the
# admin page answers on 127.0.0.1.
#
#   cd relay && sh test/run.sh
#   SKIP_BUILD=1 sh test/run.sh   to use an already built cooked-relay:local
set -eu
cd "$(dirname "$0")/.."

COMPOSE="docker compose -p cooked-relay-test --env-file test/test.env -f docker-compose.yml -f test/compose.test.yml"
pass=0; failed=0
ok() { echo "PASS $1"; pass=$((pass + 1)); }
bad() { echo "FAIL $1"; failed=$((failed + 1)); }

cleanup() { $COMPOSE down -v >/dev/null 2>&1 || true; }
trap cleanup EXIT

if [ "${SKIP_BUILD:-}" = 1 ]; then $COMPOSE up -d --no-build; else $COMPOSE up -d --build; fi
# Wait for the relay to listen.
i=0
until curl -s --noproxy 127.0.0.1 -o /dev/null http://127.0.0.1:18935/; do
    i=$((i + 1)); [ "$i" -lt 30 ] || { $COMPOSE logs relay; echo "FAIL relay did not start"; exit 1; }
    sleep 1
done

# Wrong ingest name: the relay answers but refuses the publish.
err=$(ffmpeg -nostdin -loglevel error -re -f lavfi -i testsrc2=size=320x240:rate=30 -t 3 -c:v libx264 -f flv \
    rtmp://127.0.0.1:1935/wrongname0123456789/key 2>&1 >/dev/null) && wrong=accepted || wrong=refused
if [ "$wrong" = refused ] && ! echo "$err" | grep -qi "connection refused"; then
    ok "wrong ingest name is refused"
else
    bad "wrong ingest name is refused ($wrong: $err)"
fi

# Real ingest: 1080p60 pattern with a tone, like OBS would send.
ffmpeg -nostdin -loglevel error -re -f lavfi -i testsrc2=size=1920x1080:rate=60 -f lavfi -i sine=frequency=440:sample_rate=48000 \
    -t 20 -c:v libx264 -preset ultrafast -b:v 6000k -g 120 -c:a aac -b:a 160k -f flv \
    rtmp://127.0.0.1:1935/testingest0123456789/anykey &
FF=$!
sleep 12

for sink in 18081 18082; do
    xml=$(curl -s --noproxy 127.0.0.1 "http://127.0.0.1:$sink/" || true)
    bytes=$(echo "$xml" | sed -n 's:.*<bytes_in>\([0-9]*\)</bytes_in>.*:\1:p' | head -n 1)
    if echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -gt 1000000 ]; then
        ok "stand-in platform on $sink receives the stream (${bytes} bytes so far)"
    else
        bad "stand-in platform on $sink receives the stream"
    fi
done

admin=$(curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/ || true)
if echo "$admin" | grep -q "<rtmp>"; then ok "admin page answers on 127.0.0.1"; else bad "admin page answers on 127.0.0.1"; fi
out=$(echo "$admin" | sed -n 's:.*<bytes_out>\([0-9]*\)</bytes_out>.*:\1:p' | head -n 1)
echo "     relay bytes out after ~12 s: ${out:-?}"

wait $FF || true
if $COMPOSE logs relay 2>&1 | grep -qiE "testingest|key1|key2"; then
    bad "relay log does not show the ingest name or keys"
else
    ok "relay log does not show the ingest name or keys"
fi

echo "$pass passed, $failed failed"
[ "$failed" -eq 0 ]
