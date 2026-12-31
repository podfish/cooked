import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

import { OBS_COLUMNS, PAGE_COLUMNS, cleanPhase, csvLine, logFileName, obsAuthAnswer, obsCsvLine, pageCsvLine, summarizePhases } from '../lib/quality-log.js'

const NOW = new Date('2026-12-31T19:05:07.123Z')

test('page lines follow the page columns and blank anything that is not a number', () => {
    const line = pageCsvLine({ width: 1920, height: 1080, fps: 60, kbps: 9876, rttMs: 3, dropped: 2, videoBufferMs: 41, soundBufferMs: 60, soundLeadMs: -19, videoLost: 12, nacks: 30, keyframeAsks: 1 }, NOW)
    assert.equal(line, '2026-12-31T19:05:07.123Z,1920,1080,60,9876,3,2,41,60,-19,12,30,1\n')
    assert.equal(line.trim().split(',').length, PAGE_COLUMNS.length)
    assert.equal(pageCsvLine({ fps: 'x"; rm -rf', width: null }, NOW), '2026-12-31T19:05:07.123Z,,,,,,,,,,,,\n')
    assert.equal(pageCsvLine(undefined, NOW).trim().split(',').length, PAGE_COLUMNS.length)
})

test('OBS lines carry the phase and round to two places', () => {
    const line = obsCsvLine({ cpuUsage: 12.3456, memoryUsage: 512.5, activeFps: 60.0001, renderSkippedFrames: 4, renderTotalFrames: 3600,
        outputSkippedFrames: 0, outputTotalFrames: 3590, averageFrameRenderTime: 1.234 }, 'Hidden', NOW)
    assert.equal(line, '2026-12-31T19:05:07.123Z,hidden,12.35,512.5,60,4,3600,0,3590,1.23\n')
    assert.equal(line.trim().split(',').length, OBS_COLUMNS.length)
})

test('phase labels are short and plain', () => {
    assert.equal(cleanPhase('  Minimized, OBS behind game!  '), 'minimized obs behind game')
    assert.equal(cleanPhase('a'.repeat(50)).length, 30)
    assert.equal(cleanPhase(undefined), '')
})

test('CSV cells with commas or quotes are quoted', () => {
    assert.equal(csvLine(['a', 'b,c', 'd"e']), 'a,"b,c","d""e"\n')
})

test('log file names sort by time and have no colons', () => {
    assert.equal(logFileName('obs-stats', NOW), 'obs-stats-2026-12-31T19-05-07.csv')
})

test('obs-websocket answer is sha256 twice, as the protocol describes', () => {
    const secret = crypto.createHash('sha256').update('pw' + 'salt').digest('base64')
    const expected = crypto.createHash('sha256').update(secret + 'challenge').digest('base64')
    assert.equal(obsAuthAnswer('pw', 'salt', 'challenge'), expected)
    assert.notEqual(obsAuthAnswer('pw', 'salt', 'other'), expected)
    assert.equal(expected.length, 44)
})

test('summarizePhases counts CPU and new missed frames per phase', () => {
    const rows = summarizePhases([
        { phase: 'shown', stats: { cpuUsage: 10, renderSkippedFrames: 0, outputSkippedFrames: 0 } },
        { phase: 'shown', stats: { cpuUsage: 20, renderSkippedFrames: 3, outputSkippedFrames: 1 } },
        { phase: 'hidden', stats: { cpuUsage: 5, renderSkippedFrames: 3, outputSkippedFrames: 1 } },
        { phase: 'hidden', stats: { cpuUsage: 7, renderSkippedFrames: 5, outputSkippedFrames: 1 } },
    ])
    assert.deepEqual(rows, [
        { phase: 'shown', samples: 2, cpuAvg: 15, cpuMax: 20, renderMissed: 3, encodeSkipped: 1 },
        { phase: 'hidden', samples: 2, cpuAvg: 6, cpuMax: 7, renderMissed: 2, encodeSkipped: 0 },
    ])
})

test('summarizePhases ignores counters going down (OBS restarted its count)', () => {
    const rows = summarizePhases([
        { phase: '', stats: { cpuUsage: 1, renderSkippedFrames: 9 } },
        { phase: '', stats: { cpuUsage: 1, renderSkippedFrames: 0 } },
    ])
    assert.equal(rows[0].phase, 'start')
    assert.equal(rows[0].renderMissed, 0)
})
