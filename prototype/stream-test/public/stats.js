// Pull the numbers worth watching out of an RTCStatsReport.
// Kept apart from app.js so it can be tested in Node.

export function summarizeStats(report, previous) {
    const out = { _raw: {} }
    report.forEach((s) => {
        if (s.type === 'inbound-rtp' && s.kind === 'video') {
            out.width = s.frameWidth
            out.height = s.frameHeight
            out.fps = s.framesPerSecond !== undefined ? Math.round(s.framesPerSecond) : undefined
            out.dropped = s.framesDropped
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
        }
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded' && s.currentRoundTripTime !== undefined) {
            out.rttMs = Math.round(s.currentRoundTripTime * 1000)
        }
    })
    return out
}
