#!/bin/sh
# Runs stunnel in the foreground for RTMPS targets; exits 0 when none are set.
set -eu
umask 077
export LC_ALL=C

fail() { echo "cooked-stunnel: $*" >&2; exit 1; }

. /usr/local/bin/cooked-targets

CAFILE="${STUNNEL_CAFILE:-/etc/ssl/certs/ca-certificates.crt}"
case "$CAFILE" in
    *[!A-Za-z0-9._/-]*) fail "STUNNEL_CAFILE has unexpected characters" ;;
esac
[ -r "$CAFILE" ] || fail "CA bundle $CAFILE is not readable"

TARGETS_FILE=/tmp/cooked-targets.$$
CONF=/tmp/stunnel.conf
emit_targets > "$TARGETS_FILE"

{
    echo "foreground = yes"
    echo "pid = /tmp/stunnel.pid"
    echo "syslog = no"
    echo "output = /dev/stderr"
    echo "debug = 4"
} > "$CONF"

count=0
while IFS='|' read -r slot label server key; do
    [ -n "$slot" ] || continue
    cooked_parse_url "$label" "$server"
    case "$COOKED_SCHEME" in
        rtmps) ;;
        *) continue ;;
    esac
    host=$COOKED_HOST
    host_display=$COOKED_HOST_BRACKETED
    port=${COOKED_PORT:-443}
    local_port=$(target_port "$slot")
    # stunnel wants unbracketed host:port (also for IPv6).
    cat >> "$CONF" <<EOF

[$slot]
client = yes
accept = 0.0.0.0:$local_port
connect = $host:$port
verifyChain = yes
CAfile = $CAFILE
sni = $host
checkHost = $host
EOF
    echo "cooked-stunnel: $label -> $host_display:$port on local port $local_port"
    count=$((count + 1))
done < "$TARGETS_FILE"
rm -f "$TARGETS_FILE"
chmod 0600 "$CONF"

if [ "$count" -eq 0 ]; then
    rm -f "$CONF"
    echo "cooked-stunnel: no RTMPS targets configured; exiting"
    exit 0
fi

exec /usr/bin/stunnel4 "$CONF"
