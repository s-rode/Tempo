/**
 * The desktop side of the bridge: what Electron's main process and the native
 * notch helper do for the real app. Activity captures come from the
 * simulated apps, the notch reads the renderer's status payload, and the
 * renderer's server requests are answered by the in-page server.
 */
import type { CalendarStatus } from 'shared/calendar'
import type { DemoCapture, DemoHost, DesktopCommand, FocusCommand } from '../bridge'
import { handleServerRequest } from '../backend/server'
import { appIconDataUrl } from './icons'

type Listener<T> = (value: T) => void
const channel = <T>() => {
  const listeners = new Set<Listener<T>>()
  return {
    on(listener: Listener<T>) { listeners.add(listener); return () => { listeners.delete(listener) } },
    emit(value: T) { for (const listener of listeners) listener(value) },
    get size() { return listeners.size }
  }
}

export interface ForegroundActivity {
  ownerName: string
  title: string
  type: 'window' | 'browser'
  url?: string
}

const calendarEventsFor = (range?: { startMs: number; endMs: number }) => {
  const events: CalendarStatus['events'] = []
  const start = new Date(range?.startMs ?? Date.now() - 86_400_000)
  start.setHours(0, 0, 0, 0)
  const end = range?.endMs ?? Date.now() + 86_400_000
  for (const day = new Date(start); day.getTime() < end; day.setDate(day.getDate() + 1)) {
    const weekday = day.getDay()
    if (weekday === 0 || weekday === 6) continue
    const at = (hours: number, minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes).getTime()
    const key = day.toISOString().slice(0, 10)
    events.push({ id: 'lunch-' + key, calendarId: 'personal', title: 'Lunch with Alex', startMs: at(12, 30), endMs: at(13, 15), allDay: false })
    if (weekday === 2 || weekday === 5)
      events.push({ id: 'meeting-' + key, calendarId: 'uni', title: 'Supervisor meeting', startMs: at(15, 0), endMs: at(15, 45), allDay: false })
    if (weekday === 1 || weekday === 3)
      events.push({ id: 'writing-' + key, calendarId: 'uni', title: 'Thesis writing block', startMs: at(10, 0), endMs: at(11, 30), allDay: false })
  }
  return events
}

export function createHost(ready: Promise<void>) {
  const captures = channel<DemoCapture>()
  const focusCommands = channel<FocusCommand>()
  const recategorizeRequests = channel<{ requestId: string; eventIds: string[]; newCategoryId: string; captureId?: string }>()
  const recategorizeResults = channel<{ requestId: string; ok: boolean; message?: string }>()
  const desktopCommands = channel<DesktopCommand>()
  const notch = channel<Record<string, any>>()
  const notifications = channel<Record<string, any>>()
  let sequence = 0
  let pipelineReady = false
  let current: ForegroundActivity | null = null
  let lastNotch: Record<string, any> | null = null
  const appearance = channel<boolean>()
  // Start with the visitor's own appearance, like a Mac set to Auto.
  let dark = window.matchMedia('(prefers-color-scheme: dark)').matches

  const sendCapture = (activity: ForegroundActivity | { ownerName: 'System Lock' | 'System Unlock'; title: string; type: 'system' }, reason: DemoCapture['details']['captureReason']) => {
    if (!pipelineReady) return
    sequence += 1
    const now = Date.now()
    captures.emit({
      captureId: crypto.randomUUID(),
      sequence,
      detectedAtMs: now,
      committedAtMs: now,
      details: {
        id: sequence,
        windowId: 1,
        ownerName: activity.ownerName,
        type: activity.type,
        browser: activity.type === 'browser' ? 'chrome' : undefined,
        title: activity.title,
        url: 'url' in activity ? activity.url : undefined,
        captureReason: reason,
        timestamp: now,
        contentSource: activity.type === 'system' ? undefined : 'title'
      }
    })
  }

  const host: DemoHost = {
    handleServerRequest,
    ready,
    onCapture: captures.on,
    markPipelineReady() {
      if (pipelineReady) return
      pipelineReady = true
      if (current) sendCapture(current, 'app_switch')
    },
    acknowledgeCapture: () => undefined,
    updateNotch(status) { lastNotch = status; notch.emit(status) },
    onFocusCommand: focusCommands.on,
    onRecategorize: recategorizeRequests.on,
    recategorizeResult: (result) => recategorizeResults.emit(result),
    onDesktopCommand: desktopCommands.on,
    appIcon: appIconDataUrl,
    calendarStatus: (range) => ({
      calendars: [
        { id: 'uni', title: 'University', accountName: 'Demo', color: '#5b8db8' },
        { id: 'personal', title: 'Personal', accountName: 'Demo', color: '#c98b4e' }
      ],
      events: calendarEventsFor(range),
      preferences: { enabled: true, selectedCalendarIds: null, askToPause: false, leadMinutes: 0 },
      permission: 'granted',
      error: null,
      updatedAtMs: Date.now(),
      pauseUntilMs: null,
      scheduledPauseIds: []
    }),
    showNotification: (options) => notifications.emit(options),
    refreshCurrentActivity() { if (current) sendCapture(current, 'app_switch') },
    isDark: () => dark,
    onAppearance: appearance.on
  }

  return {
    host,
    /** The simulated apps report the frontmost window here. */
    setForeground(activity: ForegroundActivity) {
      if (current && current.ownerName === activity.ownerName && current.title === activity.title) return
      current = activity
      sendCapture(activity, 'app_switch')
    },
    lock() { sendCapture({ ownerName: 'System Lock', title: 'System Lock', type: 'system' }, 'system_lock') },
    unlock() {
      sendCapture({ ownerName: 'System Unlock', title: 'System Unlock', type: 'system' }, 'system_unlock')
      if (current) sendCapture(current, 'app_switch')
    },
    onNotch: notch.on,
    get notchStatus() { return lastNotch },
    onNotification: notifications.on,
    focusCommand: (command: FocusCommand) => focusCommands.emit(command),
    recategorize: (request: { requestId: string; eventIds: string[]; newCategoryId: string; captureId?: string }) => recategorizeRequests.emit(request),
    onRecategorizeResult: recategorizeResults.on,
    desktopCommand: (command: DesktopCommand) => desktopCommands.emit(command),
    get dark() { return dark },
    setDark(next: boolean) {
      if (next === dark) return
      dark = next
      appearance.emit(dark)
    }
  }
}

export type DesktopHost = ReturnType<typeof createHost>
