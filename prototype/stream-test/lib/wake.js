// Wakes a console from Sleep before a stream starts.
//
// Remote play only answers when the console is on. The Xbox app wakes it first
// with the Xbox Live "Power / WakeUp" command (smartglass, xccs.xboxlive.com);
// xbox-xcloud-player doesn't, so a sleeping console never starts streaming.
// The console must be in Sleep power mode with remote features on; a console
// in Shutdown (energy saving) mode can't be woken this way.

export const WAKE_TIMEOUT_MS = 60 * 1000

export function isOn(powerState) {
    return String(powerState || '').toLowerCase() === 'on'
}

export function powerStateOf(response) {
    const data = (response && response.data) || response || {}
    return data.powerState ?? (data.result && data.result.powerState) ?? 'Unknown'
}

export async function wakeConsole({
    getPower,
    sendWake,
    timeoutMs = WAKE_TIMEOUT_MS,
    intervalMs = 2000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
}) {
    const before = await getPower()
    if (isOn(before)) {
        return { woke: false, before, powerState: before, seconds: 0 }
    }
    const started = now()
    await sendWake()
    let state = before
    while (now() - started < timeoutMs) {
        await sleep(intervalMs)
        try {
            state = await getPower()
        } catch {
            // A failed look is not the end; keep waiting until the time is up.
            continue
        }
        if (isOn(state)) {
            return { woke: true, before, powerState: state, seconds: Math.round((now() - started) / 1000) }
        }
    }
    const error = new Error('The console did not wake within ' + Math.round(timeoutMs / 1000) + ' seconds (power state: ' + state + '). Check it is in Sleep power mode with remote features on.')
    error.httpStatus = 504
    throw error
}
