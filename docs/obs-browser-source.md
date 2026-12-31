# The console stream in OBS (prototype test 4)

This test puts the Xbox's remote play stream into OBS as a **Browser Source**, straight from Cooked's own player. Nothing is captured from the screen or a window.

The stream test helper serves a second page for this, the **OBS view**, at `http://127.0.0.1:5280/obs`. It shows the console's picture and nothing else: no buttons, no Checks box, a black background. It starts by itself with the sign-in the helper already saved, plays sound without a click, and starts again if the stream drops.

It's untested against a real console so far.

## Before you start

- Run OBS on the same PC as the helper, on the same home network as the Xbox. (A PC on a different subnet: see [Different network from the Xbox](#different-network-from-the-xbox) below.)
- Start the helper first (`npm start` in `prototype/stream-test`). OBS loads the page from it, so if the helper isn't running the source stays blank. Start the helper, then press **Refresh cache of current page** in the source's properties.
- Sign in once on the test page at `http://127.0.0.1:5280` if you haven't yet. The OBS view uses that saved sign-in.
- **Stop the stream on the test page** (press **Stop stream**, or close the tab). The console streams to one window at a time. See [One stream at a time](#one-stream-at-a-time).

## Add the source

1. Optional: on the test page, press **Copy OBS link** next to your console. That link picks the console by its ID. Without it, `http://127.0.0.1:5280/obs` uses the first console on your account that has remote play on.
2. In OBS, under **Sources**, press **+** and choose **Browser**. Name it something like `Xbox (Cooked)`.
3. Set these properties:

   | Property | Set to |
   | --- | --- |
   | Local file | Off |
   | URL | The link from step 1, or `http://127.0.0.1:5280/obs` |
   | Width / Height | `1920` / `1080` |
   | Use custom frame rate | On, `60` (match your OBS canvas frame rate) |
   | Control audio via OBS | **On**, so the sound goes into OBS's mixer |
   | Custom CSS | Leave the default, or clear it. Either works. |
   | Shutdown source when not visible | Off (on would end the stream when you switch scenes) |
   | Refresh browser when scene becomes active | Off (on would restart the stream on every scene switch) |

4. Press **OK**. The picture should show within about 10 to 20 seconds. While it starts, a short line of text in the bottom left says what it's waiting for. That text disappears once the picture plays.
5. Check **Settings → Advanced → Sources → Enable Browser Source Hardware Acceleration** is on (it is by default). If you change it, restart OBS.

With **Control audio via OBS** on, the stream's sound only goes to OBS, not to your speakers. Listen to the TV as usual. To hear OBS's copy, set the source's **Audio Monitoring** to **Monitor and Output** in **Advanced Audio Properties**.

### Address options

Add these to the end of the URL, after `?` (or `&` if the link already has a `?`):

| Option | What it does |
| --- | --- |
| `console=<ID>` | Stream that console. **Copy OBS link** adds it for you. |
| `stats=1` | Small numbers in the top-left corner for this test: picture size and frame rate, data rate, round trip, dropped frames, and the browser's video and sound buffers. **They show on stream**, so take it off afterwards. |
| `log=1` | Sends the same numbers as `stats=1` to the helper every 10 seconds, which writes them to a CSV file. Nothing shows on stream. Used by the [OBS quality check](obs-quality-check.md). |
| `text=0` | Never show any text, even while connecting. |
| `background=transparent` | Transparent instead of black around the picture. |

Example: `http://127.0.0.1:5280/obs?console=F4001234ABCD&stats=1`

## What to check

For a timed 10-minute run with logs, use the [OBS quality check](obs-quality-check.md).

1. **Picture plays.** The source shows the game and fills the frame with nothing around it: no buttons, no text. The TV keeps showing the game.
2. **Sound plays through OBS.** In the **Audio Mixer**, the source's own meter moves with the game sound. If **Desktop Audio** moves too, you may be capturing the sound twice; the source's meter is the one that should carry it.
3. **Lip-sync.** Find a moment where sound and picture clearly line up: a menu click, a gunshot, a character talking. Record about a minute with **Start Recording**, then play the recording and watch those moments.
4. **Drift over time.** Leave it running for 5 to 10 minutes and record another minute. Compare it with the first: if sound and picture were in step at the start and aren't later, that's drift. Also try it once with OBS minimized or behind the game: one OBS user on Windows 11 reported browser source sound lagging while OBS was in the background, with **Control audio via OBS** on.
   - With `stats=1`, the last line shows how far the sound runs ahead of or behind the picture **inside the browser only**. It doesn't include OBS's own audio buffering, so use your eyes and ears as the real test.
   - If sound is off by a steady amount, set **Sync Offset** for the source in **Advanced Audio Properties** and note the number you used.
5. **CPU.** Note the CPU figure in OBS's status bar with the source showing and with it hidden. In Task Manager, the `obs-browser-page` processes are the browser source.
6. **Dropped frames.** Open **Docks → Stats**. Note **Frames missed due to rendering lag** and **Skipped frames due to encoding lag**. With `stats=1`, the `dropped` line counts frames the browser dropped before OBS got them.
7. **Controller.** The console's own controller stays in charge. The OBS view never announces this PC's controllers.
8. **One window at a time.** With OBS playing, open the test page and press **Start stream**. The page should warn you that OBS is playing the console. Press **Cancel**.

## One stream at a time

The console sends remote play to one window at a time. A second stream started for the same console most likely cuts off the first one (not confirmed for every case).

So that the test page and OBS don't fight over the console:

- The helper keeps track of which window started each stream.
- The **OBS view** never cuts off another window. If the test page (or another OBS source) is playing the console, it shows "The test page is playing this console. Stop it there and this view starts by itself," and waits. Once you stop that stream, OBS starts within about 5 seconds.
- The **test page** asks before it cuts off OBS: "OBS is playing this console now… Start here anyway?"
- If OBS reloads the source, the OBS view ends its own old stream and starts a new one.
- A stream whose window went away without saying so (OBS closed suddenly) is forgotten after about 90 seconds.

To avoid it:

- Use **one** Cooked browser source per console. To show it in several scenes, add the same source to each scene (**Add Existing**) instead of making a second one.
- Stop the stream on the test page before you open OBS, and close the test page tab while OBS plays.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| Blank source | The helper isn't running. Start it, then **Refresh cache of current page** in the source's properties. |
| "Not signed in" | Sign in on the test page at `http://127.0.0.1:5280`. The OBS view picks it up by itself. |
| "The test page is playing this console" | Stop the stream on the test page. |
| "Waiting for the console…" for a long time | The console is off or remote features are off. Same as on the test page. |
| Stream starts, then "could not reach the console" | A network path problem. Try the test page on the same PC; its Checks box shows why. |
| "Sound is blocked" | Right-click the source, choose **Interact**, and click the picture once. OBS's browser normally allows sound without a click, so tell us if you see this. |
| No sound in the mixer, but sound from the speakers | **Control audio via OBS** is off. |

## Different network from the Xbox

On the test page, a PC on a different subnet from the Xbox needs the **Share this PC's local address** step, which asks for microphone permission. OBS's browser doesn't show permission prompts, so the OBS view can't do that step. For this test, run OBS on a PC on the same network as the Xbox. The firewall side is the same as in [PC and console on different networks](troubleshooting/pc-and-console-on-different-networks.md).

## How it works

- `prototype/stream-test/public/obs.html` and `obs.js` are the OBS view. `stream-session.js` holds the stream steps it shares with the test page (start the session, wait for the console, SDP and ICE through the helper, keepalive).
- Sound: the player creates an audio element that plays as soon as the stream arrives. OBS's browser allows that without a click; with **Control audio via OBS** on, OBS takes the sound into its mixer.
- WebRTC runs inside OBS's browser (Chromium), the same as in Chrome. The page loads from `http://127.0.0.1:5280`, which browsers treat as a secure origin, so WebRTC is allowed.
- The helper lists the streams in use at `GET /api/sessions`, with which window started each (`page` or `obs`).

In the real app, Cooked will drive OBS through obs-websocket and add this source itself.
