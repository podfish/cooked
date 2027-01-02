import { ObsClient, ObsError } from './obs-client.js'
import { getCameraPair } from './camera-pair.js'
import { cameraLinks } from '../public/camera-links.js'
import { CAMERA_FRAME, CAMERA_FULL_SCALE, CAMERA_SCALE, CAMERA_SOURCE, CANVAS } from '../public/overlay-layout.js'
import { DEFAULT_SETTINGS } from './settings.js'
import { CARD_IDS, CARD_SCENE_NAMES, LIVE_SCENE_NAME, cardAction, cardForScene, isCardScene } from '../public/overlay-state.js'

export { CARD_SCENE_NAMES, LIVE_SCENE_NAME, cardAction, cardForScene, isCardScene }

export const OBS_SCENE_PREFIX = 'Cooked: '

export const SCENE_NAMES = Object.freeze({
    game: LIVE_SCENE_NAME,
    camera: 'Cooked: Camera',
    startingSoon: CARD_SCENE_NAMES['starting-soon'],
    beRightBack: CARD_SCENE_NAMES['be-right-back'],
    ending: CARD_SCENE_NAMES.ending,
})

export const OWNED_SCENES = Object.freeze([
    SCENE_NAMES.game,
    SCENE_NAMES.camera,
    SCENE_NAMES.startingSoon,
    SCENE_NAMES.beRightBack,
    SCENE_NAMES.ending,
])

export const SOURCE_NAMES = Object.freeze({
    game: 'Cooked: Game Stream',
    camera: 'Cooked: Phone Camera',
    overlay: 'Cooked: Overlay',
})

export const OWNED_SOURCES = Object.freeze([
    SOURCE_NAMES.game,
    SOURCE_NAMES.camera,
    SOURCE_NAMES.overlay,
])

export const SYNC_FILTER_NAME = 'Cooked: Sync delay'
export const RENDER_DELAY_FILTER_KIND = 'gpu_delay'
export const RENDER_DELAY_SETTING = 'delay_ms'

export const DELAY_MIN_MS = 0
export const DELAY_MAX_MS = 5000

const BROWSER_SOURCE_KIND = 'browser_source'

const PRIMARY_SCENE = Object.freeze({
    [SOURCE_NAMES.game]: SCENE_NAMES.game,
    [SOURCE_NAMES.camera]: SCENE_NAMES.camera,
    [SOURCE_NAMES.overlay]: SCENE_NAMES.game,
})

const IDENTITY = Object.freeze({ positionX: 0, positionY: 0, scaleX: 1, scaleY: 1, rotation: 0 })

function layoutFor() {
    return [
        {
            sceneName: SCENE_NAMES.game,
            items: [
                { sourceName: SOURCE_NAMES.game, index: 0, transform: { ...IDENTITY } },
                {
                    sourceName: SOURCE_NAMES.camera,
                    index: 1,
                    transform: {
                        positionX: CAMERA_FRAME.x,
                        positionY: CAMERA_FRAME.y,
                        scaleX: CAMERA_SCALE.x,
                        scaleY: CAMERA_SCALE.y,
                        rotation: 0,
                    },
                },
                { sourceName: SOURCE_NAMES.overlay, index: 2, transform: { ...IDENTITY } },
            ],
        },
        {
            sceneName: SCENE_NAMES.camera,
            items: [
                {
                    sourceName: SOURCE_NAMES.camera,
                    index: 0,
                    transform: {
                        positionX: 0,
                        positionY: 0,
                        scaleX: CAMERA_FULL_SCALE.x,
                        scaleY: CAMERA_FULL_SCALE.y,
                        rotation: 0,
                    },
                },
            ],
        },
        { sceneName: SCENE_NAMES.startingSoon, items: [{ sourceName: SOURCE_NAMES.overlay, index: 0, transform: { ...IDENTITY } }] },
        { sceneName: SCENE_NAMES.beRightBack, items: [{ sourceName: SOURCE_NAMES.overlay, index: 0, transform: { ...IDENTITY } }] },
        { sceneName: SCENE_NAMES.ending, items: [{ sourceName: SOURCE_NAMES.overlay, index: 0, transform: { ...IDENTITY } }] },
    ]
}

function browserSourceSettings({ url, width, height, fpsCustom, fps, rerouteAudio }) {
    return {
        is_local_file: false,
        url,
        width,
        height,
        fps_custom: Boolean(fpsCustom),
        fps,
        shutdown: false,
        restart_when_active: false,
        reroute_audio: Boolean(rerouteAudio),
    }
}

function cleanSceneName(value) {
    let out = ''
    for (const ch of value) {
        const code = ch.charCodeAt(0)
        out += code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? ' ' : ch
    }
    return out.trim()
}

function badRequest(message) {
    const error = new Error(message)
    error.httpStatus = 400
    return error
}

function httpError(message, httpStatus) {
    const error = new Error(message)
    error.httpStatus = httpStatus
    return error
}

function validMs(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= DELAY_MIN_MS && value <= DELAY_MAX_MS
}

function cleanMs(value) {
    return value === 0 ? 0 : value
}

export function readOffsets(settings) {
    const raw = settings.get().offsets || {}
    const fallback = DEFAULT_SETTINGS.offsets
    return {
        gameMs: validMs(raw.gameMs) ? cleanMs(raw.gameMs) : fallback.gameMs,
        cameraMs: validMs(raw.cameraMs) ? cleanMs(raw.cameraMs) : fallback.cameraMs,
    }
}

export function parseOffsets(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw badRequest('Offsets must be an object with gameMs and/or cameraMs')
    }
    const out = {}
    for (const key of Object.keys(input)) {
        if (key !== 'gameMs' && key !== 'cameraMs') {
            throw badRequest('Unknown offset field: ' + String(key).slice(0, 30))
        }
        const value = input[key]
        if (!validMs(value)) {
            throw badRequest(key + ' must be a whole number of milliseconds from ' + DELAY_MIN_MS + ' to ' + DELAY_MAX_MS)
        }
        out[key] = cleanMs(value)
    }
    if (Object.keys(out).length === 0) {
        throw badRequest('Give gameMs and/or cameraMs')
    }
    return out
}

function emptyStream() {
    return {
        active: false,
        reconnecting: false,
        timecode: '',
        durationMs: 0,
        congestion: 0,
        bytes: 0,
        skippedFrames: 0,
        totalFrames: 0,
    }
}

function finite(value) {
    const number = Number(value)
    return Number.isFinite(number) ? number : 0
}

function normaliseStream(status) {
    const s = status || {}
    return {
        active: Boolean(s.outputActive),
        reconnecting: Boolean(s.outputReconnecting),
        timecode: typeof s.outputTimecode === 'string' ? s.outputTimecode : '',
        durationMs: finite(s.outputDuration),
        congestion: finite(s.outputCongestion),
        bytes: finite(s.outputBytes),
        skippedFrames: finite(s.outputSkippedFrames),
        totalFrames: finite(s.outputTotalFrames),
    }
}

export class Studio {
    constructor({
        settings,
        overlay,
        port = Number(process.env.COOKED_PORT || 5280),
        url = process.env.OBS_WS_URL || 'ws://127.0.0.1:4455',
        password = process.env.OBS_WS_PASSWORD || '',
        createClient,
        connectTimeoutMs = 3000,
        statusTimeoutMs = 700,
        requestTimeoutMs = 5000,
        offsetTimeoutMs = 1500,
    } = {}) {
        if (!settings) {
            throw new TypeError('Studio needs a settings store')
        }
        this.settings = settings
        this.overlay = overlay
        this.port = Number(port) || 5280
        this.url = url
        this.password = String(password ?? '')
        this._createClient = createClient || ((opts) => new ObsClient({ ...opts, url: this.url, password: this.password }))
        this.connectTimeoutMs = connectTimeoutMs
        this.statusTimeoutMs = statusTimeoutMs
        this.requestTimeoutMs = requestTimeoutMs
        this.offsetTimeoutMs = offsetTimeoutMs
        this.client = undefined
        this.connected = false
        this.lastError = undefined
        this.offsetError = null
        this.currentScene = undefined
        this._connecting = undefined
        this._unwatchClose = undefined
        this._unwatchEvent = undefined
    }

    _safe(text) {
        const message = String(text ?? '')
        if (this.password && message.includes(this.password)) {
            return message.split(this.password).join('***')
        }
        return message
    }

    _clearSubscriptions() {
        if (this._unwatchEvent) {
            try {
                this._unwatchEvent()
            } catch { /* ignore */ }
            this._unwatchEvent = undefined
        }
        if (this._unwatchClose) {
            try {
                this._unwatchClose()
            } catch { /* ignore */ }
            this._unwatchClose = undefined
        }
    }

    _settingsError() {
        if (!this.settings || typeof this.settings.get !== 'function') {
            return null
        }
        try {
            this.settings.get()
        } catch { /* ignore */ }
        if (this.settings.state !== 'invalid') {
            return null
        }
        const detail = this.settings.error || ('The settings file is not valid JSON: ' + this.settings.file)
        return this._safe(detail + '. Fix or delete it, then reload this page. Cooked did not change it.')
    }

    _requireValidSettings() {
        const message = this._settingsError()
        if (message) {
            const error = httpError(message, 500)
            error.code = 'SETTINGS_INVALID'
            throw error
        }
    }

    _setOverlayCard(card) {
        if (!this.overlay || typeof this.overlay.update !== 'function' || typeof this.overlay.get !== 'function') {
            return
        }
        if (this.overlay.get().card !== card) {
            this.overlay.update({ card })
        }
    }

    _applyCardForScene(sceneName) {
        this._setOverlayCard(cardForScene(sceneName))
    }

    async connect(options = {}) {
        if (this.connected && this.client) {
            return this.client
        }
        if (this._connecting) {
            return this._connecting
        }
        const timeoutMs = options.timeoutMs ?? this.connectTimeoutMs
        const attempt = (async () => {
            const client = this._createClient({
                url: this.url,
                password: this.password,
                connectTimeoutMs: timeoutMs,
                requestTimeoutMs: this.requestTimeoutMs,
            })
            try {
                await client.connect({ timeoutMs })
            } catch (error) {
                const friendly = error instanceof ObsError
                    ? error
                    : new ObsError(this._safe('Could not connect to OBS: ' + (error && error.message ? error.message : 'connection failed')), { code: 'CONNECT' })
                this.lastError = this._safe(friendly.message)
                try {
                    client.close?.()
                } catch { /* ignore */ }
                throw friendly
            }
            this.client = client
            this.connected = true
            this.lastError = undefined
            if (typeof client.onClose === 'function') {
                this._unwatchClose = client.onClose(() => {
                    if (this.client !== client) {
                        return
                    }
                    this.client = undefined
                    this.connected = false
                    this.lastError = 'Connection to OBS closed. Is OBS still running?'
                    this._unwatchClose = undefined
                    if (this._unwatchEvent) {
                        try {
                            this._unwatchEvent()
                        } catch { /* ignore */ }
                        this._unwatchEvent = undefined
                    }
                })
            }
            if (typeof client.onEvent === 'function') {
                this._unwatchEvent = client.onEvent('CurrentProgramSceneChanged', (event) => {
                    if (this.client !== client) {
                        return
                    }
                    const sceneName = event && event.data ? event.data.sceneName : undefined
                    if (typeof sceneName !== 'string' || !sceneName) {
                        return
                    }
                    this.currentScene = sceneName
                    this._applyCardForScene(sceneName)
                })
            }
            const requestTimeout = Math.min(timeoutMs, this.offsetTimeoutMs)
            if (this._settingsError()) {
                this.offsetError = null
            } else {
                const offsets = readOffsets(this.settings)
                try {
                    await this._applyOffsets(client, [
                        [SOURCE_NAMES.game, offsets.gameMs],
                        [SOURCE_NAMES.camera, offsets.cameraMs],
                    ], { timeoutMs: requestTimeout })
                } catch (error) {
                    this.offsetError = this._safe(error.message || 'Could not apply the saved delays')
                }
            }
            try {
                const list = await this._request(client, 'GetSceneList', undefined, requestTimeout)
                const sceneName = list.currentProgramSceneName || list.currentPreviewSceneName
                if (typeof sceneName === 'string' && sceneName) {
                    this.currentScene = sceneName
                    this._applyCardForScene(sceneName)
                }
            } catch { /* ignore */ }
            return client
        })()
        this._connecting = attempt
        try {
            return await attempt
        } finally {
            if (this._connecting === attempt) {
                this._connecting = undefined
            }
        }
    }

    _request(client, requestType, requestData, timeoutMs) {
        const call = client.request(requestType, requestData, { timeoutMs })
        if (!call || typeof call.then !== 'function') {
            return call
        }
        return new Promise((resolve, reject) => {
            let done = false
            const timer = setTimeout(() => {
                if (done) {
                    return
                }
                done = true
                reject(new ObsError(requestType + ' timed out after ' + Math.round(timeoutMs) + ' ms', { code: 'TIMEOUT', requestType }))
            }, timeoutMs)
            timer.unref?.()
            call.then((value) => {
                if (done) {
                    return
                }
                done = true
                clearTimeout(timer)
                resolve(value)
            }, (error) => {
                if (done) {
                    return
                }
                done = true
                clearTimeout(timer)
                reject(error)
            })
        })
    }

    async _applyOffsetIfPresent(client, sourceName, ms, timeoutMs = this.offsetTimeoutMs, deadline) {
        try {
            await this._applyOffsetToSource(client, sourceName, ms, timeoutMs, deadline)
            return true
        } catch (error) {
            if (error instanceof ObsError && error.code === 600) {
                return false
            }
            throw error
        }
    }

    async _applyOffsets(client, pairs, { timeoutMs = this.offsetTimeoutMs } = {}) {
        const budget = Math.max(1, Number(timeoutMs) || this.offsetTimeoutMs)
        const deadline = Date.now() + budget
        const errors = []
        let allApplied = true
        for (const [sourceName, ms] of pairs) {
            try {
                const left = deadline - Date.now()
                if (left <= 0) {
                    throw new ObsError('Timed out applying the saved delays', { code: 'TIMEOUT' })
                }
                const applied = await this._applyOffsetIfPresent(client, sourceName, ms, Math.min(budget, left), deadline)
                if (!applied) {
                    allApplied = false
                }
            } catch (error) {
                allApplied = false
                errors.push(this._safe(error.message || ('Could not apply the delay on ' + sourceName)))
            }
        }
        this.offsetError = errors.length ? errors.join('; ') : null
        return {
            applied: errors.length === 0 && allApplied,
            error: errors.length ? this.offsetError : null,
        }
    }

    async _applyOffsetToSource(client, sourceName, ms, timeoutMs = this.offsetTimeoutMs, deadline) {
        const left = () => {
            if (!deadline) {
                return Math.max(1, timeoutMs)
            }
            return Math.max(1, Math.min(timeoutMs, deadline - Date.now()))
        }
        const ask = (requestType, requestData) => {
            const msLeft = left()
            if (deadline && deadline - Date.now() <= 0) {
                return Promise.reject(new ObsError('Timed out applying the delay on ' + sourceName, { code: 'TIMEOUT', requestType }))
            }
            return this._request(client, requestType, requestData, msLeft)
        }
        const { filters = [] } = await ask('GetSourceFilterList', { sourceName })
        const existing = filters.find((filter) => filter.filterName === SYNC_FILTER_NAME)
        const filterSettings = { [RENDER_DELAY_SETTING]: ms }
        if (!existing) {
            await ask('CreateSourceFilter', {
                sourceName,
                filterName: SYNC_FILTER_NAME,
                filterKind: RENDER_DELAY_FILTER_KIND,
                filterSettings,
            })
        } else {
            if (existing.filterKind && existing.filterKind !== RENDER_DELAY_FILTER_KIND) {
                throw new ObsError('The filter "' + SYNC_FILTER_NAME + '" on ' + sourceName + ' is not a Render Delay filter', { code: 'FILTER_KIND', requestType: 'GetSourceFilterList' })
            }
            await ask('SetSourceFilterSettings', {
                sourceName,
                filterName: SYNC_FILTER_NAME,
                filterSettings,
            })
        }
        await ask('SetSourceFilterEnabled', {
            sourceName,
            filterName: SYNC_FILTER_NAME,
            filterEnabled: true,
        })
        await ask('SetInputAudioSyncOffset', {
            inputName: sourceName,
            inputAudioSyncOffset: ms,
        })
    }

    async ensurePreset() {
        this._requireValidSettings()
        const offsets = readOffsets(this.settings)
        const pair = getCameraPair(this.settings)
        const links = cameraLinks(pair, { turn: this.settings.get().turn })
        const client = await this.connect()
        const base = 'http://127.0.0.1:' + this.port
        const wantedSettings = {
            [SOURCE_NAMES.game]: browserSourceSettings({
                url: base + '/obs',
                width: CANVAS.width,
                height: CANVAS.height,
                fpsCustom: true,
                fps: 60,
                rerouteAudio: true,
            }),
            [SOURCE_NAMES.camera]: browserSourceSettings({
                url: links.obs,
                width: CAMERA_SOURCE.width,
                height: CAMERA_SOURCE.height,
                fpsCustom: false,
                fps: 30,
                rerouteAudio: false,
            }),
            [SOURCE_NAMES.overlay]: browserSourceSettings({
                url: base + '/overlay',
                width: CANVAS.width,
                height: CANVAS.height,
                fpsCustom: false,
                fps: 30,
                rerouteAudio: false,
            }),
        }

        const sceneList = await client.request('GetSceneList')
        const existingScenes = new Set((sceneList.scenes || []).map((scene) => scene.sceneName))
        for (const sceneName of OWNED_SCENES) {
            if (existingScenes.has(sceneName)) {
                continue
            }
            try {
                await client.request('CreateScene', { sceneName })
            } catch (error) {
                if (!(error instanceof ObsError && error.code === 601)) {
                    throw error
                }
            }
        }

        const { inputs = [] } = await client.request('GetInputList')
        const existingInputs = new Map(inputs.map((input) => [input.inputName, input]))
        for (const sourceName of OWNED_SOURCES) {
            const existing = existingInputs.get(sourceName)
            if (!existing) {
                await client.request('CreateInput', {
                    sceneName: PRIMARY_SCENE[sourceName],
                    inputName: sourceName,
                    inputKind: BROWSER_SOURCE_KIND,
                    inputSettings: wantedSettings[sourceName],
                    sceneItemEnabled: true,
                })
                continue
            }
            const kind = existing.unversionedInputKind || existing.inputKind
            if (kind !== BROWSER_SOURCE_KIND && kind !== 'browser_source_v2') {
                throw httpError('OBS already has a source called "' + sourceName + '" that is not a Browser Source.', 409)
            }
            await client.request('SetInputSettings', {
                inputName: sourceName,
                inputSettings: wantedSettings[sourceName],
                overlay: true,
            })
        }

        for (const layout of layoutFor()) {
            for (const item of layout.items) {
                const sceneItemId = await this._ensureSceneItem(client, layout.sceneName, item.sourceName)
                await client.request('SetSceneItemTransform', {
                    sceneName: layout.sceneName,
                    sceneItemId,
                    sceneItemTransform: item.transform,
                })
                await client.request('SetSceneItemIndex', {
                    sceneName: layout.sceneName,
                    sceneItemId,
                    sceneItemIndex: item.index,
                })
            }
        }

        const offsetResult = await this._applyOffsets(client, [
            [SOURCE_NAMES.game, offsets.gameMs],
            [SOURCE_NAMES.camera, offsets.cameraMs],
        ], { timeoutMs: this.offsetTimeoutMs })

        return {
            scenes: [...OWNED_SCENES],
            sources: [...OWNED_SOURCES],
            offsets: { ...offsets },
            offsetError: offsetResult.error,
            filter: { name: SYNC_FILTER_NAME, kind: RENDER_DELAY_FILTER_KIND, setting: RENDER_DELAY_SETTING },
        }
    }

    async _ensureSceneItem(client, sceneName, sourceName) {
        try {
            const found = await client.request('GetSceneItemId', { sceneName, sourceName })
            return found.sceneItemId
        } catch (error) {
            if (!(error instanceof ObsError && error.code === 600)) {
                throw error
            }
            const created = await client.request('CreateSceneItem', {
                sceneName,
                sourceName,
                sceneItemEnabled: true,
            })
            return created.sceneItemId
        }
    }

    async setOffsets(input) {
        this._requireValidSettings()
        const patch = parseOffsets(input)
        const current = readOffsets(this.settings)
        const next = { gameMs: current.gameMs, cameraMs: current.cameraMs, ...patch }
        this.settings.update((settings) => {
            settings.offsets = { ...settings.offsets, gameMs: next.gameMs, cameraMs: next.cameraMs }
        })
        let applied = false
        let error
        const pairs = []
        if (patch.gameMs !== undefined) {
            pairs.push([SOURCE_NAMES.game, next.gameMs])
        }
        if (patch.cameraMs !== undefined) {
            pairs.push([SOURCE_NAMES.camera, next.cameraMs])
        }
        if (this.connected && this.client && pairs.length > 0) {
            const result = await this._applyOffsets(this.client, pairs, { timeoutMs: this.offsetTimeoutMs })
            applied = result.applied
            if (result.error) {
                error = result.error
            }
        }
        const out = { offsets: next, applied }
        if (error) {
            out.error = error
        }
        return out
    }

    async _streamStatus(client) {
        return normaliseStream(await client.request('GetStreamStatus'))
    }

    _streamError(action, error) {
        if (error instanceof ObsError) {
            if (action === 'start' && error.code === 500) {
                return httpError('OBS is already streaming.', 409)
            }
            if (action === 'stop' && error.code === 501) {
                return httpError('OBS is not streaming.', 409)
            }
        }
        return error
    }

    async startStream() {
        const client = await this.connect()
        try {
            await client.request('StartStream')
        } catch (error) {
            throw this._streamError('start', error)
        }
        return this._streamStatus(client)
    }

    async stopStream() {
        const client = await this.connect()
        try {
            await client.request('StopStream')
        } catch (error) {
            throw this._streamError('stop', error)
        }
        return this._streamStatus(client)
    }

    async switchScene(sceneName) {
        if (typeof sceneName !== 'string') {
            throw badRequest('Scene name is required')
        }
        const name = cleanSceneName(sceneName)
        if (!name || name.length > 200) {
            throw badRequest('Scene name is not valid')
        }
        const client = await this.connect()
        const list = await client.request('GetSceneList')
        const exists = (list.scenes || []).some((scene) => scene.sceneName === name)
        if (!exists) {
            throw httpError('Scene not found in OBS: ' + name, 404)
        }
        await client.request('SetCurrentProgramScene', { sceneName: name })
        this.currentScene = name
        this._applyCardForScene(name)
        return { currentScene: name }
    }

    async status({ connect = true, timeoutMs = this.statusTimeoutMs } = {}) {
        const offsets = readOffsets(this.settings)
        const settingsError = this._settingsError()
        let obs
        let stream = emptyStream()
        let scenes = []
        let currentScene = null
        if (!this.connected && connect) {
            try {
                await this.connect({ timeoutMs })
            } catch { /* ignore */ }
        }
        if (this.connected && this.client) {
            try {
                const client = this.client
                const [list, streamStatus] = await Promise.all([
                    client.request('GetSceneList'),
                    client.request('GetStreamStatus'),
                ])
                scenes = (list.scenes || []).map((scene) => scene.sceneName)
                currentScene = list.currentProgramSceneName || list.currentPreviewSceneName || null
                stream = normaliseStream(streamStatus)
                obs = { connected: true, url: this.url, error: null }
            } catch (error) {
                const connected = this.connected
                obs = { connected, url: this.url, error: this._safe(error.message || 'OBS request failed') }
                if (!connected) {
                    scenes = []
                    currentScene = null
                    stream = emptyStream()
                }
            }
        } else {
            obs = { connected: false, url: this.url, error: this.lastError ? this._safe(this.lastError) : null }
        }
        return {
            obs,
            stream,
            currentScene,
            scenes,
            ownedScenes: [...OWNED_SCENES],
            offsets,
            offsetError: this.offsetError || null,
            settingsError,
            filter: { name: SYNC_FILTER_NAME, kind: RENDER_DELAY_FILTER_KIND },
        }
    }

    async setCard(card) {
        if (typeof card !== 'string' || !CARD_IDS.includes(card)) {
            throw badRequest('card must be one of: ' + CARD_IDS.join(', '))
        }
        const previousCard = this.overlay && typeof this.overlay.get === 'function'
            ? this.overlay.get().card
            : 'none'
        let client = this.client
        let connected = this.connected && Boolean(client)
        if (!connected) {
            try {
                client = await this.connect({ timeoutMs: this.statusTimeoutMs })
                connected = true
            } catch (error) {
                if (card !== 'none') {
                    throw error
                }
                client = undefined
            }
        }
        let freshScene = null
        if (connected && client) {
            freshScene = await this._freshSceneName(client)
            if (freshScene) {
                this.currentScene = freshScene
            }
        }
        const action = cardAction(card, freshScene)
        this._setOverlayCard(action.card)
        let sceneSwitched = false
        if (action.scene) {
            try {
                await this.switchScene(action.scene)
                sceneSwitched = true
            } catch (error) {
                this._setOverlayCard(previousCard)
                throw error
            }
        }
        return {
            card: action.card,
            currentScene: sceneSwitched ? action.scene : freshScene,
            sceneSwitched,
        }
    }

    async _freshSceneName(client, timeoutMs = this.offsetTimeoutMs) {
        const list = await this._request(client, 'GetSceneList', undefined, timeoutMs)
        return list.currentProgramSceneName || list.currentPreviewSceneName || null
    }

    close() {
        const client = this.client
        this.client = undefined
        this.connected = false
        this._clearSubscriptions()
        if (client) {
            try {
                client.close?.()
            } catch { /* ignore */ }
        }
    }
}
export function restoreStudioWhenReady(studio, {
    timeoutMs = 1500,
    retryMs = 30000,
    log = console.log,
    setInterval: setInt = setInterval,
    clearInterval: clearInt = clearInterval,
} = {}) {
    let stopped = false
    let busy = false
    async function check() {
        if (stopped || busy || studio.connected) {
            return false
        }
        busy = true
        try {
            await studio.connect({ timeoutMs })
            if (studio.offsetError) {
                log('[studio] ' + studio.offsetError)
            }
            return true
        } catch {
            return false
        } finally {
            busy = false
        }
    }
    check()
    const timer = setInt(check, retryMs)
    if (timer && typeof timer.unref === 'function') {
        timer.unref()
    }
    return () => {
        stopped = true
        clearInt(timer)
    }
}
