import test from 'node:test'
import assert from 'node:assert/strict'

import { XHomeClient, XHomeError, sessionIdFromPath } from '../lib/xhome.js'

function fakeFetch(responses) {
    const calls = []
    const fn = async (url, init) => {
        calls.push({ url, init, body: init.body === undefined ? undefined : JSON.parse(init.body) })
        const next = responses.shift()
        if (!next) {
            throw new Error('No more fake responses')
        }
        return { status: next.status ?? 200, text: async () => (typeof next.body === 'string' ? next.body : next.body === undefined ? '' : JSON.stringify(next.body)) }
    }
    fn.calls = calls
    return fn
}

const BASE = 'https://wus2.core.gssv-play-prodxhome.xboxlive.com'

test('refuses hosts outside xboxlive.com', () => {
    assert.throws(() => new XHomeClient({ baseUri: 'https://evil.example.com', token: 't' }), XHomeError)
    assert.throws(() => new XHomeClient({ baseUri: 'http://x.xboxlive.com', token: 't' }), XHomeError)
})

test('startStream posts a home play request like Greenlight and returns the session id', async () => {
    const fetch = fakeFetch([{ body: { sessionPath: 'v5/sessions/home/ABC-123', state: 'Provisioning' } }])
    const client = new XHomeClient({ baseUri: BASE, token: 'gs-token', fetch })
    const result = await client.startStream('F4001122AABBCC')

    assert.equal(result.sessionId, 'ABC-123')
    const call = fetch.calls[0]
    assert.equal(call.url, BASE + '/v5/sessions/home/play')
    assert.equal(call.init.method, 'POST')
    assert.equal(call.init.headers.Authorization, 'Bearer gs-token')
    assert.ok(call.init.headers['X-MS-Device-Info'].includes('Microsoft.GamingApp'))
    assert.equal(call.body.serverId, 'F4001122AABBCC')
    assert.equal(call.body.titleId, '')
    assert.equal(call.body.settings.nanoVersion, 'V3;WebrtcTransport.dll')
})

test('startStream rejects odd console ids before calling out', async () => {
    const fetch = fakeFetch([])
    const client = new XHomeClient({ baseUri: BASE, token: 't', fetch })
    await assert.rejects(client.startStream('../../x'), XHomeError)
    assert.equal(fetch.calls.length, 0)
})

test('sendSdp retries on 204 and parses the exchange response', async () => {
    const fetch = fakeFetch([
        { status: 202, body: '' },
        { status: 204, body: '' },
        { status: 204, body: '' },
        { body: { exchangeResponse: JSON.stringify({ sdp: 'v=0 answer', status: 'success' }) } },
    ])
    const client = new XHomeClient({ baseUri: BASE, token: 't', fetch, retryDelayMs: 1 })
    const answer = await client.sendSdp('ABC-123', 'v=0 offer')

    assert.equal(answer.sdp, 'v=0 answer')
    assert.equal(fetch.calls[0].url, BASE + '/v5/sessions/home/ABC-123/sdp')
    assert.equal(fetch.calls[0].body.messageType, 'offer')
    assert.equal(fetch.calls[0].body.sdp, 'v=0 offer')
    assert.equal(fetch.calls[1].init.method, 'GET')
    assert.equal(fetch.calls.length, 4)
})

test('sendIce adds Teredo-derived IPv4 candidates', async () => {
    // 2001:0:4136:e378:8000:63bf:3fff:fdd2 is the Teredo example from RFC 4380:
    // client 192.0.2.45, port 40000.
    const remote = [{ candidate: 'a=candidate:1 1 UDP 1 2001:0:4136:e378:8000:63bf:3fff:fdd2 9002 typ host ', sdpMid: '0', sdpMLineIndex: '0', messageType: 'iceCandidate' }]
    const fetch = fakeFetch([{ body: '' }, { body: { exchangeResponse: JSON.stringify(remote) } }])
    const client = new XHomeClient({ baseUri: BASE, token: 't', fetch })
    const result = await client.sendIce('ABC-123', [{ candidate: 'a=candidate:local', sdpMid: '0', sdpMLineIndex: 0 }])

    assert.equal(fetch.calls[0].body.messageType, 'iceCandidate')
    assert.equal(fetch.calls[0].body.candidate.length, 1)
    assert.equal(result.length, 3)
    assert.equal(result[0].candidate, 'a=candidate:10 1 UDP 1 192.0.2.45 9002 typ host ')
    assert.equal(result[1].candidate, 'a=candidate:11 1 UDP 1 192.0.2.45 40000 typ host ')
    assert.deepEqual(result[2], remote[0])
})

test('HTTP errors carry the status and body', async () => {
    const fetch = fakeFetch([{ status: 403, body: { code: 'Forbidden' } }])
    const client = new XHomeClient({ baseUri: BASE, token: 't', fetch })
    await assert.rejects(client.getState('ABC-123'), (error) => error instanceof XHomeError && error.status === 403 && error.body.includes('Forbidden'))
})

test('session ids are validated before they reach a URL', () => {
    const client = new XHomeClient({ baseUri: BASE, token: 't', fetch: fakeFetch([]) })
    assert.throws(() => client.sessionPath('../servers'), XHomeError)
    assert.equal(client.sessionPath('A-1', '/state'), '/v5/sessions/home/A-1/state')
})

test('sessionIdFromPath handles both path forms', () => {
    assert.equal(sessionIdFromPath('v5/sessions/home/XYZ'), 'XYZ')
    assert.equal(sessionIdFromPath('/v5/sessions/home/XYZ'), 'XYZ')
    assert.throws(() => sessionIdFromPath(undefined), XHomeError)
})
