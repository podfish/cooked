#!/bin/sh
# Writes the nginx config from the environment, then runs nginx in front.
# Each platform gets a push line only if its key is set, so an empty key
# means that platform is off. Keys are never printed.
set -eu

fail() { echo "cooked-relay: $*" >&2; exit 1; }

[ -n "${INGEST_APP:-}" ] || fail "INGEST_APP is not set (see .env.example)"
case "$INGEST_APP" in
    *[!A-Za-z0-9_-]*) fail "INGEST_APP may only use letters, digits, - and _" ;;
esac
[ "${#INGEST_APP}" -ge 16 ] || fail "INGEST_APP must be at least 16 characters"

check_key() {
    case "$2" in
        *[!A-Za-z0-9_?=\&.:/-]*) fail "$1 has characters a stream key or URL never has (spaces, quotes, ;)" ;;
    esac
}

PUSH_LINES=""
add_push() {
    # $1 name, $2 server URL, $3 key
    check_key "$1 server" "$2"
    check_key "$1 key" "$3"
    PUSH_LINES="${PUSH_LINES}            push ${2%/}/${3};
"
    echo "cooked-relay: ${1} on"
}

[ -z "${TWITCH_KEY:-}" ]  || add_push Twitch  "${TWITCH_SERVER:-rtmp://live.twitch.tv/app}" "$TWITCH_KEY"
[ -z "${YOUTUBE_KEY:-}" ] || add_push YouTube "${YOUTUBE_SERVER:-rtmp://a.rtmp.youtube.com/live2}" "$YOUTUBE_KEY"
if [ -n "${TIKTOK_KEY:-}" ]; then
    [ -n "${TIKTOK_SERVER:-}" ] || fail "TIKTOK_SERVER is needed with TIKTOK_KEY (TikTok gives a new server URL per LIVE)"
    add_push TikTok "$TIKTOK_SERVER" "$TIKTOK_KEY"
fi
# Extra targets for tests or other rtmp:// platforms: "rtmp://host/app/key rtmp://..."
for target in ${EXTRA_PUSH:-}; do
    check_key "EXTRA_PUSH" "$target"
    PUSH_LINES="${PUSH_LINES}            push ${target};
"
    echo "cooked-relay: extra target on"
done
[ -n "$PUSH_LINES" ] || echo "cooked-relay: no platform keys set; OBS can connect but nothing goes out"

export INGEST_APP PUSH_LINES
export PUBLISH_FROM="${PUBLISH_FROM:-all}"
envsubst '${INGEST_APP} ${PUSH_LINES} ${PUBLISH_FROM}' < /etc/cooked-relay/nginx.conf.template > /tmp/nginx.conf
chmod 0600 /tmp/nginx.conf
nginx -e /dev/stderr -t -q -c /tmp/nginx.conf
exec nginx -e /dev/stderr -c /tmp/nginx.conf -g 'daemon off;'
