// Tiny HTTP router for the local helper: static files, a few JSON API routes,
// and the checks that keep it local.

import fs from 'node:fs'
import path from 'node:path'

import { describeError } from './auth.js'

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
}

const MAX_BODY = 256 * 1024

// Short addresses for the pages: / is the test page, /obs the view for OBS,
// /camera the phone camera links.
const PAGES = {
    '/': 'index.html',
    '/obs': 'obs.html',
    '/camera': 'camera.html',
    '/studio': 'studio.html',
    '/overlay': 'overlay.html',
}

/**
 * @param {object} opts
 * @param {string} opts.host
 * @param {number} opts.port
 * @param {string} opts.publicDir
 * @param {Record<string,string>} opts.vendorFiles  url path -> absolute file path
 * @param {Record<string,Function>} opts.api        "METHOD /path/:param" -> async handler
 */
export function createRouter({ host, port, publicDir, vendorFiles = {}, api }) {
    const allowedHosts = new Set([host + ':' + port, 'localhost:' + port])
    const allowedOrigins = new Set(['http://' + host + ':' + port, 'http://localhost:' + port])
    const routes = Object.entries(api).map(([key, fn]) => {
        const [method, pattern] = key.split(' ')
        return { method, parts: pattern.split('/'), fn }
    })

    return async function handle(req, res) {
        // A web page on another site can't reach 127.0.0.1 through a renamed
        // host (DNS rebinding) or post to it cross-site.
        if (!allowedHosts.has(String(req.headers.host || ''))) {
            return send(res, 421, { error: 'Wrong host' })
        }
        const origin = req.headers.origin
        if (req.method !== 'GET' && req.method !== 'HEAD' && origin !== undefined && !allowedOrigins.has(origin)) {
            return send(res, 403, { error: 'Wrong origin' })
        }
        const secFetchSite = req.headers['sec-fetch-site']
        if (secFetchSite !== undefined && secFetchSite !== 'same-origin' && secFetchSite !== 'none' && String(req.url).startsWith('/api/')) {
            return send(res, 403, { error: 'Cross-site request refused' })
        }

        const url = new URL(req.url, 'http://' + host + ':' + port)

        if (url.pathname.startsWith('/api/')) {
            return handleApi(req, res, url)
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return send(res, 405, { error: 'Method not allowed' })
        }
        if (vendorFiles[url.pathname]) {
            return sendFile(res, vendorFiles[url.pathname])
        }
        const rel = PAGES[url.pathname] ?? decodeURIComponent(url.pathname).replace(/^\/+/, '')
        const file = path.resolve(publicDir, rel)
        if (!file.startsWith(path.resolve(publicDir) + path.sep)) {
            return send(res, 404, { error: 'Not found' })
        }
        return sendFile(res, file)
    }

    async function handleApi(req, res, url) {
        const route = match(req.method, url.pathname)
        if (!route) {
            return send(res, 404, { error: 'Not found' })
        }
        let body = {}
        if (req.method === 'POST') {
            try {
                body = await readJson(req)
            } catch (error) {
                return send(res, 400, { error: error.message })
            }
        }
        try {
            const result = await route.fn({ params: route.params, body, query: url.searchParams })
            return send(res, 200, result ?? {})
        } catch (error) {
            const status = error.httpStatus || 502
            console.error('[api]', req.method, url.pathname, describeError(error))
            return send(res, status, {
                error: error.message || 'Request failed',
                upstreamStatus: error.status,
                // Service error bodies explain failures (e.g. console offline) and hold no tokens.
                upstreamBody: typeof error.body === 'string' ? error.body.slice(0, 2000) : undefined,
            })
        }
    }

    function match(method, pathname) {
        const parts = pathname.split('/')
        for (const r of routes) {
            if (r.method !== method || r.parts.length !== parts.length) {
                continue
            }
            const params = {}
            let ok = true
            for (let i = 0; i < parts.length; i++) {
                if (r.parts[i].startsWith(':')) {
                    if (!/^[A-Za-z0-9-]+$/.test(parts[i])) {
                        ok = false
                        break
                    }
                    params[r.parts[i].slice(1)] = parts[i]
                } else if (r.parts[i] !== parts[i]) {
                    ok = false
                    break
                }
            }
            if (ok) {
                return { fn: r.fn, params }
            }
        }
        return undefined
    }
}

function readJson(req) {
    return new Promise((resolve, reject) => {
        const type = String(req.headers['content-type'] || '')
        if (!type.startsWith('application/json')) {
            reject(new Error('Expected application/json'))
            req.resume()
            return
        }
        let size = 0
        const chunks = []
        req.on('data', (chunk) => {
            size += chunk.length
            if (size > MAX_BODY) {
                reject(new Error('Body too large'))
                req.destroy()
                return
            }
            chunks.push(chunk)
        })
        req.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            if (text === '') {
                resolve({})
                return
            }
            try {
                const parsed = JSON.parse(text)
                resolve(parsed && typeof parsed === 'object' ? parsed : {})
            } catch {
                reject(new Error('Invalid JSON'))
            }
        })
        req.on('error', reject)
    })
}

function send(res, status, data) {
    const body = JSON.stringify(data)
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
    })
    res.end(body)
}

function sendFile(res, file) {
    fs.readFile(file, (error, data) => {
        if (error) {
            return send(res, 404, { error: 'Not found' })
        }
        res.writeHead(200, {
            'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        })
        res.end(data)
    })
}
