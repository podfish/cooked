# Cooked studio: driving OBS

The studio page at `http://127.0.0.1:5280/studio` connects Cooked to OBS over **obs-websocket v5** (built into OBS 28 and newer). From it you can set up Cooked's scenes and sources, switch scenes, start and stop the stream, set the game and camera delays, and control the overlay. The phone camera still joins through VDO.Ninja (see [Phone camera in OBS](phone-camera.md)).

Like the rest of the helper, the studio listens only on `127.0.0.1` and refuses requests from other hosts or sites.

## Before you start

1. Use **OBS Studio 28 or newer** on the same PC as the Cooked helper.
2. In OBS, open **Tools → WebSocket Server Settings** and tick **Enable WebSocket server**. The default port is `4455`. The studio page also shows a short reminder about this at all times.
3. If **Enable Authentication** is on in OBS, set the same password in the environment of the terminal that starts the helper, before `npm start`:

   PowerShell:

   ```
   $env:OBS_WS_PASSWORD = "your OBS WebSocket password"
   npm start
   ```

   cmd / macOS / Linux:

   ```
   OBS_WS_PASSWORD="your OBS WebSocket password" npm start
   ```

   `OBS_WS_URL` changes the address if needed (default `ws://127.0.0.1:4455`). Both names are the same as `tools/obs-stats-log.js` uses. The password is only used in memory to answer OBS's challenge; Cooked never logs it or returns it from the studio endpoints.
4. Start the helper (`npm start` in `prototype/stream-test`), sign in once on the test page if you haven't, and open `http://127.0.0.1:5280/studio`.
5. Press **Connect** (or go straight to **Set up scenes**, which connects first).

The studio page shows whether OBS is connected, the current scene, whether the stream is live, the saved delays, and any warning that OBS could not apply them. If OBS is closed, `GET /api/studio` still answers promptly with `obs.connected: false` and a plain error message.

When the helper starts it makes a best-effort connection to OBS (bounded timeout) without waiting for the studio page, and checks again every 30 seconds while disconnected. That restores the overlay card for whatever scene OBS is on and reapplies the saved delays as soon as OBS is reachable, including when OBS starts after the helper. If OBS is only opened much later, the first connection matches the card and delays; until then a card scene loaded only by `/overlay` shows no card.

If the settings file is present but not valid JSON, Cooked reads defaults for display but leaves the file and never writes over it; `/camera` and the studio ask you to fix or delete the file so hand-written settings like your TURN server are not lost. The studio reports this as `settingsError` and shows it on the page. While the settings file is invalid, **Connect** still connects to OBS but does not apply any offsets (so the default 165/0 are never written to OBS), **Set up scenes** and **Apply delays** refuse with a clear 500 error before touching OBS or the file, and saving an overlay name or handles refuses instead of writing; changing only the scene card still works in memory.

## What "Set up scenes" creates

Cooked owns only things whose names start with `Cooked: `. Running **Set up scenes** again updates Cooked's own scenes, sources, layout, filters and delays and never deletes anything. It never renames, removes or edits your own scenes, sources, filters or overlays.

Scenes:

| Scene | What is in it |
| --- | --- |
| `Cooked: Game` | The game stream, the phone camera in the top-right corner, and the overlay on top (live; no scene card) |
| `Cooked: Camera` | The phone camera full-frame (1920 × 1080) |
| `Cooked: Starting Soon` | The overlay, showing the Starting Soon scene card whenever this scene is active |
| `Cooked: Be Right Back` | The overlay, showing the Be Right Back scene card whenever this scene is active; this is the break scene |
| `Cooked: Ending` | The overlay, showing the Ending scene card whenever this scene is active |

Sources, all **Browser** sources (OBS kind `browser_source`):

| Source | URL | Size | Settings |
| --- | --- | --- | --- |
| `Cooked: Game Stream` | `http://127.0.0.1:5280/obs` | 1920 × 1080, custom 60 fps | Control audio via OBS **on**, Shutdown source when not visible **off**, Refresh browser when scene becomes active **off** |
| `Cooked: Phone Camera` | the OBS link from `cameraLinks()` for the server-held camera pair (the same link `/camera` shows, with your TURN server if set) | 1280 × 720 | Control audio via OBS **off**, shutdown and refresh **off** |
| `Cooked: Overlay` | `http://127.0.0.1:5280/overlay` | 1920 × 1080 | Control audio via OBS **off**, shutdown and refresh **off** |

The port in the URLs is the helper's `PORT` (`COOKED_PORT`, default `5280`).

Layout on the 1920 × 1080 canvas (OBS scene item index 0 is the bottom layer):

| Scene | Item | Position (px) | Scale | Result |
| --- | --- | --- | --- | --- |
| `Cooked: Game` | `Cooked: Game Stream` | 0, 0 | 1.0 | 1920 × 1080, bottom layer (index 0) |
| `Cooked: Game` | `Cooked: Phone Camera` | 1400, 40 | 0.375 | 480 × 270, top-right corner, 40 px from the top and right edges (index 1) |
| `Cooked: Game` | `Cooked: Overlay` | 0, 0 | 1.0 | 1920 × 1080 transparent, top layer (index 2) |
| `Cooked: Camera` | `Cooked: Phone Camera` | 0, 0 | 1.5 | 1920 × 1080 full-frame |
| card scenes | `Cooked: Overlay` | 0, 0 | 1.0 | 1920 × 1080 transparent |

The overlay's camera frame is drawn at the same rectangle as the camera source in `Cooked: Game` (x 1400, y 40, 480 × 270), from the shared constants in `public/overlay-layout.js`.

If the camera pair was changed on `/camera`, run **Set up scenes** again to update `Cooked: Phone Camera`'s URL; the old link has stopped working. If you set or change a TURN server, run it again too so OBS gets the new camera link.

## Sync delays

The **Game delay** and **Camera delay** controls take whole milliseconds from 0 to 5000 and save to the local settings file (`offsets.gameMs`, `offsets.cameraMs`). Defaults are **165 ms** for the game and **0 ms** for the camera (the Dec 31 measurement in [Phone camera in OBS](phone-camera.md)). Junk, negative, fractional or out-of-range values are refused and nothing is saved.

**Apply delays** writes both picture and sound for the same source together, so the game's own lip-sync never breaks:

- a **Render Delay** filter named `Cooked: Sync delay` on the source (OBS filter kind `gpu_delay`, setting `delay_ms`), and
- the source's **Audio Sync Offset** set to the same number (`SetInputAudioSyncOffset`; OBS's positive offset delays audio, matching Render Delay delaying picture).

One control per source: `Cooked: Game Stream` gets the game delay and `Cooked: Phone Camera` gets the camera delay. Saved delays are applied automatically when the studio connects to OBS and whenever the preset is built, so the preset starts with your saved values; the 2.5-second status poll does not reapply them. If OBS isn't connected when you press **Apply delays**, the values are saved and say they will apply on connect. OBS's own Render Delay slider shows 0–500 ms; the filter itself stores the number Cooked sets through obs-websocket, and Cooked limits it to 0–5000 ms.

If OBS refuses an offset (for example because a filter named `Cooked: Sync delay` already exists on that source with a different kind), the connection stays up and the warning appears as `offsetError` in the studio status and on the page. **Apply delays** still saves the values and answers `{ ok: true, offsets, applied: false, error }` instead of failing the request; fix or remove the clashing filter and apply again to clear the warning.

## Overlay controls

The overlay is an ordinary transparent Browser Source page at `http://127.0.0.1:5280/overlay`. It polls `GET /api/overlay` every 500 ms and updates in place, with no external assets or fonts and no page reloads. All text is inserted as text, never as HTML.

- **Scene cards** — **None / Live**, **Starting soon**, **Be right back**, **Ending**. A card fills the screen and sits on top of the lower third and camera frame. Scene and card stay in step:
  - Switching OBS to `Cooked: Starting Soon`, `Cooked: Be Right Back` or `Cooked: Ending` shows the matching card full-screen. Switching to any other scene (including `Cooked: Game` and `Cooked: Camera`) clears the card to none. The lower third and camera frame are left as they are.
  - This works from the studio page, from `POST /api/studio/scene`, and when you switch scenes in OBS itself: Cooked listens for OBS's `CurrentProgramSceneChanged` event and updates the card, and connecting to OBS matches the card to the scene OBS is already on.
  - On the studio page, pressing **Starting soon**, **Be right back** or **Ending** switches OBS to the matching Cooked card scene (and shows that card). Pressing **None / Live** clears the card and, if OBS is on a Cooked card scene, returns to `Cooked: Game`; on any other scene it only clears the card.
  - The card buttons call `POST /api/studio/card`, which reads OBS's live current scene at that moment (not a possibly stale page poll), changes the card and switches the scene together, and restores the previous card with an error if the scene switch fails. **None / Live** also works when OBS is unreachable: it clears the card without switching.
  - The scene buttons in the Scenes section still switch to any scene directly; the card follows the scene.
- **Lower third** — a name and handles at the bottom left. Typing saves the text (trimmed, control characters stripped, 60 characters for the name and 80 for handles) in the local settings file as `overlay.name` and `overlay.handles`. **Show lower third** / **Hide lower third** toggles it.
- **Camera frame** — a separate toggle for a border and a name tag around the phone camera in `Cooked: Game`. The tag uses the lower-third name; it is hidden when the name is empty. The frame is hidden while a full-screen card covers it.

The card, visibility and frame toggles live in the helper's memory, so they reset on a helper restart; the name and handles are remembered.

## Keeping your own OBS overlays

Cooked's preset only manages `Cooked: …` scenes, sources and the `Cooked: Sync delay` filters. Everything else is left alone:

- Your own scenes, sources, filters, audio settings and other overlays keep working, and adding/removing them is never undone by **Set up scenes**.
- Your own sources placed in a `Cooked:` scene are left in place and stay above Cooked's layers (Cooked puts its layers at indices 0, 1 and 2).
- `Cooked: Overlay` is an ordinary Browser Source. You can move, resize, hide, lock or remove it in OBS and use your own overlay instead. You can also leave it in place and put your own overlay sources above it.
- If you replace it, the studio's overlay buttons still update `/api/overlay`; point your replacement at that page or ignore the controls.
- Nothing in Cooked deletes a scene or source. Remove any `Cooked: …` items by hand in OBS if you no longer want them.

## Endpoints

All routes are JSON and local-only, with the same Host/Origin checks as the rest of the helper.

| Route | Body | Response |
| --- | --- | --- |
| `GET /api/studio` | — | `{ obs: { connected, url, error }, stream: { active, reconnecting, timecode, durationMs, congestion, bytes, skippedFrames, totalFrames }, currentScene, scenes, ownedScenes, offsets: { gameMs, cameraMs }, offsetError, settingsError, filter: { name, kind } }`; `offsetError` and `settingsError` are strings or `null` |
| `POST /api/studio/connect` | `{}` | `{ ok: true, ...studio status }`; connects if needed and reapplies saved delays (a failed delay shows in `offsetError`, the connection stays up; with invalid settings it does not apply offsets and `settingsError` is set) |
| `POST /api/studio/preset` | `{}` | `{ ok: true, scenes, sources, offsets, offsetError, filter }`; connects if needed; 500 with a clear error before touching OBS when the settings file is invalid or the camera/TURN link is invalid (and no new camera pair is saved) |
| `POST /api/studio/offsets` | `{ gameMs, cameraMs }` (either may be omitted) | `{ ok: true, offsets, applied, error? }`; values are saved first; when OBS rejects an apply, `applied` is `false` and `error` explains why; 400 on invalid values; 500 before saving when the settings file is invalid |
| `POST /api/studio/scene` | `{ scene }` | `{ ok: true, currentScene }`; also sets the overlay card to match the scene (a card on a Cooked card scene, `none` on other scenes) |
| `POST /api/studio/card` | `{ card }` (`none`, `starting-soon`, `be-right-back`, `ending`) | `{ ok: true, card, currentScene, sceneSwitched }`; reads OBS's fresh current scene, sets the card and switches the matching card/Game scene together; restores the previous card and returns the error if the scene switch fails; 400 on an invalid card |
| `POST /api/studio/stream/start` | `{}` | `{ ok: true, stream }`; 409 `OBS is already streaming.` when already live |
| `POST /api/studio/stream/stop` | `{}` | `{ ok: true, stream }`; 409 `OBS is not streaming.` when already stopped |
| `GET /api/overlay` | — | `{ card, lowerThird: { visible, name, handles }, frame: { visible } }` |
| `POST /api/overlay` | any part of the overlay state | the updated overlay state; 400 on invalid values; 500 without writing when saving name/handles and the settings file is invalid (a card-only change still works in memory) |

Settings used: `offsets.gameMs`, `offsets.cameraMs`, `overlay.name`, `overlay.handles`, `turn.url`, `turn.username`, `turn.credential` in the local settings file (see [Phone camera in OBS](phone-camera.md) for its path). Environment used: `OBS_WS_URL`, `OBS_WS_PASSWORD`, `COOKED_PORT`, `COOKED_SETTINGS_FILE`, `COOKED_TOKEN_FILE`.

## What is tested automatically, and what to check on real OBS

Automated tests cover:

- `test/camera.test.js`: camera links with and without TURN, and refusal of bad TURN values.
- `test/qr.test.js`: golden code unchanged and versions up to 20 (666 bytes).
- `test/router.test.js`: the pages are served, including `/studio` and `/overlay`.

Request names and fields were checked against the obs-websocket v5.5.4 protocol reference (`docs/generated/protocol.md`: Hello 0, Identify 1, Identified 2, Event 5, Request 6, RequestResponse 7; `GetVersion`, `GetSceneList`, `CreateScene`, `SetCurrentProgramScene`, `GetInputList`, `CreateInput`, `SetInputSettings`, `GetSceneItemId`, `CreateSceneItem`, `SetSceneItemTransform`, `SetSceneItemIndex`, `CreateSourceFilter`, `SetSourceFilterSettings`, `SetSourceFilterEnabled`, `SetInputAudioSyncOffset`, `StartStream`, `StopStream`, `GetStreamStatus`; close code 4009 AuthenticationFailed). The Render Delay filter kind `gpu_delay` with setting `delay_ms` was checked in OBS's `plugins/obs-filters/gpu-delay.c` (locale name "Render Delay"), and the Browser Source setting keys (`url`, `width`, `height`, `fps_custom`, `fps`, `shutdown`, `restart_when_active`, `reroute_audio`, `is_local_file`) in obs-browser's `obs-browser-source.cpp`.

**Not yet verified against a real OBS in this work** — the product owner should check on Windows with the real OBS and Xbox:

1. Connecting with OBS's WebSocket server on, both without and with a password (`OBS_WS_PASSWORD`), and the clean error when the password is wrong or the server is off.
2. **Set up scenes** creates the five scenes and three Browser Sources with the names, URLs and settings above, and the game picture, camera and overlay actually load (helper running, signed in, console streaming). Check the camera is in the top-right and the overlay frame lines up with it.
3. Running **Set up scenes** twice changes nothing visually and leaves your own scenes/sources/overlays alone.
4. Delays: 165 ms game delay and 0 ms camera delay appear on the Render Delay filter and the source's Sync Offset in Advanced Audio Properties; changing them updates both; lip-sync still looks right. (OBS's filter slider shows 0–500 ms — check values in that range, and one above 500 ms if you want to rely on >500.)
5. Stream start/stop with an output configured in OBS; pressing Start while live shows "OBS is already streaming."; Stop while idle shows "OBS is not streaming."
6. Scene buttons switch OBS's program scene, including `Cooked: Be Right Back`, and switching to a card scene shows its card. Switching scenes in OBS itself also updates the card. Pressing a card button switches to the matching card scene; **None / Live** clears the card and returns to `Cooked: Game` from a card scene, even after OBS was switched in OBS's own window while the page was open.
7. Overlay buttons: each scene card fills the screen, the lower third shows/hides with name and handles, and the camera frame border and name tag appear/hide around the camera until a card covers them.
8. Delays: with a conflicting `Cooked: Sync delay` filter on a source, connecting still works and the page shows the `offsetError` warning; **Apply delays** says saved but not applied.
9. Restart the helper while OBS is on `Cooked: Be Right Back`: within a few seconds the overlay shows the Be Right Back card again without opening the studio page (and again if OBS starts after the helper, within about 30 seconds).
10. With a deliberately corrupt `settings.json`, the studio shows the settings error, Connect does not change OBS's filters or audio offsets, and Set up scenes/Apply delays refuse without changing the file.
11. The OBS view and overlay stay responsive while OBS is minimized or behind the game, as with any Browser Source.