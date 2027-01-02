import {
    DEFAULT_OVERLAY_STATE,
    OVERLAY_HANDLES_MAX,
    OVERLAY_NAME_MAX,
    applyOverlayPatch,
    cleanOverlayText,
    isPlainObject,
} from '../public/overlay-state.js'

export * from '../public/overlay-state.js'

function savedText(value, max) {
    if (typeof value !== 'string') {
        return ''
    }
    try {
        return cleanOverlayText(value, max)
    } catch {
        return ''
    }
}

export class OverlayStore {
    constructor(settings) {
        if (!settings || typeof settings.get !== 'function' || typeof settings.update !== 'function') {
            throw new TypeError('OverlayStore needs a settings store')
        }
        this.settings = settings
        this.card = DEFAULT_OVERLAY_STATE.card
        this.lowerThirdVisible = DEFAULT_OVERLAY_STATE.lowerThird.visible
        this.frameVisible = DEFAULT_OVERLAY_STATE.frame.visible
    }

    get() {
        const saved = this._saved()
        return {
            card: this.card,
            lowerThird: {
                visible: this.lowerThirdVisible,
                name: saved.name,
                handles: saved.handles,
            },
            frame: { visible: this.frameVisible },
        }
    }

    update(patch) {
        const current = this.get()
        const next = applyOverlayPatch(current, patch)
        if (next.lowerThird.name !== current.lowerThird.name || next.lowerThird.handles !== current.lowerThird.handles) {
            this.settings.update((settings) => {
                const existing = isPlainObject(settings.overlay) ? settings.overlay : {}
                settings.overlay = { ...existing, name: next.lowerThird.name, handles: next.lowerThird.handles }
            })
        }
        this.card = next.card
        this.lowerThirdVisible = next.lowerThird.visible
        this.frameVisible = next.frame.visible
        return this.get()
    }

    _saved() {
        const overlay = this.settings.get().overlay
        return {
            name: savedText(overlay && overlay.name, OVERLAY_NAME_MAX),
            handles: savedText(overlay && overlay.handles, OVERLAY_HANDLES_MAX),
        }
    }
}
