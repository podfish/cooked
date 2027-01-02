// A small QR code generator for the camera page, so the phone can scan its
// link. Byte mode, error correction level M, versions 1 to 20 (up to 666
// bytes), which is plenty for a link. No dependencies. Follows the QR code
// standard (ISO/IEC 18004) as laid out in Project Nayuki's QR Code generator
// (MIT). Kept apart from camera.js so it can be tested in Node.

// Level M, versions 1..20: error correction codewords per block and number of blocks.
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16]
const FORMAT_BITS_M = 0
const MAX_VERSION = 20

function rawDataModules(ver) {
    let result = (16 * ver + 128) * ver + 64
    if (ver >= 2) {
        const align = Math.floor(ver / 7) + 2
        result -= (25 * align - 10) * align - 55
        if (ver >= 7) {
            result -= 36
        }
    }
    return result
}

function dataCodewords(ver) {
    return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver] * BLOCKS[ver]
}

function alignmentPositions(ver, size) {
    if (ver === 1) {
        return []
    }
    const count = Math.floor(ver / 7) + 2
    const step = Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2
    const result = [6]
    for (let pos = size - 7; result.length < count; pos -= step) {
        result.splice(1, 0, pos)
    }
    return result
}

function gfMultiply(x, y) {
    let z = 0
    for (let i = 7; i >= 0; i--) {
        z = (z << 1) ^ ((z >>> 7) * 0x11d)
        z ^= ((y >>> i) & 1) * x
    }
    return z & 0xff
}

function rsDivisor(degree) {
    const result = new Array(degree).fill(0)
    result[degree - 1] = 1
    let root = 1
    for (let i = 0; i < degree; i++) {
        for (let j = 0; j < result.length; j++) {
            result[j] = gfMultiply(result[j], root)
            if (j + 1 < result.length) {
                result[j] ^= result[j + 1]
            }
        }
        root = gfMultiply(root, 0x02)
    }
    return result
}

function rsRemainder(data, divisor) {
    const result = new Array(divisor.length).fill(0)
    for (const b of data) {
        const factor = b ^ result.shift()
        result.push(0)
        divisor.forEach((coef, i) => { result[i] ^= gfMultiply(coef, factor) })
    }
    return result
}

function bit(value, i) {
    return ((value >>> i) & 1) !== 0
}

/** The data codewords for `bytes` at version `ver`: mode, length, data, padding. */
function encodeData(bytes, ver) {
    const bits = []
    const put = (value, length) => {
        for (let i = length - 1; i >= 0; i--) {
            bits.push((value >>> i) & 1)
        }
    }
    put(0b0100, 4)
    put(bytes.length, ver <= 9 ? 8 : 16)
    for (const b of bytes) {
        put(b, 8)
    }
    const capacityBits = dataCodewords(ver) * 8
    put(0, Math.min(4, capacityBits - bits.length))
    put(0, (8 - (bits.length % 8)) % 8)
    for (let pad = 0xec; bits.length < capacityBits; pad ^= 0xec ^ 0x11) {
        put(pad, 8)
    }
    const out = []
    for (let i = 0; i < bits.length; i += 8) {
        out.push(parseInt(bits.slice(i, i + 8).join(''), 2))
    }
    return out
}

function addEccAndInterleave(data, ver) {
    const numBlocks = BLOCKS[ver]
    const eccLen = ECC_PER_BLOCK[ver]
    const raw = Math.floor(rawDataModules(ver) / 8)
    const numShort = numBlocks - (raw % numBlocks)
    const shortLen = Math.floor(raw / numBlocks)
    const divisor = rsDivisor(eccLen)
    const blocks = []
    for (let i = 0, k = 0; i < numBlocks; i++) {
        const dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1))
        k += dat.length
        const ecc = rsRemainder(dat, divisor)
        if (i < numShort) {
            dat.push(0)
        }
        blocks.push(dat.concat(ecc))
    }
    const result = []
    for (let i = 0; i < blocks[0].length; i++) {
        blocks.forEach((block, j) => {
            if (i !== shortLen - eccLen || j >= numShort) {
                result.push(block[i])
            }
        })
    }
    return result
}

const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
]

function build(codewords, ver, mask) {
    const size = ver * 4 + 17
    const modules = Array.from({ length: size }, () => new Array(size).fill(false))
    const isFunction = Array.from({ length: size }, () => new Array(size).fill(false))
    const set = (x, y, dark) => {
        modules[y][x] = dark
        isFunction[y][x] = true
    }

    for (let i = 0; i < size; i++) {
        set(6, i, i % 2 === 0)
        set(i, 6, i % 2 === 0)
    }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
        for (let dy = -4; dy <= 4; dy++) {
            for (let dx = -4; dx <= 4; dx++) {
                const x = cx + dx
                const y = cy + dy
                if (x >= 0 && x < size && y >= 0 && y < size) {
                    const dist = Math.max(Math.abs(dx), Math.abs(dy))
                    set(x, y, dist !== 2 && dist !== 4)
                }
            }
        }
    }
    const align = alignmentPositions(ver, size)
    const n = align.length
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) {
                continue
            }
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    set(align[i] + dx, align[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
                }
            }
        }
    }
    drawFormat(set, size, mask)
    if (ver >= 7) {
        let rem = ver
        for (let i = 0; i < 12; i++) {
            rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25)
        }
        const bits = (ver << 12) | rem
        for (let i = 0; i < 18; i++) {
            const a = size - 11 + (i % 3)
            const b = Math.floor(i / 3)
            set(a, b, bit(bits, i))
            set(b, a, bit(bits, i))
        }
    }

    let i = 0
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) {
            right = 5
        }
        for (let vert = 0; vert < size; vert++) {
            for (let j = 0; j < 2; j++) {
                const x = right - j
                const upward = ((right + 1) & 2) === 0
                const y = upward ? size - 1 - vert : vert
                if (!isFunction[y][x] && i < codewords.length * 8) {
                    modules[y][x] = bit(codewords[i >>> 3], 7 - (i & 7))
                    i++
                }
            }
        }
    }

    const test = MASKS[mask]
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (!isFunction[y][x] && test(x, y)) {
                modules[y][x] = !modules[y][x]
            }
        }
    }
    return modules
}

function drawFormat(set, size, mask) {
    const data = (FORMAT_BITS_M << 3) | mask
    let rem = data
    for (let i = 0; i < 10; i++) {
        rem = (rem << 1) ^ ((rem >>> 9) * 0x537)
    }
    const bits = ((data << 10) | rem) ^ 0x5412
    for (let i = 0; i <= 5; i++) {
        set(8, i, bit(bits, i))
    }
    set(8, 7, bit(bits, 6))
    set(8, 8, bit(bits, 7))
    set(7, 8, bit(bits, 8))
    for (let i = 9; i < 15; i++) {
        set(14 - i, 8, bit(bits, i))
    }
    for (let i = 0; i < 8; i++) {
        set(size - 1 - i, 8, bit(bits, i))
    }
    for (let i = 8; i < 15; i++) {
        set(8, size - 15 + i, bit(bits, i))
    }
    set(8, size - 8, true)
}

// A simplified score (runs, 2x2 blocks, dark balance): lower reads better.
function penalty(modules) {
    const size = modules.length
    let score = 0
    let dark = 0
    for (let a = 0; a < size; a++) {
        let rowRun = 1
        let colRun = 1
        for (let b = 0; b < size; b++) {
            if (modules[a][b]) {
                dark++
            }
            if (b > 0) {
                rowRun = modules[a][b] === modules[a][b - 1] ? rowRun + 1 : 1
                colRun = modules[b][a] === modules[b - 1][a] ? colRun + 1 : 1
                if (rowRun === 5) { score += 3 } else if (rowRun > 5) { score += 1 }
                if (colRun === 5) { score += 3 } else if (colRun > 5) { score += 1 }
            }
            if (a > 0 && b > 0) {
                const c = modules[a][b]
                if (c === modules[a - 1][b] && c === modules[a][b - 1] && c === modules[a - 1][b - 1]) {
                    score += 3
                }
            }
        }
    }
    const total = size * size
    score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10
    return score
}

/** The QR code for `text` as rows of booleans (true = dark), without the quiet zone. */
export function qrMatrix(text) {
    const bytes = [...new TextEncoder().encode(String(text))]
    let ver = 1
    while (ver <= MAX_VERSION) {
        const lengthBits = ver <= 9 ? 8 : 16
        if (4 + lengthBits + bytes.length * 8 <= dataCodewords(ver) * 8) {
            break
        }
        ver++
    }
    if (ver > MAX_VERSION) {
        throw new Error('text too long for this QR code generator')
    }
    const codewords = addEccAndInterleave(encodeData(bytes, ver), ver)
    let best
    let bestScore = Infinity
    for (let mask = 0; mask < 8; mask++) {
        const modules = build(codewords, ver, mask)
        const score = penalty(modules)
        if (score < bestScore) {
            best = modules
            bestScore = score
        }
    }
    return best
}

/** An SVG of the QR code with a 4-module quiet zone, black on white. */
export function qrSvg(text, pixelsPerModule = 6) {
    const modules = qrMatrix(text)
    const size = modules.length + 8
    let path = ''
    modules.forEach((row, y) => row.forEach((dark, x) => {
        if (dark) {
            path += 'M' + (x + 4) + ',' + (y + 4) + 'h1v1h-1z'
        }
    }))
    const px = size * pixelsPerModule
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size + '" width="' + px + '" height="' + px +
        '" shape-rendering="crispEdges" role="img" aria-label="QR code for the phone link"><rect width="' + size + '" height="' + size +
        '" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>'
}
