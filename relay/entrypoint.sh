#!/bin/sh
# Writes the nginx config from the environment, then runs nginx in front.
# Each platform gets a push line only if its key is set, so an empty key
# means that platform is off. Keys are never printed.
set -eu
umask 077
export LC_ALL=C

fail() { echo "cooked-relay: $*" >&2; exit 1; }

. /usr/local/bin/cooked-targets

[ -n "${INGEST_APP:-}" ] || fail "INGEST_APP is not set (see .env.example)"
case "$INGEST_APP" in
    *[!A-Za-z0-9_-]*) fail "INGEST_APP may only use letters, digits, - and _" ;;
esac
[ "${#INGEST_APP}" -ge 16 ] || fail "INGEST_APP must be at least 16 characters"

TARGETS_FILE=/tmp/cooked-targets.$$
emit_targets > "$TARGETS_FILE"

PUSH_LINES=""
USES_STUNNEL=0
while IFS='|' read -r slot label server key; do
    [ -n "$slot" ] || continue
    cooked_parse_url "$label" "$server"
    if [ "$COOKED_SCHEME" = rtmp ] && [ "$COOKED_IS_IP" != 1 ]; then
        getent hosts "$COOKED_HOST" >/dev/null 2>&1 || fail "$label server host $COOKED_HOST does not resolve"
    fi
    case "$COOKED_SCHEME" in
        rtmps)
            port=$(target_port "$slot")
            push_url="rtmp://stunnel:${port}${COOKED_TAIL}"
            if [ -n "$key" ]; then
                push_url="${push_url%/}/${key}"
            fi
            USES_STUNNEL=1
            ;;
        rtmp)
            push_url="${server%/}"
            if [ -n "$key" ]; then
                push_url="${push_url}/${key}"
            fi
            ;;
    esac
    PUSH_LINES="${PUSH_LINES}            push ${push_url};
"
    echo "cooked-relay: ${label} on"
done < "$TARGETS_FILE"
rm -f "$TARGETS_FILE"

[ -n "$PUSH_LINES" ] || echo "cooked-relay: no platform keys set; OBS can connect but nothing goes out"

# Wait for stunnel DNS before nginx resolves it.
if [ "$USES_STUNNEL" = 1 ]; then
    i=0
    while ! getent hosts stunnel >/dev/null 2>&1; do
        i=$((i + 1))
        [ "$i" -lt 30 ] || fail "cannot resolve the stunnel service; is docker compose up -d running it?"
        sleep 1
    done
fi

export INGEST_APP PUSH_LINES
export PUBLISH_FROM="${PUBLISH_FROM:-all}"
envsubst '${INGEST_APP} ${PUSH_LINES} ${PUBLISH_FROM}' < /etc/cooked-relay/nginx.conf.template > /tmp/nginx.conf
chmod 0600 /tmp/nginx.conf

# Capture and redact nginx -t output.
TEST_OUT=/tmp/nginx-test.out
TEST_ERR=/tmp/nginx-test.log
ERROR_LOG=/tmp/nginx-error.log
: > "$ERROR_LOG"
: > "$TEST_OUT"
: > "$TEST_ERR"
chmod 0600 "$ERROR_LOG" "$TEST_OUT" "$TEST_ERR"
test_rc=0
nginx -e "$TEST_ERR" -t -q -c /tmp/nginx.conf > "$TEST_OUT" 2>&1 || test_rc=$?
if [ -s "$TEST_OUT" ] || [ -s "$TEST_ERR" ] || [ -s "$ERROR_LOG" ]; then
    {
        cat "$TEST_OUT" 2>/dev/null
        cat "$TEST_ERR" 2>/dev/null
        cat "$ERROR_LOG" 2>/dev/null
    } | /usr/local/bin/cooked-redact >&2
fi
rm -f "$TEST_OUT" "$TEST_ERR"
: > "$ERROR_LOG"
if [ "$test_rc" -ne 0 ]; then
    fail "nginx configuration test failed"
fi

# Pump redacted runtime errors to stderr.
tail -n +1 -f "$ERROR_LOG" 2>/dev/null | /usr/local/bin/cooked-redact >&2 &

# Start the meter before nginx.
/usr/local/bin/cooked-bandwidth-meter &

exec nginx -e "$ERROR_LOG" -c /tmp/nginx.conf -g 'daemon off;'
