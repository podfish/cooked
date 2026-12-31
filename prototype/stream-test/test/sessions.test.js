import test from 'node:test'
import assert from 'node:assert/strict'

import { SessionManager } from '../lib/sessions.js'

function fakeClient(states) {
    const calls = []
    return {
        calls,
        startStream: async (serverId) => { calls.push(['start', serverId]); return { sessionId: 'S-1' } },
        getState: async () => { calls.push(['state']); return states.shift() ?? { state: 'Provisioning' } },
        connect: async (id, token) => { calls.push(['connect', id, token]); return {} },
        stop: async (id) => { calls.push(['stop', id]); return {} },
    }
}

async function waitFor(fn, ms = 2000) {
    const start = Date.now()
    while (!fn()) {
        if (Date.now() - start > ms) {
            throw new Error('timed out')
        }
        await new Promise((r) => setTimeout(r, 5))
    }
}

test('walks Provisioning -> ReadyToConnect (sends MSAL token once) -> Provisioned', async () => {
    const client = fakeClient([{ state: 'Provisioning' }, { state: 'ReadyToConnect' }, { state: 'ReadyToConnect' }, { state: 'Provisioned' }])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'lpt-token', pollMs: 1 })

    const session = await manager.start('F400AA')
    assert.equal(session.id, 'S-1')
    assert.equal(session.playerState, 'pending')

    await waitFor(() => manager.get('S-1').playerState === 'started')
    const connects = client.calls.filter((c) => c[0] === 'connect')
    assert.deepEqual(connects, [['connect', 'S-1', 'lpt-token']])
    manager.stopAllTimers()
})

test('reports Failed with the service error details', async () => {
    const client = fakeClient([{ state: 'Failed', errorDetails: { code: 'WNSError', message: 'WaitingForServerToRegister' } }])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1 })
    await manager.start('F400AA')
    await waitFor(() => manager.get('S-1').playerState === 'failed')
    assert.equal(manager.get('S-1').errorDetails.code, 'WNSError')
})

test('gives up after the timeout', async () => {
    const client = fakeClient([])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1, timeoutMs: 20 })
    await manager.start('F400AA')
    await waitFor(() => manager.get('S-1').playerState === 'failed')
    assert.equal(manager.get('S-1').errorDetails.code, 'Timeout')
    manager.stopAllTimers()
})

test('stop forgets the session and tells the service', async () => {
    const client = fakeClient([])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 50 })
    await manager.start('F400AA')
    await manager.stop('S-1')
    assert.equal(manager.has('S-1'), false)
    assert.deepEqual(client.calls.at(-1), ['stop', 'S-1'])
})

test('list shows which window started each session', async () => {
    const client = fakeClient([])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1000 })
    await manager.start('F400AA', { view: 'obs', owner: 'tab-1' })
    assert.deepEqual(manager.list().map((s) => [s.id, s.serverId, s.view, s.owner]), [['S-1', 'F400AA', 'obs', 'tab-1']])
    manager.stopAllTimers()
})

test('labels are cleaned and default to the test page', async () => {
    const client = fakeClient([])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1000 })
    await manager.start('F400AA', { owner: '<script>tab 1' })
    const [s] = manager.list()
    assert.equal(s.view, 'page')
    assert.equal(s.owner, 'scripttab1')
    manager.stopAllTimers()
})

test('a session nobody asks about goes stale and is stopped', async () => {
    let now = 1000
    const client = fakeClient([])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1000, staleMs: 100, now: () => now })
    await manager.start('F400AA', { view: 'obs', owner: 'tab-1' })
    now += 80
    manager.touch('S-1')
    now += 80
    assert.equal(manager.list().length, 1, 'a keepalive keeps it')
    now += 101
    assert.deepEqual(manager.list(), [])
    assert.equal(manager.has('S-1'), false)
    await waitFor(() => client.calls.some((c) => c[0] === 'stop'))
    manager.stopAllTimers()
})

test('a failed session is not listed as in use but can still be read', async () => {
    const client = fakeClient([{ state: 'Failed', errorDetails: { code: 'X', message: 'y' } }])
    const manager = new SessionManager({ getClient: async () => client, getMsalUserToken: async () => 'x', pollMs: 1 })
    await manager.start('F400AA')
    await waitFor(() => manager.get('S-1').playerState === 'failed')
    assert.deepEqual(manager.list(), [])
    assert.equal(manager.get('S-1').errorDetails.code, 'X')
})
