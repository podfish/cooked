// Tracks stream sessions and walks each one through the states the service
// reports, the same way Greenlight's StreamManager.monitorSession does:
//   Provisioning -> ReadyToConnect (send the MSAL token) -> Provisioned (start the player)
// or Failed with errorDetails.

import { describeError } from './auth.js'

export class SessionManager {
    /**
     * @param {object} deps
     * @param {() => Promise<import('./xhome.js').XHomeClient>} deps.getClient
     * @param {() => Promise<string>} deps.getMsalUserToken
     * @param {number} [deps.pollMs]
     * @param {number} [deps.timeoutMs] give up on a session that never provisions
     * @param {number} [deps.staleMs] forget a session no page has asked about for this long
     * @param {() => number} [deps.now]
     */
    constructor({ getClient, getMsalUserToken, pollMs = 1000, timeoutMs = 3 * 60 * 1000, staleMs = 90 * 1000, now = Date.now }) {
        this._getClient = getClient
        this._getMsalUserToken = getMsalUserToken
        this._pollMs = pollMs
        this._timeoutMs = timeoutMs
        this._staleMs = staleMs
        this._now = now
        this._sessions = new Map()
    }

    /**
     * @param {string} serverId
     * @param {object} [who] which window started it, so another window can see it
     * @param {string} [who.view]  'page' (the test page) or 'obs' (the OBS view)
     * @param {string} [who.owner] a random id per browser tab
     */
    async start(serverId, { view = 'page', owner = '' } = {}) {
        const client = await this._getClient()
        const { sessionId } = await client.startStream(serverId)
        const now = this._now()
        const session = {
            id: sessionId,
            serverId,
            view: cleanLabel(view),
            owner: cleanLabel(owner),
            state: 'New',
            playerState: 'pending',
            startedAt: now,
            lastSeen: now,
            connectSent: false,
        }
        this._sessions.set(sessionId, session)
        console.log('[session] Started ' + String(sessionId).slice(0, 8) + ' (' + session.view + ')')
        this._schedule(sessionId)
        return this.get(sessionId)
    }

    get(sessionId) {
        const s = this._sessions.get(sessionId)
        if (!s) {
            return undefined
        }
        s.lastSeen = this._now()
        return this._describe(s)
    }

    /** Marks a session as still in use (its page sent a keepalive, SDP or ICE). */
    touch(sessionId) {
        const s = this._sessions.get(sessionId)
        if (s) {
            s.lastSeen = this._now()
        }
    }

    /**
     * Sessions some window is still using. The console streams to one window at
     * a time, so the pages check this before they start a stream of their own.
     * A session whose page went away without saying so (OBS closed, a crash) is
     * forgotten after staleMs and stopped at the service.
     */
    list() {
        const now = this._now()
        const out = []
        for (const s of [...this._sessions.values()]) {
            if (now - s.lastSeen > this._staleMs) {
                console.log('[session] Forgot ' + String(s.id).slice(0, 8) + ' (' + s.view + '): no page asked about it for ' + Math.round(this._staleMs / 1000) + ' s')
                clearTimeout(s.timer)
                this._sessions.delete(s.id)
                if (s.playerState !== 'failed') {
                    this._getClient().then((c) => c.stop(s.id)).catch(() => {})
                }
                continue
            }
            // A failed session streams nothing, so it doesn't count as in use.
            if (s.playerState !== 'failed') {
                out.push(this._describe(s))
            }
        }
        return out
    }

    _describe(s) {
        return { id: s.id, serverId: s.serverId, view: s.view, owner: s.owner, state: s.state, playerState: s.playerState, errorDetails: s.errorDetails }
    }

    has(sessionId) {
        return this._sessions.has(sessionId)
    }

    async stop(sessionId) {
        const s = this._sessions.get(sessionId)
        if (s) {
            clearTimeout(s.timer)
            this._sessions.delete(sessionId)
        }
        const client = await this._getClient()
        return client.stop(sessionId)
    }

    stopAllTimers() {
        for (const s of this._sessions.values()) {
            clearTimeout(s.timer)
        }
    }

    _schedule(sessionId) {
        const s = this._sessions.get(sessionId)
        if (!s) {
            return
        }
        s.timer = setTimeout(() => {
            this._check(sessionId).catch((error) => {
                console.error('[session]', sessionId, describeError(error))
            })
        }, this._pollMs)
    }

    async _check(sessionId) {
        const s = this._sessions.get(sessionId)
        if (!s) {
            return
        }
        if (Date.now() - s.startedAt > this._timeoutMs && s.playerState === 'pending') {
            s.playerState = 'failed'
            s.errorDetails = { code: 'Timeout', message: 'The console did not get ready within ' + Math.round(this._timeoutMs / 1000) + ' seconds.' }
            return
        }

        const client = await this._getClient()
        let result
        try {
            result = await client.getState(sessionId)
        } catch (error) {
            if (error.status === 404) {
                s.playerState = 'failed'
                s.errorDetails = { code: 'SessionNotFound', message: 'The service no longer knows this session.' }
                return
            }
            this._schedule(sessionId)
            return
        }

        s.state = result.state
        switch (result.state) {
            case 'Provisioned':
                s.playerState = 'started'
                return

            case 'ReadyToConnect':
                if (!s.connectSent) {
                    s.connectSent = true
                    const userToken = await this._getMsalUserToken()
                    await client.connect(sessionId, userToken)
                }
                this._schedule(sessionId)
                return

            case 'Failed':
                console.log('[session] ' + String(sessionId).slice(0, 8) + ' failed at the service:', JSON.stringify(result.errorDetails || {}).slice(0, 300))
                s.playerState = 'failed'
                s.errorDetails = result.errorDetails
                return

            default:
                // Provisioning, New, WaitingForResources, and anything new: keep waiting.
                this._schedule(sessionId)
        }
    }
}

function cleanLabel(value) {
    return String(value || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40)
}
