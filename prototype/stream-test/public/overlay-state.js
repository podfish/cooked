export const CARD_IDS = Object.freeze(['none', 'starting-soon', 'be-right-back', 'ending'])

export const OVERLAY_NAME_MAX = 60
export const OVERLAY_HANDLES_MAX = 80

export const CARD_TEXT = Object.freeze({
    'starting-soon': Object.freeze({ title: 'Starting Soon', subtitle: 'The stream will start shortly.' }),
    'be-right-back': Object.freeze({ title: 'Be Right Back', subtitle: 'Back in a moment.' }),
    'ending': Object.freeze({ title: 'Ending', subtitle: 'Thanks for watching!' }),
})

export const CARD_SCENE_NAMES = Object.freeze({
    'starting-soon': 'Cooked: Starting Soon',
    'be-right-back': 'Cooked: Be Right Back',
    'ending': 'Cooked: Ending',
})

export const LIVE_SCENE_NAME = 'Cooked: Game'

export function cardForScene(sceneName) {
    for (const [card, name] of Object.entries(CARD_SCENE_NAMES)) {
        if (name === sceneName) {
            return card
        }
    }
    return 'none'
}

export function isCardScene(sceneName) {
    return Object.values(CARD_SCENE_NAMES).includes(sceneName)
}

export function cardAction(card, currentScene) {
    if (!CARD_IDS.includes(card)) {
        return null
    }
    if (card === 'none') {
        return { card: 'none', scene: isCardScene(currentScene) ? LIVE_SCENE_NAME : null }
    }
    return { card, scene: CARD_SCENE_NAMES[card] }
}

export const DEFAULT_OVERLAY_STATE = Object.freeze({
    card: 'none',
    lowerThird: Object.freeze({ visible: false, name: '', handles: '' }),
    frame: Object.freeze({ visible: false }),
})

export function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function badRequest(message) {
    const error = new Error(message)
    error.httpStatus = 400
    return error
}

function isControl(code) {
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
}

function stripControl(text) {
    let out = ''
    for (const ch of text) {
        const code = ch.codePointAt(0)
        if (!isControl(code)) {
            out += ch
        } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
            out += ' '
        }
    }
    return out
}

export function cleanOverlayText(value, max) {
    if (typeof value !== 'string') {
        throw new TypeError('Overlay text must be text')
    }
    return stripControl(value)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
        .trim()
}

export function applyOverlayPatch(current, patch) {
    if (!isPlainObject(patch)) {
        throw badRequest('Overlay update must be an object')
    }
    const next = {
        card: current.card,
        lowerThird: { ...current.lowerThird },
        frame: { ...current.frame },
    }
    for (const key of Object.keys(patch)) {
        if (key === 'card') {
            if (!CARD_IDS.includes(patch.card)) {
                throw badRequest('card must be one of: ' + CARD_IDS.join(', '))
            }
            next.card = patch.card
        } else if (key === 'lowerThird') {
            const lower = patch.lowerThird
            if (!isPlainObject(lower)) {
                throw badRequest('lowerThird must be an object')
            }
            for (const field of Object.keys(lower)) {
                if (field === 'visible') {
                    if (typeof lower.visible !== 'boolean') {
                        throw badRequest('lowerThird.visible must be true or false')
                    }
                    next.lowerThird.visible = lower.visible
                } else if (field === 'name') {
                    if (typeof lower.name !== 'string') {
                        throw badRequest('lowerThird.name must be text')
                    }
                    next.lowerThird.name = cleanOverlayText(lower.name, OVERLAY_NAME_MAX)
                } else if (field === 'handles') {
                    if (typeof lower.handles !== 'string') {
                        throw badRequest('lowerThird.handles must be text')
                    }
                    next.lowerThird.handles = cleanOverlayText(lower.handles, OVERLAY_HANDLES_MAX)
                } else {
                    throw badRequest('Unknown lowerThird field: ' + field.slice(0, 30))
                }
            }
        } else if (key === 'frame') {
            const frame = patch.frame
            if (!isPlainObject(frame)) {
                throw badRequest('frame must be an object')
            }
            for (const field of Object.keys(frame)) {
                if (field === 'visible') {
                    if (typeof frame.visible !== 'boolean') {
                        throw badRequest('frame.visible must be true or false')
                    }
                    next.frame.visible = frame.visible
                } else {
                    throw badRequest('Unknown frame field: ' + field.slice(0, 30))
                }
            }
        } else {
            throw badRequest('Unknown overlay field: ' + key.slice(0, 30))
        }
    }
    return next
}

export function parseOverlayState(value) {
    if (!isPlainObject(value) || !isPlainObject(value.lowerThird) || !isPlainObject(value.frame)) {
        throw badRequest('Overlay state must be an object with card, lowerThird and frame')
    }
    for (const key of Object.keys(value)) {
        if (key !== 'card' && key !== 'lowerThird' && key !== 'frame') {
            throw badRequest('Unknown overlay field: ' + key.slice(0, 30))
        }
    }
    const lower = value.lowerThird
    const frame = value.frame
    if (!Object.hasOwn(value, 'card')
        || !Object.hasOwn(lower, 'visible') || !Object.hasOwn(lower, 'name') || !Object.hasOwn(lower, 'handles')
        || !Object.hasOwn(frame, 'visible')) {
        throw badRequest('Overlay state is missing fields')
    }
    return applyOverlayPatch(DEFAULT_OVERLAY_STATE, {
        card: value.card,
        lowerThird: lower,
        frame,
    })
}

export function overlayView(state) {
    const card = state.card !== 'none' && CARD_TEXT[state.card]
        ? { id: state.card, ...CARD_TEXT[state.card] }
        : null
    return {
        card,
        lowerThird: {
            visible: Boolean(state.lowerThird.visible),
            name: state.lowerThird.name,
            handles: state.lowerThird.handles,
        },
        frame: {
            visible: Boolean(state.frame.visible),
            tag: state.lowerThird.name,
        },
    }
}
