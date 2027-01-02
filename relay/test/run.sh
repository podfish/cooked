#!/bin/sh
# End-to-end test of the relay on any machine with Docker, ffmpeg and openssl:
# publishes a 1080p60 test pattern and checks the stand-ins, RTMPS via stunnel,
# YouTube backup failover, admin/bandwidth pages and log redaction.
#
#   cd relay && sh test/run.sh
#   SKIP_BUILD=1 sh test/run.sh   to use an already built cooked-relay:local
set -eu
cd "$(dirname "$0")/.."

COMPOSE="docker compose -p cooked-relay-test --env-file test/test.env -f docker-compose.yml -f test/compose.test.yml"
pass=0; failed=0
ok() { echo "PASS $1"; pass=$((pass + 1)); }
bad() { echo "FAIL $1"; failed=$((failed + 1)); }

CERT_DIR=test/.certs
cleanup() { $COMPOSE down -v >/dev/null 2>&1 || true; rm -rf "$CERT_DIR"; }
trap cleanup EXIT

# Test certs: CA-signed tls-front and wrong-host wrong-front, untrusted bad-front.
rm -rf "$CERT_DIR"; mkdir -p "$CERT_DIR"
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$CERT_DIR/ca.key" -out "$CERT_DIR/test-ca.crt" \
    -days 2 -subj "/CN=cooked-relay test CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout "$CERT_DIR/server.key" -out "$CERT_DIR/server.csr" \
    -subj "/CN=tls-front" >/dev/null 2>&1
printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:tls-front\n' > "$CERT_DIR/server.ext"
openssl x509 -req -in "$CERT_DIR/server.csr" -CA "$CERT_DIR/test-ca.crt" -CAkey "$CERT_DIR/ca.key" \
    -CAserial "$CERT_DIR/ca.srl" -CAcreateserial -out "$CERT_DIR/server.crt" -days 2 -sha256 \
    -extfile "$CERT_DIR/server.ext" >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -keyout "$CERT_DIR/wrong-server.key" -out "$CERT_DIR/wrong-server.csr" \
    -subj "/CN=not-wrong-front" >/dev/null 2>&1
printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:not-wrong-front\n' > "$CERT_DIR/wrong.ext"
openssl x509 -req -in "$CERT_DIR/wrong-server.csr" -CA "$CERT_DIR/test-ca.crt" -CAkey "$CERT_DIR/ca.key" \
    -CAserial "$CERT_DIR/ca.srl" -out "$CERT_DIR/wrong-server.crt" -days 2 -sha256 \
    -extfile "$CERT_DIR/wrong.ext" >/dev/null 2>&1
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$CERT_DIR/bad-server.key" -out "$CERT_DIR/bad-server.crt" \
    -days 2 -subj "/CN=bad-front" -addext "basicConstraints=CA:FALSE" \
    -addext "extendedKeyUsage=serverAuth" -addext "subjectAltName=DNS:bad-front" >/dev/null 2>&1

stunnel_conf() {
    cat > "$CERT_DIR/stunnel-$1.conf" <<EOF
foreground = yes
pid = /tmp/stunnel.pid
syslog = no
output = /dev/stderr
[$2]
accept = 0.0.0.0:$3
connect = $4:1935
cert = /certs/$5.crt
key = /certs/$5.key
EOF
}
stunnel_conf good tls-sink 24443 tls-sink server
stunnel_conf bad bad-sink 24445 bad-sink bad-server
stunnel_conf wrong wrong-sink 24446 wrong-sink wrong-server
chmod 0644 "$CERT_DIR"/*

sink_xml() { curl -s --noproxy 127.0.0.1 "http://127.0.0.1:$1/" || true; }
sink_bytes_in() { echo "$1" | sed -n 's:.*<bytes_in>\([0-9]*\)</bytes_in>.*:\1:p' | head -n 1; }
page_usage_gb() { echo "$1" | sed -n 's:.*class="usage">\([0-9][0-9]*\.[0-9][0-9]*\) GB</p>.*:\1:p' | head -n 1; }
relay_bytes_out() { echo "$1" | sed -n 's:.*<bytes_out>\([0-9]*\)</bytes_out>.*:\1:p' | head -n 1; }

if [ "${SKIP_BUILD:-}" = 1 ]; then $COMPOSE up -d --no-build; else $COMPOSE up -d --build; fi
i=0
until curl -s --noproxy 127.0.0.1 -o /dev/null http://127.0.0.1:18935/; do
    i=$((i + 1)); [ "$i" -lt 60 ] || { $COMPOSE logs relay stunnel; echo "FAIL relay did not start"; exit 1; }
    sleep 1
done

# Wrong ingest name: TCP and the RTMP handshake succeed, then publish fails.
err=$(ffmpeg -nostdin -loglevel debug -re -f lavfi -i testsrc2=size=320x240:rate=30 -t 3 -c:v libx264 -f flv \
    rtmp://127.0.0.1:1935/wrongname0123456789/key 2>&1 >/dev/null) && wrong=accepted || wrong=refused
if [ "$wrong" = refused ] && ! echo "$err" | grep -qi "connection refused" \
    && echo "$err" | grep -q "Successfully connected" \
    && echo "$err" | grep -qi "Handshaking" \
    && echo "$err" | grep -q "app = wrongname0123456789" \
    && echo "$err" | grep -q "Error opening output"; then
    ok "wrong ingest name is rejected after RTMP handshake"
else
    bad "wrong ingest name is rejected after RTMP handshake ($wrong: $err)"
fi

# Real ingest: 1080p60 pattern with a tone, like OBS would send.
ffmpeg -nostdin -loglevel error -re -f lavfi -i testsrc2=size=1920x1080:rate=60 -f lavfi -i sine=frequency=440:sample_rate=48000 \
    -t 24 -c:v libx264 -preset ultrafast -b:v 6000k -g 120 -c:a aac -b:a 160k -f flv \
    rtmp://127.0.0.1:1935/testingest0123456789/anykey &
FF=$!
sleep 10

for sink in 18081 18082; do
    xml=$(sink_xml "$sink")
    bytes=$(sink_bytes_in "$xml")
    if echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -gt 1000000 ]; then
        ok "stand-in platform on $sink receives the stream (${bytes} bytes so far)"
    else
        bad "stand-in platform on $sink receives the stream"
    fi
done

xml=$(sink_xml 18083); bytes=$(sink_bytes_in "$xml")
if echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -gt 1000000 ] && echo "$xml" | grep -q "<name>fbsecretkey1</name>"; then
    ok "RTMPS push through stunnel reaches TLS stand-in (${bytes} bytes so far)"
else
    bad "RTMPS push through stunnel reaches TLS stand-in"
fi

stunnel_logs=$($COMPOSE logs stunnel 2>&1 || true)
xml=$(sink_xml 18084); bytes=$(sink_bytes_in "$xml")
if echo "$xml" | grep -q "<rtmp>" && ! echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -eq 0 ] \
    && echo "$stunnel_logs" | grep -q "Rejected by CERT at depth=0: CN=bad-front"; then
    ok "RTMPS push to untrusted certificate is rejected"
else
    bad "RTMPS push to untrusted certificate is rejected"
fi

xml=$(sink_xml 18087); bytes=$(sink_bytes_in "$xml")
if echo "$xml" | grep -q "<rtmp>" && ! echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -eq 0 ] \
    && echo "$stunnel_logs" | grep -q "Rejected by CERT at depth=0: CN=not-wrong-front"; then
    ok "RTMPS push to wrong-hostname certificate is rejected"
else
    bad "RTMPS push to wrong-hostname certificate is rejected"
fi

xml=$(sink_xml 18085); bytes=$(sink_bytes_in "$xml")
backup_xml=$(sink_xml 18086); backup_bytes=$(sink_bytes_in "$backup_xml")
if echo "$xml" | grep -q "<publishing/>" && [ "${bytes:-0}" -gt 1000000 ] && echo "$xml" | grep -q "<name>ytsecretkey1</name>" \
    && echo "$backup_xml" | grep -q "<publishing/>" && [ "${backup_bytes:-0}" -gt 1000000 ] \
    && echo "$backup_xml" | grep -q "<name>ytsecretkey1</name>"; then
    ok "YouTube primary and backup receive with the same key"
else
    bad "YouTube primary and backup receive with the same key"
fi

backup_before=$(sink_bytes_in "$(sink_xml 18086)")
$COMPOSE stop yt-primary-sink >/dev/null
sleep 6
primary_after=$(sink_xml 18085)
backup_xml=$(sink_xml 18086)
backup_after=$(sink_bytes_in "$backup_xml")
if [ -z "$primary_after" ] && echo "$backup_xml" | grep -q "<publishing/>" \
    && [ "${backup_after:-0}" -gt $(( ${backup_before:-0} + 1000000 )) ]; then
    ok "YouTube backup keeps receiving after primary sink is cut (${backup_before} -> ${backup_after} bytes)"
else
    bad "YouTube backup keeps receiving after primary sink is cut (${backup_before:-?} -> ${backup_after:-?} bytes)"
fi

admin=$(curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/ || true)
if echo "$admin" | grep -q "<rtmp>"; then ok "admin page answers on 127.0.0.1"; else bad "admin page answers on 127.0.0.1"; fi
out=$(relay_bytes_out "$admin")
echo "     relay bytes out after ~10 s: ${out:-?}"

wait $FF || true
sleep 2
$COMPOSE start yt-primary-sink >/dev/null

# Bandwidth page: non-zero outbound, allowance, tight match, and restart total.
admin_final=$(curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/ || true)
out_final=$(relay_bytes_out "$admin_final")
bw=$(curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/bandwidth || true)
bw_gb=$(page_usage_gb "$bw")
bw_ok=no
if echo "$bw" | grep -q "Allowance: 2000 GB" && echo "$bw" | grep -q "Remaining:" \
    && awk -v out="${out_final:-0}" -v g="${bw_gb:-0}" 'BEGIN { e=out/1000000000; d=e-g; if (d<0) d=-d; tol=e*0.01; if (tol<0.0006) tol=0.0006; exit !(e>0 && d<=tol) }'; then
    bw_ok=yes
fi
$COMPOSE restart relay >/dev/null
i=0
until curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/bandwidth | grep -q "Cooked relay bandwidth"; do
    i=$((i + 1)); [ "$i" -lt 60 ] || { $COMPOSE logs relay stunnel; echo "FAIL relay did not restart"; exit 1; }
    sleep 1
done
sleep 2
bw_after=$(curl -s --noproxy 127.0.0.1 http://127.0.0.1:18935/bandwidth || true)
usage_after=$(page_usage_gb "$bw_after")
if [ "$bw_ok" = yes ] && [ "$usage_after" = "$bw_gb" ]; then
    ok "bandwidth page matches outbound with allowance and survives restart (${bw_gb} GB)"
else
    bad "bandwidth page matches outbound with allowance and survives restart (before ${bw_gb:-?}, after ${usage_after:-?} GB)"
fi

if $COMPOSE logs relay stunnel 2>&1 | grep -qiE "testingest|key1|key2|fbsecret|kicksecret|ytsecret|tiktoksecret"; then
    bad "relay and stunnel logs do not show the ingest name or keys"
else
    ok "relay and stunnel logs do not show the ingest name or keys"
fi

# A bad server URL must fail before nginx without printing the key.
rc=0
bad_url_out=$(docker run --rm --network none -e INGEST_APP=testingest0123456789 \
    -e TWITCH_KEY=SUPERSECRETKEY -e TWITCH_SERVER=rtmp://127.0.0.1:99999/app \
    cooked-relay:local 2>&1) || rc=$?
if [ "$rc" -ne 0 ] && ! echo "$bad_url_out" | grep -q "SUPERSECRETKEY"; then
    ok "bad server URL fails without printing the stream key"
else
    bad "bad server URL fails without printing the stream key (rc=$rc: $bad_url_out)"
fi

echo "$pass passed, $failed failed"
[ "$failed" -eq 0 ]
