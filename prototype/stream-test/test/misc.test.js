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
