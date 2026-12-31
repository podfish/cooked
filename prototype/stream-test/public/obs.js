// Cooked OBS view: the console's stream with nothing around it, for an OBS
// Browser Source at http://127.0.0.1:5280/obs.
//
// It starts by itself with the sign-in the helper already saved, plays sound
// without a click (OBS's browser allows that), and starts again if the stream
// drops. It never announces this PC's controllers, so the console's own
// controller stays in charge. Text shows only while there is no picture.
//
// The console streams to one window at a time. If the test page (or another
// OBS source) is playing the console, this view waits and starts once that
// stream stops, instead of cutting it off.

import { parseObsOptions } from './obs-options.js'
import { audioLeadMs, summarizeStats } from './stats.js'
import { api, connectPlayer, explain, sleep, startKeepalive, tabOwnerId, waitForConsole } from './stream-session.js'

const options = parseObsOptions(location.search)
const owner = tabOwnerId(sessionStorage)

const messageEl = document.getElementById('message')
const statsEl = document.getElementById('stats')
const streamEl = document.getElementById('stream')

if (options.background === 'transparent') {
    document.documentElement.classList.add('transparent')
}

// How long a stream may take from "console ready" to playing, and how long a
// "disconnected" link may stay that way before this view starts over.
const CONNECT_TIMEOUT_MS = 30 * 1000
const DISCONNECTED_GRACE_MS = 10 * 1000

let current
let statsTimer
let lastRaw

function show(text) {
    messageEl.textContent = text || ''
    messageEl.hidden = !options.text || !text
    if (text) {
        report(text)
    }
}

// The player logs the console's own messages and its channels opening and
// closing. OBS keeps none of that, so pass those lines to the helper too.
const playerLog = console.log.bind(console)
const PLAYER_LINES = /Received json|Channel state changed|onClose|onClosing|Got close channel|Got error channel/
console.log = (...args) => {
    playerLog(...args)
    const first = String(args[0] ?? '')
    if (first.startsWith('xCloudPlayer') && PLAYER_LINES.test(first)) {
        let detail = ''
        try {
            detail = args.slice(1).map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
        } catch {
            detail = ''
        }
        sendLog('player', first.replace(/^xCloudPlayer\s*/, '') + ' ' + detail)
    }
}

// OBS doesn't keep the page's own log, so the helper's window shows it.
function report(text) {
    playerLog('[cooked obs]', text)
    sendLog('obs', text)
}

function sendLog(view, text) {
    fetch('/api/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ view, message: text }),
    }).catch(() => {})
}


async function signedIn() {
    for (;;) {
        const s = await api('GET', '/api/status')
        if (s.state !== 'resuming') {
            return s.state === 'signed-in'
        }
        show('Loading the saved sign-in…')
        await sleep(1000)
    }
}

async function pickConsole() {
    if (options.console) {
        return options.console
    }
    const { consoles } = await api('GET', '/api/consoles')
    const usable = consoles.filter((c) => c.streaming !== false)
    const pick = usable[0] || consoles[0]
    return pick && pick.id
}

// Ends this tab's own leftover session (from before OBS reloaded the source)
// and returns a session another window is playing on the console, if any.
async function otherStream(serverId) {
    const { sessions } = await api('GET', '/api/sessions')
    let other
    for (const s of sessions.filter((x) => x.serverId === serverId)) {
        if (s.owner === owner) {
            await api('DELETE', '/api/sessions/' + s.id).catch(() => {})
        } else {
            other = other || s
        }
    }
    return other
}

// Plays one stream. Resolves with the reason it ended.
async function playOnce(serverId) {
    show('Waking the console if it is asleep…')
    await api('POST', '/api/consoles/' + encodeURIComponent(serverId) + '/wake')
    const session = await api('POST', '/api/sessions', { serverId, view: 'obs', owner })
    current = { sessionId: session.id, connected: false, stopKeepalive: () => {} }
    await waitForConsole(session.id, (state, seconds) => show('Waiting for the console (' + state + ', ' + seconds + 's)…'))
    show('Console ready. Connecting…')

    return new Promise((resolve, reject) => {
        let disconnectedTimer
        const connectTimer = setTimeout(() => resolve('did not connect within ' + CONNECT_TIMEOUT_MS / 1000 + ' seconds'), CONNECT_TIMEOUT_MS)
        // What the player tells the console each second: frames shown (the
        // console wants a report for each) and input packets sent.
        const counts = { video: '?', metadata: '?' }
        let countTimer
        let connectedAt
        const finish = (reason) => {
            clearTimeout(connectTimer)
            clearTimeout(disconnectedTimer)
            clearInterval(countTimer)
            const after = connectedAt ? ' after ' + Math.round((Date.now() - connectedAt) / 1000) + ' s' : ''
            report('Stream ' + reason + after + '. Last second: ' + counts.video + ' frames reported, ' + counts.metadata + ' input packets. ' + linkStates())
            // Ask the service what it thinks happened. The helper logs it.
            fetch('/api/sessions/' + session.id + '/service-state').catch(() => {})
            resolve(reason)
        }
        const linkStates = () => {
            const pc = current.pc
            if (!pc) {
                return ''
            }
            return 'Link ' + pc.connectionState + ', ICE ' + pc.iceConnectionState + '.'
        }

        // Counts as connected once either the player's input channel opens or
        // the browser's own link says connected, whichever comes first, so the
        // connect timer can't end a stream that is already playing.
        const markConnected = (how) => {
            clearTimeout(connectTimer)
            clearTimeout(disconnectedTimer)
            if (current.connected) {
                return
            }
            current.connected = true
            connectedAt = Date.now()
            countTimer = setInterval(() => {
                report('Still playing: ' + counts.video + ' frames reported, ' + counts.metadata + ' input packets in the last second. ' + linkStates())
            }, 10000)
            current.stopKeepalive()
            current.stopKeepalive = startKeepalive(session.id)
            show('')
            report('Stream playing (' + how + ')')
            playSound()
            startStats()
        }

        connectPlayer({
            sessionId: session.id,
            elementId: 'stream',
            gamepadsEnabled: false,
            onCreated: (created) => {
                current.player = created.player
                current.gamepads = created.gamepads
                current.pc = created.pc
                try {
                    const bus = created.player.getEventBus()
                    bus.on('fps_video', (e) => { counts.video = e.fps })
                    bus.on('fps_metadata', (e) => { counts.metadata = e.fps })
                } catch {
                    // Older player without these events: counts stay '?'.
                }
            },
            onPeerConnection: (pc) => {
                pc.addEventListener('connectionstatechange', () => {
                    if (pc.connectionState === 'connected') {
                        markConnected('browser link connected')
                    }
                })
            },
            onConnectionState: (state) => {
                if (state === 'connected') {
                    markConnected('player input channel open')
                } else if (state === 'disconnected') {
                    // WebRTC links often come back from "disconnected" by themselves.
                    clearTimeout(disconnectedTimer)
                    disconnectedTimer = setTimeout(() => finish('lost'), DISCONNECTED_GRACE_MS)
                } else if (state === 'failed' || state === 'closed') {
                    finish(state === 'failed' ? 'could not reach the console' : 'ended')
                }
            },
        }).catch(reject)
    })
}

// OBS's browser lets pages play sound without a click. If a browser blocks it
// anyway, say how to start it.
function playSound() {
    for (const el of streamEl.querySelectorAll('video, audio')) {
        el.muted = false
        el.play().catch((error) => {
            console.warn('[cooked obs] Sound blocked:', error)
            show('Sound is blocked. In OBS, right-click the source, choose Interact and click the picture once.')
        })
    }
}

document.addEventListener('click', () => {
    show('')
    playSound()
})

async function endCurrent() {
    clearInterval(statsTimer)
    statsEl.hidden = true
    if (!current) {
        return
    }
    const ending = current
    current = undefined
    ending.stopKeepalive()
    try { ending.gamepads?.stop() } catch { /* channel already closed */ }
    try { ending.player?.close() } catch { /* already closed */ }
    await api('DELETE', '/api/sessions/' + ending.sessionId).catch(() => {})
    streamEl.replaceChildren()
}

function startStats() {
    if (!options.stats && !options.log) {
        return
    }
    statsEl.hidden = !options.stats
    lastRaw = undefined
    let tick = 0
    clearInterval(statsTimer)
    statsTimer = setInterval(async () => {
        const pc = current && current.pc
        if (!pc) {
            return
        }
        const out = summarizeStats(await pc.getStats(), lastRaw)
        lastRaw = out._raw
        const lead = audioLeadMs(out)
        tick += 1
        if (options.log && tick % 10 === 0) {
            sendStats(out, lead)
        }
        if (!options.stats) {
            return
        }
        statsEl.textContent = [
            'picture  ' + (out.width ? out.width + 'x' + out.height + ' @ ' + out.fps + ' fps' : 'waiting'),
            'data     ' + (out.kbps !== undefined ? (out.kbps / 1000).toFixed(1) + ' Mbps' : '…'),
            'rtt      ' + (out.rttMs ?? '…') + ' ms',
            'dropped  ' + (out.dropped ?? '…') + ' frames',
            'buffers  video ' + (out.jitterMs ?? '…') + ' ms, sound ' + (out.audioJitterMs ?? '…') + ' ms',
            'sound    ' + (lead === undefined ? '…' : lead >= 0 ? lead + ' ms ahead of picture (browser only)' : -lead + ' ms behind picture (browser only)'),
        ].join('\n')
    }, 1000)
}

// For the OBS quality check: the helper writes these to a CSV file.
function sendStats(out, lead) {
    fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            width: out.width, height: out.height, fps: out.fps, kbps: out.kbps, rttMs: out.rttMs, dropped: out.dropped,
            videoBufferMs: out.jitterMs, soundBufferMs: out.audioJitterMs, soundLeadMs: lead,
            videoLost: out.videoLost, nacks: out.nacks, keyframeAsks: out.keyframeAsks,
        }),
    }).catch(() => {})
}

window.addEventListener('pagehide', () => {
    if (current) {
        fetch('/api/sessions/' + current.sessionId, { method: 'DELETE', keepalive: true }).catch(() => {})
    }
})

async function main() {
    let delay = 2000
    for (;;) {
        try {
            if (!(await signedIn())) {
                show('Not signed in. Sign in on the test page at ' + location.origin + ' and this view starts by itself.')
                await sleep(5000)
                continue
            }
            const serverId = await pickConsole()
            if (!serverId) {
                show('No console found on this account. Check that remote features are on.')
                await sleep(10000)
                continue
            }
            const other = await otherStream(serverId)
            if (other) {
                show((other.view === 'obs' ? 'Another OBS source' : 'The test page') + ' is playing this console. Stop it there and this view starts by itself.')
                await sleep(5000)
                continue
            }
            show('Starting the stream…')
            const reason = await playOnce(serverId)
            delay = current && current.connected ? 2000 : Math.min(delay * 2, 30000)
            show('Stream ' + reason + '. Starting again…')
        } catch (error) {
            delay = Math.min(delay * 2, 30000)
            show('Stream did not start: ' + explain(error) + '. Trying again…')
        }
        await endCurrent()
        await sleep(delay)
    }
}

main()
