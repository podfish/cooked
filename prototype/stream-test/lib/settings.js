import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

export const DEFAULT_SETTINGS = deepFreeze({
    camera: { id: '', password: '' },
    offsets: { gameMs: 165, cameraMs: 0 },
    turn: { url: '', username: '', credential: '' },
    overlay: { name: '', handles: '' },
})

export function defaultSettingsFile(env = process.env, platform = process.platform, home = os.homedir()) {
    if (env.COOKED_SETTINGS_FILE) {
        return env.COOKED_SETTINGS_FILE
    }
    if (platform === 'win32') {
        const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming')
        return path.join(appData, 'Cooked', 'settings.json')
    }
    if (platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'Cooked', 'settings.json')
    }
    return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'cooked', 'settings.json')
}

function deepFreeze(value) {
    if (value && typeof value === 'object') {
        for (const child of Object.values(value)) {
            deepFreeze(child)
        }
        Object.freeze(value)
    }
    return value
}

function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function mergeSection(fallback, stored) {
    const section = clone(fallback)
    if (!isPlainObject(stored)) {
        return section
    }
    for (const [key, value] of Object.entries(stored)) {
        if (!BLOCKED_KEYS.has(key)) {
            section[key] = clone(value)
        }
    }
    return section
}

function mergeSettings(stored) {
    const settings = {}
    const source = isPlainObject(stored) ? stored : {}
    for (const [key, value] of Object.entries(source)) {
        if (!Object.hasOwn(DEFAULT_SETTINGS, key) && !BLOCKED_KEYS.has(key)) {
            settings[key] = clone(value)
        }
    }
    for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
        if (isPlainObject(fallback)) {
            settings[key] = mergeSection(fallback, source[key])
        } else {
            const value = source[key]
            settings[key] = typeof value === typeof fallback ? value : fallback
        }
    }
    return settings
}

export class SettingsStore {
    constructor(file = defaultSettingsFile()) {
        this.file = file
        this.state = 'missing'
        this.error = undefined
    }

    get() {
        return this._read().settings
    }

    _read() {
        let text
        try {
            text = fs.readFileSync(this.file, 'utf8')
        } catch (error) {
            if (error && error.code === 'ENOENT') {
                this.state = 'missing'
                this.error = undefined
                return { state: this.state, settings: mergeSettings(undefined) }
            }
            this.state = 'invalid'
            this.error = 'The settings file could not be read: ' + this.file
            return { state: this.state, settings: mergeSettings(undefined) }
        }
        try {
            const parsed = JSON.parse(text)
            if (!isPlainObject(parsed)) {
                throw new Error('not an object')
            }
            this.state = 'ok'
            this.error = undefined
            return { state: this.state, settings: mergeSettings(parsed) }
        } catch {
            this.state = 'invalid'
            this.error = 'The settings file is not valid JSON: ' + this.file
            return { state: this.state, settings: mergeSettings(undefined) }
        }
    }

    update(fn) {
        if (typeof fn !== 'function') {
            throw new TypeError('update needs a function')
        }
        const read = this._read()
        if (read.state === 'invalid') {
            const error = new Error(this.error + '. Fix or delete the file before Cooked saves settings.')
            error.httpStatus = 500
            error.code = 'SETTINGS_INVALID'
            throw error
        }
        const draft = read.settings
        const returned = fn(draft)
        const next = returned === undefined ? draft : returned
        if (!isPlainObject(next)) {
            throw new TypeError('Settings must be a plain object')
        }
        const text = JSON.stringify(next, null, 2) + '\n'
        this._write(text)
        return this.get()
    }

    _writeTarget() {
        try {
            if (!fs.lstatSync(this.file).isSymbolicLink()) {
                return this.file
            }
        } catch {
            return this.file
        }
        try {
            return fs.realpathSync(this.file)
        } catch {
            const link = fs.readlinkSync(this.file)
            return path.resolve(path.dirname(this.file), link)
        }
    }

    _write(text) {
        const target = this._writeTarget()
        const dir = path.dirname(target)
        fs.mkdirSync(dir, { recursive: true })
        const name = '.' + path.basename(target) + '.' + process.pid + '.' + crypto.randomBytes(6).toString('hex') + '.tmp'
        const tmp = path.join(dir, name)
        let fd
        try {
            fd = fs.openSync(tmp, 'wx', 0o600) // 0600
            fs.writeFileSync(fd, text, 'utf8')
            fs.fsyncSync(fd)
            fs.closeSync(fd)
            fd = undefined
            fs.renameSync(tmp, target)
        } catch (error) {
            if (fd !== undefined) {
                try {
                    fs.closeSync(fd)
                } catch { /* ignore */ }
            }
            try {
                fs.unlinkSync(tmp)
            } catch { /* ignore */ }
            throw error
        }
    }
}
