# Cooked design

Status: design only, as of December 5, 2026. There is no code yet.

Cooked is an open source studio that turns an Xbox console's remote play stream, a phone camera and overlays into one show, then fans it out to Twitch, YouTube, Kick, Facebook and TikTok from one upload. It needs no capture card and no screen capture: Cooked's own player receives the console's stream, and OBS does the mixing.

- **Route:** Cooked's player receives the console's remote play stream over WebRTC, built on the open source xbox-xcloud-player library. Greenlight, then Microsoft's Xbox app, are window-capture fallbacks. Couch play works only if the TV keeps showing the game during remote play, which no official source confirms, so that is the first test.
- **Studio:** OBS does the mixing, driven by Cooked over OBS's built-in WebSocket API. The phone camera comes in over WebRTC.
- **Fan-out:** one stream goes to a self-hosted relay, which copies it to every platform. A second, vertical stream feeds TikTok.
- **Sign-ins:** Twitch, YouTube and Facebook can hand Cooked a stream key after OAuth. Kick and TikTok need the key pasted by hand.
- **Biggest product risk:** there is no public Xbox remote play SDK, so the main route relies on an unofficial library that a Microsoft change can break. Greenlight uses the same library, so only the Xbox app fallback survives such a change.

See [architecture.md](architecture.md) for the diagram and components.

## Capture routes: the stream first, windows only as fallback

Cooked takes the console's own stream, not a picture of a window. Greenlight has already reverse engineered Xbox remote play: it is an open source (MIT) client for Windows, macOS, Linux and Steam Deck ([Greenlight](https://github.com/unknownskl/greenlight)), built on xbox-xcloud-player, a library that connects to the console stream over WebRTC ([xbox-xcloud-player](https://github.com/unknownskl/xbox-xcloud-player)). Cooked builds its own player on that library.

| Route | How the game reaches OBS | What can break it | Role |
| --- | --- | --- | --- |
| 1. Cooked player | The library's player in an OBS Browser Source at first; later a native WebRTC receiver feeding OBS | A Microsoft change to the streaming service, until the library catches up | Default |
| 2. Greenlight app | Window capture of Greenlight | The same as route 1, since it uses the same library | Fallback for a bug in Cooked's player |
| 3. Xbox app | Window and app audio capture | Changes to Microsoft's own app | Last resort if Microsoft breaks the library |

Greenlight is active: Raspberry Pi published a guide to remote play GTA VI with it on Nov 27, 2026 ([Raspberry Pi](https://www.raspberrypi.com/news/remote-play-gta-vi-with-raspberry-pi-and-greenlight/)). xbox-xcloud-player's page lists no license, so that needs checking before Cooked ships with it.

Xodus, the Game Pass on Linux project from people involved with Heroic Games Launcher, doesn't help with capture: it runs Game Pass PC games locally under Wine rather than streaming the console ([GamingOnLinux](https://www.gamingonlinux.com/2026/08/xbox-pc-and-game-pass-coming-to-linux-with-the-xodus-project/)). Only its Xbox sign-in work might overlap.

## Remote play basics

The Xbox app for Windows streams the console to the PC at up to 1080p and 60 fps ([Windows Central](https://windowscentral.com/new-update-has-upgraded-xbox-app-pc-power-stream-console-games-xbox-remote-play)). Capturing that window in OBS is the no-capture-card method Restream documents ([Restream](https://support.restream.io/en/articles/3164009)), and it is Cooked's last-resort route.

| Question | What we know | Source |
| --- | --- | --- |
| Requirements | Xbox Series X or S, or Xbox One, with remote features on; Windows 10/11 22H2+; 10 Mbps; 5 GHz Wi-Fi or wired; a controller on the device you play from | [Xbox](https://www.xbox.com/en-NZ/consoles/remote-play) |
| Quality | Up to 1080p60 in the Xbox app; no 4K or HDR | [Windows Central](https://windowscentral.com/new-update-has-upgraded-xbox-app-pc-power-stream-console-games-xbox-remote-play) |
| Does the TV keep showing the game? | Not confirmed by Microsoft. Forum users report remote play goes black when the console's TV is off or HDMI is unplugged, which suggests the stream is a copy of the HDMI output, so the TV likely stays live | [Microsoft Q&A](https://learn.microsoft.com/en-us/answers/a/7244709), [Gamerz Forum](https://gamerz-forum.com/threads/xbox-series-x-remote-play-only-works-when-connected-tv-is-turned-on.460789/) |
| Can the controller paired to the console still play? | Unknown. Remote play expects a controller on the PC; you may need to pair yours to the PC instead | [Xbox](https://www.xbox.com/en-NZ/consoles/remote-play) |
| Delay | The PC copy runs behind the TV by an amount to measure. Viewers won't notice, since live streams already run seconds behind | Measure in the prototype |
| Terms | Microsoft lets you stream its own games and earn from platform ad programs. Other publishers set their own rules | [Xbox Game Content Usage Rules](https://www.xbox.com/en-US/developers/rules) |

**Couch play, best case:** the TV shows the game with no added lag and your controller stays paired to the Xbox, while the PC quietly receives the stream. **Fallback:** pair the controller to the PC (Bluetooth or an Xbox Wireless Adapter) and still watch the TV, accepting a little input delay through the PC. Either way you sit on the couch and the PC can sit anywhere on wired Ethernet.

## Studio, sync and relay

- **Sources:** the console stream and its audio from Cooked's player as a Browser Source (fallback: a Greenlight or Xbox app window plus Application Audio Capture), phone camera and mic over VDO.Ninja as a Browser Source, overlays and art as image or browser sources.
- **Studio:** OBS holds a 16:9 canvas and, through Aitum Vertical, a 9:16 one. Cooked drives it over obs-websocket v5 (built into OBS 28+): it builds scenes, switches them, sets sync offsets, points the output at the relay and starts or stops the stream.
- **A/V sync:** the console stream runs behind the TV, and the phone camera has its own delay. Cooked delays whichever video runs ahead (Render Delay filter) and shifts its audio to match (SetInputAudioSyncOffset). Design idea for auto-sync: line up the game sound the phone mic hears from the TV with the stream's game audio, and set the offset from that.
- **Relay:** datarhei Restreamer (or nginx-rtmp) in Docker on a VPS takes the 16:9 stream and pushes copies to Twitch, YouTube, Kick and Facebook, plus the 9:16 stream to TikTok. The home upload carries two streams no matter how many platforms are added.
- **Sign-ins:** a small Cooked service on the VPS keeps each platform's OAuth tokens, fetches or creates the ingest URL before going live, and writes it into the relay. Combined chat shows in Cooked's control panel, not on the stream.

## Platforms

| Platform | Sign-in | How Cooked gets the ingest | Rules that shape the design |
| --- | --- | --- | --- |
| [Twitch](https://dev.twitch.tv/docs/api/reference/streams#get-stream-key) | OAuth, scope `channel:read:stream_key` | `GET /helix/streams/key` returns the key | Simulcasting allowed since Oct 2023 unless you have an exclusivity deal. Twitch quality must match or beat other platforms, no links to other platforms on stream or in chat, and no combined chat shown on the Twitch feed ([Restream summary](https://restream.io/blog/twitch-multistreaming-rules-explained/)) |
| [YouTube](https://developers.google.com/youtube/v3/live/life-of-a-broadcast?hl=en) | Google OAuth | `liveBroadcasts.insert`, `liveStreams.insert`, bind; auto-start when video arrives | Channel must be verified, 16+, and free of live restrictions in the past 90 days ([YouTube Help](https://support.google.com/youtube/answer/2474026)) |
| [Facebook](https://developers.facebook.com/documentation/live-video-api/getting-started) | Facebook Login, `publish_video` permission | `POST /me/live_videos` returns `secure_stream_url` | Account 60+ days old and Page or professional profile with 100+ followers |
| [Kick](https://docs.rs/crate/kick-api/0.1.9/source/README.md) | OAuth (channel, chat, events scopes) | No stream key endpoint found; user pastes server and key once | API is useful for title and chat, not ingest |
| [TikTok](https://blog.tikfinity.com/?p=7010) | None for third parties | User copies server and key from TikTok LIVE Center each session; key is single-use | 1,000+ followers, 18+, not in every region; needs a vertical 9:16 feed |

Two design rules fall out of this. The relay copies the same encode to every platform, so Twitch is never worse than the rest. And because every platform gets that one picture, a combined-chat overlay stays off the stream; Cooked shows combined chat in its control panel instead.

## Personal build vs shipped product

| Area | Personal build | Shipped Cooked |
| --- | --- | --- |
| Xbox capture | Cooked's player in an OBS Browser Source; Greenlight or Xbox app window capture as fallbacks | Cooked's player by default, with Greenlight and the Xbox app as fallbacks. The player is unofficial, so a Microsoft change can break it |
| Studio | OBS with your scenes | Cooked installs or detects OBS, builds scenes over WebSocket, ships presets |
| Relay | Restreamer on your own VPS | Each user self-hosts a relay (Docker one-liner), or Cooked runs a hosted relay and pays for bandwidth |
| Sign-ins | Paste keys, or your own OAuth apps in dev mode | Registered OAuth apps per platform, possible Facebook app review, encrypted token storage, revocation |
| Game content | Microsoft's rules allow streaming its games | Cooked doesn't host game video, but a paid or ad-funded app can't use Microsoft game footage in its own marketing without a license ([rules](https://www.xbox.com/en-US/developers/rules)) |
| Support | You know your network | Remote play quality varies by home network, so Cooked needs a setup checker (bandwidth, 5 GHz or wired, TV test) |

## Weekend prototype

The goal is one private test stream with game, phone camera and synced audio reaching two platforms through the relay, built with off-the-shelf parts before any Cooked code.

1. **Couch test (30 min).** On the Xbox, turn on remote features. On a wired PC, open the Xbox app and start remote play. Check whether the TV still shows the game, then whether the controller paired to the Xbox still plays. If not, pair it to the PC and play from the couch while watching the TV.
2. **Capture.** Build xbox-xcloud-player's browser build (its `www` folder), sign in with your Xbox account and connect to the console. Load that page in OBS 30 or later as a Browser Source with its audio controlled by OBS, and use a hardware encoder at 1080p60. If the stream won't play there, use a Window Capture and Application Audio Capture of the Xbox app for now.
3. **Phone camera.** Open VDO.Ninja on the phone, add its view link to OBS as a Browser Source ([OBS guide](https://obsproject.com/kb/smartphone-camera-guide)).
4. **Sync check.** Point the phone at the TV for a few seconds. Compare the game on the TV in the camera shot with the captured stream, then add Render Delay to whichever video runs ahead and a Sync Offset to its audio until they line up.
5. **Relay.** On the VPS, run [datarhei Restreamer](https://www.github.com/datarhei/restreamer) in Docker. Point OBS at its RTMP ingest, then add YouTube (a private broadcast) and Twitch as outputs with pasted keys. Go live on Twitch only when you want a public stream.
6. **Vertical feed.** Add [Aitum Vertical](https://obsproject.com/forum/resources/aitum-vertical.1715/), lay out a 9:16 scene with the camera over a crop of the game, and save it for TikTok later.
7. **First Cooked code.** A short script using obs-websocket v5 (built into OBS 28+, [OBS blog](https://obsproject.com/blog/obs-studio-and-obs-websocket-join-forces)) that starts and stops the stream and sets the sync offsets. That script is the seed of the studio app.
8. **Fallback check.** Window-capture Greenlight, then the Xbox app, in OBS and compare picture, delay and stability with the stream from step 2.

Done means: you play on the couch, the private YouTube broadcast shows game plus camera in sync, and the delays from step 4 are measured.

## Open questions

- [ ] Does the TV keep showing the game during remote play, and does the console's own controller still work? (Prototype step 1 answers both.)
- [ ] How far behind the TV is the remote play stream, and how far behind is the phone camera? (Step 4.)
- [ ] Is 1080p60 from remote play good enough, or does Cooked need a capture-card mode later?
- [ ] Does Facebook need app review before other people's accounts can grant `publish_video` to Cooked?
- [ ] Will Kick add a stream key endpoint, or does Cooked keep the pasted key?
- [ ] Hosted relay or self-hosted only? Hosted means Cooked pays for every user's outbound video.
- [ ] Is the name Cooked free to use on GitHub, app stores and as a domain?
- [ ] Which non-Microsoft games will be streamed, so their publishers' streaming rules can be checked?
- [ ] Does OBS's Browser Source play the xbox-xcloud-player stream with its audio, or does Cooked need a native WebRTC receiver from the start?
- [ ] Do Microsoft's terms allow streaming through an unofficial client like Greenlight, and what is xbox-xcloud-player's license?

## Sources

Pages read for this design, December 5, 2026.

- [Xbox remote play requirements](https://www.xbox.com/en-NZ/consoles/remote-play)
- [Windows Central: Xbox app remote play at 1080p60](https://windowscentral.com/new-update-has-upgraded-xbox-app-pc-power-stream-console-games-xbox-remote-play)
- [Restream: stream Xbox without a capture card](https://support.restream.io/en/articles/3164009)
- [Microsoft Q&A: remote play black screen thread](https://learn.microsoft.com/en-us/answers/a/7244709)
- [Gamerz Forum: remote play needs the TV on](https://gamerz-forum.com/threads/xbox-series-x-remote-play-only-works-when-connected-tv-is-turned-on.460789/)
- [Xbox Game Content Usage Rules](https://www.xbox.com/en-US/developers/rules)
- [Twitch API: Get Stream Key](https://dev.twitch.tv/docs/api/reference/streams#get-stream-key)
- [Restream: Twitch multistreaming rules](https://restream.io/blog/twitch-multistreaming-rules-explained/)
- [YouTube Live Streaming API: life of a broadcast](https://developers.google.com/youtube/v3/live/life-of-a-broadcast?hl=en)
- [YouTube Help: get started with live streaming](https://support.google.com/youtube/answer/2474026)
- [Facebook Live Video API: getting started](https://developers.facebook.com/documentation/live-video-api/getting-started)
- [kick-api crate (Kick API coverage)](https://docs.rs/crate/kick-api/0.1.9/source/README.md)
- [TikFinity: TikTok stream key](https://blog.tikfinity.com/?p=7010)
- [OBS: obs-websocket bundled from 28.0](https://obsproject.com/blog/obs-studio-and-obs-websocket-join-forces)
- [obs-websocket v5 protocol](https://github.com/obsproject/obs-websocket/blob/release/5.0.0/docs/generated/protocol.md)
- [OBS smartphone camera guide](https://obsproject.com/kb/smartphone-camera-guide)
- [Aitum Vertical](https://obsproject.com/forum/resources/aitum-vertical.1715/)
- [datarhei Restreamer](https://www.github.com/datarhei/restreamer)
- [Greenlight: open source xCloud and Xbox remote play client](https://github.com/unknownskl/greenlight)
- [xbox-xcloud-player library](https://github.com/unknownskl/xbox-xcloud-player)
- [Raspberry Pi: remote play GTA VI with Greenlight](https://www.raspberrypi.com/news/remote-play-gta-vi-with-raspberry-pi-and-greenlight/)
- [GamingOnLinux: the Xodus project](https://www.gamingonlinux.com/2026/08/xbox-pc-and-game-pass-coming-to-linux-with-the-xodus-project/)
