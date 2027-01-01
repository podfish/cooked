# Cooked relay

OBS sends one stream to this relay over WireGuard. The relay copies it, unchanged, to Twitch and YouTube (and TikTok when you add a key). Your home upload carries one stream, and the VPS carries the copies.

```mermaid
flowchart LR
    OBS["OBS at home"] -- "RTMP over WireGuard" --> Relay["cooked-relay on the VPS"]
    Relay -- RTMP --> Twitch
    Relay -- RTMP --> YouTube
    Relay -. "when a key is set" .-> TikTok
```

It is nginx with the RTMP module, from Ubuntu 26.04's own packages, in one Docker container. No transcoding: every platform gets the same encode from OBS.

## How it is locked down

- **Ingest only on the WireGuard address.** Docker publishes port 1935 on `RELAY_BIND_ADDRESS` (the VPS's WireGuard address) and nowhere else. Nothing new opens on the public address.
- **Secret ingest name.** OBS publishes to `rtmp://<WireGuard address>/<INGEST_APP>`. Any other name is refused, and so is any sender outside `PUBLISH_FROM`. Nobody can watch from the relay.
- **Admin page on localhost only.** The stats page listens on the VPS's `127.0.0.1` (port `RELAY_ADMIN_PORT`, default 8935). Open it through SSH.
- **No route home.** The relay has its own Docker network (`br-cooked-relay`). `no-route-home.sh` adds host firewall rules so that network can't open connections to the VPS itself, the WireGuard tunnel or any private address. Replies to OBS still flow.
- **Small container.** Runs as a non-root user, read-only file system, all Linux capabilities dropped, memory and process limits.
- **Keys stay in `.env`.** Stream keys live only in `relay/.env` on the VPS (git-ignored, `chmod 600`). The relay never prints them. `docker inspect` on the VPS can show them to root.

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
   - `TWITCH_KEY`, `YOUTUBE_KEY`: from each platform's dashboard. Leave TikTok empty for now.
3. Check that nothing else uses the relay's subnet (`RELAY_SUBNET`, default `172.31.250.0/24`):
   ```
   ip route | grep 172.31.250
   ```
   No output means it's free.
4. Start it:
   ```
   docker compose up -d --build
   docker compose logs relay
   ```
   The log should say `Twitch on` and `YouTube on`.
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

Check what's listening: `sudo ss -ltnp | grep -E ':1935|:8935'` should show 1935 only on the WireGuard address and 8935 only on 127.0.0.1.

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
   then browse to `http://127.0.0.1:8935/`. It lists the OBS publisher and each push with its bytes in and out.
5. Check lip-sync on the live streams. Watch the private YouTube broadcast and Twitch (on another device, with its sound on), and do the same sync moment you used for the [OBS quality check](../docs/obs-quality-check.md). Note whether the sound lands with the picture on each. If it's off by a steady amount, add a **Render Delay** filter to the game source (sound early) or a negative **Sync Offset** to its audio (sound late) in OBS, and note the number in issue #4.

## Measure outbound per hour

Bandwidth is the VPS's budget (2 TB outbound a month on the current plan). Roughly, each platform costs your OBS bitrate once:

| OBS bitrate | Per platform | Twitch + YouTube |
| --- | --- | --- |
| 6 Mbps | about 2.7 GB/hour | about 5.4 GB/hour |
| 8 Mbps | about 3.6 GB/hour | about 7.2 GB/hour |

To measure it for real during a test stream:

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

## Platforms it can't reach yet

nginx's RTMP module sends plain RTMP only. Twitch, YouTube and TikTok take that. Facebook and Kick need RTMPS (RTMP over TLS), which needs another piece in front; that's a later story.

## Test it without a VPS

`test/run.sh` runs the relay with two stand-in platforms on any machine with Docker and ffmpeg. It publishes a 1080p60 test pattern for 20 seconds and checks that both stand-ins receive it, that a wrong ingest name is refused, that the admin page answers, and that the log shows no keys:

```
cd relay
sh test/run.sh
```
