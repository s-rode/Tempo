import { describe, expect, test } from 'bun:test'
import { finishOnboarding, onboardingPending } from './onboarding'
import {
  ONBOARDING_STEPS,
  STAGE,
  TILE_COUNT,
  layoutTiles,
  tileClock,
  tileDuration
} from './onboardingTiles'

const store = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value)
  }
}

describe('onboardingPending', () => {
  test('opens on a new installation until it is finished', () => {
    const fresh = store()
    expect(onboardingPending(fresh)).toBe(true)
    // The app remembers its page while the introduction is still open.
    fresh.setItem('tempoDesktopPage', 'dashboard')
    expect(onboardingPending(fresh)).toBe(true)
    finishOnboarding(fresh)
    expect(onboardingPending(fresh)).toBe(false)
  })

  test('stays closed where Tempo was already in use', () => {
    const used = store({ tempoDesktopPage: 'plan' })
    expect(onboardingPending(used)).toBe(false)
    expect(onboardingPending(used)).toBe(false)
  })
})

describe('layoutTiles', () => {
  const log = [false, true, false, false]

  test('keeps every tile on the stage on every page', () => {
    for (const step of ONBOARDING_STEPS)
      for (const dark of [false, true]) {
        const tiles = layoutTiles(step, { log, dark, starred: false })
        expect(tiles).toHaveLength(TILE_COUNT)
        for (const tile of tiles) {
          expect(tile.x).toBeGreaterThanOrEqual(0)
          expect(tile.y).toBeGreaterThanOrEqual(0)
          expect(tile.x + tile.width).toBeLessThanOrEqual(STAGE.width)
          expect(tile.y + tile.height).toBeLessThanOrEqual(STAGE.height)
          expect(Math.abs(tile.rotation)).toBeLessThanOrEqual(45)
        }
      }
  })

  test('colors only the filled part of the session', () => {
    const colors = layoutTiles('fill', { log, dark: false, starred: false }).map((t) => t.color)
    expect(colors[0]).toBe(colors[2])
    expect(colors[1]).not.toBe(colors[0])
    expect(new Set(colors.slice(4)).size).toBe(1)
    expect(colors[4]).not.toBe(colors[0])
  })

  test('sorts focused and distracted time into the two rings', () => {
    const tiles = layoutTiles('notch', { log, dark: false, starred: false })
    expect(tiles.filter((tile) => tile.x > STAGE.width / 2)).toHaveLength(1)
    expect(tiles[1].x).toBeGreaterThan(STAGE.width / 2)
  })
})

test('tile times', () => {
  expect(tileDuration(3)).toBe('15m')
  expect(tileDuration(12)).toBe('1h')
  expect(tileDuration(18)).toBe('1h 30m')
  expect(tileClock(11)).toBe('55:00')
  expect(tileClock(0)).toBe('0:00')
  expect(tileClock(13)).toBe('1:05:00')
})
