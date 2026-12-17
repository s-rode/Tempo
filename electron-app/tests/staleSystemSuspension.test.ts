import { expect, test } from 'bun:test'
import { missedResumeBoundaries } from '../src/main/staleSystemSuspension'

const asleep = { locked: true, sleeping: true, suspendedAtMs: 1_000_000 }
const later = 1_000_000 + 60 * 60_000

test('nothing to clear when Tempo is not suspended', () => {
  expect(
    missedResumeBoundaries({ locked: false, sleeping: false, suspendedAtMs: null }, { now: later, screenLocked: false, idleMs: 0 })
  ).toEqual([])
})

test('back at an unlocked Mac with fresh input ends a sleep and lock that macOS never closed', () => {
  expect(missedResumeBoundaries(asleep, { now: later, screenLocked: false, idleMs: 800 })).toEqual(['wake', 'unlock'])
  expect(missedResumeBoundaries({ ...asleep, locked: false }, { now: later, screenLocked: false, idleMs: 800 })).toEqual(['wake'])
  expect(missedResumeBoundaries({ ...asleep, sleeping: false }, { now: later, screenLocked: false, idleMs: 800 })).toEqual(['unlock'])
})

test('a locked screen stays frozen, even while someone types the password', () => {
  expect(missedResumeBoundaries(asleep, { now: later, screenLocked: true, idleMs: 0 })).toEqual([])
})

test('without recent input (Power Nap, an idle display) nothing is counted', () => {
  expect(missedResumeBoundaries(asleep, { now: later, screenLocked: false, idleMs: 30 * 60_000 })).toEqual([])
})

test('the seconds right after the Mac starts going to sleep are left alone', () => {
  expect(missedResumeBoundaries(asleep, { now: asleep.suspendedAtMs + 4_000, screenLocked: false, idleMs: 0 })).toEqual([])
})

test('a suspension without a start time is given the full grace period first', () => {
  expect(missedResumeBoundaries({ ...asleep, suspendedAtMs: null }, { now: later, screenLocked: false, idleMs: 0 })).toEqual([])
})
