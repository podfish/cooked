# OBS quality check (10 minutes)

Does the console stream hold up in OBS over a real session? This check answers that for issue #3: lip-sync, drift, CPU and dropped frames. Run it on the streaming PC (SAURON), on the same network as the Xbox.

Two logs do the counting, so you only need eyes and ears for lip-sync:

- **OBS's own numbers** (CPU, missed and skipped frames) from `npm run obs-log`, through obs-websocket.
- **The browser's numbers** (frame rate, data rate, dropped frames, sound buffer against picture buffer) from the OBS view opened with `log=1`.

Both go to `prototype/stream-test/logs/` as CSV files. That folder is never committed.

## Before you start

1. Pull the latest code and start the helper:
   ```
   cd cooked\prototype\stream-test
   git pull
   npm install
   npm start
   ```
2. In OBS: **Tools → WebSocket Server Settings**, tick **Enable WebSocket server**. Note the password if authentication is on.
3. In the Cooked browser source's properties, add `log=1` to the URL, for example `http://127.0.0.1:5280/obs?log=1`. Press **Refresh cache of current page**. Nothing changes on screen.
   In the same properties, make sure **Shutdown source when not visible** is **unticked**. If it's ticked, hiding the source at minute 2 ends the stream and the run has to start over.
4. Open **Docks → Stats** in OBS.
5. In a second terminal, start the OBS logger:
   ```
   cd cooked\prototype\stream-test
   $env:OBS_WS_PASSWORD = "your OBS websocket password"
   npm run obs-log
   ```
   It says "Connected to OBS" and prints a line every 5 seconds.
6. Pick a game with a clear sound-and-picture moment you can repeat: a menu click, a jump, a gunshot.

## The run

Type the word in the logger window and press Enter at each step. That labels the log lines.

You can run it all sitting at SAURON, playing from the OBS preview. Minutes 2 to 4 need no playing: pause the game or leave it on a menu.

| Minute | Do this | Type |
| --- | --- | --- |
| 0 | Source showing, OBS in front. **Start Recording**. Do the sound-and-picture moment a few times. | `shown` |
| 1 | **Stop Recording**. Pause the game or go to a menu, and leave it there. | |
| 2 | Hands off. Hide the source (eye icon) for one minute. | `hidden` |
| 3 | Hands off, same paused screen. Show the source again for one minute. | `idle` |
| 4 | Optional: minimize OBS for one minute, still paused. | `minimized` |
| 5 | Bring OBS back and play again. **Start Recording**, do the moment, **Stop Recording**. | `shown` |
| 6 to 9 | Keep playing. | |
| 10 | **Start Recording**, do the moment again, **Stop Recording**. Press Ctrl+C in the logger. | |

Compare `hidden` with `idle` for CPU: both are the same paused screen, so the only difference is whether the source is showing.

Ctrl+C prints a table: average and highest CPU, missed frames and skipped frames for each word you typed.

## Lip-sync and drift

Play the three recordings (minutes 0, 5 and 10). For each one:

- Does the sound land with the picture, early or late?
- Roughly how much: in step, about a frame (17 ms), or clearly off (100 ms or more)?

If it's off by the same amount every time, that's a fixed offset; set **Sync Offset** in **Advanced Audio Properties** and note it. If it gets worse from minute 0 to minute 10, that's drift.

The `soundLeadMs` column in the browser log is a hint only: the browser's sound buffer minus its picture buffer. It leaves out OBS's own audio buffering.

## Results

Copy this into a comment on issue #3, or send it in the task thread.

| Check | Result |
| --- | --- |
| Lip-sync at 0 min | |
| Lip-sync at 5 min | |
| Lip-sync at 10 min | |
| Sync Offset needed | |
| CPU, playing with source shown (avg / max) | |
| CPU, paused, source hidden (avg / max) | |
| CPU, paused, source shown (avg / max) | |
| CPU, paused, OBS minimized (avg / max, optional) | |
| Frames missed (rendering lag), whole run | |
| Frames skipped (encoding lag), whole run | |
| Browser dropped frames (last `dropped` value) | |
| Stream drops or restarts during the run | |

Also attach the two CSV files from `logs/` if you can.

## Notes

- With **Shutdown source when not visible** unticked, hiding the source doesn't stop it: the browser keeps playing. So "hidden" measures the cost of a hidden but running source.
- CPU in the logger is OBS as a whole. The `obs-browser-page` processes in Task Manager are the browser source on its own, if you want that split.
- Skipped frames only count while OBS is recording or streaming.
- **Picture freezes but sound keeps going:** look at the browser log around that time. A rise in `videoLost` or `nacks` followed by a rise in `keyframeAsks` means video packets were lost and the browser waited for a fresh full frame from the console. No loss there points at decoding or OBS instead.

## Results: Dec 31, 2026 (SAURON, Xbox on the same wired LAN)

Two runs on SAURON (i9-14900KF, RTX 4070 Ti, NVENC), with OBS from the Microsoft Store and the stream at 1080p60. The game was GTA, and the sync moment was a truck's backfire (a flame and a bang).

| Check | Run 1 | Run 2 |
| --- | --- | --- |
| Lip-sync at 0, 5 and 10 min | Good in all three recordings | Good |
| Drift over the run | None seen | None seen |
| Sync Offset needed | No | No |
| Frames missed (rendering lag) | 0 | 0 |
| Frames skipped (encoding lag) | 0 | 0 |
| OBS CPU, any phase | 0.2 to 0.5% | 0.2 to 0.4% |
| Picture freezes | One of about 4 s near the start of the last recording; sound kept playing | None |
| Browser log | Not written (source not on `log=1`) | About 9 min, see below |

Browser log, run 2: 1920 × 1080 at 59 to 61 fps throughout, about 17 Mbps from the console, round trip 0 to 2 ms on the LAN, no dropped frames, no lost video packets and no resends. The browser asked the console for a fresh full frame twice in 9 minutes, without any loss. Sound ran about 20 ms behind the picture inside the browser, which is under one and a half frames and in line with what was heard.

What this means:

- The OBS view holds up over a 10-minute session on the streaming PC. Lip-sync needs no offset.
- OBS's own CPU barely moves, because the browser source decodes in separate `obs-browser-page` processes and NVENC encodes on the GPU. The cost of showing versus hiding the source wasn't measured; it would show in those processes in Task Manager.
- The run 1 freeze isn't explained. Run 1 had no loss columns. If it happens again, check `videoLost`, `nacks` and `keyframeAsks` around that time.
- The console stream comes in at about 17 Mbps on the LAN. That is inbound to the streaming PC only and doesn't touch the relay's outbound budget.
