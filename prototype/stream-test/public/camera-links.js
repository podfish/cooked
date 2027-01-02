// Links for the phone camera (issue #5). The phone sends its front camera
// with VDO.Ninja, a free, open source WebRTC site that needs no app; OBS
// shows it with a Browser Source. Kept apart from camera.js so it can be
// tested in Node.

export const VDO_NINJA = 'https://vdo.ninja/'

const ID_PATTERN = /^[A-Za-z0-9]{12,40}$/
const TURN_URL_PATTERN = /^turns?:(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?::(\d{1,5}))?(?:\?transport=(?:udp|tcp))?$/
const TURN_MAX = 256

function hasControlOrSemicolon(text) {
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x3b) {
            return true
        }
    }
    return false
}

/** A random id or password: letters and digits only, so it survives any URL. */
export function randomToken(length = 20, random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
    const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let out = ''
    while (out.length < length) {
        for (const byte of random(length * 2)) {
            // Skip the top of the range so every character is equally likely.
            if (byte < 256 - (256 % alphabet.length) && out.length < length) {
                out += alphabet[byte % alphabet.length]
            }
        }
    }
    return out
}

export function validPair(pair) {
    return Boolean(pair && ID_PATTERN.test(String(pair.id)) && ID_PATTERN.test(String(pair.password)))
}

export function validateTurn(turn) {
    if (turn === undefined || turn === null) {
        return null
    }
    if (typeof turn !== 'object' || Array.isArray(turn)) {
        throw new Error('TURN settings must be an object with url, username and credential')
    }
    if (turn.url !== undefined && typeof turn.url !== 'string') {
        throw new Error('TURN server URL must be text')
    }
    const url = (turn.url || '').trim()
    if (turn.username !== undefined && typeof turn.username !== 'string') {
        throw new Error('TURN username must be text')
    }
    if (turn.credential !== undefined && typeof turn.credential !== 'string') {
        throw new Error('TURN credential must be text')
    }
    const username = turn.username || ''
    const credential = turn.credential || ''
    if (!url) {
        return null
    }
    if (url.length > 300 || hasControlOrSemicolon(url) || !TURN_URL_PATTERN.test(url)) {
        throw new Error('TURN server URL must start with turn: or turns:, like turn:turn.example.com:3478 or turns:turn.example.com:443?transport=tcp')
    }
    const port = TURN_URL_PATTERN.exec(url)[1]
    if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
        throw new Error('TURN server URL has a port outside 1 to 65535')
    }
    if (username.length > TURN_MAX || credential.length > TURN_MAX) {
        throw new Error('TURN username or credential is too long')
    }
    if (hasControlOrSemicolon(username) || hasControlOrSemicolon(credential)) {
        throw new Error('TURN username and credential cannot contain semicolons or control characters')
    }
    if (Boolean(username) !== Boolean(credential)) {
        throw new Error('TURN username and credential must be set together')
    }
    return { url, username, credential }
}

function turnParameter(turn) {
    const value = turn.username ? turn.username + ';' + turn.credential + ';' + turn.url : turn.url
    return 'turn=' + encodeURIComponent(value)
}

/**
 * Phone link: front camera, starts as soon as the phone allows the camera.
 * OBS link: just that camera, sharper than VDO.Ninja's default, without the
 * phone's microphone (your headset carries your voice; the phone mic would
 * pick up the TV and echo).
 */
export function cameraLinks({ id, password }, options = {}) {
    if (!validPair({ id, password })) {
        throw new Error('bad camera id or password')
    }
    const turn = validateTurn(options && options.turn)
    const phone = new URL(VDO_NINJA)
    let phoneSearch = 'push=' + id + '&webcam&facing=front&autostart&password=' + password
    const obs = new URL(VDO_NINJA)
    let obsSearch = 'view=' + id + '&password=' + password + '&videobitrate=4000&noaudio'
    if (turn) {
        const suffix = '&' + turnParameter(turn)
        phoneSearch += suffix
        obsSearch += suffix
    }
    phone.search = phoneSearch
    obs.search = obsSearch
    return { phone: phone.href, obs: obs.href }
}