import { describe, expect, test } from 'bun:test'
import { distractionEscalationStage, resolvePullBackAfterMs } from 'shared'
import { escalatedNudgeNotes, MAX_NUDGE_GAIN } from './escalatingNudge'

describe('escalating nudge', () => {
  test('stages follow the pull-back delay', () => {
    expect(distractionEscalationStage(10_000, 60_000)).toBe(0)
    expect(distractionEscalationStage(30_000, 60_000)).toBe(1)
    expect(distractionEscalationStage(60_000, 60_000)).toBe(2)
    expect(distractionEscalationStage(120_000, 60_000)).toBe(3)
    expect(distractionEscalationStage(45_000, 30_000)).toBe(2)
  })

  test('no pull-back or no streak keeps the plain sound', () => {
    expect(distractionEscalationStage(600_000, null)).toBe(0)
    expect(distractionEscalationStage(null, 60_000)).toBe(0)
  })

  test('the delay setting defaults to a minute and 0 turns it off', () => {
    expect(resolvePullBackAfterMs(undefined)).toBe(60_000)
    expect(resolvePullBackAfterMs(30)).toBe(30_000)
    expect(resolvePullBackAfterMs(0)).toBeNull()
  })

  test('the first stage is exactly the chosen sound', () => {
    expect(escalatedNudgeNotes(0)).toEqual([{ atSeconds: 0, rate: 1, gain: 1 }])
  })

  test('later stages change the sound more, and never get much louder', () => {
    const stages = ([0, 1, 2, 3] as const).map(escalatedNudgeNotes)
    for (let index = 1; index < stages.length; index++) {
      expect(stages[index].length).toBeGreaterThanOrEqual(stages[index - 1].length)
      expect(Math.max(...stages[index].map((note) => note.rate))).toBeGreaterThan(1)
    }
    for (const note of stages.flat()) expect(note.gain).toBeLessThanOrEqual(MAX_NUDGE_GAIN)
  })
})
