import { obsAuthAnswer } from './quality-log.js'

export const OBS_RPC_VERSION = 1

export class ObsError extends Error {
    constructor(message, { code, requestType, requestStatus } = {}) {
        super(message)
        this.name = 'ObsError'
        if (code !== undefined) {
            this.code = code
        }
        if (requestType !== undefined) {
            this.requestType = requestType
        }
        if (requestStatus !== undefined) {
            this.requestStatus = requestStatus
        }
    }
}

export class ObsClient {
    constructor({
        url = 'ws://127.0.0.1:4455',
        password = '',
        connectTimeoutMs = 5000,
        requestTimeoutMs = 5000,
        WebSocketImpl = globalThis.WebSocket,
    } = {}) {
        this.url = url
        this.password = String(password ?? '')
        this.connectTimeoutMs = connectTimeoutMs
        this.requestTimeoutMs = requestTimeoutMs
        this._WebSocket = WebSocketImpl
        this._ws = undefined
        this._state = 'closed'
        this._identified = false
        this._nextId = 1
        this._pending = new Map()
        this._eventHandlers = new Map()
        this._closeHandlers = new Set()
        this._connectPromise = undefined
        this._resolveConnect = undefined
        this._rejectConnect = undefined
        this._connectTimer = undefined
        this.closeCode = undefined
        this.closeReason = undefined
        this.negotiatedRpcVersion = undefined
    }

    get connected() {
        return this._state === 'open' && this._identified
    }

    async connect(options = {}) {
        if (this.connected) {
            return this
        }
        if (this._connectPromise) {
            return this._connectPromise
        }
        const timeoutMs = options.timeoutMs ?? this.connectTimeoutMs
        const opening = new Promise((resolve, reject) => {
            this._resolveConnect = resolve
            this._rejectConnect = reject
            this._connectTimer = setTimeout(() => {
                this._failConnect(new ObsError('OBS did not answer at ' + this.url + ' within ' + Math.round(timeoutMs) + ' ms. Is OBS running with its WebSocket server on (Tools > WebSocket Server Settings)?', { code: 'TIMEOUT' }))
            }, timeoutMs)
            this._connectTimer.unref?.()

            let ws
            try {
                ws = new this._WebSocket(this.url)
            } catch (error) {
                const detail = error && error.message ? ' (' + error.message + ')' : ''
                this._failConnect(new ObsError('Could not connect to OBS at ' + this.url + detail, { code: 'CONNECT' }))
                return
            }
            this._ws = ws
            this._state = 'connecting'
            this.closeCode = undefined
            this.closeReason = undefined
            ws.addEventListener('open', () => {
                if (this._ws === ws) {
                    this._state = 'identifying'
                }
            })
            ws.addEventListener('message', (event) => {
                if (this._ws === ws) {
                    this._handleMessage(event.data)
                }
            })
            ws.addEventListener('close', (event) => {
                if (this._ws === ws) {
                    this._handleClose(event.code, event.reason)
                }
            })
            ws.addEventListener('error', () => {})
        })
        this._connectPromise = opening
        try {
            return await opening
        } finally {
            if (this._connectPromise === opening) {
                this._connectPromise = undefined
            }
        }
    }

    request(requestType, requestData, options = {}) {
        if (!this.connected || !this._ws) {
            return Promise.reject(new ObsError('Not connected to OBS', { code: 'NOT_CONNECTED', requestType }))
        }
        const requestId = String(this._nextId++)
        const d = { requestType, requestId }
        if (requestData !== undefined) {
            d.requestData = requestData
        }
        const timeoutMs = options.timeoutMs ?? this.requestTimeoutMs
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                if (this._pending.delete(requestId)) {
                    reject(new ObsError(requestType + ' got no answer from OBS', { code: 'TIMEOUT', requestType }))
                }
            }, timeoutMs)
            timer.unref?.()
            this._pending.set(requestId, { resolve, reject, timer, requestType })
            try {
                this._ws.send(JSON.stringify({ op: 6, d }))
            } catch {
                clearTimeout(timer)
                this._pending.delete(requestId)
                reject(new ObsError('Could not send ' + requestType + ' to OBS', { code: 'SEND', requestType }))
            }
        })
    }

    onEvent(eventType, handler) {
        let handlers = this._eventHandlers.get(eventType)
        if (!handlers) {
            handlers = new Set()
            this._eventHandlers.set(eventType, handlers)
        }
        handlers.add(handler)
        return () => {
            handlers.delete(handler)
        }
    }

    onClose(handler) {
        this._closeHandlers.add(handler)
        return () => {
            this._closeHandlers.delete(handler)
        }
    }

    close() {
        this._clearConnectTimer()
        const reject = this._rejectConnect
        this._resolveConnect = undefined
        this._rejectConnect = undefined
        const ws = this._ws
        this._ws = undefined
        this._state = 'closed'
        this._identified = false
        if (reject) {
            reject(new ObsError('Connection to OBS was closed', { code: 'CLOSED' }))
        }
        this._rejectPending(new ObsError('Connection to OBS closed', { code: 'CLOSED' }))
        if (ws) {
            try {
                ws.close(1000)
            } catch { /* ignore */ }
        }
    }

    _handleMessage(raw) {
        let text
        if (typeof raw === 'string') {
            text = raw
        } else if (raw instanceof ArrayBuffer) {
            text = Buffer.from(raw).toString('utf8')
        } else if (ArrayBuffer.isView(raw)) {
            text = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString('utf8')
        } else {
            text = String(raw)
        }
        let message
        try {
            message = JSON.parse(text)
        } catch {
            return
        }
        if (!message || typeof message !== 'object') {
            return
        }
        if (message.op === 0) {
            this._handleHello(message.d || {})
        } else if (message.op === 2) {
            this._handleIdentified(message.d || {})
        } else if (message.op === 5) {
            this._handleEvent(message.d || {})
        } else if (message.op === 7) {
            this._handleResponse(message.d || {})
        }
    }

    _handleHello(d) {
        if (this._state !== 'identifying' || !this._ws) {
            return
        }
        const identify = { rpcVersion: OBS_RPC_VERSION }
        const auth = d.authentication
        if (auth && typeof auth === 'object') {
            if (!this.password) {
                this._failConnect(new ObsError('OBS asks for a password. Set OBS_WS_PASSWORD and restart Cooked.', { code: 4009 }))
                return
            }
            identify.authentication = obsAuthAnswer(this.password, String(auth.salt || ''), String(auth.challenge || ''))
        }
        try {
            this._ws.send(JSON.stringify({ op: 1, d: identify }))
        } catch {
            this._failConnect(new ObsError('Could not answer OBS. Check the connection and try again.', { code: 'SEND' }))
        }
    }

    _handleIdentified(d) {
        if (this._state !== 'identifying') {
            return
        }
        this._clearConnectTimer()
        this._state = 'open'
        this._identified = true
        this.negotiatedRpcVersion = d.negotiatedRpcVersion
        const resolve = this._resolveConnect
        this._resolveConnect = undefined
        this._rejectConnect = undefined
        if (resolve) {
            resolve(this)
        }
    }

    _handleEvent(d) {
        const event = { type: d.eventType, data: d.eventData || {}, intent: d.eventIntent }
        for (const key of [d.eventType, '*']) {
            const handlers = this._eventHandlers.get(key)
            if (!handlers) {
                continue
            }
            for (const handler of [...handlers]) {
                try {
                    handler(event)
                } catch { /* ignore */ }
            }
        }
    }

    _handleResponse(d) {
        const pending = this._pending.get(d.requestId)
        if (!pending) {
            return
        }
        this._pending.delete(d.requestId)
        clearTimeout(pending.timer)
        const status = d.requestStatus || {}
        if (status.result === true) {
            pending.resolve(d.responseData || {})
            return
        }
        pending.reject(new ObsError(status.comment || (d.requestType || pending.requestType) + ' failed', {
            code: status.code,
            requestType: d.requestType || pending.requestType,
            requestStatus: status,
        }))
    }

    _handleClose(code, reason) {
        this._clearConnectTimer()
        const wasOpen = this._state === 'open' && this._identified
        const reject = this._rejectConnect
        this._ws = undefined
        this._state = 'closed'
        this._identified = false
        this.closeCode = code
        this.closeReason = reason
        this._resolveConnect = undefined
        this._rejectConnect = undefined
        if (reject) {
            reject(new ObsError(this._connectErrorMessage(code), { code }))
            return
        }
        const message = code === 4009
            ? 'OBS refused the password. Check OBS_WS_PASSWORD.'
            : 'Connection to OBS closed' + (code ? ' (code ' + code + ')' : '') + '.'
        this._rejectPending(new ObsError(message, { code }))
        if (wasOpen) {
            for (const handler of [...this._closeHandlers]) {
                try {
                    handler({ code, reason: reason || '' })
                } catch { /* ignore */ }
            }
        }
    }

    _connectErrorMessage(code) {
        if (code === 4009) {
            return 'OBS refused the password. Check OBS_WS_PASSWORD.'
        }
        if (code === 4010) {
            return 'OBS refused this WebSocket protocol version. Update OBS.'
        }
        return 'Could not reach OBS at ' + this.url + '. Is OBS running and its WebSocket server on (Tools > WebSocket Server Settings)?'
    }

    _failConnect(error) {
        this._clearConnectTimer()
        const reject = this._rejectConnect
        this._resolveConnect = undefined
        this._rejectConnect = undefined
        this._state = 'closed'
        this._identified = false
        const ws = this._ws
        this._ws = undefined
        if (ws) {
            try {
                ws.close()
            } catch { /* ignore */ }
        }
        if (reject) {
            reject(error)
        }
    }

    _rejectPending(error) {
        const pending = [...this._pending.values()]
        this._pending.clear()
        for (const request of pending) {
            clearTimeout(request.timer)
            request.reject(error)
        }
    }

    _clearConnectTimer() {
        if (this._connectTimer) {
            clearTimeout(this._connectTimer)
            this._connectTimer = undefined
        }
    }
}
