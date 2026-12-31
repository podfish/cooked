import test from 'node:test'
import assert from 'node:assert/strict'

import { cameraLinks, randomToken, validPair } from '../public/camera-links.js'

test('camera links: front camera on the phone, view without sound for OBS', () => {
    const links = cameraLinks({ id: 'abcDEF234567', password: 'pw23456789ab' })
    const phone = new URL(links.phone)
    const obs = new URL(links.obs)
    assert.equal(phone.origin, 'https://vdo.ninja')
    assert.equal(phone.searchParams.get('push'), 'abcDEF234567')
    assert.equal(phone.searchParams.get('facing'), 'front')
    assert.equal(phone.searchParams.get('password'), 'pw23456789ab')
    assert.ok(phone.searchParams.has('webcam'))
    assert.ok(phone.searchParams.has('autostart'))
    assert.equal(obs.searchParams.get('view'), 'abcDEF234567')
    assert.equal(obs.searchParams.get('password'), 'pw23456789ab')
    assert.ok(obs.searchParams.has('noaudio'))
    assert.ok(!obs.searchParams.has('push'))
})

test('camera links refuse ids that could change the link', () => {
    assert.throws(() => cameraLinks({ id: 'abc&view=x123', password: 'pw23456789ab' }))
    assert.throws(() => cameraLinks({ id: 'short', password: 'pw23456789ab' }))
    assert.throws(() => cameraLinks({ id: 'abcDEF234567' }))
    assert.equal(validPair(null), false)
})

test('randomToken gives letters and digits of the asked length, without look-alikes', () => {
    const t = randomToken(20)
    assert.match(t, /^[A-Za-z0-9]{20}$/)
    assert.doesNotMatch(t, /[l1O0I]/)
    assert.notEqual(randomToken(20), t)
})

test('randomToken skips biased bytes', () => {
    // 255 is above the last full set of the alphabet, so it is skipped; 0 maps to "a".
    let calls = 0
    const fake = (n) => { calls++; return new Uint8Array(n).fill(calls === 1 ? 255 : 0) }
    assert.equal(randomToken(4, fake), 'aaaa')
    assert.equal(calls, 2)
})
