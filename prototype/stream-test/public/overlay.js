import { overlayView, parseOverlayState } from './overlay-state.js'
import { cameraFramePercent } from './overlay-layout.js'

const POLL_MS = 500

function setHidden(element, hidden) {
    if (element && element.hidden !== hidden) {
        element.hidden = hidden
    }
}

function setText(element, text) {
    if (element && element.textContent !== text) {
        element.textContent = text
    }
}

export function applyFrameGeometry(doc) {
    const frame = doc.getElementById('frame')
    if (!frame || !frame.style) {
        return
    }
    const percent = cameraFramePercent()
    frame.style.left = percent.left
    frame.style.top = percent.top
    frame.style.width = percent.width
    frame.style.height = percent.height
}

export function applyOverlayView(doc, view) {
    const card = doc.getElementById('card')
    setHidden(card, !view.card)
    if (view.card) {
        setText(doc.getElementById('card-title'), view.card.title)
        setText(doc.getElementById('card-subtitle'), view.card.subtitle)
    }

    const frame = doc.getElementById('frame')
    setHidden(frame, !view.frame.visible)
    const frameTag = doc.getElementById('frame-tag')
    setText(frameTag, view.frame.tag)
    setHidden(frameTag, !view.frame.tag)

    const lowerThird = doc.getElementById('lower-third')
    setHidden(lowerThird, !view.lowerThird.visible)
    const name = doc.getElementById('lower-third-name')
    const handles = doc.getElementById('lower-third-handles')
    setText(name, view.lowerThird.name)
    setText(handles, view.lowerThird.handles)
    setHidden(name, !view.lowerThird.name)
    setHidden(handles, !view.lowerThird.handles)
}

export function startOverlay({
    document: doc = globalThis.document,
    fetch: fetchFn = globalThis.fetch,
    setInterval: setInt = globalThis.setInterval,
    clearInterval: clearInt = globalThis.clearInterval,
    intervalMs = POLL_MS,
    immediate = true,
} = {}) {
    applyFrameGeometry(doc)
    let stopped = false
    let busy = false

    async function poll() {
        if (stopped || busy) {
            return
        }
        busy = true
        try {
            const response = await fetchFn('/api/overlay', { cache: 'no-store' })
            if (!response || !response.ok || stopped) {
                return
            }
            const state = await response.json()
            if (stopped) {
                return
            }
            applyOverlayView(doc, overlayView(parseOverlayState(state)))
        } catch { /* ignore */ } finally {
            busy = false
        }
    }

    if (immediate) {
        poll()
    }
    const timer = setInt(poll, intervalMs)
    return () => {
        stopped = true
        clearInt(timer)
    }
}

if (typeof document !== 'undefined' && typeof fetch === 'function') {
    startOverlay()
}