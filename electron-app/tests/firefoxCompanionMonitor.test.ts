import { describe, expect, test } from 'bun:test'
import {
  FIREFOX_COMPANION_GRACE_MS,
  FIREFOX_COMPANION_NOTIFY_COOLDOWN_MS,
  FirefoxCompanionMonitor,
  type FirefoxCompanionStatusSnapshot
} from '../src/main/firefoxCompanionMonitor'

function harness() {
  let now = 1_000_000
  const pending: Array<{ callback: () => void; ms: number }> = []
  const statuses: FirefoxCompanionStatusSnapshot[] = []
  let notifications = 0
  const monitor = new FirefoxCompanionMonitor(
    (status) => statuses.push(status),
    () => notifications++,
    () => now,
    (callback, ms) => {
      const entry = { callback, ms }
      pending.push(entry)
      return entry as unknown as ReturnType<typeof setTimeout>
    },
    (timer) => {
      const index = pending.indexOf(timer as unknown as (typeof pending)[number])
      if (index >= 0) pending.splice(index, 1)
    }
  )
  const flush = () => {
    now += FIREFOX_COMPANION_GRACE_MS
    for (const entry of pending.splice(0)) entry.callback()
  }
  return {
    monitor,
    statuses,
    flush,
    pendingCount: () => pending.length,
    notifications: () => notifications,
    advance: (ms: number) => (now += ms)
  }
}

describe('Firefox companion monitor', () => {
  test('notifies once when Firefox is used without the companion', () => {
    const h = harness()
    h.monitor.noteActivity(true)
    h.monitor.noteActivity(true)
    expect(h.pendingCount()).toBe(1)
    h.flush()
    expect(h.notifications()).toBe(1)
    expect(h.monitor.snapshot().usingScreenCapture).toBe(true)
    h.monitor.noteActivity(true)
    h.flush()
    expect(h.notifications()).toBe(1)
  })

  test('stays quiet for other apps and when the companion reconnects within the grace period', () => {
    const h = harness()
    h.monitor.noteActivity(false)
    expect(h.pendingCount()).toBe(0)
    h.monitor.noteActivity(true)
    h.monitor.setConnected(true)
    expect(h.pendingCount()).toBe(0)
    h.flush()
    expect(h.notifications()).toBe(0)
    expect(h.monitor.snapshot().connection).toBe('connected')
  })

  test('a new disconnection reminds again only after the cooldown', () => {
    const h = harness()
    h.monitor.noteActivity(true)
    h.flush()
    h.monitor.setConnected(true)
    h.monitor.setConnected(false)
    expect(h.monitor.snapshot().connection).toBe('disconnected')
    h.monitor.noteActivity(true)
    h.flush()
    expect(h.notifications()).toBe(1)
    h.monitor.setConnected(true)
    h.monitor.setConnected(false)
    h.advance(FIREFOX_COMPANION_NOTIFY_COOLDOWN_MS)
    h.monitor.noteActivity(true)
    h.flush()
    expect(h.notifications()).toBe(2)
  })

  test('a delivered page marks the companion connected and records when', () => {
    const h = harness()
    h.monitor.notePage()
    const status = h.monitor.snapshot()
    expect(status.connection).toBe('connected')
    expect(status.lastPageAtMs).not.toBeNull()
    expect(h.statuses.at(-1)?.connection).toBe('connected')
  })
})
