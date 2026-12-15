import { describe, expect, test } from 'bun:test'
import { ENTRY_STEP_MS, entryDraftFromDrag, snapToStep } from './timeEntries'

const minute = 60_000
const base = new Date(2026, 11, 14, 9, 0).getTime()

describe('drawing a time entry', () => {
  test('snaps to five minutes', () => {
    expect(snapToStep(base + 7 * minute)).toBe(base + 5 * minute)
    expect(snapToStep(base + 8 * minute)).toBe(base + 10 * minute)
  })

  test('a downward drag runs from the anchor to the pointer', () => {
    expect(
      entryDraftFromDrag(base, base + 52 * minute, base - 60 * minute, base + 600 * minute)
    ).toEqual({
      startMs: base,
      endMs: base + 50 * minute
    })
  })

  test('an upward drag ends at the anchor', () => {
    expect(
      entryDraftFromDrag(base, base - 31 * minute, base - 60 * minute, base + 600 * minute)
    ).toEqual({
      startMs: base - 30 * minute,
      endMs: base
    })
  })

  test('a drag never reaches past now or above the grid', () => {
    const now = base + 23 * minute
    expect(entryDraftFromDrag(base, base + 90 * minute, base, now)).toEqual({
      startMs: base,
      endMs: now
    })
    expect(entryDraftFromDrag(base, base - 90 * minute, base - 20 * minute, now).startMs).toBe(
      base - 20 * minute
    )
  })

  test('a click is one step long', () => {
    const draft = entryDraftFromDrag(base, base, base - 60 * minute, base + 600 * minute)
    expect(draft.endMs - draft.startMs).toBe(ENTRY_STEP_MS)
  })
})
