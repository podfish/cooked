# Cooked relay

OBS sends one stream to this relay over WireGuard. The relay copies it, unchanged, to Twitch and YouTube (and TikTok when you add a key), plus Facebook and Kick over RTMPS through a small stunnel sidecar. Your home upload carries one stream, and the VPS carries the copies.

```mermaid
flowchart LR
    OBS["OBS at home"] -- "RTMP over WireGuard" --> Relay["cooked-relay on the VPS"]
    Relay -- RTMP --> Twitch
    Relay -- RTMP --> YouTube
    Relay -. "when a key is set" .-> TikTok
    Relay -- "RTMP to stunnel" --> Stunnel["cooked-relay-stunnel"]
    Stunnel -- RTMPS --> Facebook
    Stunnel -- RTMPS --> Kick
```

It is nginx with the RTMP module, from Ubuntu 26.04's own packages, in one Docker container, plus a companion stunnel container for RTMPS targets. No transcoding: every platform gets the same encode from OBS.

## How it is locked down

- **Ingest only on the WireGuard address.** Docker publishes port 1935 on `RELAY_BIND_ADDRESS` (the VPS's WireGuard address) and nowhere else. Nothing new opens on the public address.
- **Secret ingest name.** OBS publishes to `rtmp://<WireGuard address>/<INGEST_APP>`. Any other name is refused, and so is any sender outside `PUBLISH_FROM`. Nobody can watch from the relay.
- **Admin page on localhost only.** The stats page listens on the VPS's `127.0.0.1` (port `RELAY_ADMIN_PORT`, default 8935). Open it through SSH. `/` is rtmp_stat; `/bandwidth` is the monthly outbound bandwidth page.
- **No route home.** The relay has its own Docker network (`br-cooked-relay`). `no-route-home.sh` adds host firewall rules so that network can't open connections to the VPS itself, the WireGuard tunnel or any private address. Replies to OBS still flow. The stunnel service uses the same network, so its RTMPS egress is covered by the same rules.
- **Small containers.** Relay and stunnel both run as a non-root user, with a read-only file system, all Linux capabilities dropped, memory and process limits. stunnel publishes no ports; nginx reaches it over the `relay` network.
- **RTMPS is verified.** For every RTMPS target stunnel verifies the certificate chain against the system CA bundle (`ca-certificates`) and checks the hostname with SNI and `checkHost`. There is no skip-verify option. `STUNNEL_CAFILE` exists only so the test suite can use a generated test CA.
- **Keys stay in `.env`.** Stream keys live only in `relay/.env` on the VPS (git-ignored, `chmod 600`). Neither container prints keys; logs show platform names and target hostnames only. Target URLs are validated before nginx sees them (no nginx config-test errors containing keys), nginx's `error_log` is a tmpfs file pumped through `cooked-redact` to stderr, and any stream key in that stream is replaced with `***`. `docker inspect` on the VPS can show keys to root.

## Set it up on the VPS

You need Docker with the Compose plugin and a working WireGuard tunnel from home to the VPS.

1. Get the files onto the VPS:
   ```
   git clone https://github.com/podfish/cooked.git
   cd cooked/relay
   ```
2. Make the env file and fill it in:
   ```
   cp .env.example .env
   chmod 600 .env
   openssl rand -hex 16      # paste this as INGEST_APP
   nano .env
   ```
   - `RELAY_BIND_ADDRESS`: the VPS's WireGuard address.
   - `PUBLISH_FROM`: the address the relay sees OBS coming from, as CIDR. If your home router carries the tunnel and doesn't masquerade, that's the OBS PC's own LAN address, for example `192.168.1.20/32`, not the tunnel subnet. To check it, run `sudo tcpdump -ni wg0 icmp -c 4` on the VPS while the OBS PC pings the VPS's WireGuard address. If OBS keeps reconnecting and `docker compose logs relay` says `access forbidden by rule`, this is the value to fix.
   - `TWITCH_KEY`, `YOUTUBE_KEY`: from each platform's dashboard. Add `FACEBOOK_KEY` / `KICK_KEY` for RTMPS platforms, or `TIKTOK_KEY` + `TIKTOK_SERVER` for TikTok. Leave a key empty to keep that platform off.
   - Optional YouTube backup and the monthly allowance are commented in `.env.example` and described below.
3. Check that nothing else uses the relay's subnet (`RELAY_SUBNET`, default `172.31.250.0/24`):
   ```
   ip route | grep 172.31.250
   ```
   No output means it's free.
4. Start it:
   ```
   docker compose up -d --build
   docker compose logs relay
   docker compose logs stunnel
   ```
   The relay log should say `Twitch on` and `YouTube on` (plus any other platform you configured). If an RTMPS target is set, `cooked-relay-stunnel` logs each target; with no RTMPS targets it logs `no RTMPS targets configured; exiting` and exits 0. After editing `.env`, re-run `docker compose up -d` to apply it (this also recreates and starts stunnel once an RTMPS target exists).
5. Add the no-route-home rules, and have them come back after a reboot:
   ```
   sudo cp no-route-home.sh /usr/local/sbin/cooked-relay-no-route-home
   sudo cp cooked-relay-firewall.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now cooked-relay-firewall
   sudo iptables -S DOCKER-USER | grep cooked-relay
   ```
   You should see five DROP lines.
6. Make Docker start after WireGuard, so port 1935 can bind to the WireGuard address at boot. If `wg0` isn't up yet, the container can't start:
   ```
   sudo mkdir -p /etc/systemd/system/docker.service.d
   printf '[Unit]\nAfter=wg-quick@wg0.service\nWants=wg-quick@wg0.service\n' | sudo tee /etc/systemd/system/docker.service.d/after-wireguard.conf
   sudo systemctl daemon-reload
   ```
   Skip this if your tunnel isn't managed by `wg-quick@wg0`.

Check what's listening: `sudo ss -ltnp | grep -E ':1935|:8935'` should show 1935 only on the WireGuard address and 8935 only on 127.0.0.1. stunnel publishes no ports.

## Facebook, Kick and other RTMPS platforms

Plain RTMP pushes (Twitch, YouTube, TikTok) go straight from nginx. Any target whose server URL starts with `rtmps://` goes through the `stunnel` service instead: nginx pushes plain RTMP to `rtmp://stunnel:<local port>/<path>/<key>` on the private `relay` network, and stunnel wraps that connection in TLS to the platform with full certificate and hostname verification.

| Platform | Env | Default server | Notes |
| --- | --- | --- | --- |
| Facebook | `FACEBOOK_KEY`, `FACEBOOK_SERVER` | `rtmps://rtmp-api.facebook.com:443/rtmp` | Meta's Live Video API returns `secure_stream_url` as `rtmps://rtmp-api.facebook.com/rtmp/<key>`; put the part after `/rtmp/` in `FACEBOOK_KEY`. If Live Producer shows a different ingest server, override `FACEBOOK_SERVER`. |
| Kick | `KICK_KEY`, `KICK_SERVER` | `rtmps://fa723fc1b171.global-contribute.live-video.net:443/app` | From Kick's Help Center stream URL; the key is in Creator Dashboard → Settings → Stream URL & Key. Override `KICK_SERVER` if Kick shows another ingest host. |

Twitch, YouTube, TikTok and YouTube's backup server can also be set to an `rtmps://` URL; they will use stunnel automatically. Every server URL is overridable through its env variable. Server URLs accept a hostname, an IPv4 address, or a bracketed IPv6 literal (`rtmp://[2001:db8::1]:1935/app`, `rtmps://[2001:db8::1]:443/app`); stream keys may not contain brackets. Direct `rtmp://` hostnames are resolved before nginx starts, and malformed or unresolvable server URLs fail before nginx with a message naming only the platform and host (never the key). The defaults above were checked against Meta's Live Video API docs and Kick's Help Center, and both hosts present valid TLS certificates for those names.

Each target has a fixed local port inside the stunnel container:

| Target | Local port |
| --- | --- |
| Twitch | 19351 |
| YouTube | 19352 |
| YouTube backup | 19353 |
| TikTok | 19354 |
| Facebook | 19355 |
| Kick | 19356 |
| `EXTRA_PUSH` rtmps targets | 19400 and up, in order |

stunnel is a separate compose service (`cooked-relay-stunnel`): same image, entrypoint `/usr/local/bin/cooked-stunnel`, same hardening (non-root, read-only root filesystem, tmpfs `/tmp`, `cap_drop: ALL`, `no-new-privileges`, memory and pids limits), on the `relay` network, with no published ports. If no RTMPS target is configured it exits 0 cleanly; `restart: on-failure` leaves it stopped until you add one and run `docker compose up -d`, which recreates both containers with the new `.env`. `STUNNEL_CAFILE` is a test-only override for the CA bundle; verification is always on.

## Backup ingest servers

YouTube is the only supported backup push. It is off by default and uses the same stream key as the primary.

- **YouTube:** set `YOUTUBE_BACKUP=1` to push a second copy to YouTube's backup ingest. Default server is `rtmp://b.rtmp.youtube.com/live2?backup=1`; override with `YOUTUBE_BACKUP_SERVER`. The push URL is built as `rtmp://b.rtmp.youtube.com/live2?backup=1/<key>`, so nginx-rtmp connects with app `live2?backup=1` and publishes stream name `<key>`; the test suite checks the key lands as the stream name against a local stand-in. YouTube's RTMPS variants work too: `YOUTUBE_SERVER=rtmps://a.rtmps.youtube.com:443/live2` and `YOUTUBE_BACKUP_SERVER=rtmps://b.rtmps.youtube.com:443/live2?backup=1`.
- **Other platforms are not enabled for simultaneous duplicate pushes.** Twitch has regional ingests rather than a named backup; publishing the same key to two at once can displace the other connection or cause reconnect loops, so failover to an alternate regional ingest (from `curl -s https://ingest.twitch.tv/ingests`) is future work, not a second push. TikTok LIVE Producer gives a single server/key per LIVE. Meta's Live Video API exposes backup streams (`stream_secondary_urls` / `secure_stream_secondary_urls`) but they may use a separate key, and Kick's Help Center lists one ingest URL; both are unconfirmed. There are no backup-server settings for these platforms.

When YouTube backup is enabled, primary and backup are pushed simultaneously. If one connection drops, nginx-rtmp's `push_reconnect 2s` retries that connection every 2 seconds while the other keeps receiving; when the primary is cut, the backup keeps the stream live (covered by the test suite). Recovery on YouTube's side depends on YouTube. Pushing primary and backup at once **doubles outbound bandwidth** for YouTube; see the table below.

## Monthly bandwidth meter

The admin server shows a small page at `/bandwidth` on the same `127.0.0.1` admin port:

```
ssh -L 8935:127.0.0.1:8935 <you>@<VPS>
```

then browse to `http://127.0.0.1:8935/bandwidth`. `http://127.0.0.1:8935/` still serves rtmp_stat.

- **What it counts:** outbound only, using the root `<bytes_out>` of rtmp_stat (the bytes nginx-rtmp sent to all pushed clients, including every platform push and the YouTube backup push when enabled). It does not count the OBS upload inbound, and the per-stream `<bytes_out>` stays 0 because nobody plays from the relay. Growth matches roughly bitrate × duration × number of pushes, plus small protocol overhead.
- **Reset:** totals are by UTC month, reset at the first sample after 00:00 UTC on the 1st. Bytes sent since the previous sample are attributed to the new month, so the boundary is accurate to one poll interval (`RELAY_BANDWIDTH_INTERVAL`, default 30 s). It counts from the moment it is installed; there is no history before that.
- **Storage:** state lives in the named Docker volume `cooked-relay-state`, mounted at `/var/lib/cooked-relay` (the root filesystem stays read-only). Restarting the relay container keeps the month total. `docker compose down -v` deletes the volume and resets the count.
- **Settings:** `RELAY_MONTHLY_GB` empty shows usage only; set it to `2000` for the 2 TB plan to also show allowance, percent used and remaining. `RELAY_BANDWIDTH_INTERVAL` sets the seconds between rtmp_stat polls (default 30). The page auto-refreshes and is written atomically to `/tmp/cooked-bandwidth/index.html`.

## Point OBS at it

**Settings → Stream:**

- Service: **Custom…**
- Server: `rtmp://<WireGuard address>/<INGEST_APP>`
- Stream Key: anything, for example `cooked`

**Settings → Output** (Advanced): Twitch and YouTube both take this, since they get the same encode:

- Encoder: NVENC H.264 (or x264)
- Rate control: CBR, 6000 Kbps (Twitch's usual ceiling)
- Keyframe interval: 2 s
- Audio: AAC, 160 Kbps, 48 kHz

**Settings → Advanced → Automatically Reconnect:** on.

From the streaming PC, check the relay can be reached over the tunnel first (PowerShell):

```
Test-NetConnection <WireGuard address> -Port 1935
```

## Test a private broadcast

1. YouTube Studio → **Go live** → **Stream**. Set visibility to **Private** (or Unlisted). Use that page's stream key.
2. Twitch has no private mode. Test at a quiet time, or set a title like "Testing, back soon".
3. Start streaming in OBS. Within about 10 seconds both dashboards should show the stream.
4. Open the admin page through SSH:
   ```
   ssh -L 8935:127.0.0.1:8935 <you>@<VPS>
   ```
   then browse to `http://127.0.0.1:8935/`. It lists the OBS publisher and each push with its bytes in and out. `http://127.0.0.1:8935/bandwidth` shows the month's outbound usage.
5. Check lip-sync on the live streams. Watch the private YouTube broadcast and Twitch (on another device, with its sound on), and do the same sync moment you used for the [OBS quality check](../docs/obs-quality-check.md). Note whether the sound lands with the picture on each. If it's off by a steady amount, add a **Render Delay** filter to the game source (sound early) or a negative **Sync Offset** to its audio (sound late) in OBS, and note the number in issue #4.

## Measure outbound per hour

Bandwidth is the VPS's budget (2 TB outbound a month on the current plan). Roughly, each platform push or extra YouTube backup push costs your OBS bitrate once:

| OBS bitrate | Per platform or extra backup push | Twitch + YouTube | Twitch + YouTube + YouTube backup | Streaming hours on 2 TB plan (per push) |
| --- | --- | --- | --- | --- |
| 6 Mbps | about 2.7 GB/hour | about 5.4 GB/hour | about 8.1 GB/hour | about 740 hours |
| 8 Mbps | about 3.6 GB/hour | about 7.2 GB/hour | about 10.8 GB/hour | about 555 hours |

The 2 TB plan is treated as 2000 GB (decimal GB, matching the meter's 1e9 bytes).

To measure it for real during a test stream, check `http://127.0.0.1:8935/bandwidth` before and after, or use `docker stats`:

```
docker stats --no-stream cooked-relay       # NET I/O: in / out since the container started
sleep 600
docker stats --no-stream cooked-relay
```

Take the difference in the out figure over the 10 minutes and multiply by 6 for an hour. Note it in issue #4.

## Results (Jan 1, 2027)

First real run on the front door VPS, with OBS on the home desktop sending over the home router's WireGuard tunnel.

- **Both platforms:** YouTube (private, then public) and Twitch both showed the stream, from one OBS upload.
- **Lip-sync:** good on both live streams, checked by the product owner on another device. The relay copies OBS's packets without re-encoding, so the sync set in OBS is what the platforms get.
- **Outbound:** 779 MB out and 409 MB in after 9 minutes at 6000 Kbps. That's about 5.2 GB an hour for Twitch and YouTube together, or about 2.6 GB per platform, so roughly 385 streaming hours a month on a 2 TB plan.
- **Footprint:** about 3 MiB of memory and 1.5% CPU.
- **One snag:** OBS looped between connecting and reconnecting, and the relay log said `access forbidden by rule`. `PUBLISH_FROM` was set to the tunnel subnet, but the relay sees the desktop's own LAN address because the router doesn't masquerade. Setting it to that address fixed it. Step 2 above now explains this.

## If the tunnel drops mid-stream

- **OBS** loses its connection to the relay and shows Reconnecting. With **Automatically Reconnect** on, it keeps trying on its own.
- **The relay** stops its pushes as soon as OBS is gone. Twitch and YouTube see their encoder disconnect.
- **Twitch** shows you offline until the stream comes back. When OBS reconnects, the relay pushes again and Twitch picks it up, but a viewer may see the stream end and restart.
- **YouTube** keeps the broadcast open and waiting for the encoder if **Auto-stop** is off in the stream settings; with Auto-stop on, it may end the broadcast. Turn Auto-stop off for streams through the relay.
- **Mail** shares the tunnel. The stream adds a steady 6 to 8 Mbps up the tunnel from home. If the tunnel drops, mail between home and the VPS waits and retries the way mail normally does; nothing is lost because of the stream. If your home upload is small, the stream and mail compete for it, so keep the OBS bitrate well under your upload speed.
- **The relay itself** keeps running. Nothing needs restarting on the VPS.

## Updating

```
cd cooked && git pull
cd relay && docker compose up -d --build
```

## Test it without a VPS

`test/run.sh` runs the relay, its stunnel service, TLS stand-ins and plain-RTMP stand-ins on any machine with Docker, ffmpeg, openssl and curl. It publishes a 1080p60 test pattern for 24 seconds and checks:

- a wrong ingest name is refused after the TCP connection and RTMP handshake;
- both plain-RTMP stand-ins receive the stream;
- an RTMPS push through stunnel reaches a TLS stand-in using a generated test CA;
- RTMPS pushes with an untrusted self-signed certificate and with a CA-trusted certificate for the wrong hostname are both rejected, with stunnel log verification failures and no delivery;
- YouTube primary and backup receive with the same key, and after the primary sink is cut the backup keeps receiving live;
- the admin `/` page answers on `127.0.0.1`;
- `/bandwidth` shows non-zero outbound with the allowance text, matches the final rtmp_stat outbound bytes within 1% (or 0.0006 GB), and keeps the total across a relay restart;
- the relay and stunnel logs contain no ingest name or stream keys;
- a `docker run --network none` check with an invalid `TWITCH_SERVER` exits non-zero without printing `TWITCH_KEY`.

Test certificates are generated in `test/.certs` (git-ignored) and cleaned up, and `down -v` removes the test containers, network and volume:

```
cd relay
sh test/run.sh
```

Use `SKIP_BUILD=1 sh test/run.sh` to reuse an already built `cooked-relay:local`.
