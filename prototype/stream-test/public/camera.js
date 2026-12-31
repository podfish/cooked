// The phone camera page at http://127.0.0.1:5280/camera: makes a camera id
// and password once, keeps them in this browser, and shows the two links.

import { cameraLinks, randomToken, validPair } from './camera-links.js'
import { qrSvg } from './qr.js'

const KEY = 'cooked.camera'

function load() {
    try {
        const pair = JSON.parse(localStorage.getItem(KEY) || 'null')
        if (validPair(pair)) {
            return pair
        }
    } catch {
        // Unreadable: make new ones.
    }
    return fresh()
}

function fresh() {
    const pair = { id: randomToken(20), password: randomToken(20) }
    try {
        localStorage.setItem(KEY, JSON.stringify(pair))
    } catch {
        // Storage blocked: links work for this visit only.
    }
    return pair
}

const status = document.getElementById('camera-status')
let links

function show(pair) {
    links = cameraLinks(pair)
    document.getElementById('phone-link').textContent = links.phone
    document.getElementById('obs-link').textContent = links.obs
    // The SVG is built here from the link alone, so it holds only our own markup.
    try {
        document.getElementById('phone-qr').innerHTML = qrSvg(links.phone)
    } catch {
        document.getElementById('phone-qr').textContent = 'Could not draw the QR code. Copy the link instead.'
    }
}

async function copy(text, what) {
    try {
        await navigator.clipboard.writeText(text)
        status.textContent = what + ' copied.'
    } catch {
        status.textContent = 'Could not copy. Select the link and copy it by hand.'
    }
}

document.getElementById('copy-phone').addEventListener('click', () => copy(links.phone, 'Phone link'))
document.getElementById('copy-obs').addEventListener('click', () => copy(links.obs, 'OBS link'))
document.getElementById('new-links').addEventListener('click', () => {
    show(fresh())
    status.textContent = 'New links made. Update the OBS source and open the new phone link.'
})

show(load())
