import { requestInit } from './request.js'
import { createRequestGuard } from './studio-state.js'

const $ = (id) => document.getElementById(id)
const requests = createRequestGuard()

let current = undefined
let overlay = undefined
let offsetsDirty = false
let sceneNamesKey = ''
let lastScene
let pollTimer

async function mutate(action) {
    requests.beginMutation()
    try {
        return await action()
    } finally {
        requests.endMutation()
    }
}

async function api(method, path, body) {
    const response = await fetch(path, requestInit(method, body))
    let data = {}
    try {
        data = await response.json()
    } catch { /* ignore */ }
    if (!response.ok) {
        const message = data && typeof data.error === 'string' ? data.error : 'HTTP ' + response.status
        throw new Error(message)
    }
    return data
}

function sceneLabel(name) {
    return name.startsWith('Cooked: ') ? name.slice('Cooked: '.length) : name
}

function showStatus(data) {
    current = data
    const obsState = $('obs-state')
    if (data.obs.connected) {
        obsState.textContent = 'Connected to OBS'
        obsState.className = 'state ok'
    } else {
        obsState.textContent = 'Not connected to OBS'
        obsState.className = 'state'
    }
    $('obs-error').textContent = data.obs.error || ''
    $('settings-error').textContent = data.settingsError || ''
    $('obs-url').textContent = 'OBS WebSocket: ' + data.obs.url

    const streamState = $('stream-state')
    if (data.stream.active) {
        const extra = []
        if (data.stream.timecode) {
            extra.push(data.stream.timecode)
        }
        if (data.stream.reconnecting) {
            extra.push('reconnecting')
        }
        streamState.textContent = 'Live' + (extra.length ? ' · ' + extra.join(' · ') : '')
        streamState.className = 'state live'
    } else {
        streamState.textContent = 'Idle'
        streamState.className = 'state'
    }

    $('scene-current').textContent = 'Current scene: ' + (data.currentScene || '—')
    renderSceneButtons(data.scenes || [], data.currentScene)

    $('offset-warning').textContent = data.offsetError ? 'OBS could not apply the saved delays: ' + data.offsetError : ''
    if (!offsetsDirty) {
        $('game-delay').value = String(data.offsets.gameMs)
        $('camera-delay').value = String(data.offsets.cameraMs)
    }
    if (data.currentScene !== lastScene) {
        lastScene = data.currentScene
        loadOverlay()
    }
}

function renderSceneButtons(scenes, active) {
    const list = scenes.length ? scenes : (current ? current.ownedScenes : [])
    const key = list.join('\n') + '\n' + (active || '')
    if (key === sceneNamesKey) {
        return
    }
    sceneNamesKey = key
    const holder = $('scene-buttons')
    holder.replaceChildren()
    for (const name of list) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = sceneLabel(name)
        button.title = name
        if (name === active) {
            button.classList.add('active')
        }
        button.addEventListener('click', () => {
            switchScene(name)
        })
        holder.appendChild(button)
    }
}

async function switchScene(name) {
    $('scene-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/scene', { scene: name }))
        if (current) {
            current.currentScene = data.currentScene
            sceneNamesKey = ''
            showStatus(current)
        }
        await loadOverlay()
        return true
    } catch (error) {
        $('scene-error').textContent = 'Could not switch scene: ' + error.message
        return false
    }
}

function showOverlay(state) {
    overlay = state
    for (const button of $('card-buttons').querySelectorAll('button[data-card]')) {
        button.classList.toggle('active', button.dataset.card === state.card)
    }
    if (document.activeElement !== $('lower-name')) {
        $('lower-name').value = state.lowerThird.name
    }
    if (document.activeElement !== $('lower-handles')) {
        $('lower-handles').value = state.lowerThird.handles
    }
    $('frame-toggle').checked = Boolean(state.frame.visible)
    $('lower-show').disabled = Boolean(state.lowerThird.visible)
    $('lower-hide').disabled = !state.lowerThird.visible
}

async function loadOverlay() {
    const ticket = requests.beginOverlay()
    try {
        const state = await api('GET', '/api/overlay')
        if (!requests.acceptOverlay(ticket)) {
            return false
        }
        showOverlay(state)
        return true
    } catch (error) {
        if (requests.isCurrentOverlay(ticket)) {
            $('overlay-result').textContent = 'Could not load the overlay: ' + error.message
        }
        return false
    }
}

async function updateOverlay(patch, message) {
    $('overlay-result').textContent = ''
    try {
        const state = await mutate(() => api('POST', '/api/overlay', patch))
        showOverlay(state)
        if (message) {
            $('overlay-result').textContent = message
        }
    } catch (error) {
        $('overlay-result').textContent = 'Could not change the overlay: ' + error.message
        if (overlay) {
            showOverlay(overlay)
        }
    }
}

async function fetchStatus() {
    const ticket = requests.beginStatus()
    try {
        const data = await api('GET', '/api/studio')
        if (!requests.acceptStatus(ticket)) {
            return false
        }
        showStatus(data)
        return true
    } catch (error) {
        if (requests.isCurrentStatus(ticket)) {
            $('studio-status').textContent = 'Could not reach the helper: ' + error.message
        }
        return false
    }
}

async function refreshStatus() {
    const ok = await fetchStatus()
    if (ok) {
        $('studio-status').textContent = ''
    }
    clearTimeout(pollTimer)
    pollTimer = setTimeout(refreshStatus, 2500)
}

$('connect').addEventListener('click', async () => {
    const button = $('connect')
    button.disabled = true
    $('obs-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/connect', {}))
        showStatus(data)
    } catch (error) {
        $('obs-error').textContent = 'Could not connect to OBS: ' + error.message
    } finally {
        button.disabled = false
    }
})

$('preset').addEventListener('click', async () => {
    const button = $('preset')
    button.disabled = true
    $('preset-result').textContent = 'Setting up scenes…'
    $('obs-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/preset', {}))
        $('preset-result').textContent = 'Set up ' + data.scenes.length + ' scenes and ' + data.sources.length + ' sources. Game delay ' + data.offsets.gameMs + ' ms, camera delay ' + data.offsets.cameraMs + ' ms.'
        await refreshOnce()
    } catch (error) {
        $('preset-result').textContent = ''
        $('obs-error').textContent = 'Could not set up scenes: ' + error.message
    } finally {
        button.disabled = false
    }
})

async function refreshOnce() {
    const ok = await fetchStatus()
    if (ok) {
        $('studio-status').textContent = ''
    }
}

$('stream-start').addEventListener('click', async () => {
    $('stream-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/stream/start', {}))
        if (current) {
            current.stream = data.stream
            showStatus(current)
        }
    } catch (error) {
        $('stream-error').textContent = 'Could not start the stream: ' + error.message
    }
})

$('stream-stop').addEventListener('click', async () => {
    $('stream-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/stream/stop', {}))
        if (current) {
            current.stream = data.stream
            showStatus(current)
        }
    } catch (error) {
        $('stream-error').textContent = 'Could not stop the stream: ' + error.message
    }
})

for (const id of ['game-delay', 'camera-delay']) {
    $(id).addEventListener('input', () => {
        offsetsDirty = true
    })
}

$('apply-offsets').addEventListener('click', async () => {
    const gameText = $('game-delay').value.trim()
    const cameraText = $('camera-delay').value.trim()
    const gameMs = Number(gameText)
    const cameraMs = Number(cameraText)
    $('offset-result').textContent = ''
    if (!gameText || !cameraText || !Number.isInteger(gameMs) || !Number.isInteger(cameraMs) || gameMs < 0 || gameMs > 5000 || cameraMs < 0 || cameraMs > 5000) {
        $('offset-result').textContent = 'Delays must be whole numbers from 0 to 5000 ms.'
        return
    }
    try {
        const data = await mutate(() => api('POST', '/api/studio/offsets', { gameMs, cameraMs }))
        offsetsDirty = false
        if (data.applied) {
            $('offset-result').textContent = 'Saved and applied to OBS.'
        } else if (data.error) {
            $('offset-result').textContent = 'Saved, but OBS could not apply the delays: ' + data.error
        } else {
            $('offset-result').textContent = 'Saved. The delays will apply when OBS connects and the scenes are set up.'
        }
        if (current) {
            current.offsets = data.offsets
            current.offsetError = data.error || null
            showStatus(current)
        } else {
            $('game-delay').value = String(data.offsets.gameMs)
            $('camera-delay').value = String(data.offsets.cameraMs)
            $('offset-warning').textContent = data.error ? 'OBS could not apply the saved delays: ' + data.error : ''
        }
    } catch (error) {
        $('offset-result').textContent = 'Could not apply the delays: ' + error.message
    }
})

async function chooseCard(card) {
    $('overlay-result').textContent = ''
    $('scene-error').textContent = ''
    try {
        const data = await mutate(() => api('POST', '/api/studio/card', { card }))
        if (current) {
            current.currentScene = data.currentScene
            sceneNamesKey = ''
            showStatus(current)
        }
        await loadOverlay()
        if (data.card === 'none') {
            $('overlay-result').textContent = data.sceneSwitched
                ? 'Scene card cleared; back on ' + sceneLabel(data.currentScene) + '.'
                : 'Scene card cleared.'
        } else {
            $('overlay-result').textContent = 'Scene card shown.'
        }
    } catch (error) {
        $('overlay-result').textContent = 'Could not change the scene card: ' + error.message
    }
}
for (const button of $('card-buttons').querySelectorAll('button[data-card]')) {
    button.addEventListener('click', () => {
        chooseCard(button.dataset.card)
    })
}

$('lower-show').addEventListener('click', () => {
    updateOverlay({
        lowerThird: {
            visible: true,
            name: $('lower-name').value,
            handles: $('lower-handles').value,
        },
    }, 'Lower third shown.')
})

$('lower-hide').addEventListener('click', () => {
    updateOverlay({ lowerThird: { visible: false } }, 'Lower third hidden.')
})

for (const id of ['lower-name', 'lower-handles']) {
    $(id).addEventListener('change', () => {
        updateOverlay({
            lowerThird: {
                name: $('lower-name').value,
                handles: $('lower-handles').value,
            },
        }, 'Name saved.')
    })
}

$('frame-toggle').addEventListener('change', () => {
    updateOverlay({ frame: { visible: $('frame-toggle').checked } }, $('frame-toggle').checked ? 'Camera frame shown.' : 'Camera frame hidden.')
})

loadOverlay()
refreshStatus()