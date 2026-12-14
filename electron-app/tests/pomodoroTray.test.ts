import { describe, expect, test } from 'bun:test'
import {
  drawTrayRing,
  formatCountdown,
  trayMenu,
  trayPresentation
} from '../src/main/pomodoroTrayModel'
import type { FloatingStatusUpdate } from '../src/main/notchHelper'

const now = 1_000_000
const work: FloatingStatusUpdate = {
  latestStatus: 'productive',
  dailyProductiveMs: 0,
  dailyUnproductiveMs: 0,
  runtimeMode: 'pomodoro',
  trackingState: 'active',
  suspensionReasons: [],
  phaseKind: 'work',
  phaseState: 'running',
  phaseRemainingMs: 18 * 60_000 + 42_000,
  phaseRemainingSampledAtMs: now,
  phaseDurationMs: 30 * 60_000,
  phaseGoal: 'Write thesis outline',
  workBlockNumber: 2,
  workBlockCount: 4,
  lastWorkGoal: 'Write thesis outline'
}
const actions = (status: FloatingStatusUpdate) =>
  trayMenu(status, now).flatMap((entry) => (entry.type === 'item' ? [entry.command.action] : []))
const labels = (status: FloatingStatusUpdate) =>
  trayMenu(status, now).flatMap((entry) => (entry.type === 'separator' ? [] : [entry.label]))

describe('menu bar timer', () => {
  test('is hidden without a session and for open-ended focus', () => {
    expect(trayPresentation(null, now).visible).toBe(false)
    expect(trayPresentation({ ...work, runtimeMode: 'normal' }, now).visible).toBe(false)
    expect(
      trayPresentation({ ...work, runtimeMode: 'custom', phaseRemainingMs: null }, now).visible
    ).toBe(false)
  })

  test('a session the renderer reports as over stops the stale countdown', () => {
    const view = trayPresentation(work, now, { pomodoroTimer: true, runActive: false })
    expect(view).toMatchObject({ visible: true, title: '', style: 'idle', ticking: false })
    expect(view.tooltip).toBe('No Pomodoro running')
    const countUp = { pomodoroTimer: false, runActive: false }
    expect(trayPresentation(work, now, countUp).visible).toBe(false)
  })

  test('stays as an empty ring between sessions only with the Pomodoro timer', () => {
    const pomodoro = { pomodoroTimer: true, runActive: false }
    const countUp = { pomodoroTimer: false, runActive: false }
    expect(trayPresentation(null, now, pomodoro).style).toBe('idle')
    expect(trayPresentation({ ...work, runtimeMode: 'normal' }, now, countUp).visible).toBe(false)
    const menu = trayMenu(null, now, pomodoro)
    expect(menu[0]).toEqual({ type: 'header', label: 'No Pomodoro running' })
    const items = menu.flatMap((entry) => (entry.type === 'item' ? [entry.command.action] : []))
    expect(items).toEqual(['openPlan', 'openMain'])
  })

  test('a running session still counts down with the Pomodoro timer set', () => {
    const running = { pomodoroTimer: true, runActive: true }
    expect(trayPresentation(work, now, running).title).toBe('18:42')
  })

  test('counts down while a block runs', () => {
    const view = trayPresentation(work, now + 2_000)
    expect(view).toMatchObject({ visible: true, title: '18:40', style: 'work', ticking: true })
    expect(view.progress).toBeCloseTo(1 - (18 * 60 + 40) / (30 * 60), 5)
    expect(formatCountdown(65 * 60_000)).toBe('1:05:00')
  })

  test('stands still while paused or asleep', () => {
    const paused = { ...work, trackingState: 'paused' as const, suspensionReasons: ['manual_pause'] }
    expect(trayPresentation(paused, now + 60_000)).toMatchObject({ title: '18:42', style: 'paused', ticking: false })
    expect(actions(paused)).toContain('resume')
    const asleep = { ...work, trackingState: 'paused' as const, suspensionReasons: ['system_sleep'] }
    expect(trayPresentation(asleep, now + 60_000).title).toBe('18:42')
  })

  test('a running break is amber and offers skip and more time', () => {
    const onBreak = {
      ...work,
      trackingState: 'break' as const,
      phaseKind: 'short_break' as const,
      phaseRemainingMs: 4 * 60_000,
      phaseDurationMs: 5 * 60_000,
      phaseGoal: null
    }
    expect(trayPresentation(onBreak, now + 1_000)).toMatchObject({ title: '3:59', style: 'break' })
    expect(actions(onBreak)).toEqual(['skipBreak', 'addTime', 'restartPomodoro', 'endRun', 'openMain'])
  })

  test('a finished block waits for Start break', () => {
    const ready = {
      ...work,
      trackingState: 'paused' as const,
      suspensionReasons: ['awaiting_start'],
      phaseKind: 'short_break' as const,
      phaseState: 'awaiting_start' as const,
      phaseRemainingMs: 5 * 60_000,
      phaseDurationMs: 5 * 60_000,
      phaseGoal: null
    }
    expect(trayPresentation(ready, now)).toMatchObject({ title: 'Start break', style: 'waiting' })
    expect(labels(ready)).toContain('Start 5-Minute Break')
    expect(labels(ready)).toContain('Work 5 More Minutes First')
    expect(actions(ready)[0]).toBe('startNext')
  })

  test('after a break, the next block starts from the menu with the same goal', () => {
    const next = {
      ...work,
      trackingState: 'paused' as const,
      suspensionReasons: ['awaiting_goal'],
      phaseState: 'awaiting_goal' as const,
      phaseGoal: null,
      workBlockNumber: 3
    }
    expect(trayPresentation(next, now).title).toBe('Start 3 of 4')
    expect(labels(next)).toContain('Next: Write thesis outline')
    expect(labels(next)).toContain('Start Pomodoro 3 of 4')
    expect(actions(next)).toEqual(['startNext', 'chooseGoal', 'restartPomodoro', 'endRun', 'openMain'])
    expect(actions({ ...next, lastWorkGoal: null })[0]).toBe('chooseGoal')
  })

  test('a running block offers pause, five more minutes and restart', () => {
    expect(labels(work).slice(0, 3)).toEqual(['Pomodoro 2 of 4', 'Write thesis outline', expect.stringMatching(/^18:42 left · break at /)])
    expect(actions(work)).toEqual(['pause', 'addTime', 'restartPomodoro', 'endRun', 'openMain'])
    expect(actions({ ...work, runtimeMode: 'custom' })).toEqual(['pause', 'addTime', 'endRun', 'openMain'])
  })

  test('draws the ring as a 2x bitmap', () => {
    const empty = drawTrayRing(0, 'work', 32)
    const half = drawTrayRing(0.5, 'work', 32)
    expect(empty.length).toBe(32 * 32 * 4)
    const alpha = (pixels: Buffer) => pixels.reduce((sum, value, index) => (index % 4 === 3 ? sum + value : sum), 0)
    expect(alpha(half)).toBeGreaterThan(alpha(empty))
    // Top centre of the ring: solid once passed, faint before.
    const top = (3 * 32 + 16) * 4 + 3
    expect(half[top]).toBeGreaterThan(200)
    expect(empty[top]).toBeLessThan(120)
  })
})
