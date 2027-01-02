# Cooked

## Stream your Xbox from the couch. No capture card.

Cooked takes the console's own stream, adds your phone as the camera, and goes live on every platform at once.

You play on the TV as usual. Cooked receives the console's own remote play stream (not a capture of a window), mixes in your phone camera and overlays in OBS, and sends one upload to a relay that copies it to Twitch, YouTube, TikTok, Kick and Facebook. Cooked is free and open source under the MIT license.

> "Chat, we're cooked."

## Status

**Early. Not ready for general use.** Cooked is being built in the open, one short sprint at a time, and the first goal is one streamer going live every week. Expect rough edges, missing steps and breaking changes.

What works today (after Sprint 1, Jan 1 2027):

- **Console stream, no capture card:** the [stream test](prototype/stream-test/README.md) signs in to Xbox, lists your consoles and plays a console's stream at 1080p60 in its own page, with sound, controller input and wake from sleep. No screen or window capture.
- **In OBS:** the same stream plays in OBS as a Browser Source ([The console stream in OBS](docs/obs-browser-source.md)). A 10-minute check showed no skipped frames and about 20 ms of sound lag ([OBS quality check](docs/obs-quality-check.md)).
- **Phone camera:** scan a QR code on the helper's /camera page and the phone's front camera joins the OBS scene over WebRTC, using VDO.Ninja ([Phone camera in OBS](docs/phone-camera.md)). A 165 ms delay on the game keeps your reactions in step with it.
- **One upload, two platforms:** a relay on your own VPS takes one stream from OBS over WireGuard and copies it to Twitch and YouTube ([relay](relay/README.md)). First live stream on both: Jan 1 2027, lip-sync good, about 2.6 GB an hour of VPS outbound per platform.

Not yet: Cooked driving OBS for you, overlays, TikTok's vertical feed, combined chat, and Facebook and Kick (they need RTMPS). Setup is still by hand and assumes you can run Node, OBS and Docker. The plan and backlog are in the [issues](https://github.com/podfish/cooked/issues) and [milestones](https://github.com/podfish/cooked/milestones).

More reading:

- [Design](docs/design.md): capture routes, studio, sync, relay, platform sign-ins.
- [Architecture](docs/architecture.md): how the parts fit together, with a diagram.
- [Studio](docs/studio.md): driving OBS from Cooked: scenes, stream start/stop, sync delays and overlays.

### Known issue fixed: sound but no picture

On Dec 30 2026 the stream sometimes played sound with a black picture. Two causes were possible: the TV being off, or the video codec the page asked for. Later that day the stream showed picture and sound with the TV off, so the TV was not the cause. The fix is the stream page asking the console for H.264 first. If you still see sound with no picture, please [open an issue](https://github.com/podfish/cooked/issues).

## Tip jar

Cooked is free. A tip jar link will go here once it is set up.

## How it is meant to work

```mermaid
flowchart LR
    Xbox["Xbox console"] -- HDMI --> TV["TV (you play here)"]
    Xbox -- "remote play stream (WebRTC)" --> Player["Cooked player"]
    Phone["Phone camera"] -- WebRTC --> OBS
    Player --> OBS["OBS Studio"]
    Studio["Cooked studio"] -- obs-websocket --> OBS
    OBS -- "RTMP, one upload" --> Relay["Relay on a VPS"]
    Relay --> Platforms["Twitch, YouTube, Kick, Facebook, TikTok"]
```

- **Capture:** Cooked's own player receives the console's remote play stream over WebRTC, built on the open source [xbox-xcloud-player](https://github.com/unknownskl/xbox-xcloud-player) library that powers [Greenlight](https://github.com/unknownskl/greenlight). Window capture of Greenlight or Microsoft's Xbox app is only a fallback.
- **Studio:** [OBS Studio](https://obsproject.com/) does the mixing. Cooked drives it over obs-websocket: scenes, sync offsets, start and stop.
- **Camera:** a phone joins over WebRTC (VDO.Ninja style).
- **Fan-out:** one stream goes to a self-hosted relay, which copies it to each platform. A second, vertical stream feeds TikTok.
- **Sign-ins:** Twitch, YouTube and Facebook give Cooked a stream key after you sign in. Kick and TikTok keys are pasted in.
- **Chat:** combined chat from every platform shows in Cooked's control panel, not on the stream.

## Caveats

- There is no public Xbox remote play SDK. The main capture route relies on an unofficial, community-built library, and a change on Microsoft's side can break it. Microsoft's own Xbox app is the fallback that survives such a change.
- Cooked is not affiliated with or endorsed by Microsoft or Xbox.

## License

MIT, see [LICENSE](LICENSE). Projects Cooked builds on keep their own licenses; see `prototype/stream-test/THIRD_PARTY_NOTICES.txt`.
