// Microsoft / Xbox sign-in, done the way Greenlight 2.4 does it: the xal-node
// library's MSAL device-code flow (you open microsoft.com/link and type a code).
// Tokens are saved to a file in your user profile, never in this repository.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { TokenStore, Msal } = require('xal-node')

/** Where tokens live. Override with COOKED_TOKEN_FILE. */
export function defaultTokenFile(env = process.env, platform = process.platform, home = os.homedir()) {
    if (env.COOKED_TOKEN_FILE) {
        return env.COOKED_TOKEN_FILE
    }
    if (platform === 'win32') {
        const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming')
        return path.join(appData, 'Cooked', 'xbox-tokens.json')
    }
    if (platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'Cooked', 'xbox-tokens.json')
    }
    return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'cooked', 'xbox-tokens.json')
}

export class Auth {
    constructor(tokenFile = defaultTokenFile()) {
        this.tokenFile = tokenFile
        fs.mkdirSync(path.dirname(tokenFile), { recursive: true })
        this._store = new TokenStore()
        this._store.load(tokenFile, true)
        this._msal = new Msal(this._store)

        this.state = 'signed-out' // signed-out | resuming | waiting-for-code | signed-in | error
        this.deviceCode = undefined // { user_code, verification_uri, expires_at }
        this.error = undefined
        this.streaming = undefined // { baseUri, token } for xHome
    }

    hasSavedSignIn() {
        return this._store.getUserToken() !== undefined
    }

    /** Use saved tokens if there are any. Resolves true when signed in. */
    async resume() {
        if (!this.hasSavedSignIn()) {
            return false
        }
        // Refreshing the saved tokens takes a few seconds. Say so, so a page
        // opened in the meantime waits instead of asking to sign in again.
        this.state = 'resuming'
        try {
            await this._loadStreamingToken()
            return true
        } catch (error) {
            this._fail('Saved sign-in could not be refreshed. Please sign in again.', error)
            return false
        }
    }

    /** Start the device-code flow. Returns the code to show the user. */
    async startDeviceCode() {
        const data = await this._msal.doDeviceCodeAuth()
        this.state = 'waiting-for-code'
        this.error = undefined
        this.deviceCode = {
            user_code: data.user_code,
            verification_uri: data.verification_uri,
            expires_at: Date.now() + data.expires_in * 1000,
        }

        // Poll in the background; the page polls /api/status to see the result.
        this._msal.doPollForDeviceCodeAuth(data.device_code)
            .then(() => this._loadStreamingToken())
            .catch((error) => this._fail('Sign-in did not finish. Try again.', error))

        return this.deviceCode
    }

    async _loadStreamingToken() {
        const tokens = await this._msal.getStreamingTokens()
        const home = tokens.xHomeToken
        if (!home || !home.data || !home.data.gsToken) {
            throw new Error('This account did not get a remote play (xHome) token.')
        }
        this.streaming = { baseUri: home.getDefaultRegion().baseUri, token: home.data.gsToken, expiresAt: Date.now() + home.getSecondsValid() * 1000 }
        this.state = 'signed-in'
        this.deviceCode = undefined
        this.error = undefined
    }

    /** Fresh xHome token, refreshing when it is within 5 minutes of expiry. */
    async getStreaming() {
        if (this.state !== 'signed-in') {
            throw notSignedIn()
        }
        if (this.streaming.expiresAt - Date.now() < 5 * 60 * 1000) {
            await this._loadStreamingToken()
        }
        return this.streaming
    }

    /** Web (XSTS) token for the Xbox Live console list, as Greenlight uses. */
    async getWebToken() {
        if (this.state !== 'signed-in') {
            throw notSignedIn()
        }
        const webToken = await this._msal.getWebToken()
        return { token: webToken.data.Token, uhs: webToken.data.DisplayClaims.xui[0].uhs }
    }

    /** The token the console asks for when a session reaches ReadyToConnect. */
    async getMsalUserToken() {
        if (this.state !== 'signed-in') {
            throw notSignedIn()
        }
        const msalToken = await this._msal.getMsalToken()
        return msalToken.data.lpt
    }

    signOut() {
        this._store.removeAll()
        this.state = 'signed-out'
        this.streaming = undefined
        this.deviceCode = undefined
        this.error = undefined
    }

    status() {
        return {
            state: this.state,
            deviceCode: this.state === 'waiting-for-code' ? this.deviceCode : undefined,
            error: this.error,
        }
    }

    _fail(message, error) {
        this.state = 'error'
        this.deviceCode = undefined
        this.error = message
        // Log the reason without tokens: error objects from these libraries can carry request bodies.
        console.error('[auth]', message, describeError(error))
    }
}

export function describeError(error) {
    if (!error) {
        return ''
    }
    if (error instanceof Error) {
        return error.name + ': ' + error.message
    }
    if (typeof error === 'object' && 'statuscode' in error) {
        return 'HTTP ' + error.statuscode
    }
    if (typeof error === 'object' && 'status' in error) {
        return 'HTTP ' + error.status
    }
    return String(error).slice(0, 200)
}

function notSignedIn() {
    const error = new Error('Not signed in')
    error.httpStatus = 401
    return error
}
