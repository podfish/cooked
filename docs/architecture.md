# Cooked architecture

Status: design only. Nothing here is built yet.

One upload leaves the PC and reaches every platform, while the player sits on the couch watching the TV. Cooked takes the console's own remote play stream rather than capturing a window.

## Diagram

```mermaid
flowchart LR
    subgraph Room["Living room"]
        Xbox["Xbox console<br/>remote play on<br/>wired or 5 GHz"]
        TV["TV<br/>you play here"]
        Phone["Phone camera<br/>VDO.Ninja"]
    end

    subgraph PC["Streaming PC"]
        Player["Cooked player<br/>console stream<br/>no screen capture"]
        OBS["OBS Studio<br/>16:9 and 9:16 canvases<br/>sync offsets"]
        Studio["Cooked studio<br/>control panel + combined chat"]
    end

    subgraph Server["Self-hosted VPS"]
        Relay["Relay<br/>Restreamer / nginx-rtmp<br/>copies one encode"]
        SignIn["Cooked sign-in service<br/>OAuth tokens, ingest URLs"]
    end

    subgraph Out["Platforms"]
        Twitch["Twitch<br/>key via API"]
        YouTube["YouTube<br/>broadcast via API"]
        Facebook["Facebook<br/>URL via API"]
        Kick["Kick<br/>pasted key"]
        TikTok["TikTok<br/>pasted key, 9:16"]
    end

    Xbox -- HDMI --> TV
    Xbox -- "WebRTC" --> Player
    Player -- "Browser Source" --> OBS
    Phone -- WebRTC --> OBS
    Studio -- "obs-websocket v5" --> OBS
    Studio -- "go live" --> SignIn
    OBS -- "RTMP 16:9" --> Relay
    OBS -. "RTMP 9:16" .-> Relay
    SignIn -- "keys" --> Relay
    Relay --> Twitch
    Relay --> YouTube
    Relay --> Facebook
    Relay --> Kick
    Relay -.-> TikTok

    classDef cooked fill:#e7f1fb,stroke:#2f6fb3,stroke-width:2px;
    class Player,Studio,SignIn cooked;
```

Shaded boxes are the parts Cooked builds. Dashed lines are the second, vertical stream for TikTok.

## Components

| Component | Runs on | Job |
| --- | --- | --- |
| Cooked player | PC | Signs in with the user's Xbox account, finds the console, and receives the remote play stream over WebRTC using [xbox-xcloud-player](https://github.com/unknownskl/xbox-xcloud-player). Hands video and audio to OBS. |
| OBS Studio | PC | Mixes the console stream, the phone camera and overlays on a 16:9 canvas, plus a 9:16 canvas through Aitum Vertical. Encodes once per canvas. |
| Cooked studio | PC | Drives OBS over obs-websocket v5: builds scenes, switches them, sets sync offsets, points the output at the relay, starts and stops the stream. Shows combined chat. |
| Relay | VPS | Takes the 16:9 and 9:16 streams and pushes copies to each platform, so the home upload carries two streams no matter how many platforms are added. |
| Cooked sign-in service | VPS | Keeps each platform's OAuth tokens and fetches or creates the ingest URL before going live. |

## Capture routes

| Route | How the game reaches OBS | What can break it | Role |
| --- | --- | --- | --- |
| 1. Cooked player | The library's player in an OBS Browser Source at first; later a native WebRTC receiver feeding OBS | A Microsoft change to the streaming service, until the library catches up | Default |
| 2. Greenlight app | Window capture of [Greenlight](https://github.com/unknownskl/greenlight) | The same as route 1, since it uses the same library | Fallback for a bug in Cooked's player |
| 3. Xbox app | Window and app audio capture of Microsoft's Xbox app | Changes to Microsoft's own app | Last resort if Microsoft breaks the library |

## A/V sync

The remote play stream runs behind the TV, and the phone camera has its own delay. Cooked delays whichever video runs ahead (OBS Render Delay filter) and shifts its audio to match (`SetInputAudioSyncOffset`). An idea for auto-sync: line up the game sound the phone mic hears from the TV with the game audio from the stream, and set the offset from that.

## Bandwidth

At 1440p60 and about 10 Mbps, each platform output costs roughly 4.5 GB of relay outbound per hour. For example, a VPS with 2 TB of monthly outbound allows about 148 hours a month for three platforms or 220 hours for two.
