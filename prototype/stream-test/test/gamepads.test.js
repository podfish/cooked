import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createGamepadAnnouncer, mapGuideCombo, useOwnGamepadAnnouncements } from '../public/gamepads.js'

function setup(initial = [], enabled = true) {
    let pads = initial
    const calls = []
    const announcer = createGamepadAnnouncer({
        enabled,
        getGamepads: () => pads,
        announce: (index, added) => calls.push([index, added]),
    })
    return { announcer, calls, setPads: (p) => { pads = p } }
}

test('no controller on this PC: nothing is announced to the console', () => {
    const { announcer, calls } = setup([null, null, null, null])
    announcer.start()
    assert.deepEqual(calls, [])
})

test('a controller already on this PC is announced at start', () => {
    const { announcer, calls } = setup([{ index: 0, connected: true }, null])
    announcer.start()
    assert.deepEqual(calls, [[0, true]])
})

test('a controller plugged in later is announced then, and removed when unplugged', () => {
    const { announcer, calls, setPads } = setup([null])
    announcer.start()
    setPads([{ index: 0, connected: true }])
    announcer.sync()
    announcer.sync()
    setPads([null])
    announcer.sync()
    assert.deepEqual(calls, [[0, true], [0, false]])
})

test('extra controllers beyond the first are announced too', () => {
    const { announcer, calls } = setup([{ index: 0, connected: true }, { index: 1, connected: true }])
    announcer.start()
    assert.deepEqual(announcer.announced, [0, 1])
    assert.equal(calls.length, 2)
})

test('stopping the stream announces every controller removed', () => {
    const { announcer, calls } = setup([{ index: 2, connected: true }])
    announcer.start()
    announcer.stop()
    assert.deepEqual(calls, [[2, true], [2, false]])
    announcer.stop()
    assert.equal(calls.length, 2)
})

test('nothing is announced before the control channel starts', () => {
    const { announcer, calls } = setup([{ index: 0, connected: true }])
    announcer.sync()
    assert.deepEqual(calls, [])
})

test("the player's own controller 0 announcement is replaced", () => {
    const sent = []
    const control = {
        start() { this.sendGamepadAdded(0) },
        sendGamepadAdded(i) { sent.push(['added', i]) },
        sendGamepadRemoved(i) { sent.push(['removed', i]) },
    }
    const player = { getChannelProcessor: () => control }
    const listeners = {}
    const win = {
        navigator: { getGamepads: () => [null, null] },
        addEventListener: (name, fn) => { listeners[name] = fn },
        removeEventListener: (name) => { delete listeners[name] },
    }
    const hook = useOwnGamepadAnnouncements(player, win, { enabled: true, defaultPad: 'none' })
    control.start()
    assert.deepEqual(sent, [], 'no controller on the PC, so nothing is sent')
    win.navigator.getGamepads = () => [{ index: 0, connected: true }]
    listeners.gamepadconnected()
    assert.deepEqual(sent, [['added', 0]])
    hook.stop()
    assert.deepEqual(sent, [['added', 0], ['removed', 0]])
    assert.equal(listeners.gamepadconnected, undefined)
})

test("by default this PC's controller is not announced, so the console's own stays in charge", () => {
    const { announcer, calls } = setup([{ index: 0, connected: true }], false)
    announcer.start()
    announcer.sync()
    assert.deepEqual(calls, [])
})

test("choosing this PC's controller announces it, and unchoosing removes it", () => {
    const { announcer, calls } = setup([{ index: 0, connected: true }], false)
    announcer.start()
    announcer.setEnabled(true)
    assert.deepEqual(calls, [[0, true]])
    announcer.setEnabled(false)
    assert.deepEqual(calls, [[0, true], [0, false]])
})

test("no input from this PC's controller is sent unless it was chosen", () => {
    const control = {
        start() {},
        sendGamepadAdded() {},
        sendGamepadRemoved() {},
    }
    const inputDriver = { requestStates: () => [{ GamepadIndex: 0, A: 1 }] }
    const player = { getChannelProcessor: () => control, _inputDriver: inputDriver }
    const win = {
        navigator: { getGamepads: () => [{ index: 0, connected: true }] },
        addEventListener() {},
        removeEventListener() {},
    }
    const hook = useOwnGamepadAnnouncements(player, win)
    control.start()
    assert.deepEqual(inputDriver.requestStates(), [])
    hook.setEnabled(true)
    assert.deepEqual(inputDriver.requestStates(), [{ GamepadIndex: 0, A: 1 }])
    hook.setEnabled(false)
    assert.deepEqual(inputDriver.requestStates(), [])
    hook.stop()
})

test('the pad0 test switch announces controller 0 at start but sends it no input', () => {
    const sent = []
    const control = {
        start() { this.sendGamepadAdded(0) },
        sendGamepadAdded(i) { sent.push(['added', i]) },
        sendGamepadRemoved(i) { sent.push(['removed', i]) },
    }
    const inputDriver = { requestStates: () => [{ GamepadIndex: 0 }] }
    const player = { getChannelProcessor: () => control, _inputDriver: inputDriver }
    const win = {
        navigator: { getGamepads: () => [{ index: 0, connected: true }] },
        addEventListener() {},
        removeEventListener() {},
    }
    const hook = useOwnGamepadAnnouncements(player, win, { enabled: false, announceDefaultPad: true })
    control.start()
    assert.deepEqual(sent, [['added', 0]])
    assert.deepEqual(inputDriver.requestStates(), [])
    hook.stop()
})

for (const [defaultPad, expected] of [
    ['blip', [['added', 0], ['removed', 0]]],
    ['none', []],
]) {
    test('controller 0 at start with defaultPad ' + defaultPad, () => {
        const sent = []
        const control = {
            start() { this.sendGamepadAdded(0) },
            sendGamepadAdded(i) { sent.push(['added', i]) },
            sendGamepadRemoved(i) { sent.push(['removed', i]) },
        }
        const player = { getChannelProcessor: () => control, _inputDriver: { requestStates: () => [] } }
        const win = { navigator: { getGamepads: () => [] }, addEventListener() {}, removeEventListener() {} }
        const hook = useOwnGamepadAnnouncements(player, win, { defaultPad })
        control.start()
        assert.deepEqual(sent, expected)
        hook.stop()
    })
}

test('by default controller 0 is announced and removed at start', () => {
    const sent = []
    const control = {
        start() {},
        sendGamepadAdded(i) { sent.push(['added', i]) },
        sendGamepadRemoved(i) { sent.push(['removed', i]) },
    }
    const player = { getChannelProcessor: () => control, _inputDriver: { requestStates: () => [] } }
    const win = { navigator: { getGamepads: () => [] }, addEventListener() {}, removeEventListener() {} }
    const hook = useOwnGamepadAnnouncements(player, win)
    control.start()
    assert.deepEqual(sent, [['added', 0], ['removed', 0]])
    hook.stop()
})

test('holding View and Menu together sends the Xbox button instead', () => {
    assert.deepEqual(mapGuideCombo({ GamepadIndex: 0, View: 1, Menu: 1, Nexus: 0, A: 1 }), { GamepadIndex: 0, View: 0, Menu: 0, Nexus: 1, A: 1 })
    assert.deepEqual(mapGuideCombo({ GamepadIndex: 0, View: 1, Menu: 0, Nexus: 0 }), { GamepadIndex: 0, View: 1, Menu: 0, Nexus: 0 })
})

function pressSetup(pads) {
    const pressed = []
    const control = {
        start() { this.sendGamepadAdded(0) },
        sendGamepadAdded() {},
        sendGamepadRemoved() {},
    }
    const inputDriver = {
        requestStates: () => [{ GamepadIndex: 0, View: 1, Menu: 1, Nexus: 0 }],
        pressButton: (index, button) => pressed.push([index, button]),
    }
    const player = { getChannelProcessor: () => control, _inputDriver: inputDriver }
    const win = { navigator: { getGamepads: () => pads }, addEventListener() {}, removeEventListener() {} }
    return { control, inputDriver, player, win, pressed }
}

test("the page's Xbox button presses it on this PC's controller once that is in use", () => {
    const { control, inputDriver, player, win, pressed } = pressSetup([{ index: 0, connected: true }])
    const hook = useOwnGamepadAnnouncements(player, win, { enabled: false })
    control.start()
    assert.equal(hook.pressGuide(), false, 'box unticked: the console controller has its own Xbox button')
    hook.setEnabled(true)
    assert.equal(hook.pressGuide(), true)
    assert.deepEqual(pressed, [[0, 'Nexus']])
    assert.equal(inputDriver.requestStates()[0].Nexus, 1, 'View + Menu becomes the Xbox button')
    hook.stop()
})

test("the page's Xbox button does nothing before the console knows this PC's controller", () => {
    const { control, player, win, pressed } = pressSetup([null])
    const hook = useOwnGamepadAnnouncements(player, win, { enabled: true })
    control.start()
    assert.equal(hook.pressGuide(), false)
    assert.deepEqual(pressed, [])
    hook.stop()
})
