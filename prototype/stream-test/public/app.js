// Cooked stream test page.
// Flow, as in Greenlight 2.4: sign in -> list consoles -> start a home session
// -> wait until the helper says the console is ready -> create the
// xbox-xcloud-player, exchange SDP and ICE through the helper -> keepalive.

import { summarizeCandidates, summarizeStats } from './stats.js'
import { api, connectPlayer, explain, sleep, startKeepalive, tabOwnerId, waitForConsole } from './stream-session.js'

const $ = (id) => document.getElementById(id)

const ui = {
    status: $('status'),
    networkHelp: $('network-help'),
    usePcController: $('use-pc-controller'),
    controllerHint: $('controller-hint'),
    disconnectPcController: $('disconnect-pc-controller'),
    pressXboxButton: $('press-xbox-button'),
    signin: $('signin'),
    signinStart: $('signin-start'),
    deviceCode: $('devicecode'),
    deviceCodeLink: $('devicecode-link'),
    deviceCodeCode: $('devicecode-code'),
    deviceCodeCopy: $('devicecode-copy'),
    signinError: $('signin-error'),
    consoles: $('consoles'),
    consoleList: $('console-list'),
    controls: $('controls'),
    statsBox: $('stats-box'),
    stats: $('stats'),
    stageEmpty: $('stage-empty'),
}

const owner = tabOwnerId(sessionStorage)

let player
let sessionId
let stopKeepalive = () => {}
let statsTimer
let lastStats
let iceInfo
let wakeInfo
let gamepadAnnouncements

// ---------- helper API ----------

function setStatus(text, kind = '') {
    ui.status.textContent = text
    ui.status.className = kind
}

// ---------- sign-in ----------

async function refreshStatus() {
    const s = await api('GET', '/api/status')
    ui.signin.hidden = s.state === 'signed-in' || s.state === 'resuming'
    ui.consoles.hidden = s.state !== 'signed-in' || sessionId !== undefined

    if (s.state === 'waiting-for-code' && s.deviceCode) {
        ui.deviceCode.hidden = false
        ui.signinStart.hidden = true
        const uri = s.deviceCode.verification_uri
        // Only touch the page when something changed: this runs every 2 seconds,
        // and rewriting the text would wipe a selection while you copy the code.
        if (ui.deviceCodeLink.textContent !== uri) {
            ui.deviceCodeLink.textContent = uri
        }
        // Only link to Microsoft's own sign-in page.
        if (/^https:\/\/(www\.)?microsoft\.com\//.test(uri) || /^https:\/\/login\.(live|microsoftonline)\.com\//.test(uri)) {
            ui.deviceCodeLink.href = uri
        } else {
            ui.deviceCodeLink.removeAttribute('href')
        }
        if (ui.deviceCodeCode.textContent !== s.deviceCode.user_code) {
            ui.deviceCodeCode.textContent = s.deviceCode.user_code
            ui.deviceCodeCopy.textContent = 'Copy code'
        }
        setStatus('Waiting for you to finish signing in…')
    } else {
        ui.deviceCode.hidden = true
        ui.signinStart.hidden = false
    }

    ui.signinError.hidden = !s.error
    ui.signinError.textContent = s.error || ''
    return s
}

async function pollUntilSignedIn() {
    for (;;) {
        const s = await refreshStatus()
        if (s.state === 'signed-in') {
            return
        }
        if (s.state === 'signed-out' || s.state === 'error') {
            setStatus('Not signed in.')
            return new Promise(() => {}) // wait for the button
        }
        await sleep(2000)
    }
}

ui.signinStart.addEventListener('click', async () => {
    ui.signinStart.disabled = true
    try {
        await api('POST', '/api/auth/start')
        await pollUntilSignedIn()
        await loadConsoles()
    } catch (error) {
        setStatus('Sign-in failed: ' + explain(error), 'error')
    } finally {
        ui.signinStart.disabled = false
    }
})

ui.deviceCodeCopy.addEventListener('click', async () => {
    const code = ui.deviceCodeCode.textContent.trim()
    try {
        await navigator.clipboard.writeText(code)
        ui.deviceCodeCopy.textContent = 'Copied'
    } catch {
        // Clipboard blocked: select the code so Ctrl+C works.
        window.getSelection().selectAllChildren(ui.deviceCodeCode)
        ui.deviceCodeCopy.textContent = 'Press Ctrl+C'
    }
})

$('signout').addEventListener('click', async () => {
    await api('POST', '/api/auth/signout')
    location.reload()
})

// ---------- consoles ----------

async function loadConsoles() {
    setStatus('Looking for your consoles…')
    ui.consoleList.replaceChildren()
    try {
        const { consoles } = await api('GET', '/api/consoles')
        if (consoles.length === 0) {
            setStatus('No consoles found on this account. Check that remote features are on.', 'error')
        } else {
            setStatus('Pick a console to stream.')
        }
        for (const c of consoles) {
            const li = document.createElement('li')
            const name = document.createElement('strong')
            name.textContent = c.name || c.id
            const meta = document.createElement('span')
            meta.textContent = [c.type, c.power, c.streaming === false ? 'remote play off' : ''].filter(Boolean).join(' · ')
            const button = document.createElement('button')
            button.type = 'button'
            button.textContent = 'Start stream'
            button.addEventListener('click', () => startSession(c.id, c.name))
            const obsLink = document.createElement('button')
            obsLink.type = 'button'
            obsLink.className = 'secondary'
            obsLink.textContent = 'Copy OBS link'
            obsLink.title = 'The address to paste into an OBS Browser Source for this console'
            obsLink.addEventListener('click', () => copyObsLink(c.id, obsLink))
            li.append(name, meta, button, obsLink)
            ui.consoleList.append(li)
        }
    } catch (error) {
        setStatus('Could not list consoles: ' + explain(error), 'error')
    }
}

$('consoles-refresh').addEventListener('click', loadConsoles)

async function copyObsLink(serverId, button) {
    const url = location.origin + '/obs?console=' + encodeURIComponent(serverId)
    try {
        await navigator.clipboard.writeText(url)
        button.textContent = 'OBS link copied'
    } catch {
        button.textContent = url
    }
}

// Chrome and Edge hide this PC's local address from WebRTC unless the page has
// microphone or camera permission. A console on another network segment can
// then only learn the address from incoming checks. Granting the microphone
// once makes the browser offer the real address. Nothing is recorded: the
// microphone is closed straight away.
$('reveal-address').addEventListener('click', async () => {
    const button = $('reveal-address')
    try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true })
        media.getTracks().forEach((t) => t.stop())
        button.textContent = 'Local address shared. Start the stream again.'
        button.disabled = true
    } catch (error) {
        button.textContent = 'Microphone permission was not given (' + error.name + ')'
    }
})
$('manual-form').addEventListener('submit', (event) => {
    event.preventDefault()
    const id = $('manual-id').value.trim()
    if (id) {
        startSession(id, id)
    }
})

// ---------- session ----------

async function startSession(serverId, name) {
    // The console streams to one window at a time. Starting here while OBS (or
    // another tab) plays this console cuts that stream off.
    try {
        const { sessions } = await api('GET', '/api/sessions')
        const other = sessions.find((s) => s.serverId === serverId && s.owner !== owner)
        if (other) {
            const where = other.view === 'obs' ? 'OBS' : 'another browser tab'
            if (!window.confirm(where + ' is playing this console now. The console streams to one window at a time, so starting here will cut ' + where + ' off. Start here anyway?')) {
                return
            }
        }
    } catch (error) {
        console.warn('Could not check for other streams:', error)
    }

    ui.networkHelp.hidden = true
    ui.consoles.hidden = true
    try {
        wakeInfo = undefined
        setStatus('Checking ' + name + ' is awake (this can take up to a minute if it was asleep)…')
        const power = await api('POST', '/api/consoles/' + encodeURIComponent(serverId) + '/wake')
        wakeInfo = power.woke
            ? 'was ' + power.before + ', woke in ' + power.seconds + ' s'
            : 'already on (' + power.powerState + ')'
        if (power.woke) {
            console.log('[cooked] Console woke from sleep after', power.seconds, 's')
        }
        setStatus('Asking ' + name + ' to start remote play…')
        const session = await api('POST', '/api/sessions', { serverId, view: 'page', owner })
        sessionId = session.id
        ui.controls.hidden = false
        await waitForConsole(sessionId, (state, seconds) => {
            setStatus('Waiting for the console (' + state + ', ' + seconds + 's)…')
        })
        await startPlayer()
    } catch (error) {
        setStatus('Stream did not start: ' + explain(error), 'error')
        await endSession(false)
    }
}

async function startPlayer() {
    setStatus('Console ready. Connecting the stream…')
    ui.stageEmpty.hidden = true
    iceInfo = { local: undefined, remote: undefined }

    const connection = await connectPlayer({
        sessionId,
        elementId: 'stream',
        gamepadsEnabled: ui.usePcController.checked,
        onPeerConnection: watchPeerConnection,
        onCreated: (created) => {
            player = created.player
            gamepadAnnouncements = created.gamepads
        },
        onConnectionState: (state) => {
            if (state === 'connected') {
                setStatus('Streaming. Check the TV, the delay and the sound.', 'ok')
                stopKeepalive()
                stopKeepalive = startKeepalive(sessionId)
            } else if (state === 'connecting' || state === 'new') {
                setStatus('Connecting to the console…')
            } else if (state === 'failed' || state === 'disconnected' || state === 'closed') {
                setStatus('Stream ' + state + '.', state === 'closed' ? '' : 'error')
            }
        },
    })
    iceInfo.local = summarizeCandidates(connection.iceInfo.candidates)
    iceInfo.remote = summarizeCandidates(connection.iceInfo.remote)
    // Show the Checks box now, so a stuck connection shows why.
    startStats()
}

// One line per media track, so a missing picture shows whether the console
// offered video at all, and whether any video packets arrived.
function describeTracks(pc, out) {
    const parts = pc.getTransceivers().map((t) => {
        const track = t.receiver && t.receiver.track
        const kind = track ? track.kind : (t.mid || '?')
        let text = kind + ' ' + (t.currentDirection || t.direction)
        if (track && track.muted) {
            text += ' (no data)'
        }
        if (kind === 'video' && out.videoPackets !== undefined) {
            text += ', ' + out.videoPackets + ' packets'
        }
        return text
    })
    return parts.join('; ') || 'none'
}

function watchPeerConnection(pc) {
    if (!pc) {
        return
    }
    pc.addEventListener('iceconnectionstatechange', () => {
        console.log('[cooked] Network link (ICE):', pc.iceConnectionState)
        if (pc.iceConnectionState === 'failed') {
            setStatus('Could not reach the console over the network. See Checks for the addresses tried.', 'error')
            ui.networkHelp.hidden = false
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
            ui.networkHelp.hidden = true
        }
    })
    pc.addEventListener('connectionstatechange', () => {
        console.log('[cooked] Peer connection:', pc.connectionState)
    })
}

async function endSession(callStop = true) {
    stopKeepalive()
    stopKeepalive = () => {}
    clearInterval(statsTimer)
    if (gamepadAnnouncements) {
        gamepadAnnouncements.stop()
        gamepadAnnouncements = undefined
    }
    // Every stream starts with the console's own controller in charge.
    if (ui.usePcController.checked) {
        ui.usePcController.checked = false
        ui.usePcController.dispatchEvent(new Event('change'))
    }
    if (player) {
        try { player.close() } catch { /* already closed */ }
        player = undefined
    }
    if (sessionId && callStop) {
        await api('DELETE', '/api/sessions/' + sessionId).catch(() => {})
    }
    sessionId = undefined
    $('stream').replaceChildren()
    ui.controls.hidden = true
    ui.statsBox.hidden = true
    ui.stageEmpty.hidden = false
    ui.consoles.hidden = false
}

$('stop').addEventListener('click', async () => {
    await endSession(true)
    setStatus('Stream stopped. Pick a console to stream again.')
})

$('fullscreen').addEventListener('click', () => {
    $('stream-holder').requestFullscreen?.()
})

ui.usePcController.addEventListener('change', () => {
    const use = ui.usePcController.checked
    if (gamepadAnnouncements) {
        gamepadAnnouncements.setEnabled(use)
    }
    ui.disconnectPcController.hidden = !use
    ui.pressXboxButton.hidden = !use
    ui.controllerHint.textContent = use
        ? "This PC's controller is connected to the console. Press a button on it if the console hasn't seen it yet. For the Xbox button, hold View and Menu together, or press Press the Xbox button. Untick to hand control back to the console's controller."
        : "The console's own controller is in charge. Tick the box to play with a controller on this PC instead; untick it to hand control back."
})

// Windows takes the Xbox button on this PC's controller, so this sends it.
ui.pressXboxButton.addEventListener('click', () => {
    if (!gamepadAnnouncements || !gamepadAnnouncements.pressGuide()) {
        ui.controllerHint.textContent = "The console hasn't seen this PC's controller yet. Press any button on it, then try again."
    }
})

// Drops this PC's controller from the console and hands input back to the
// console's own controller.
ui.disconnectPcController.addEventListener('click', () => {
    ui.usePcController.checked = false
    ui.usePcController.dispatchEvent(new Event('change'))
})

$('unmute').addEventListener('click', () => {
    for (const el of document.querySelectorAll('#stream video, #stream audio')) {
        el.muted = false
        el.play().catch(() => {})
    }
})

window.addEventListener('beforeunload', () => {
    if (sessionId) {
        fetch('/api/sessions/' + sessionId, { method: 'DELETE', keepalive: true }).catch(() => {})
    }
})

// ---------- checks panel ----------

function startStats() {
    ui.statsBox.hidden = false
    clearInterval(statsTimer)
    lastStats = undefined
    statsTimer = setInterval(updateStats, 1000)
}

async function updateStats() {
    const pc = player && player._webrtcClient
    if (!pc) {
        return
    }
    const report = await pc.getStats()
    const out = summarizeStats(report, lastStats)
    lastStats = out._raw

    const audio = document.querySelector('#stream audio')
    // Play sound is only for when the browser holds the sound back; hide it
    // while the sound plays, since pressing it then changes nothing.
    $('unmute').hidden = !(audio && (audio.paused || audio.muted))
    const rows = [
        ['Picture', out.width ? out.width + ' × ' + out.height + ' at ' + out.fps + ' fps' : 'waiting'],
        ['Video data', out.kbps !== undefined ? (out.kbps / 1000).toFixed(1) + ' Mbps' : '…'],
        ['Network round trip', out.rttMs !== undefined ? out.rttMs + ' ms' : '…'],
        ['Buffer delay', out.jitterMs !== undefined ? out.jitterMs + ' ms' : '…'],
        ['Frames dropped', out.dropped ?? '…'],
        ['Console power', wakeInfo || '…'],
        ['Media tracks', describeTracks(pc, out)],
        ['Video codec', out.codecId && out._codecs && out._codecs[out.codecId] ? out._codecs[out.codecId] + (out.decoder ? ' (' + out.decoder + ')' : '') : '…'],
        ['Video loss', out.videoPackets ? out.videoLost + ' lost, ' + out.nacks + ' resent, ' + out.keyframeAsks + ' fresh frames asked, ' + (out.keyframes ?? 0) + ' fresh frames' : '…'],
        ['Network link', pc.iceConnectionState + ' (' + pc.connectionState + ')'],
        ['Paths tried', Object.entries(out.pairs).map(([state, n]) => n + ' ' + state).join(', ') || 'none yet'],
        ['Encryption handshake', out.dtlsState || '…'],
        ['Your side offered', iceInfo && iceInfo.local ? iceInfo.local.typeText : '…'],
        ['Console offered', iceInfo && iceInfo.remote ? iceInfo.remote.typeText + ': ' + iceInfo.remote.addresses.join(', ') : '…'],
        ['Sound', !out.audioReceiving ? 'no audio yet' : (audio && audio.paused ? 'arriving, but paused: press Play sound' : 'arriving')],
    ]
    ui.stats.replaceChildren(...rows.flatMap(([k, v]) => {
        const dt = document.createElement('dt')
        dt.textContent = k
        const dd = document.createElement('dd')
        dd.textContent = String(v)
        return [dt, dd]
    }))
}

// ---------- start ----------

async function main() {
    try {
        let s = await refreshStatus()
        while (s.state === 'resuming') {
            setStatus('Loading your saved sign-in…')
            await new Promise((resolve) => setTimeout(resolve, 1000))
            s = await refreshStatus()
        }
        if (s.state === 'signed-in') {
            await loadConsoles()
        } else {
            setStatus('Sign in to find your console.')
        }
    } catch (error) {
        setStatus('The Cooked helper is not answering. Is it still running? ' + error.message, 'error')
    }
}

main()
