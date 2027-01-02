// The phone camera page at http://127.0.0.1:5280/camera: shows this computer's
// camera links from the helper and makes new ones when asked.

import { qrSvg } from './qr.js'

const status = document.getElementById('camera-status')
let links

function show(data) {
    links = data.links
    document.getElementById('turn-notice').hidden = !data.turnActive
    document.getElementById('phone-link').textContent = links.phone
    document.getElementById('obs-link').textContent = links.obs
    // The SVG is built here from the link alone, so it holds only our own markup.
    try {
        document.getElementById('phone-qr').innerHTML = qrSvg(links.phone)
    } catch {
        document.getElementById('phone-qr').textContent = 'Could not draw the QR code (a very long TURN link may not fit). Copy the link instead.'
    }
}

async function request(path, options) {
    const response = await fetch(path, options)
    let data = {}
    try {
        data = await response.json()
    } catch { /* ignore */ }
    if (!response.ok || !data || !data.links) {
        const detail = data && typeof data.error === 'string' ? data.error : 'HTTP ' + response.status
        throw new Error(detail)
    }
    return data
}

async function copy(text, what) {
    if (!text) {
        status.textContent = 'The camera links are still loading.'
        return
    }
    try {
        await navigator.clipboard.writeText(text)
        status.textContent = what + ' copied.'
    } catch {
        status.textContent = 'Could not copy. Select the link and copy it by hand.'
    }
}

async function load() {
    status.textContent = 'Loading camera links…'
    try {
        show(await request('/api/camera'))
        status.textContent = ''
    } catch (error) {
        status.textContent = 'Could not load the camera links: ' + error.message
    }
}

document.getElementById('copy-phone').addEventListener('click', () => copy(links && links.phone, 'Phone link'))
document.getElementById('copy-obs').addEventListener('click', () => copy(links && links.obs, 'OBS link'))
document.getElementById('new-links').addEventListener('click', async () => {
    const button = document.getElementById('new-links')
    button.disabled = true
    status.textContent = 'Making new links…'
    try {
        show(await request('/api/camera/new', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}',
        }))
        status.textContent = 'New links made. Update the OBS source and open the new phone link.'
    } catch (error) {
        status.textContent = 'Could not make new links: ' + error.message
    } finally {
        button.disabled = false
    }
})

load()
