import test from 'node:test'
import assert from 'node:assert/strict'

import { parseObsOptions } from '../public/obs-options.js'
import { audioLeadMs, summarizeStats } from '../public/stats.js'
import { failureMessage, tabOwnerId } from '../public/stream-session.js'

test('OBS view defaults: first console, text on, no stats, black', () => {
    assert.deepEqual(parseObsOptions(''), { console: undefined, stats: false, text: true, background: 'black' })
})

test('OBS view reads its options from the address', () => {
    assert.deepEqual(parseObsOptions('?console=F4001234ABCD&stats=1&text=0&background=transparent'),
        { console: 'F4001234ABCD', stats: true, text: false, background: 'transparent' })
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
