#!/bin/sh
# Stops the relay's Docker network from starting connections to the VPS
# itself, the WireGuard tunnel or any private (home) address. Replies to
# OBS over the tunnel still flow, and the relay can still reach the
# platforms on the public internet.
#
# Run as root on the VPS after `docker compose up -d`:
#   sudo ./no-route-home.sh          add the rules (safe to run again)
#   sudo ./no-route-home.sh remove   take them out
#
# The rules live in Docker's DOCKER-USER chain and in INPUT. They do not
# survive a reboot; cooked-relay-firewall.service runs this at boot.
set -eu

BRIDGE="${RELAY_BRIDGE:-br-cooked-relay}"
TAG="cooked-relay"
PRIVATE="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16"

if ! iptables -n -L DOCKER-USER >/dev/null 2>&1; then
    echo "No DOCKER-USER chain. Is Docker using its nftables backend (firewall-backend in daemon.json)?" >&2
    echo "Then add the same drops to an nftables table of your own; see relay/README.md." >&2
    exit 1
fi

delete_ours() {
    # Remove every rule carrying our comment, in both chains.
    for chain in DOCKER-USER INPUT; do
        while rule=$(iptables -S "$chain" | grep -- "--comment $TAG" | head -n 1) && [ -n "$rule" ]; do
            # shellcheck disable=SC2086
            iptables $(echo "$rule" | sed 's/^-A /-D /')
        done
    done
}

delete_ours
if [ "${1:-}" = "remove" ]; then
    echo "Removed the relay's no-route-home rules."
    exit 0
fi

for net in $PRIVATE; do
    iptables -I DOCKER-USER -i "$BRIDGE" ! -o "$BRIDGE" -d "$net" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j DROP
done
# Nothing from the relay may open a connection to the VPS's own services.
iptables -I INPUT -i "$BRIDGE" -m conntrack --ctstate NEW -m comment --comment "$TAG" -j DROP

echo "Relay network $BRIDGE can no longer open connections to private addresses or this VPS."
