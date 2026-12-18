import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wakeConsole, powerStateOf, isOn } from '../lib/wake.js'

function clock() {
    let t = 0
    return { now: () => t, sleep: async (ms) => { t += ms } }
}

test('a console that is already on gets no wake command', async () => {
    let woken = 0
    const result = await wakeConsole({ getPower: async () => 'On', sendWake: async () => { woken++ }, ...clock() })
    assert.equal(woken, 0)
    assert.deepEqual(result, { woke: false, before: 'On', powerState: 'On', seconds: 0 })
})

test('a sleeping console is sent the wake command and waited for', async () => {
    const states = ['ConnectedStandby', 'ConnectedStandby', 'ConnectedStandby', 'On']
    let woken = 0
    const result = await wakeConsole({
        getPower: async () => states.shift(),
        sendWake: async () => { woken++ },
        intervalMs: 2000,
        ...clock(),
    })
    assert.equal(woken, 1)
    assert.equal(result.woke, true)
    assert.equal(result.seconds, 6)
    assert.equal(result.before, 'ConnectedStandby')
})

test('a failed status check while waiting does not stop the wait', async () => {
    let calls = 0
    const result = await wakeConsole({
        getPower: async () => {
            calls++
            if (calls === 1) { return 'ConnectedStandby' }
            if (calls === 2) { throw new Error('network blip') }
            return 'On'
        },
        sendWake: async () => {},
        ...clock(),
    })
    assert.equal(result.woke, true)
})

test('a console that never wakes gives a clear error after the time limit', async () => {
    await assert.rejects(
        wakeConsole({ getPower: async () => 'Off', sendWake: async () => {}, timeoutMs: 10000, ...clock() }),
        (error) => error.httpStatus === 504 && /Sleep power mode/.test(error.message) && /Off/.test(error.message),
    )
})

test('power state is read from the Xbox Live status reply', () => {
    assert.equal(powerStateOf({ data: { powerState: 'ConnectedStandby' } }), 'ConnectedStandby')
    assert.equal(powerStateOf({ data: { result: { powerState: 'On' } } }), 'On')
    assert.equal(powerStateOf({ data: {} }), 'Unknown')
    assert.equal(isOn('on'), true)
    assert.equal(isOn('ConnectedStandby'), false)
})
