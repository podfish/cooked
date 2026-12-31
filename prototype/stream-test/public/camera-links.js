// Links for the phone camera (issue #5). The phone sends its front camera
// with VDO.Ninja, a free, open source WebRTC site that needs no app; OBS
// shows it with a Browser Source. Kept apart from camera.js so it can be
// tested in Node.

export const VDO_NINJA = 'https://vdo.ninja/'

const ID_PATTERN = /^[A-Za-z0-9]{12,40}$/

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

/**
 * Phone link: front camera, starts as soon as the phone allows the camera.
 * OBS link: just that camera, sharper than VDO.Ninja's default, without the
 * phone's microphone (your headset carries your voice; the phone mic would
 * pick up the TV and echo).
 */
export function cameraLinks({ id, password }) {
    if (!validPair({ id, password })) {
        throw new Error('bad camera id or password')
    }
    const phone = new URL(VDO_NINJA)
    phone.search = 'push=' + id + '&webcam&facing=front&autostart&password=' + password
    const obs = new URL(VDO_NINJA)
    obs.search = 'view=' + id + '&password=' + password + '&videobitrate=4000&noaudio'
    return { phone: phone.href, obs: obs.href }
}
