# Cooked stream test

A small local page that plays your Xbox's remote play stream inside Cooked's own window. It does the same steps Greenlight does, with no screen or window capture:

1. Signs in to your Microsoft account with a code (you enter it on Microsoft's own site).
2. Lists your consoles.
3. Starts a home remote play session and plays the console's video and sound in the page.

A controller plugged into the PC also sends input, the way it does in Greenlight. The controller connected to the Xbox keeps working too.

This is a throwaway test, not the app. It uses Xbox services that are not public APIs, the same ones Greenlight and the Xbox app use, so it can break if Microsoft changes them.

## Run it on Windows

You need [Node.js](https://nodejs.org) 22 or newer, and Chrome or Edge. Remote play needs to be on for the console, as it was for the Greenlight test.

```
git clone https://github.com/podfish/cooked.git
cd cooked
cd prototype\stream-test
npm install
npm start
```

Then:

1. Open http://127.0.0.1:5280 in Chrome or Edge.
2. Press **Sign in**, open the Microsoft link it shows and enter the code.
3. Press **Start** next to your console. If it's asleep, the page wakes it first (up to a minute). This needs the console in **Sleep** power mode (Settings > General > Power options) with **remote features** on (Settings > Devices & connections > Remote features).
4. If there's no sound, press **Play sound** (browsers block sound until you click).
5. Press Ctrl+C in the terminal to stop the helper.

## What to check

- The stream plays in the page.
- The TV keeps showing the game while it plays.
- Delay: compare the TV and the PC by eye. The Checks box also shows the network round trip and the buffer delay.
- Sound plays on the PC.
- Controllers: the console's own controller stays in charge by default, even if you turn it on after the stream starts. Tick **Use this PC's controller** to play with a controller on this PC (press a button on it once); untick it, or press **Disconnect this PC's controller**, to hand control back. Each new stream starts with the box unticked.
- The console ends a stream after about a minute (reason KickForNoClientConnection) if no controller was ever announced to it. So at the start the page announces controller 0 and removes it straight away, which keeps the stream up without taking over from the console's controller. `?pad0=1` announces it and leaves it (it still gets no input); `?pad0=0` announces nothing, for comparison.
- Xbox button on this PC's controller: Windows Game Bar takes it, so hold **View** and **Menu** together, or press **Press the Xbox button** on the page (outside full screen). Both work while the box is ticked.
- Picture size and frame rate in the Checks box.

## Use it in OBS

The helper also serves an **OBS view** at `http://127.0.0.1:5280/obs`: the console's picture and sound with nothing around it, for an OBS Browser Source. It starts by itself with the saved sign-in.

1. Stop the stream on this page first (the console streams to one window at a time).
2. In OBS, add a **Browser** source with the URL `http://127.0.0.1:5280/obs` (or press **Copy OBS link** next to your console), 1920 × 1080, custom frame rate 60, and **Control audio via OBS** on.

Full steps, options and what to check: [The console stream in OBS](../../docs/obs-browser-source.md).

## Phone camera

The helper also serves **http://127.0.0.1:5280/camera**, with a link for your phone and a link for OBS, so your phone's front camera joins the scene with no app. Steps and how to measure its delay: [Phone camera in OBS](../../docs/phone-camera.md).

## If the picture is missing or looks wrong

- **Sound plays but the picture stays black:** the page asks the console for H.264 first, which fixed this on Dec 30 2026. The TV being off is not the cause: the stream showed picture and sound with the TV off. If it still happens, note what Checks shows under *Video codec*, try `?codec=any` (the browser's own codec order) and tell us which one shows a picture.
- **Text or menus draw over leftovers of earlier screens** (seen with the Xbox guide open over a game): stop the stream and start it again; it cleared after a few tries on Dec 30 2026. If it keeps happening, open the page with one of these and see whether it draws cleanly:
  - `http://127.0.0.1:5280/?h264=4d` asks for the Main profile.
  - `http://127.0.0.1:5280/?h264=64` asks for the High profile.
  - Without either, the page usually gets Baseline (`42001f` in Checks), which is officially too low a level for 1080p at 60 fps.
- **What to look at in Checks:** *Video codec* shows the H.264 profile and the decoder; *Video loss* shows lost and resent video. Loss points at the network, no loss points at decoding.
- Tell us which setting drew cleanly, so it can become the default.

## PC on a different network from the Xbox

If the PC and the Xbox are on different subnets (for example a laptop on one Wi-Fi network and the Xbox on a wired VLAN), two things have to be in place, or the page stays on "Connecting to the console…":

1. **A firewall rule to the Xbox's own zone.** Allow UDP from the PC to the Xbox's address, and make the rule's destination the firewall zone the Xbox's network actually belongs to. On OpenWrt, check which zone holds the Xbox's interface before you pick it; a rule aimed at the wrong zone matches nothing. Replies must come back from the Xbox's own address, not a masqueraded one.
2. **Share this PC's local address.** Open **PC on a different network from the Xbox?** under the console list and press **Share this PC's local address** before you press Start. The browser hides the PC's local address unless the page may use the microphone; the page asks once and closes the microphone straight away. Checks should then show real host addresses under "Your side offered" instead of "hidden by browser".

For a step-by-step walk-through (finding the right zone, `tcpdump`, masquerade), see [PC and console on different networks](../../docs/troubleshooting/pc-and-console-on-different-networks.md). The page links to it when the network link fails.

The Checks box helps here: "Network link" shows whether the two sides found each other, and "Paths tried" shows how many routes were tried and how they ended.

## Where sign-in is kept

The sign-in is saved outside the repo, in your user profile:

- Windows: `%APPDATA%\Cooked\xbox-tokens.json`
- Mac: `~/Library/Application Support/Cooked/xbox-tokens.json`
- Linux: `~/.config/cooked/xbox-tokens.json`

Set `COOKED_TOKEN_FILE` to use another path. **Sign out** on the page clears it. The helper listens only on 127.0.0.1 and refuses requests from other sites.

## How it works

- `server.js` is a small Node helper. Browsers can't call the Xbox streaming service directly, so the helper signs in and passes the page's requests on (start session, SDP offer, ICE candidates, keepalive).
- `lib/auth.js` signs in with [xal-node](https://github.com/unknownskl/xal-node), the same library and version Greenlight uses.
- `lib/xhome.js` calls the home streaming service. The request shapes follow Greenlight 2.4.2.
- `public/app.js` plays the stream with [xbox-xcloud-player](https://github.com/unknownskl/xbox-xcloud-player) 0.2.11, the version Greenlight ships.

Run the tests with `npm test` and the linter with `npm run lint`.

## Credits and licenses

This test reuses work by [unknownskl](https://github.com/unknownskl) (Jim Kroon), author of Greenlight:

| Project | Used for | License |
| --- | --- | --- |
| [Greenlight](https://github.com/unknownskl/greenlight) | Request shapes, device info and the Teredo candidate trick are adapted from it (see THIRD_PARTY_NOTICES.txt) | MIT |
| [xbox-xcloud-player](https://github.com/unknownskl/xbox-xcloud-player) | The player (npm dependency) | MIT according to its package.json; its repo has no LICENSE file |
| [xal-node](https://github.com/unknownskl/xal-node) | Sign-in (npm dependency) | MIT |
| [xbox-webapi-node](https://github.com/unknownskl/xbox-webapi-node) | Console list (npm dependency) | MIT |
| [ip-address](https://github.com/beaugunderson/ip-address) | Teredo address decoding (npm dependency) | MIT |

Cooked itself is MIT licensed; see [LICENSE](../../LICENSE).
