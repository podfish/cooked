import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'

import { defaultTokenFile, describeError } from '../lib/auth.js'
import { summarizeStats } from '../public/stats.js'

test('token file lives in the user profile, not the repo', () => {
    assert.equal(defaultTokenFile({ APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, 'win32', 'C:\\Users\\me'),
        path.join('C:\\Users\\me\\AppData\\Roaming', 'Cooked', 'xbox-tokens.json'))
    assert.equal(defaultTokenFile({}, 'linux', '/home/me'), path.join('/home/me', '.config', 'cooked', 'xbox-tokens.json'))
    assert.equal(defaultTokenFile({ COOKED_TOKEN_FILE: '/tmp/t.json' }, 'linux', '/home/me'), '/tmp/t.json')
})

test('describeError never dumps whole objects', () => {
    assert.equal(describeError(new Error('nope')), 'Error: nope')
    assert.equal(describeError({ statuscode: 401, body: 'secret-token' }), 'HTTP 401')
    assert.equal(describeError(undefined), '')
})

test('summarizeStats reads picture, rate, round trip and audio', () => {
    const report = new Map([
        ['v', { type: 'inbound-rtp', kind: 'video', frameWidth: 1920, frameHeight: 1080, framesPerSecond: 59.7, framesDropped: 2, jitterBufferDelay: 3, jitterBufferEmittedCount: 100, bytesReceived: 2_000_000, timestamp: 2000 }],
        ['a', { type: 'inbound-rtp', kind: 'audio', packetsReceived: 50 }],
        ['p', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.004 }],
    ])
    const out = summarizeStats(report, { bytes: 1_000_000, ts: 1000 })
    assert.equal(out.width, 1920)
    assert.equal(out.fps, 60)
    assert.equal(out.jitterMs, 30)
    assert.equal(out.kbps, 8000)
    assert.equal(out.rttMs, 4)
    assert.equal(out.audioReceiving, true)
})

test('summarizeCandidates counts types and lists addresses', async () => {
    const { summarizeCandidates } = await import('../public/stats.js')
    const out = summarizeCandidates([
        { candidate: 'candidate:1 1 udp 2122260223 4f1c2b0e-aaaa.local 54321 typ host generation 0' },
        { candidate: 'candidate:2 1 udp 1686052607 203.0.113.7 54321 typ srflx raddr 0.0.0.0 rport 0' },
        { candidate: 'a=candidate:10 1 UDP 1 192.168.1.40 9002 typ host ' },
        { candidate: 'a=end-of-candidates' },
    ])
    assert.equal(out.typeText, '1 host (hidden by browser), 1 srflx, 1 host')
    assert.deepEqual(out.addresses, ['4f1c2b0e-aaaa.local:54321', '203.0.113.7:54321', '192.168.1.40:9002'])
})

test('summarizeStats counts candidate pair states and reads the handshake state', () => {
    const report = new Map([
        ['p1', { type: 'candidate-pair', state: 'failed' }],
        ['p2', { type: 'candidate-pair', state: 'failed' }],
        ['p3', { type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.01 }],
        ['t', { type: 'transport', dtlsState: 'connected' }],
    ])
    const out = summarizeStats(report)
    assert.deepEqual(out.pairs, { failed: 2, succeeded: 1 })
    assert.equal(out.dtlsState, 'connected')
})

test('resume reports "resuming" while the saved sign-in is refreshed', async () => {
    const { Auth } = await import('../lib/auth.js')
    const fs = await import('node:fs')
    const os = await import('node:os')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cooked-auth-'))
    const auth = new Auth(path.join(dir, 'tokens.json'))
    let release
    auth.hasSavedSignIn = () => true
    auth._loadStreamingToken = () => new Promise((resolve) => { release = () => { auth.state = 'signed-in'; resolve() } })
    const done = auth.resume()
    assert.equal(auth.status().state, 'resuming')
    release()
    assert.equal(await done, true)
    assert.equal(auth.status().state, 'signed-in')
    fs.rmSync(dir, { recursive: true, force: true })
})

test('summarizeStats reads the video codec, decoder and loss', () => {
    const report = new Map([
        ['c1', { type: 'codec', id: 'c1', mimeType: 'video/H264', sdpFmtpLine: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=4d0033' }],
        ['v', { type: 'inbound-rtp', kind: 'video', codecId: 'c1', packetsReceived: 500, packetsLost: 3, nackCount: 2, pliCount: 1, firCount: 0, keyFramesDecoded: 2, decoderImplementation: 'D3D11VideoDecoder' }],
    ])
    const out = summarizeStats(report)
    assert.equal(out._codecs[out.codecId], 'H264 4d0033')
    assert.equal(out.decoder, 'D3D11VideoDecoder')
    assert.deepEqual([out.videoLost, out.nacks, out.keyframeAsks, out.keyframes], [3, 2, 1, 2])
})
