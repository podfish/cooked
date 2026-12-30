// Pull the numbers worth watching out of an RTCStatsReport.
// Kept apart from app.js so it can be tested in Node.

export function summarizeStats(report, previous) {
    const out = { _raw: {}, pairs: {} }
    report.forEach((s) => {
        if (s.type === 'candidate-pair') {
            out.pairs[s.state] = (out.pairs[s.state] || 0) + 1
        }
        if (s.type === 'codec' && s.mimeType && s.mimeType.startsWith('video/')) {
            out._codecs = out._codecs || {}
            out._codecs[s.id] = s.mimeType.replace('video/', '') + (s.sdpFmtpLine && s.sdpFmtpLine.includes('profile-level-id=') ? ' ' + s.sdpFmtpLine.split('profile-level-id=')[1].slice(0, 6) : '')
        }
        if (s.type === 'transport' && s.dtlsState) {
            out.dtlsState = s.dtlsState
        }
        if (s.type === 'inbound-rtp' && s.kind === 'video') {
            out.width = s.frameWidth
            out.height = s.frameHeight
            out.fps = s.framesPerSecond !== undefined ? Math.round(s.framesPerSecond) : undefined
            out.dropped = s.framesDropped
            out.videoPackets = s.packetsReceived || 0
            out.videoLost = s.packetsLost || 0
            out.nacks = s.nackCount || 0
            out.keyframeAsks = (s.pliCount || 0) + (s.firCount || 0)
            out.keyframes = s.keyFramesDecoded
            out.decoder = s.decoderImplementation
            out.codecId = s.codecId
            if (s.jitterBufferEmittedCount > 0) {
                out.jitterMs = Math.round((s.jitterBufferDelay / s.jitterBufferEmittedCount) * 1000)
            }
            out._raw = { bytes: s.bytesReceived, ts: s.timestamp }
            if (previous && previous.ts && s.timestamp > previous.ts) {
                out.kbps = Math.round(((s.bytesReceived - previous.bytes) * 8) / (s.timestamp - previous.ts))
            }
        }
        if (s.type === 'inbound-rtp' && s.kind === 'audio') {
            out.audioReceiving = (s.packetsReceived || 0) > 0
            if (s.jitterBufferEmittedCount > 0) {
                out.audioJitterMs = Math.round((s.jitterBufferDelay / s.jitterBufferEmittedCount) * 1000)
            }
        }
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime !== undefined) {
            out.rttMs = Math.round(s.currentRoundTripTime * 1000)
        }
    })
    return out
}

/**
 * Sums up ICE candidates for the Checks box: how many of each type, and the
 * addresses (with port) each side offered. Accepts "candidate:..." or
 * "a=candidate:..." strings.
 */
export function summarizeCandidates(candidates) {
    const types = {}
    const addresses = []
    for (const c of candidates || []) {
        const text = String((c && c.candidate) || '').replace(/^a=/, '').trim()
        const parts = text.split(/\s+/)
        const typIndex = parts.indexOf('typ')
        if (typIndex < 0 || parts.length < 6) {
            continue
        }
        let type = parts[typIndex + 1]
        const address = parts[4]
        if (type === 'host' && address.endsWith('.local')) {
            type = 'host (hidden by browser)'
        }
        types[type] = (types[type] || 0) + 1
        const entry = address + ':' + parts[5]
        if (!addresses.includes(entry)) {
            addresses.push(entry)
        }
    }
    const typeText = Object.entries(types).map(([t, n]) => n + ' ' + t).join(', ') || 'none'
    return { typeText, addresses }
}

/**
 * How far sound runs ahead of the picture inside the browser, from the two
 * buffer delays: positive means sound plays before the matching picture. It
 * covers only the browser's buffers, not OBS's own audio buffering or the
 * picture's decode time, so treat it as a hint and check lip-sync by eye.
 */
export function audioLeadMs(stats) {
    if (stats.jitterMs === undefined || stats.audioJitterMs === undefined) {
        return undefined
    }
    return stats.jitterMs - stats.audioJitterMs
}
