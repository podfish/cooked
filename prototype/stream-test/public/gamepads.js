// Tells the console about this PC's controllers only when they really exist.
//
// xbox-xcloud-player announces a streamed controller 0 as soon as the stream's
// control channel opens, even when this PC has no controller. The console then
// has a streamed controller before the couch controller is turned on, and the
// game keeps that first one, so the couch controller only drives the Xbox menus.
// This announcer replaces the library's announcements: a controller is announced
// when the browser reports it, and announced removed when it goes or the stream
// stops.

export function createGamepadAnnouncer({ getGamepads, announce }) {
    const announced = new Set()
    let running = false

    function connectedIndexes() {
        const pads = Array.from(getGamepads() || [])
        return pads.filter((pad) => pad && pad.connected !== false).map((pad) => pad.index)
    }

    function sync() {
        if (!running) {
            return
        }
        const present = new Set(connectedIndexes())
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

// Hooks the announcer into a player's control channel. Call after player.bind().
export function useOwnGamepadAnnouncements(player, win = window) {
    const control = player.getChannelProcessor('control')
    if (!control) {
        return { stop() {} }
    }
    const sendAdded = control.sendGamepadAdded.bind(control)
    const sendRemoved = control.sendGamepadRemoved.bind(control)
    const announcer = createGamepadAnnouncer({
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
        announcer.start()
    }

    const onChange = () => announcer.sync()
    win.addEventListener('gamepadconnected', onChange)
    win.addEventListener('gamepaddisconnected', onChange)
    // The browser only lists a controller after a button press, and doesn't
    // always fire an event for it, so look every second too.
    const timer = setInterval(onChange, 1000)

    return {
        announcer,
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
