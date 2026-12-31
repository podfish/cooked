import test from 'node:test'
import assert from 'node:assert/strict'

import { parseObsOptions } from '../public/obs-options.js'
import { audioLeadMs, summarizeStats } from '../public/stats.js'
import { failureMessage, keepaliveSeconds, startKeepalive, tabOwnerId } from '../public/stream-session.js'

test('OBS view defaults: first console, text on, no stats, black', () => {
    assert.deepEqual(parseObsOptions(''), { console: undefined, stats: false, log: false, text: true, background: 'black' })
})

test('OBS view reads its options from the address', () => {
    assert.deepEqual(parseObsOptions('?console=F4001234ABCD&stats=1&log=1&text=0&background=transparent'),
        { console: 'F4001234ABCD', stats: true, log: true, text: false, background: 'transparent' })
    assert.equal(parseObsOptions('?console=../etc').console, undefined)
    assert.equal(parseObsOptions('?stats=off').stats, false)
    assert.equal(parseObsOptions('?background=red').background, 'black')
})

test('audioLeadMs compares the two browser buffers', () => {
    const report = new Map([
        ['v', { type: 'inbound-rtp', kind: 'video', jitterBufferDelay: 6, jitterBufferEmittedCount: 100 }],
        ['a', { type: 'inbound-rtp', kind: 'audio', packetsReceived: 5, jitterBufferDelay: 40, jitterBufferEmittedCount: 1000 }],
    ])
    const out = summarizeStats(report)
    assert.equal(out.audioJitterMs, 40)
    assert.equal(audioLeadMs(out), 20)
    assert.equal(audioLeadMs({ jitterMs: 30 }), undefined)
})

test('tabOwnerId keeps one id per tab', () => {
    const store = new Map()
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
    const first = tabOwnerId(storage, () => 'abc-123')
    assert.equal(first, 'abc-123')
    assert.equal(tabOwnerId(storage, () => 'other'), 'abc-123')
    const blocked = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
    assert.equal(tabOwnerId(blocked, () => 'x<y>'), 'xy')
})

test('failureMessage explains a console that is not on Xbox network', () => {
    assert.match(failureMessage({ code: 'WNSError', message: 'WaitingForServerToRegister' }), /not connected to Xbox network/)
    assert.equal(failureMessage(undefined), '[Failed] ')
})

test('keepaliveSeconds follows the service and stays between 5 and 30', () => {
    assert.equal(keepaliveSeconds(undefined), 30)
    assert.equal(keepaliveSeconds({ keepAlivePulseInSeconds: 20 }), 16)
    assert.equal(keepaliveSeconds({ keepAlivePulseInSeconds: 2 }), 5)
    assert.equal(keepaliveSeconds({ keepAlivePulseInSeconds: 600 }), 30)
    assert.equal(keepaliveSeconds({ keepAlivePulseInSeconds: 'x' }), 30)
})

test('startKeepalive sends one straight away and schedules the next', async () => {
    const sent = []
    const timers = []
    const stop = startKeepalive('abc', {
        sendNow: async (method, path) => { sent.push(method + ' ' + path); return { keepAlivePulseInSeconds: 10 } },
        setTimer: (fn, ms) => { timers.push(ms); return timers.length },
        clearTimer: () => {},
    })
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(sent, ['POST /api/sessions/abc/keepalive'])
    assert.deepEqual(timers, [8000])
    stop()
})
