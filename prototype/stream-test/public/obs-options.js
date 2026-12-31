// Reads the OBS view's address options. Kept apart from obs.js so it can be
// tested in Node.
//
//   /obs                       first console on the account that has remote play on
//   /obs?console=F4001234ABCD  that console
//   &stats=1                   small numbers in the corner, for testing (they show on stream)
//   &log=1                     send the same numbers to the helper every 10 s, for the quality check (nothing shows)
//   &text=0                    never show any text, even while connecting
//   &background=transparent    transparent around the picture instead of black

export function parseObsOptions(search) {
    const params = new URLSearchParams(search || '')
    const consoleId = String(params.get('console') || '').trim()
    return {
        console: /^[A-Za-z0-9-]{1,64}$/.test(consoleId) ? consoleId : undefined,
        stats: isOn(params.get('stats'), false),
        log: isOn(params.get('log'), false),
        text: isOn(params.get('text'), true),
        background: params.get('background') === 'transparent' ? 'transparent' : 'black',
    }
}

function isOn(value, fallback) {
    if (value === null) {
        return fallback
    }
    return !['0', 'false', 'no', 'off'].includes(String(value).toLowerCase())
}
