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

## If it doesn't connect, or the delay is large

- The phone and the streaming PC should be on the same home network. If they're on different subnets (for example the phone on the main Wi-Fi and the PC on another VLAN), WebRTC may fall back to a relay server on the internet, which adds delay. VDO.Ninja's stats (click the camera on the phone page) show the connection type.
- Reload the phone page if the picture freezes. OBS picks the camera up again by itself.
- If the camera shows the back camera, tap the camera switch button on the phone page.

## Results: Dec 31, 2026

Phone on home Wi-Fi, streaming PC (SAURON) on the wired network with the Xbox, OBS Browser Source with the OBS link, stock VDO.Ninja.

| Try | Recording | Camera behind the game |
| --- | --- | --- |
| 1 | 30 fps | 5 frames, about 167 ms |
| 2 | 60 fps | 11 frames, about 183 ms |

The camera shows the TV about **170 to 185 ms** after the game source does. That includes the TV's own display lag, so the camera path itself is a little faster. To line your reactions up with the game for viewers, delay the game source by the same amount, picture and sound together:

1. Game source → **Filters** → **+** → **Render Delay**: 165 ms.
2. **Edit → Advanced Audio Properties** → the game source's **Sync Offset**: 165 ms. Render Delay holds back only the picture, so without this the game's lip-sync breaks.

Tested Dec 31 with 165 ms on both: no delay you can see between the camera and the game. This only changes what viewers see, not your play on the TV.
