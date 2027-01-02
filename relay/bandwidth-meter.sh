#!/bin/sh
# Tracks monthly outbound bytes from rtmp_stat and renders /bandwidth.
set -u
export LC_ALL=C

STATE_DIR="${RELAY_STATE_DIR:-/var/lib/cooked-relay}"
STATE_FILE="$STATE_DIR/bandwidth.state"
HTML_DIR="${RELAY_HTML_DIR:-/tmp/cooked-bandwidth}"
HTML_FILE="$HTML_DIR/index.html"
STAT_URL="${RELAY_STAT_URL:-http://127.0.0.1:8080/}"
INTERVAL="${RELAY_BANDWIDTH_INTERVAL:-30}"
ALLOWANCE_GB="${RELAY_MONTHLY_GB:-}"

case "$INTERVAL" in
    ''|*[!0-9]*) INTERVAL=30 ;;
esac
[ "$INTERVAL" -ge 1 ] 2>/dev/null || INTERVAL=30

case "$ALLOWANCE_GB" in
    ''|*[!0-9.]*|*.*.*|.*|*.) ALLOWANCE_GB="" ;;
esac
if [ -n "$ALLOWANCE_GB" ] && ! awk -v g="$ALLOWANCE_GB" 'BEGIN { exit !(g > 0) }'; then
    ALLOWANCE_GB=""
fi

mkdir -p "$STATE_DIR" "$HTML_DIR" 2>/dev/null || true

saved_month=""
month_bytes=0
last_raw=0
if [ -r "$STATE_FILE" ]; then
    read -r saved_month month_bytes last_raw < "$STATE_FILE" 2>/dev/null || true
fi
case "$saved_month" in
    [0-9][0-9][0-9][0-9]-[0-9][0-9]) ;;
    *) saved_month="" ;;
esac
case "$month_bytes" in ''|*[!0-9]*) month_bytes=0 ;; esac
case "$last_raw" in ''|*[!0-9]*) last_raw=0 ;; esac

now_month=$(date -u +%Y-%m)
if [ "$saved_month" != "$now_month" ]; then
    saved_month=$now_month
    month_bytes=0
    last_raw=0
fi

# nginx starts fresh with the meter, so the first sample adds its whole raw value.
first_sample=1

write_state() {
    tmp="$STATE_FILE.tmp.$$"
    if printf '%s %s %s\n' "$saved_month" "$month_bytes" "$last_raw" > "$tmp" 2>/dev/null; then
        mv -f "$tmp" "$STATE_FILE" 2>/dev/null || rm -f "$tmp" 2>/dev/null
    else
        rm -f "$tmp" 2>/dev/null
    fi
}

render_html() {
    usage_gb=$(awk -v b="$month_bytes" 'BEGIN { printf "%.3f", b / 1000000000 }')
    if [ -n "$ALLOWANCE_GB" ]; then
        allowance_line=$(awk -v b="$month_bytes" -v gb="$ALLOWANCE_GB" 'BEGIN {
            used = b / 1000000000;
            pct = used / gb * 100;
            rem = gb - used;
            over = 0;
            if (rem < 0) { over = -rem; rem = 0 }
            if (pct > 0 && pct < 0.01) pct_text = "&lt;0.01";
            else pct_text = sprintf("%.2f", pct);
            if (over > 0) {
                printf "Allowance: %s GB &middot; Used: %s%% &middot; Remaining: 0.000 GB (over by %.3f GB)", gb, pct_text, over;
            } else {
                printf "Allowance: %s GB &middot; Used: %s%% &middot; Remaining: %.3f GB", gb, pct_text, rem;
            }
        }')
    else
        allowance_line="No monthly allowance set (RELAY_MONTHLY_GB)."
    fi
    tmp="$HTML_FILE.tmp.$$"
    if cat > "$tmp" <<EOF
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="$INTERVAL">
<title>Cooked relay bandwidth</title>
<style>
:root { color-scheme: light dark; }
body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem auto; max-width: 36rem; padding: 0 1rem; line-height: 1.5; }
h1 { font-size: 1.25rem; font-weight: 600; }
.usage { font-size: 2rem; font-weight: 700; margin: 1rem 0 0.25rem; }
.meta { opacity: 0.8; margin: 0 0 0.75rem; }
.note { font-size: 0.85rem; opacity: 0.65; margin-top: 1.5rem; }
</style>
</head>
<body>
<h1>Cooked relay bandwidth</h1>
<p class="usage">$usage_gb GB</p>
<p class="meta">outbound in $saved_month (UTC)</p>
<p>$allowance_line</p>
<p class="note">Counts outbound pushes from the relay only (not the OBS upload). Resets on the 1st of each month at 00:00 UTC.</p>
</body>
</html>
EOF
    then
        mv -f "$tmp" "$HTML_FILE" 2>/dev/null || rm -f "$tmp" 2>/dev/null
    else
        rm -f "$tmp" 2>/dev/null
    fi
}

render_html
write_state

while :; do
    if xml=$(curl -fsS --noproxy '*' --max-time 10 "$STAT_URL" 2>/dev/null); then
        raw=$(printf '%s' "$xml" | awk '
            match($0, /<bytes_out>[0-9]+<\/bytes_out>/) {
                s = substr($0, RSTART, RLENGTH)
                gsub(/[^0-9]/, "", s)
                print s
                exit
            }')
        if [ -n "$raw" ]; then
            sample_month=$(date -u +%Y-%m)
            if [ "$sample_month" != "$saved_month" ]; then
                # UTC rollover credits the delta since the last sample.
                if [ "$first_sample" = 1 ] || [ "$raw" -lt "$last_raw" ]; then
                    delta=$raw
                else
                    delta=$((raw - last_raw))
                fi
                saved_month=$sample_month
                month_bytes=$delta
                last_raw=$raw
                first_sample=0
            elif [ "$first_sample" = 1 ]; then
                month_bytes=$((month_bytes + raw))
                last_raw=$raw
                first_sample=0
            else
                if [ "$raw" -lt "$last_raw" ]; then
                    delta=$raw
                else
                    delta=$((raw - last_raw))
                fi
                month_bytes=$((month_bytes + delta))
                last_raw=$raw
            fi
            write_state
            render_html
        fi
    fi
    sleep "$INTERVAL"
done
