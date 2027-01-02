// Cooked stream test: a small local helper plus a web page.
//
// The helper signs in to your Microsoft/Xbox account, lists your consoles and
// talks to the xHome streaming service. The page (http://127.0.0.1:5280) plays
// the console's WebRTC stream with the xbox-xcloud-player library, in Cooked's
// own window, with no screen or window capture.
//
// It only listens on 127.0.0.1 and only answers requests addressed to that
// host, so other machines and web pages can't use your sign-in through it.

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

import { Auth, describeError } from './lib/auth.js'
import { XHomeClient } from './lib/xhome.js'
import { SessionManager } from './lib/sessions.js'
import { createRouter } from './lib/router.js'
import { wakeConsole, powerStateOf } from './lib/wake.js'
import { PAGE_COLUMNS, csvLine, logFileName, pageCsvLine } from './lib/quality-log.js'
import { SettingsStore } from './lib/settings.js'
import { cameraPage, getCameraPair, newCameraPair } from './lib/camera-pair.js'
import { OverlayStore } from './lib/overlay-state.js'
import { Studio, restoreStudioWhenReady } from './lib/studio.js'

const require = createRequire(import.meta.url)
const XboxWebApi = require('xbox-webapi').default

const HOST = '127.0.0.1'
const PORT = Number(process.env.COOKED_PORT || 5280)
const HERE = path.dirname(fileURLToPath(import.meta.url))

const auth = new Auth()
const settings = new SettingsStore()
const overlay = new OverlayStore(settings)
const studio = new Studio({
    settings,
    overlay,
    port: PORT,
    url: process.env.OBS_WS_URL || 'ws://127.0.0.1:4455',
    password: process.env.OBS_WS_PASSWORD || '',
})

let client
let clientToken
async function getClient() {
    const streaming = await auth.getStreaming()
    if (!client || clientToken !== streaming.token) {
        client = new XHomeClient({ baseUri: streaming.baseUri, token: streaming.token })
        clientToken = streaming.token
    }
    return client
}

const sessions = new SessionManager({
    getClient,
    getMsalUserToken: () => auth.getMsalUserToken(),
})

async function listConsoles() {
    // Greenlight lists consoles through Xbox Live (smartglass); the xHome
    // service's own list is the fallback.
    try {
        const web = await auth.getWebToken()
        const api = new XboxWebApi({ token: web.token, uhs: web.uhs })
        const result = await api.providers.smartglass.getConsolesList()
        const list = (result.data && result.data.result) || []
        return list.map((c) => ({ id: c.id, name: c.name, type: c.consoleType, power: c.powerState, streaming: c.consoleStreamingEnabled, source: 'xboxlive' }))
    } catch (error) {
        if (error.httpStatus === 401) {
            throw error
        }
        console.error('[consoles] Xbox Live list failed, trying the streaming service list:', describeError(error))
        const c = await getClient()
        const result = await c.getConsoles()
        return (result.results || []).map((x) => ({ id: x.serverId, name: x.deviceName, type: x.consoleType, power: x.powerState, source: 'xhome' }))
    }
}

async function smartglass() {
    const web = await auth.getWebToken()
    return new XboxWebApi({ token: web.token, uhs: web.uhs }).providers.smartglass
}

// Sends the Xbox Live power-on command if the console is asleep, and waits
// for it to come up. Returns at once if it's already on.
async function wake(consoleId) {
    const sg = await smartglass()
    let polls = 0
    try {
        const result = await wakeConsole({
            getPower: async () => {
                const state = powerStateOf(await sg.getConsoleStatus(consoleId))
                console.log('[wake] Power state ' + (polls++ === 0 ? 'before: ' : 'now: ') + state)
                return state
            },
            sendWake: async () => {
                console.log('[wake] Sending the Xbox Live wake command')
                try {
                    await sg.powerOn(consoleId)
                    console.log('[wake] Xbox Live accepted the wake command')
                } catch (error) {
                    console.error('[wake] Xbox Live refused the wake command:', describeError(error))
                    throw error
                }
            },
        })
        console.log(result.woke ? '[wake] Console woke after ' + result.seconds + 's' : '[wake] Console was already on; no wake needed')
        return result
    } catch (error) {
        console.error('[wake] Wake failed:', describeError(error))
        throw error
    }
}

const handler = createRouter({
    host: HOST,
    port: PORT,
    publicDir: path.join(HERE, 'public'),
    vendorFiles: {
        '/vendor/xCloudPlayer.min.js': require.resolve('xbox-xcloud-player/dist/assets/xCloudPlayer.min.js'),
    },
    api: {
        'GET /api/status': async () => ({ ...auth.status(), tokenFile: auth.tokenFile }),
        'GET /api/camera': async () => cameraPage(settings, getCameraPair(settings)),
        'POST /api/camera/new': async () => cameraPage(settings, newCameraPair(settings)),
        'GET /api/studio': async () => studio.status(),
        'POST /api/studio/connect': async () => {
            await studio.connect()
            return { ok: true, ...(await studio.status({ connect: false })) }
        },
        'POST /api/studio/preset': async () => ({ ok: true, ...(await studio.ensurePreset()) }),
        'POST /api/studio/offsets': async ({ body }) => ({ ok: true, ...(await studio.setOffsets(body)) }),
        'POST /api/studio/scene': async ({ body }) => ({ ok: true, ...(await studio.switchScene(body.scene)) }),
        'POST /api/studio/card': async ({ body }) => ({ ok: true, ...(await studio.setCard(body.card)) }),
        'POST /api/studio/stream/start': async () => ({ ok: true, stream: await studio.startStream() }),
        'POST /api/studio/stream/stop': async () => ({ ok: true, stream: await studio.stopStream() }),
        'GET /api/overlay': async () => overlay.get(),
        'POST /api/overlay': async ({ body }) => overlay.update(body),
        'POST /api/auth/start': async () => auth.startDeviceCode(),
        'POST /api/auth/signout': async () => { auth.signOut(); return { ok: true } },
        'GET /api/consoles': async () => ({ consoles: await listConsoles() }),
        'POST /api/consoles/:id/wake': async ({ params }) => wake(params.id),
        'GET /api/sessions': async () => ({ sessions: sessions.list() }),
        'POST /api/sessions': async ({ body }) => sessions.start(String(body.serverId || ''), { view: body.view, owner: body.owner }),
        'GET /api/sessions/:id': async ({ params }) => sessions.get(params.id) ?? notFound(),
        'POST /api/sessions/:id/sdp': async ({ params, body }) => (await known(params.id)).sendSdp(params.id, String(body.sdp || '')),
        'POST /api/sessions/:id/chatsdp': async ({ params, body }) => (await known(params.id)).sendChatSdp(params.id, String(body.sdp || '')),
        'POST /api/sessions/:id/ice': async ({ params, body }) => (await known(params.id)).sendIce(params.id, Array.isArray(body.candidates) ? body.candidates : []),
        // What the streaming service says about a session right now, for
        // working out why a stream ended.
        'GET /api/sessions/:id/service-state': async ({ params }) => {
            const result = await (await known(params.id)).getState(params.id)
            console.log('[session] Service says ' + shortId(params.id) + ' is ' + (result.state || '?') + (result.errorDetails ? ': ' + JSON.stringify(result.errorDetails).slice(0, 300) : ''))
            return { state: result.state, errorDetails: result.errorDetails }
        },
        'POST /api/sessions/:id/keepalive': async ({ params }) => {
            try {
                const result = await (await known(params.id)).keepalive(params.id)
                console.log('[session] Keepalive for ' + shortId(params.id) + ' answered: ' + (JSON.stringify(result ?? null) || '').slice(0, 200))
                return result ?? { ok: true }
            } catch (error) {
                console.error('[session] Keepalive failed for ' + shortId(params.id) + ':', describeError(error))
                throw error
            }
        },
        'DELETE /api/sessions/:id': async ({ params }) => {
            const s = sessions.get(params.id)
            console.log('[session] Stop asked for ' + shortId(params.id) + (s ? ' (' + s.view + ')' : ''))
            await sessions.stop(params.id)
            return { ok: true }
        },
        // The OBS view opened with log=1 sends its numbers every 10 seconds
        // for the OBS quality check; they go to logs/obs-view-<time>.csv.
        'POST /api/stats': async ({ body }) => {
            fs.appendFileSync(viewLogFile(), pageCsvLine(body))
            return { ok: true }
        },
        // The OBS view has no window to show errors in, so it reports here.
        'POST /api/log': async ({ body }) => {
            const view = String(body.view || 'page').replace(/[^a-z]/g, '').slice(0, 10)
            const text = String(body.message || '').replace(/[\r\n]+/g, ' ').slice(0, 500)
            if (text) {
                console.log('[' + view + '] ' + text)
            }
            return { ok: true }
        },
    },
})

let stopStudioRestore
let viewLog
function viewLogFile() {
    if (!viewLog) {
        const dir = path.join(HERE, 'logs')
        fs.mkdirSync(dir, { recursive: true })
        viewLog = path.join(dir, logFileName('obs-view'))
        fs.writeFileSync(viewLog, csvLine(PAGE_COLUMNS))
        console.log('[stats] Logging the OBS view to ' + viewLog)
    }
    return viewLog
}

async function known(sessionId) {
    if (!sessions.has(sessionId)) {
        notFound()
    }
    sessions.touch(sessionId)
    return getClient()
}

function shortId(id) {
    return String(id).slice(0, 8)
}

function notFound() {
    const error = new Error('Not found')
    error.httpStatus = 404
    throw error
}

const server = http.createServer(handler)

server.listen(PORT, HOST, async () => {
    console.log('')
    console.log('  Cooked stream test')
    console.log('  Open http://' + HOST + ':' + PORT + ' in Chrome or Edge.')
    console.log('  OBS Browser Source URL: http://' + HOST + ':' + PORT + '/obs')
    console.log('  Studio: http://' + HOST + ':' + PORT + '/studio')
    console.log('  Sign-in is saved to: ' + auth.tokenFile)
    console.log('  Press Ctrl+C to stop.')
    console.log('')
    stopStudioRestore = restoreStudioWhenReady(studio)
    if (await auth.resume()) {
        console.log('  Signed in with your saved sign-in.')
    }
})

function shutdown() {
    stopStudioRestore?.()
    studio.close()
    sessions.stopAllTimers()
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 1000).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
