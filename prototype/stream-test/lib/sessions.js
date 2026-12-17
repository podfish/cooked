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
     */
    constructor({ getClient, getMsalUserToken, pollMs = 1000, timeoutMs = 3 * 60 * 1000 }) {
        this._getClient = getClient
        this._getMsalUserToken = getMsalUserToken
        this._pollMs = pollMs
        this._timeoutMs = timeoutMs
        this._sessions = new Map()
    }

    async start(serverId) {
        const client = await this._getClient()
        const { sessionId } = await client.startStream(serverId)
        const session = { id: sessionId, serverId, state: 'New', playerState: 'pending', startedAt: Date.now(), connectSent: false }
        this._sessions.set(sessionId, session)
        this._schedule(sessionId)
        return this.get(sessionId)
    }

    get(sessionId) {
        const s = this._sessions.get(sessionId)
        if (!s) {
            return undefined
        }
        return { id: s.id, serverId: s.serverId, state: s.state, playerState: s.playerState, errorDetails: s.errorDetails }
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
                s.playerState = 'failed'
                s.errorDetails = result.errorDetails
                return

            default:
                // Provisioning, New, WaitingForResources, and anything new: keep waiting.
                this._schedule(sessionId)
        }
    }
}
