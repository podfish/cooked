import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { createRouter } from '../lib/router.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))

async function withServer(api, fn) {
    const server = http.createServer()
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const port = server.address().port
    server.on('request', createRouter({ host: '127.0.0.1', port, publicDir: path.join(HERE, '..', 'public'), api }))
    try {
        await fn(port)
    } finally {
        server.close()
    }
}

function request(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: '127.0.0.1:' + port, ...headers } }, (res) => {
            let data = ''
            res.on('data', (c) => { data += c })
            res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }))
        })
        req.on('error', reject)
        if (body !== undefined) {
            req.write(body)
        }
        req.end()
    })
}

test('serves the page and the API on the right host', async () => {
    await withServer({ 'GET /api/status': async () => ({ state: 'signed-out' }) }, async (port) => {
        const page = await request(port)
        assert.equal(page.status, 200)
        assert.match(page.body, /Cooked/)
        const status = await request(port, { path: '/api/status' })
        assert.deepEqual(JSON.parse(status.body), { state: 'signed-out' })
    })
})

test('refuses a foreign Host header (DNS rebinding)', async () => {
    await withServer({ 'GET /api/status': async () => ({}) }, async (port) => {
        const res = await request(port, { path: '/api/status', headers: { host: 'evil.example.com:' + port } })
        assert.equal(res.status, 421)
    })
})

test('refuses cross-site POSTs', async () => {
    let called = false
    await withServer({ 'POST /api/auth/signout': async () => { called = true; return {} } }, async (port) => {
        const res = await request(port, { method: 'POST', path: '/api/auth/signout', headers: { origin: 'https://evil.example.com', 'content-type': 'application/json' }, body: '{}' })
        assert.equal(res.status, 403)
        const res2 = await request(port, { method: 'POST', path: '/api/auth/signout', headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body: '{}' })
        assert.equal(res2.status, 403)
    })
    assert.equal(called, false)
})

test('requires JSON bodies on POST', async () => {
    await withServer({ 'POST /api/x': async ({ body }) => body }, async (port) => {
        const bad = await request(port, { method: 'POST', path: '/api/x', headers: { 'content-type': 'text/plain' }, body: 'hi' })
        assert.equal(bad.status, 400)
        const good = await request(port, { method: 'POST', path: '/api/x', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:' + port }, body: '{"a":1}' })
        assert.equal(good.status, 200)
        assert.deepEqual(JSON.parse(good.body), { a: 1 })
    })
})

test('route params only accept simple ids', async () => {
    await withServer({ 'GET /api/sessions/:id': async ({ params }) => params }, async (port) => {
        const ok = await request(port, { path: '/api/sessions/ABC-1' })
        assert.deepEqual(JSON.parse(ok.body), { id: 'ABC-1' })
        const bad = await request(port, { path: '/api/sessions/..%2F..' })
        assert.equal(bad.status, 404)
    })
})

test('static files cannot escape the public folder', async () => {
    await withServer({}, async (port) => {
        const res = await request(port, { path: '/..%2Fpackage.json' })
        assert.equal(res.status, 404)
        const res2 = await request(port, { path: '/%2e%2e/server.js' })
        assert.equal(res2.status, 404)
    })
})

test('API errors come back as JSON with the upstream status', async () => {
    await withServer({ 'GET /api/boom': async () => { const e = new Error('Console offline'); e.status = 400; e.body = '{"code":"X"}'; throw e } }, async (port) => {
        const res = await request(port, { path: '/api/boom' })
        assert.equal(res.status, 502)
        const body = JSON.parse(res.body)
        assert.equal(body.error, 'Console offline')
        assert.equal(body.upstreamStatus, 400)
    })
})

test('the page\'s own POST with no body is accepted (sign-in button)', async () => {
    const { requestInit } = await import('../public/request.js')
    let called = false
    await withServer({ 'POST /api/auth/start': async () => { called = true; return { ok: true } } }, async (port) => {
        const init = requestInit('POST')
        const res = await request(port, {
            method: init.method,
            path: '/api/auth/start',
            headers: { ...init.headers, origin: 'http://127.0.0.1:' + port, 'sec-fetch-site': 'same-origin' },
            body: init.body,
        })
        assert.equal(res.status, 200)
    })
    assert.equal(called, true)
})

test('serves the OBS view at /obs', async () => {
    await withServer({}, async (port) => {
        const res = await request(port, { path: '/obs' })
        assert.equal(res.status, 200)
        assert.match(res.body, /Cooked: OBS view/)
        assert.match(res.body, /obs\.js/)
        const script = await request(port, { path: '/obs.js' })
        assert.equal(script.status, 200)
        assert.match(String(script.headers['content-type']), /javascript/)
    })
})

test('serves the phone camera page at /camera', async () => {
    await withServer({}, async (port) => {
        const res = await request(port, { path: '/camera' })
        assert.equal(res.status, 200)
        assert.match(res.body, /Cooked: phone camera/)
        const script = await request(port, { path: '/camera-links.js' })
        assert.equal(script.status, 200)
        assert.match(String(script.headers['content-type']), /javascript/)
    })
})

test('serves the studio and overlay pages', async () => {
    await withServer({}, async (port) => {
        const studio = await request(port, { path: '/studio' })
        assert.equal(studio.status, 200)
        assert.match(studio.body, /Cooked: studio/)
        const overlay = await request(port, { path: '/overlay' })
        assert.equal(overlay.status, 200)
        assert.match(overlay.body, /Cooked: overlay/)
    })
})
