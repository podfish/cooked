// Decides which of this PC's controllers the console hears about.
//
// xbox-xcloud-player announces a streamed controller 0 as soon as the stream's
// control channel opens, even when this PC has no controller. The console then
// has a streamed controller before the couch controller is turned on, and the
// game keeps that first one, so the couch controller only drives the Xbox menus.
//
// By default the console's own controller stays in charge: nothing is announced
// and no input from this PC's controllers is sent. Only when the user turns on
// "Use this PC's controller" are this PC's controllers announced (and their
// input sent); turning it off announces them removed again.

export function createGamepadAnnouncer({ getGamepads, announce, enabled = false }) {
    const announced = new Set()
    let running = false
    let useThisPc = enabled

    function connectedIndexes() {
        const pads = Array.from(getGamepads() || [])
        return pads.filter((pad) => pad && pad.connected !== false).map((pad) => pad.index)
    }

    function sync() {
        if (!running) {
            return
        }
        const present = new Set(useThisPc ? connectedIndexes() : [])
        for (const index of present) {
            if (!announced.has(index)) {
                announced.add(index)
                announce(index, true)
            }
        }
        for (const index of [...announced]) {
            if (!present.has(index)) {
                announced.delete(index)
                announce(index, false)
            }
        }
    }

    return {
        start() {
            running = true
            sync()
        },
        sync,
        setEnabled(value) {
            useThisPc = Boolean(value)
            sync()
        },
        get enabled() {
            return useThisPc
        },
        stop() {
            if (!running) {
                return
            }
            for (const index of [...announced]) {
                announce(index, false)
            }
            announced.clear()
            running = false
        },
        get announced() {
            return [...announced].sort((a, b) => a - b)
        },
    }
}

// Windows Game Bar takes the Xbox button, and the browser often never sees it,
// so holding View and Menu together sends the Xbox button instead (and not
// View or Menu themselves).
export function mapGuideCombo(state) {
    if (state && state.View > 0.5 && state.Menu > 0.5) {
        return { ...state, View: 0, Menu: 0, Nexus: 1 }
    }
    return state
}

// Hooks the announcer into a player's control channel. Call after player.bind().
// defaultPad: what to tell the console about controller 0 at start.
//   'blip' (default): announce it, then remove it straight away, as the newer
//     player library does. The console ends a stream after about a minute if
//     no controller was ever announced (KickForNoClientConnection, Dec 30),
//     and a removed controller can't take over from the console's own.
//   'keep' (?pad0=1): announce it and leave it, still sending it no input.
//   'none' (?pad0=0): announce nothing, the Dec 17 behaviour.
export function useOwnGamepadAnnouncements(player, win = window, { enabled = false, announceDefaultPad = false, defaultPad = announceDefaultPad ? 'keep' : 'blip' } = {}) {
    const control = player.getChannelProcessor('control')
    if (!control) {
        return { setEnabled() {}, stop() {} }
    }
    const sendAdded = control.sendGamepadAdded.bind(control)
    const sendRemoved = control.sendGamepadRemoved.bind(control)
    const announcer = createGamepadAnnouncer({
        enabled,
        getGamepads: () => win.navigator.getGamepads(),
        announce: (index, added) => {
            console.log('[cooked] Controller ' + index + (added ? ' announced to the console' : ' removed from the console'))
            if (added) {
                sendAdded(index)
            } else {
                sendRemoved(index)
            }
        },
    })

    // Silence the library's own announcements; the announcer makes them instead.
    control.sendGamepadAdded = () => {}
    control.sendGamepadRemoved = () => {}
    const originalStart = control.start.bind(control)
    control.start = () => {
        originalStart()
        if (defaultPad === 'keep') {
            console.log('[cooked] Announcing controller 0 to the console (pad0=1)')
            sendAdded(0)
        } else if (defaultPad === 'blip') {
            console.log('[cooked] Announcing controller 0 and removing it, so the console counts this client as connected')
            sendAdded(0)
            sendRemoved(0)
        }
        announcer.start()
    }

    // Send no input from this PC's controllers unless the user chose to use them.
    const inputDriver = player._inputDriver
    if (inputDriver && typeof inputDriver.requestStates === 'function') {
        const requestStates = inputDriver.requestStates.bind(inputDriver)
        inputDriver.requestStates = () => {
            if (!announcer.enabled) {
                return []
            }
            const allowed = new Set(announcer.announced)
            return requestStates().filter((state) => allowed.has(state.GamepadIndex)).map(mapGuideCombo)
        }
    }

    const onChange = () => announcer.sync()
    win.addEventListener('gamepadconnected', onChange)
    win.addEventListener('gamepaddisconnected', onChange)
    // The browser only lists a controller after a button press, and doesn't
    // always fire an event for it, so look every second too.
    const timer = setInterval(onChange, 1000)

    return {
        announcer,
        setEnabled(value) {
            announcer.setEnabled(value)
        },
        // Presses the Xbox button on this PC's first announced controller.
        // Returns false when this PC's controller isn't in use or the console
        // hasn't been told about one yet.
        pressGuide() {
            const index = announcer.announced[0]
            if (!announcer.enabled || index === undefined || !inputDriver || typeof inputDriver.pressButton !== 'function') {
                return false
            }
            inputDriver.pressButton(index, 'Nexus')
            return true
        },
        stop() {
            clearInterval(timer)
            win.removeEventListener('gamepadconnected', onChange)
            win.removeEventListener('gamepaddisconnected', onChange)
            try {
                announcer.stop()
            } catch {
                // The channel may already be closed.
            }
        },
    }
}
