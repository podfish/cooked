// Cooked stream test page.
// Flow, as in Greenlight 2.4: sign in -> list consoles -> start a home session
// -> wait until the helper says the console is ready -> create the
// xbox-xcloud-player, exchange SDP and ICE through the helper -> keepalive.

import { requestInit } from './request.js'
import { summarizeCandidates, summarizeStats } from './stats.js'
import { useOwnGamepadAnnouncements } from './gamepads.js'

const $ = (id) => document.getElementById(id)

const ui = {
    status: $('status'),
    networkHelp: $('network-help'),
    usePcController: $('use-pc-controller'),
    controllerHint: $('controller-hint'),
    disconnectPcController: $('disconnect-pc-controller'),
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

let player
let sessionId
let keepaliveTimer
let statsTimer
let lastStats
let iceInfo
let gamepadAnnouncements

// ---------- helper API ----------

async function api(method, path, body) {
    const response = await fetch(path, requestInit(method, body))
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
        const error = new Error(data.error || ('HTTP ' + response.status))
        error.details = data
        throw error
    }
    return data
}

function setStatus(text, kind = '') {
    ui.status.textContent = text
    ui.status.className = kind
}

function explain(error) {
    const d = error.details || {}
    let text = error.message
    if (d.upstreamBody) {
        try {
            const body = JSON.parse(d.upstreamBody)
            text += ' (' + (body.code || '') + ' ' + (body.message || body.description || '') + ')'
        } catch {
            text += ' (' + d.upstreamBody.slice(0, 200) + ')'
        }
    }
    return text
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
            li.append(name, meta, button)
            ui.consoleList.append(li)
        }
    } catch (error) {
        setStatus('Could not list consoles: ' + explain(error), 'error')
    }
}

$('consoles-refresh').addEventListener('click', loadConsoles)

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
    setStatus('Asking ' + name + ' to start remote play…')
    ui.networkHelp.hidden = true
    ui.consoles.hidden = true
    try {
        const session = await api('POST', '/api/sessions', { serverId })
        sessionId = session.id
        ui.controls.hidden = false
        await waitForConsole()
        await startPlayer()
    } catch (error) {
        setStatus('Stream did not start: ' + explain(error), 'error')
        await endSession(false)
    }
}

async function waitForConsole() {
    const started = Date.now()
    for (;;) {
        const s = await api('GET', '/api/sessions/' + sessionId)
        if (s.playerState === 'started') {
            return
        }
        if (s.playerState === 'failed') {
            const d = s.errorDetails || {}
            let hint = ''
            if (d.code === 'WNSError' && String(d.message).includes('WaitingForServerToRegister')) {
                hint = ' The console is not connected to Xbox network. Check it is on (or in sleep mode) and remote features are on.'
            }
            const error = new Error('[' + (d.code || 'Failed') + '] ' + (d.message || '') + hint)
            throw error
        }
        setStatus('Waiting for the console (' + s.state + ', ' + Math.round((Date.now() - started) / 1000) + 's)…')
        await sleep(1000)
    }
}

async function startPlayer() {
    setStatus('Console ready. Connecting the stream…')
    ui.stageEmpty.hidden = true

    const XPlayer = window.xCloudPlayer.default
    player = new XPlayer('stream', {
        ui_systemui: [],
        input_touch: false,
        input_mousekeyboard: false,
        input_legacykeyboard: false,
    })
    player.bind()
    gamepadAnnouncements = useOwnGamepadAnnouncements(player, window, { enabled: ui.usePcController.checked })
    iceInfo = { local: undefined, remote: undefined }
    watchPeerConnection(player._webrtcClient)

    player.getEventBus().on('connectionstate', (event) => {
        if (event.state === 'connected') {
            setStatus('Streaming. Check the TV, the delay and the sound.', 'ok')
            startKeepalive()
        } else if (event.state === 'connecting' || event.state === 'new') {
            setStatus('Connecting to the console…')
        } else if (event.state === 'failed' || event.state === 'disconnected' || event.state === 'closed') {
            setStatus('Stream ' + event.state + '.', event.state === 'closed' ? '' : 'error')
        }
    })

    // The player renegotiates once for the chat (mic) channel.
    player.setSdpHandler(async (_client, offer) => {
        try {
            const answer = await api('POST', '/api/sessions/' + sessionId + '/chatsdp', { sdp: offer.sdp })
            player.setRemoteOffer(answer.sdp)
        } catch (error) {
            console.warn('Chat renegotiation failed (stream can still play):', error)
        }
    })

    const offer = await player.createOffer()
    const answer = await api('POST', '/api/sessions/' + sessionId + '/sdp', { sdp: offer.sdp })
    player.setRemoteOffer(answer.sdp)

    // Give the browser up to 3 seconds to finish finding its own addresses,
    // so the console gets the full list in one go.
    await waitForIceGathering(player._webrtcClient, 3000)
    const candidates = player.getIceCandidates().map((c) => ({ candidate: c.candidate, sdpMLineIndex: c.sdpMLineIndex, sdpMid: c.sdpMid }))
    const remote = await api('POST', '/api/sessions/' + sessionId + '/ice', { candidates })
    iceInfo.local = summarizeCandidates(candidates)
    iceInfo.remote = summarizeCandidates(remote)
    console.log('[cooked] Sent our ICE candidates:', candidates)
    console.log('[cooked] Console ICE candidates:', remote)
    player.setIceCandidates(remote)
    // Show the Checks box now, so a stuck connection shows why.
    startStats()
}

function waitForIceGathering(pc, timeoutMs) {
    return new Promise((resolve) => {
        if (!pc || pc.iceGatheringState === 'complete') {
            resolve()
            return
        }
        const done = () => {
            clearTimeout(timer)
            pc.removeEventListener('icegatheringstatechange', check)
            resolve()
        }
        const check = () => {
            if (pc.iceGatheringState === 'complete') {
                done()
            }
        }
        const timer = setTimeout(done, timeoutMs)
        pc.addEventListener('icegatheringstatechange', check)
    })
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

function startKeepalive() {
    clearInterval(keepaliveTimer)
    keepaliveTimer = setInterval(() => {
        api('POST', '/api/sessions/' + sessionId + '/keepalive').catch((error) => console.warn('Keepalive failed:', error))
    }, 30 * 1000)
}

async function endSession(callStop = true) {
    clearInterval(keepaliveTimer)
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
    ui.controllerHint.textContent = use
        ? "This PC's controller is connected to the console. Press a button on it if the console hasn't seen it yet. Untick to hand control back to the console's controller."
        : "The console's own controller is in charge. Tick the box to play with a controller on this PC instead; untick it to hand control back."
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
    const rows = [
        ['Picture', out.width ? out.width + ' × ' + out.height + ' at ' + out.fps + ' fps' : 'waiting'],
        ['Video data', out.kbps !== undefined ? (out.kbps / 1000).toFixed(1) + ' Mbps' : '…'],
        ['Network round trip', out.rttMs !== undefined ? out.rttMs + ' ms' : '…'],
        ['Buffer delay', out.jitterMs !== undefined ? out.jitterMs + ' ms' : '…'],
        ['Frames dropped', out.dropped ?? '…'],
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

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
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
