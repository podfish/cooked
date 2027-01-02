import test from 'node:test'
import assert from 'node:assert/strict'

import { qrMatrix, qrSvg } from '../public/qr.js'

const toRows = (m) => m.map((row) => row.map((dark) => (dark ? '#' : '.')).join(''))

// Checked by decoding it with OpenCV's QR reader when the generator was written.
// If the generator changes, decode the new output again before updating this.
const GOLDEN = ["#######...##.#....#######","#.....#..##..####.#.....#","#.###.#.##.#..##..#.###.#","#.###.#.###.#..#..#.###.#","#.###.#.#...##..#.#.###.#","#.....#.###.####..#.....#","#######.#.#.#.#.#.#######","........##.###...........","#.#####...###.#...#####..","#...#..#####....#..#...#.","....#.##.#.##..#.##.##.##",".##.#..#......#.#.##....#","##..####.........####.###","#.#.#...#.#.###.#..#.#.#.","#....##.#.#..#####.###.##","#..#...##.#.##.#.#.##...#","#.##.##.....#.#.#####.#..","........###....##...##...","#######..#.##...#.#.#.###","#.....#.#..#..#.#...##...","#.###.#.##.#...######.#.#","#.###.#.#...#####.#.#####","#.###.#.##...##.#....##.#","#.....#...#.##.###.###..#","#######.##..#.#....######"]

test('QR code for a short link matches the decoded golden copy', () => {
    assert.deepEqual(toRows(qrMatrix('https://vdo.ninja/')), GOLDEN)
})

test('QR code size grows with the text, up to version 20', () => {
    assert.equal(qrMatrix('HELLO').length, 21)
    const phoneLink = 'https://vdo.ninja/?push=abcDEFghjkmnpqrstuvw&webcam&facing=front&autostart&password=ZYXWVUTSRQPNMLKJHGFE'
    assert.equal(qrMatrix(phoneLink).length, 41)
    assert.equal(qrMatrix('x'.repeat(213)).length, 57)
    assert.equal(qrMatrix('x'.repeat(214)).length, 61)
    assert.equal(qrMatrix('x'.repeat(251)).length, 61)
    assert.equal(qrMatrix('x'.repeat(252)).length, 65)
    assert.equal(qrMatrix('x'.repeat(666)).length, 97)
    assert.throws(() => qrMatrix('x'.repeat(667)), /too long/)
})

test('QR code has its three finder patterns and timing lines', () => {
    const m = qrMatrix('https://vdo.ninja/?view=abc')
    const size = m.length
    const finder = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######']
    for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
        const block = m.slice(y0, y0 + 7).map((row) => row.slice(x0, x0 + 7).map((d) => (d ? '#' : '.')).join(''))
        assert.deepEqual(block, finder)
    }
    for (let i = 8; i < size - 8; i++) {
        assert.equal(m[6][i], i % 2 === 0)
        assert.equal(m[i][6], i % 2 === 0)
    }
    assert.equal(m[size - 8][8], true)
})

test('QR SVG has a white quiet zone and only our own markup', () => {
    const svg = qrSvg('https://vdo.ninja/?push=a&b=<c>', 4)
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+"/)
    assert.match(svg, /<rect width="\d+" height="\d+" fill="#fff"\/>/)
    assert.doesNotMatch(svg, /<c>/)
})
