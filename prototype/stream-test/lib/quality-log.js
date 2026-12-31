// Logs for the OBS quality check (issue #3): one CSV of what the OBS view's
// browser sees, one CSV of OBS's own numbers from obs-websocket. Kept free of
// I/O so it can be tested in Node.

import crypto from 'node:crypto'

/** Columns the OBS view sends every 10 seconds when opened with log=1. */
export const PAGE_COLUMNS = ['time', 'width', 'height', 'fps', 'kbps', 'rttMs', 'dropped', 'videoBufferMs', 'soundBufferMs', 'soundLeadMs', 'videoLost', 'nacks', 'keyframeAsks']

/** Columns read from OBS's GetStats request. */
export const OBS_COLUMNS = ['time', 'phase', 'cpuPercent', 'memoryMb', 'activeFps', 'renderMissed', 'renderTotal', 'encodeSkipped', 'encodeTotal', 'avgRenderMs']

function num(value) {
    if (value === null || value === undefined || value === '') {
        return ''
    }
    const n = Number(value)
    return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : ''
}

function csvCell(value) {
    const text = String(value ?? '')
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text
}

export function csvLine(cells) {
    return cells.map(csvCell).join(',') + '\n'
}

/** One CSV line from the OBS view's report. Anything that isn't a number is left blank. */
export function pageCsvLine(body, now = new Date()) {
    const b = body || {}
    return csvLine([now.toISOString(), num(b.width), num(b.height), num(b.fps), num(b.kbps), num(b.rttMs), num(b.dropped),
        num(b.videoBufferMs), num(b.soundBufferMs), num(b.soundLeadMs), num(b.videoLost), num(b.nacks), num(b.keyframeAsks)])
}

/** A short label for the phase of the check, typed by the tester (shown, hidden, minimized...). */
export function cleanPhase(text) {
    return String(text || '').trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').slice(0, 30)
}

/** One CSV line from obs-websocket's GetStats response data. */
export function obsCsvLine(stats, phase, now = new Date()) {
    const s = stats || {}
    return csvLine([now.toISOString(), cleanPhase(phase), num(s.cpuUsage), num(s.memoryUsage), num(s.activeFps),
        num(s.renderSkippedFrames), num(s.renderTotalFrames), num(s.outputSkippedFrames), num(s.outputTotalFrames),
        num(s.averageFrameRenderTime)])
}

/** A file name that sorts by time and is safe on Windows: obs-stats-2026-12-31T19-05-00.csv */
export function logFileName(kind, now = new Date()) {
    return kind + '-' + now.toISOString().slice(0, 19).replace(/:/g, '-') + '.csv'
}

/**
 * obs-websocket 5 sign-in answer: base64(sha256(base64(sha256(password + salt)) + challenge)).
 */
export function obsAuthAnswer(password, salt, challenge) {
    const secret = crypto.createHash('sha256').update(password + salt).digest('base64')
    return crypto.createHash('sha256').update(secret + challenge).digest('base64')
}

/**
 * Sums up GetStats samples per phase: average and highest CPU, and how many
 * frames OBS missed (rendering) or skipped (encoding) during that phase.
 * Samples are { phase, stats } in time order. OBS's counters only go up, so
 * frames lost in a phase are counted as the rise between its samples.
 */
export function summarizePhases(samples) {
    const phases = new Map()
    let previous
    for (const { phase, stats } of samples) {
        const key = cleanPhase(phase) || 'start'
        let p = phases.get(key)
        if (!p) {
            p = { phase: key, samples: 0, cpuSum: 0, cpuMax: 0, renderMissed: 0, encodeSkipped: 0 }
            phases.set(key, p)
        }
        const cpu = Number(stats.cpuUsage) || 0
        p.samples += 1
        p.cpuSum += cpu
        p.cpuMax = Math.max(p.cpuMax, cpu)
        if (previous) {
            p.renderMissed += Math.max(0, (stats.renderSkippedFrames || 0) - (previous.renderSkippedFrames || 0))
            p.encodeSkipped += Math.max(0, (stats.outputSkippedFrames || 0) - (previous.outputSkippedFrames || 0))
        }
        previous = stats
    }
    return [...phases.values()].map((p) => ({
        phase: p.phase,
        samples: p.samples,
        cpuAvg: Math.round((p.cpuSum / p.samples) * 10) / 10,
        cpuMax: Math.round(p.cpuMax * 10) / 10,
        renderMissed: p.renderMissed,
        encodeSkipped: p.encodeSkipped,
    }))
}
