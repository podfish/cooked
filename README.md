# Cooked

> "Chat, we're cooked."

Cooked is an open source studio for streaming Xbox games from the couch to every platform at once. It takes the console's own remote play stream, mixes it with your phone camera and your overlays, and sends one upload to a relay that copies it to Twitch, YouTube, Kick, Facebook and TikTok.

No capture card. No screen capture. You play on the TV, and Cooked handles the show.

## Status

**Early prototype.**

What exists today:

- [Design](docs/design.md): capture routes, studio, sync, relay, platform sign-ins, and a weekend prototype plan.
- [Architecture](docs/architecture.md): how the parts fit together, with a diagram.
- [Stream test](prototype/stream-test/README.md): a small local page that signs in to Xbox, lists your consoles and plays a console's remote play stream in its own window, with no screen or window capture.

Prototype tests so far: the TV keeps showing the game while remote play runs (Xbox app), and Greenlight plays the console stream on the PC. The stream test page is the next check: the same stream, played by Cooked's own code.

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
