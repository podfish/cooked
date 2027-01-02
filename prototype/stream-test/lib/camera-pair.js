import { cameraLinks, randomToken, validPair } from '../public/camera-links.js'

function usablePair(pair) {
    return Boolean(pair)
        && typeof pair.id === 'string'
        && typeof pair.password === 'string'
        && validPair(pair)
}

function invalidSettingsError(store) {
    const detail = store.error || ('The settings file is not valid JSON: ' + store.file)
    const error = new Error(detail + '. Fix or delete it, then reload this page. Cooked did not change it.')
    error.httpStatus = 500
    error.code = 'SETTINGS_INVALID'
    return error
}

export function getCameraPair(store) {
    const pair = store.get().camera
    if (usablePair(pair)) {
        return { id: pair.id, password: pair.password }
    }
    if (store.state === 'invalid') {
        throw invalidSettingsError(store)
    }
    return newCameraPair(store)
}

export function cameraPage(store, pair) {
    const settings = store.get()
    if (store.state === 'invalid') {
        throw invalidSettingsError(store)
    }
    const turn = settings.turn
    const links = cameraLinks(pair, { turn })
    const turnActive = Boolean(turn && typeof turn.url === 'string' && turn.url.trim())
    return { pair, links, turnActive }
}

export function newCameraPair(store) {
    const settings = store.get()
    if (store.state === 'invalid') {
        throw invalidSettingsError(store)
    }
    const pair = { id: randomToken(20), password: randomToken(20) }
    cameraLinks(pair, { turn: settings.turn })
    store.update((draft) => {
        draft.camera = { ...draft.camera, id: pair.id, password: pair.password }
    })
    return pair
}
