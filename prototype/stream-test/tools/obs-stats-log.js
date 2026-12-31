// Logs OBS's own numbers during the OBS quality check (issue #3).
//
// Connects to OBS through obs-websocket (built into OBS 28 and newer), asks
// for its stats every 5 seconds and writes them to logs/obs-stats-<time>.csv.
// Type a word and press Enter to mark what you're doing (for example shown,
// hidden, minimized); each line in the log carries the latest word. Press
// Ctrl+C to stop; it prints a summary per word.
//
//   npm run obs-log
//
// In OBS: Tools > WebSocket Server Settings > Enable WebSocket server. If
// authentication is on, set the password in OBS_WS_PASSWORD first:
//   PowerShell:  $env:OBS_WS_PASSWORD = "your password"; npm run obs-log
// OBS_WS_URL changes the address (default ws://127.0.0.1:4455).

import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

import { OBS_COLUMNS, cleanPhase, csvLine, logFileName, obsAuthAnswer, obsCsvLine, summarizePhases } from '../lib/quality-log.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OBS_URL = process.env.OBS_WS_URL || 'ws://127.0.0.1:4455'
const PASSWORD = process.env.OBS_WS_PASSWORD || ''
const EVERY_MS = 5000

const logDir = path.join(HERE, '..', 'logs')
fs.mkdirSync(logDir, { recursive: true })
const logFile = path.join(logDir, logFileName('obs-stats'))
fs.writeFileSync(logFile, csvLine(OBS_COLUMNS))

const samples = []
let phase = 'start'
let nextId = 1
const waiting = new Map()

const ws = new WebSocket(OBS_URL)

function request(requestType) {
    const requestId = String(nextId++)
    ws.send(JSON.stringify({ op: 6, d: { requestType, requestId } }))
    return new Promise((resolve, reject) => {
        waiting.set(requestId, { resolve, reject })
        setTimeout(() => {
            if (waiting.delete(requestId)) {
                reject(new Error(requestType + ' got no answer'))
            }
        }, 5000)
    })
}

ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (msg.op === 0) {
        const auth = msg.d.authentication
        if (auth && !PASSWORD) {
            console.error('OBS asks for a password. Set OBS_WS_PASSWORD and run again.')
            process.exit(1)
        }
        ws.send(JSON.stringify({ op: 1, d: { rpcVersion: 1, ...(auth ? { authentication: obsAuthAnswer(PASSWORD, auth.salt, auth.challenge) } : {}) } }))
    } else if (msg.op === 2) {
        console.log('Connected to OBS. Logging to ' + logFile)
        console.log('Type a word and press Enter to mark a phase (shown, hidden, minimized). Ctrl+C to stop.')
        sample()
        setInterval(sample, EVERY_MS)
    } else if (msg.op === 7) {
        const w = waiting.get(msg.d.requestId)
        if (w) {
            waiting.delete(msg.d.requestId)
            if (msg.d.requestStatus && msg.d.requestStatus.result) {
                w.resolve(msg.d.responseData || {})
            } else {
                w.reject(new Error((msg.d.requestStatus && msg.d.requestStatus.comment) || 'request failed'))
            }
        }
    }
})

ws.addEventListener('close', (event) => {
    if (event.code === 4009) {
        console.error('OBS refused the password (OBS_WS_PASSWORD).')
    } else if (!samples.length) {
        console.error('Could not reach OBS at ' + OBS_URL + '. Is the WebSocket server on in OBS (Tools > WebSocket Server Settings)?')
    }
    finish()
})

ws.addEventListener('error', () => {})

async function sample() {
    try {
        const stats = await request('GetStats')
        samples.push({ phase, stats })
        fs.appendFileSync(logFile, obsCsvLine(stats, phase))
        console.log('[' + phase + '] CPU ' + Number(stats.cpuUsage).toFixed(1) + '%, ' + Math.round(stats.activeFps) + ' fps, missed ' + stats.renderSkippedFrames + ', skipped ' + stats.outputSkippedFrames)
    } catch (error) {
        console.error('Stats failed: ' + error.message)
    }
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
    const word = cleanPhase(line)
    if (word) {
        phase = word
        console.log('Phase is now: ' + phase)
    }
})

let finished = false
function finish() {
    if (finished) {
        return
    }
    finished = true
    if (samples.length) {
        console.log('\nSummary (CPU is OBS as a whole; missed = rendering lag, skipped = encoding lag):')
        console.table(summarizePhases(samples))
        console.log('Log: ' + logFile)
    }
    process.exit(0)
}

process.on('SIGINT', finish)
