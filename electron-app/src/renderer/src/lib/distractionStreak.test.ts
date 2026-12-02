import { describe, expect, test } from 'bun:test'
import { DistractionStreak } from './distractionStreak'

describe('distraction streak', () => {
  test('starts when a distraction starts and keeps that start while it lasts', () => {
    const streak = new DistractionStreak(20_000)
    expect(streak.update('interrupted', 0)).toBeNull()
    expect(streak.update('distracted', 1_000)).toBe(1_000)
    expect(streak.update('distracted', 40_000)).toBe(1_000)
  })

  test('a short interruption keeps the streak going', () => {
    const streak = new DistractionStreak(20_000)
    streak.update('distracted', 1_000)
    expect(streak.update('interrupted', 30_000)).toBeNull()
    expect(streak.update('interrupted', 35_000)).toBeNull()
    expect(streak.update('distracted', 50_000)).toBe(1_000)
  })

  test('returning to work for longer than the grace period starts over', () => {
    const streak = new DistractionStreak(20_000)
    streak.update('distracted', 1_000)
    streak.update('interrupted', 30_000)
    expect(streak.update('distracted', 50_001)).toBe(50_001)
  })

  test('pausing tracking always ends the streak', () => {
    const streak = new DistractionStreak(20_000)
    streak.update('distracted', 1_000)
    expect(streak.update('stopped', 2_000)).toBeNull()
    expect(streak.update('distracted', 3_000)).toBe(3_000)
  })
})
