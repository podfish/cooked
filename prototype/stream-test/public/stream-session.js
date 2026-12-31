// The stream steps shared by the test page (app.js) and the OBS view (obs.js):
// talk to the helper, wait for the console, then connect xbox-xcloud-player and
// exchange SDP and ICE through the helper.

import { requestInit } from './request.js'
import { useOwnGamepadAnnouncements } from './gamepads.js'

export async function api(method, path, body) {
    const response = await fetch(path, requestInit(method, body))
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
        const error = new Error(data.error || ('HTTP ' + response.status))
        error.details = data
        throw error
    }
    return data
}

export function explain(error) {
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

/** Turns the service's errorDetails for a failed session into one readable line. */
export function failureMessage(details) {
    const d = details || {}
    let hint = ''
    if (d.code === 'WNSError' && String(d.message).includes('WaitingForServerToRegister')) {
        hint = ' The console is not connected to Xbox network. Check it is on (or in sleep mode) and remote features are on.'
    }
    return '[' + (d.code || 'Failed') + '] ' + (d.message || '') + hint
}

/**
 * A random id for this browser tab, kept across reloads of the same tab. The
 * helper records it with each session, so a reloaded OBS source can tell its
 * own old session from a stream another window is playing.
 */
export function tabOwnerId(storage, random = () => crypto.randomUUID()) {
    const key = 'cooked-tab-id'
    let id
    try {
        id = storage.getItem(key)
    } catch {
        id = undefined
    }
    if (!id) {
        id = random().replace(/[^A-Za-z0-9-]/g, '').slice(0, 40)
        try {
            storage.setItem(key, id)
        } catch {
            // Storage blocked: the id lasts until the page reloads.
        }
    }
    return id
}

export async function waitForConsole(sessionId, onProgress = () => {}) {
    const started = Date.now()
    for (;;) {
        const s = await api('GET', '/api/sessions/' + sessionId)
        if (s.playerState === 'started') {
            return
        }
        if (s.playerState === 'failed') {
            throw new Error(failureMessage(s.errorDetails))
        }
        onProgress(s.state, Math.round((Date.now() - started) / 1000))
        await sleep(1000)
    }
}

/**
 * Creates the player in the element with id elementId and connects it to the
 * session. Returns once ICE candidates are exchanged; the connectionstate
 * events tell when the picture is playing.
 *
 * @param {object} opts
 * @param {string} opts.sessionId
 * @param {string} opts.elementId
 * @param {boolean} [opts.gamepadsEnabled] announce this PC's controllers (off: the console's own controller is in charge)
 * @param {(state: string) => void} [opts.onConnectionState]
 * @param {(pc: RTCPeerConnection) => void} [opts.onPeerConnection] called before the offer is made
 * @param {(connection: object) => void} [opts.onCreated] called as soon as the player exists, so the
 *   caller can close it even if a later step fails
 */
export async function connectPlayer({ sessionId, elementId, gamepadsEnabled = false, onConnectionState = () => {}, onPeerConnection = () => {}, onCreated = () => {} }) {
    const XPlayer = window.xCloudPlayer.default
    const player = new XPlayer(elementId, {
        ui_systemui: [],
        input_touch: false,
        input_mousekeyboard: false,
        input_legacykeyboard: false,
    })
    player.bind()
    // Offer H.264 first, as Greenlight does. Without it Chrome offers VP8 first.
    // ?codec=any keeps the browser's own order, for comparison.
    // ?h264=64 (High), 4d (Main) or 42e0 (Constrained Baseline): offer only
    // that H.264 profile, to compare picture quality.
    const query = new URLSearchParams(window.location.search)
    if (query.get('codec') !== 'any') {
        const profile = (query.get('h264') || '').replace(/[^0-9a-fA-F]/g, '').slice(0, 6)
        player.setCodecPreferences('video/H264', { profiles: profile ? [profile.toLowerCase()] : [] })
    }
    const pad0 = new URLSearchParams(window.location.search).get('pad0')
    const defaultPad = pad0 === '1' ? 'keep' : pad0 === '0' ? 'none' : 'blip'
    const gamepads = useOwnGamepadAnnouncements(player, window, { enabled: gamepadsEnabled, defaultPad })
    const pc = player._webrtcClient
    const connection = { player, pc, gamepads, iceInfo: { candidates: [], remote: [] } }
    onCreated(connection)
    if (pc) {
        onPeerConnection(pc)
    }

    player.getEventBus().on('connectionstate', (event) => onConnectionState(event.state))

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
    await waitForIceGathering(pc, 3000)
    const candidates = player.getIceCandidates().map((c) => ({ candidate: c.candidate, sdpMLineIndex: c.sdpMLineIndex, sdpMid: c.sdpMid }))
    const remote = await api('POST', '/api/sessions/' + sessionId + '/ice', { candidates })
    connection.iceInfo = { candidates, remote }
    console.log('[cooked] Sent our ICE candidates:', candidates)
    console.log('[cooked] Console ICE candidates:', remote)
    player.setIceCandidates(remote)
    return connection
}

/**
 * Sends a keepalive straight away and then every 30 seconds, or as often as
 * the service's answer asks (keepAlivePulseInSeconds). Returns a function that
 * stops it.
 */
export function startKeepalive(sessionId, { sendNow = api, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    let timer
    let stopped = false
    const pulse = async () => {
        let seconds = 30
        try {
            const result = await sendNow('POST', '/api/sessions/' + sessionId + '/keepalive')
            seconds = keepaliveSeconds(result, seconds)
        } catch (error) {
            console.warn('Keepalive failed:', error)
        }
        if (!stopped) {
            timer = setTimer(pulse, seconds * 1000)
        }
    }
    pulse()
    return () => {
        stopped = true
        clearTimer(timer)
    }
}

/** The service's asked-for keepalive gap in seconds, kept between 5 and 30. */
export function keepaliveSeconds(result, fallback = 30) {
    const asked = Number(result && result.keepAlivePulseInSeconds)
    if (!Number.isFinite(asked) || asked <= 0) {
        return fallback
    }
    return Math.min(30, Math.max(5, Math.floor(asked * 0.8)))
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

export function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}
