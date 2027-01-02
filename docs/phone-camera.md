# Phone camera in OBS

Your phone's front camera joins the OBS scene from a browser link. No app, no account. This is the Sprint 1 version for issue #5; it uses [VDO.Ninja](https://vdo.ninja), a free, open source WebRTC site. Cooked may run its own camera page later.

## Set it up

1. Start the stream test helper (`npm start` in `prototype/stream-test`) and open **http://127.0.0.1:5280/camera** on the streaming PC.
2. Scan the QR code on that page with your phone's camera. Or press **Copy phone link** and send it to your phone (a text or email to yourself).
3. On the phone, open the link in Safari or Chrome and allow the camera. The front camera starts straight away.
   - Keep the phone plugged in and the page in front. If the screen locks, the camera stops.
   - Prop the phone in landscape for a wide frame.
4. On the camera page, press **Copy OBS link**. In OBS, add a **Browser** source with that URL, 1280 × 720, and place it in your scene.
5. Crop or resize the source to taste. Your own OBS borders and masks sit on top as usual.

The links stay the same until you press **New links**, so the OBS source keeps working between sessions. Each pair has a random id and password, so nobody can guess them; still, don't share the links.

The camera page gets the pair and both links from the helper (the page calls `GET /api/camera`; **New links** calls `POST /api/camera/new`). The pair is saved in the helper's local settings file (see [Your own TURN server](#your-own-turn-server-optional) for the file), not in browser storage, so the `/camera` page, the studio preset's `Cooked: Phone Camera` source and OBS all use the same pair and TURN settings. The studio page (**http://127.0.0.1:5280/studio**, **Set up scenes**) can add the camera source to OBS for you: [Cooked studio: driving OBS](studio.md).

The OBS link leaves out the phone's microphone. Your headset carries your voice, and the phone mic would pick up the TV.

## Measure the camera's delay against the game

The question: when something happens on the TV, how much later does the camera show it than the game source?

1. In OBS, put the game source and the camera source side by side in one scene.
2. Point the phone camera at the TV, so the camera picture shows the game too.
3. **Start Recording**. In the game, do something sudden that changes the whole screen: open the Xbox guide, pause, or cut to a menu. Do it three times, a few seconds apart.
4. **Stop Recording**. Open the recording in a player that steps one frame at a time (in VLC, press **E**; at 60 fps one frame is about 17 ms).
5. For each change, find the frame where the game source changes and the frame where the TV in the camera picture changes. Count the frames between them.

Write down:

| Try | Game source changes at frame | Camera shows it at frame | Difference (frames) | Difference (ms) |
| --- | --- | --- | --- | --- |
| 1 | | | | |
| 2 | | | | |
| 3 | | | | |

- **Camera later than the game** (most likely): to line your reactions up with the game, add that delay to the game source in OBS, both as a **Render Delay** filter and as the source's **Sync Offset** in Advanced Audio Properties, so its sound stays with its picture. See the results below.
- **Camera earlier than the game**: add **Render Delay** to the camera source instead.

This reading includes the TV's own display lag on the camera side, so the true camera delay is a little smaller than measured. For lining up what viewers see, the measured number is the one that matters.

Post the three numbers on issue #5.

The studio page's **Game delay** and **Camera delay** controls (defaults 165 ms and 0 ms) set this up for you: one number per source writes both the Render Delay filter and the source's Sync Offset, and saves it in the local settings file. See [Cooked studio: driving OBS](studio.md#sync-delays).

## If it doesn't connect, or the delay is large

- The phone and the streaming PC should be on the same home network. If they're on different subnets (for example the phone on the main Wi-Fi and the PC on another VLAN), WebRTC may fall back to a relay server on the internet, which adds delay. VDO.Ninja's stats (click the camera on the phone page) show the connection type.
- Reload the phone page if the picture freezes. OBS picks the camera up again by itself.
- If the camera shows the back camera, tap the camera switch button on the phone page.

## Your own TURN server (optional)

VDO.Ninja provides free TURN relay servers for the cases where the phone and OBS can't reach each other directly (about 1 in 10 connections). You can use your own TURN server instead, for example one you host yourself. Details of installing one are in [VDO.Ninja's turnserver.md](https://github.com/steveseguin/vdo.ninja/blob/develop/turnserver.md).

This is **off by default**. With no TURN server set, the links are exactly as before (no `turn` parameter).

### Where the setting lives

The setting is in the helper's local settings file, next to the sign-in tokens and camera pair — never in this repository, in chat, or in logs:

- Windows: `%APPDATA%\Cooked\settings.json`
- Mac: `~/Library/Application Support/Cooked/settings.json`
- Linux: `~/.config/cooked/settings.json` (or `$XDG_CONFIG_HOME/cooked/settings.json`)

Set `COOKED_SETTINGS_FILE` to use another path. The helper writes the file owner-only (mode 600 on macOS and Linux). Keep it out of git and screenshots.

If the settings file is present but not valid JSON, the helper reads defaults but will not write over it: the `/camera` page asks you to fix or delete the file instead of losing your TURN and Twitch settings. `settings.json` may be a symbolic link; updates are written to the link's target and the link is kept.

Add a `turn` section, keeping the rest of the file as it is:

```json
{
  "turn": {
    "url": "turn:turn.example.com:3478",
    "username": "cooked-turn",
    "credential": "your-turn-password"
  }
}
```

- `url` must start with `turn:` or `turns:`, with an optional port and `?transport=udp` or `?transport=tcp`, for example `turns:turn.example.com:443?transport=tcp`. Leave it empty (`""`) to turn TURN off.
- `username` and `credential` go together; leave both empty only if your TURN server needs no login.
- Values containing semicolons or control characters, and odd ports, are refused with an error that never repeats the credential. A bad TURN setting is caught before **New links** saves a new camera pair or the studio preset saves one, so the old working pair and links stay intact until the setting is fixed.

### What the helper does with it

The helper adds VDO.Ninja's `turn` URL parameter to **both** links, the phone link and the OBS link, URL-encoded. This is the format VDO.Ninja documents and parses (checked in its docs at `docs.vdo.ninja/advanced-settings/turn-and-stun-parameters/turn` and in `main.js` of the VDO.Ninja source):

```
&turn=username;password;turn:host:port
```

(or just `&turn=turn:host:port` when the server needs no login). VDO.Ninja adds that server to its ICE servers on both the sending and viewing side. It is used for the **fallback path**: VDO.Ninja still tries a direct connection first and relays through TURN when a direct path fails. Cooked does not add `&relay`, which would force all traffic through the TURN server.

After editing the settings file, reload the `/camera` page and copy the new links: the phone link changes, so scan the QR code again or send it to the phone; and run **Set up scenes** on the studio page so `Cooked: Phone Camera` in OBS gets the new OBS link too. The camera pair itself stays the same.

The camera page draws the phone link as a QR code. It supports QR versions up to 20 (up to 666 bytes), which fits a phone link with a custom TURN server and typical credentials (around 230–300 bytes); a very long TURN link can still be too big for a QR code, in which case the page says it could not draw the QR code and you can copy the link instead.

The camera page shows a short notice when TURN is active. The links themselves contain the TURN username and password, so:

- **Use a separate TURN user just for Cooked.** Anyone who gets the phone or OBS link has that login while the link is valid. Give it a quota or rotate it if a link leaks.
- Don't share the links, and don't paste links with credentials in issues or chat.

## Results: Dec 31, 2026

Phone on home Wi-Fi, streaming PC (SAURON) on the wired network with the Xbox, OBS Browser Source with the OBS link, stock VDO.Ninja.

| Try | Recording | Camera behind the game |
| --- | --- | --- |
| 1 | 30 fps | 5 frames, about 167 ms |
| 2 | 60 fps | 11 frames, about 183 ms |

The camera shows the TV about **170 to 185 ms** after the game source does. That includes the TV's own display lag, so the camera path itself is a little faster. To line your reactions up with the game for viewers, delay the game source by the same amount, picture and sound together:

1. Game source → **Filters** → **+** → **Render Delay**: 165 ms.
2. **Edit → Advanced Audio Properties** → the game source's **Sync Offset**: 165 ms. Render Delay holds back only the picture, so without this the game's lip-sync breaks.

Tested Dec 31 with 165 ms on both: no delay you can see between the camera and the game. This only changes what viewers see, not your play on the TV. The studio page uses 165 ms as the default game delay (`offsets.gameMs`) and 0 ms as the default camera delay (`offsets.cameraMs`), and writes both the Render Delay filter and the Sync Offset from one control.
