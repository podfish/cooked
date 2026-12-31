// Client for the xHome (console remote play) streaming service.
//
// The endpoints, request bodies and headers mirror Greenlight's
// packages/desktop/main/helpers/xcloudapi.ts (MIT, (c) UnknownSKL / Jim Kroon),
// which is the client Steven confirmed working against his console.
// This is not a public Microsoft API and can change without notice.

import { teredoCandidates } from './teredo.js'

const SESSION_TYPE = 'home'

// Device info Greenlight sends with the play request.
const DEVICE_INFO = JSON.stringify({
    appInfo: {
        env: {
            clientAppId: 'Microsoft.GamingApp',
            clientAppType: 'native',
            clientAppVersion: '2203.1001.4.0',
            clientSdkVersion: '8.5.2',
            httpEnvironment: 'prod',
            sdkInstallId: '',
        },
    },
    dev: {
        hw: { make: 'Microsoft', model: 'Surface Pro', sdktype: 'native' },
        os: { name: 'Windows 11', ver: '22631.2715', platform: 'desktop' },
        displayInfo: {
            dimensions: { widthInPixels: 1920, heightInPixels: 1080 },
            pixelDensity: { dpiX: 1, dpiY: 1 },
        },
    },
})

export class XHomeError extends Error {
    constructor(message, { status, body, url } = {}) {
        super(message)
        this.name = 'XHomeError'
        this.status = status
        this.body = body
        this.url = url
    }
}

export class XHomeClient {
    /**
     * @param {object} opts
     * @param {string} opts.baseUri  e.g. https://xxx.core.gssv-play-prodxhome.xboxlive.com
     * @param {string} opts.token    xHome gsToken
     * @param {string} [opts.locale]
     * @param {Function} [opts.fetch] injectable for tests
     * @param {number} [opts.retryDelayMs] delay between 204 retries
     * @param {number} [opts.maxRetries]
     */
    constructor({ baseUri, token, locale = 'en-US', fetch: fetchImpl = globalThis.fetch, retryDelayMs = 750, maxRetries = 80 }) {
        const url = new URL(baseUri)
        if (url.protocol !== 'https:' || !url.hostname.endsWith('.xboxlive.com')) {
            throw new XHomeError('Refusing to talk to a streaming host outside xboxlive.com: ' + url.hostname)
        }
        this._base = url.origin
        this._token = token
        this._locale = locale
        this._fetch = fetchImpl
        this._retryDelayMs = retryDelayMs
        this._maxRetries = maxRetries
    }

    async _request(method, path, { body, headers = {}, retryOn204 = false } = {}) {
        for (let attempt = 0; ; attempt++) {
            const response = await this._fetch(this._base + path, {
                method,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer ' + this._token,
                    ...headers,
                },
                body: body === undefined ? undefined : JSON.stringify(body),
            })
            const text = await response.text()

            if (response.status === 204 && retryOn204) {
                if (attempt >= this._maxRetries) {
                    throw new XHomeError('Timed out waiting for ' + path, { status: 204, url: path })
                }
                await sleep(this._retryDelayMs)
                continue
            }

            if (response.status < 200 || response.status > 299) {
                throw new XHomeError(method + ' ' + path + ' failed with HTTP ' + response.status, { status: response.status, body: text, url: path })
            }

            if (text === '') {
                return {}
            }
            try {
                return JSON.parse(text)
            } catch {
                return text
            }
        }
    }

    sessionPath(sessionId, suffix = '') {
        if (!/^[A-Za-z0-9-]+$/.test(sessionId)) {
            throw new XHomeError('Invalid session id')
        }
        return '/v5/sessions/' + SESSION_TYPE + '/' + sessionId + suffix
    }

    /** Consoles registered for remote play, as the xHome service sees them. */
    getConsoles() {
        return this._request('GET', '/v6/servers/home')
    }

    /** Ask the service to start a home stream to the console with this serverId. */
    async startStream(serverId) {
        if (!/^[A-Za-z0-9]+$/.test(serverId)) {
            throw new XHomeError('Invalid console id')
        }
        const result = await this._request('POST', '/v5/sessions/' + SESSION_TYPE + '/play', {
            headers: { 'X-MS-Device-Info': DEVICE_INFO },
            body: {
                titleId: '',
                systemUpdateGroup: '',
                clientSessionId: '',
                settings: {
                    nanoVersion: 'V3;WebrtcTransport.dll',
                    enableTextToSpeech: false,
                    highContrast: 0,
                    locale: this._locale,
                    useIceConnection: false,
                    timezoneOffsetMinutes: 120,
                    sdkType: 'web',
                    osName: 'windows',
                },
                serverId,
                fallbackRegionNames: [],
            },
        })
        return { sessionId: sessionIdFromPath(result.sessionPath), sessionPath: result.sessionPath }
    }

    getState(sessionId) {
        return this._request('GET', this.sessionPath(sessionId, '/state'))
    }

    /** Send the browser's SDP offer and wait for the console's answer. Returns { sdp, ... }. */
    async sendSdp(sessionId, sdp) {
        await this._request('POST', this.sessionPath(sessionId, '/sdp'), {
            body: {
                messageType: 'offer',
                sdp,
                configuration: {
                    chatConfiguration: {
                        bytesPerSample: 2,
                        expectedClipDurationMs: 20,
                        format: { codec: 'opus', container: 'webm' },
                        numChannels: 1,
                        sampleFrequencyHz: 24000,
                    },
                    chat: { minVersion: 1, maxVersion: 1 },
                    control: { minVersion: 1, maxVersion: 3 },
                    input: { minVersion: 1, maxVersion: 8 },
                    message: { minVersion: 1, maxVersion: 1 },
                },
            },
        })
        return this._readExchange(this.sessionPath(sessionId, '/sdp'))
    }

    /** Renegotiation the player asks for when it opens the chat (mic) channel. */
    async sendChatSdp(sessionId, sdp) {
        await this._request('POST', this.sessionPath(sessionId, '/sdp'), {
            body: { messageType: 'offer', sdp, configuration: { isMediaStreamsChatRenegotiation: true } },
        })
        return this._readExchange(this.sessionPath(sessionId, '/sdp'))
    }

    /** Send local ICE candidates; returns the console's candidates plus Teredo-derived IPv4 ones. */
    async sendIce(sessionId, candidates) {
        await this._request('POST', this.sessionPath(sessionId, '/ice'), {
            body: { messageType: 'iceCandidate', candidate: candidates },
        })
        const remote = await this._readExchange(this.sessionPath(sessionId, '/ice'))
        return teredoCandidates(remote)
    }

    /** Hand the console the user's MSAL token once the session reaches ReadyToConnect. */
    connect(sessionId, userToken) {
        return this._request('POST', this.sessionPath(sessionId, '/connect'), { body: { userToken } })
    }

    keepalive(sessionId) {
        return this._request('POST', this.sessionPath(sessionId, '/keepalive'), { body: {} })
    }

    stop(sessionId) {
        return this._request('DELETE', this.sessionPath(sessionId))
    }

    async _readExchange(path) {
        const result = await this._request('GET', path, { retryOn204: true })
        if (result && typeof result.exchangeResponse === 'string') {
            return JSON.parse(result.exchangeResponse)
        }
        throw new XHomeError('Unexpected exchange response from ' + path, { body: JSON.stringify(result) })
    }
}

export function sessionIdFromPath(sessionPath) {
    // e.g. "v5/sessions/home/ABCD-1234" -> "ABCD-1234" (Greenlight takes split('/')[3])
    if (typeof sessionPath !== 'string') {
        throw new XHomeError('Play response had no sessionPath')
    }
    const parts = sessionPath.replace(/^\//, '').split('/')
    const id = parts[3]
    if (!id) {
        throw new XHomeError('Could not read session id from ' + sessionPath)
    }
    return id
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}
