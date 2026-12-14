import type { CalendarPauseNotice } from '../../../shared/calendar'
import { app, BrowserWindow } from 'electron'
import { ChildProcessWithoutNullStreams, spawn } from 'child_process'
import { join } from 'path'
import { freezeNotchClocks } from './freezeNotchClocks'
import { Category } from 'shared/dist/types'

export interface FloatingStatusUpdate {
  latestStatus: 'productive' | 'unproductive' | 'maybe' | null
  dailyProductiveMs: number
  dailyUnproductiveMs: number
  /** Live workday totals used by the expanded notch without renderer polling. */
  dailyProductiveClock?: { accumulatedMs: number; runningSinceMs: number | null }
  dailyUnproductiveClock?: { accumulatedMs: number; runningSinceMs: number | null }
  productiveClock?: { accumulatedMs: number; runningSinceMs: number | null }
  distractedClock?: { accumulatedMs: number; runningSinceMs: number | null }
  provisionalDistractionStartedAtMs?: number | null
  productiveStreakMs?: number
  distractedStreakMs?: number
  statusStartedAtMs?: number | null
  animateTimerDigits?: boolean
  /** When false the compact timers and daily totals show whole minutes only. */
  showTimerSeconds?: boolean
  /** Classic black pills, or ring and time drawn light (on the menu bar) or dark (in a capsule). */
  notchStyle?: 'classic' | 'light' | 'dark'
  /** Set when the focus ring fills toward a daily goal instead of showing the share. */
  dailyFocusGoalMs?: number | null
  categoryDetails?: Category
  availableCategories?: Category[]
  /** Foreground app/site identity. Kept separate from the AI-derived label. */
  activitySource?: string
  activityName?: string
  activitySummary?: string | null
  activityUrl?: string
  categoryReasoning?: string | null
  classificationStatus?: string
  nudgeTitle?: string | null
  nudgeBody?: string | null
  eventIds?: string[]
  /**
   * Opaque id of the foreground capture when it has no stored event yet, so
   * the notch can still classify an uncertain activity. Never activity content.
   */
  correctionCaptureId?: string | null
  runtimeMode?: 'normal' | 'custom' | 'pomodoro'
  trackingState?: 'normal' | 'active' | 'paused' | 'break'
  suspensionReasons?: string[]
  suspendedAtMs?: number | null
  pausedUntilMs?: number | null
  phaseRemainingMs?: number | null
  /** Timestamp at which the phase remainder was sampled by the renderer. */
  phaseRemainingSampledAtMs?: number | null
  phaseDurationMs?: number | null
  phaseGoal?: string | null
  phaseKind?: 'work' | 'short_break' | 'long_break' | null
  phaseIndex?: number | null
  /** awaiting_goal and awaiting_start wait for the person to start them. */
  phaseState?: 'awaiting_goal' | 'awaiting_start' | 'running' | 'suspended' | 'completed' | null
  /** The current (or, on a break, the finished) work block, counted from 1. */
  workBlockNumber?: number | null
  workBlockCount?: number | null
  /** Goal of the latest work block, which the next block continues. */
  lastWorkGoal?: string | null
  taskCheckpointReached?: boolean
  sessionTransitionAlertsEnabled?: boolean
  playSessionTransitionChime?: boolean
  showDistractionNotchAlerts?: boolean
  /** Start of the current continuous distraction; null while not distracted. */
  distractionStreakStartedAtMs?: number | null
  /** After this long the notch opens with the current task; null is off. */
  pullBackAfterMs?: number | null
  transitionNotice?: {
    id: string
    kind: 'focus_complete' | 'break_started' | 'break_complete' | 'pomodoro_complete' | 'task_target_reached'
    runId: string
    phaseId: string
    phaseIndex: number
    occurredAtMs: number
    goal: string | null
    breakDurationMs: number | null
  } | null
}

export interface DistractionAttentionNotice {
  id: string
  eventId: string
  title: string
  body: string
  occurredAtMs: number
}

type NotchEvent =
  | { version: 5; type: 'calendarResponse'; id: string; action: 'pause' | 'keep' }
  | { version: 5; type: 'ready' }
  | { version: 5; type: 'visibilityChanged'; visible: boolean }
  | { version: 5; type: 'openMain' }
  | { version: 5; type: 'openFocusGoal' }
  | {
      version: 5
      type: 'recategorize'
      requestId: string
      categoryId: string
      eventIds: string[]
      /** Foreground capture to classify when it has no stored event yet. */
      captureId?: string
    }
  | {
      version: 5
      type: 'focusCommand'
      action: FocusCommandAction
      durationMinutes?: number
      noticeId?: string
    }
  | { version: 5; type: 'error'; code: string }

export type FocusCommandAction =
  | 'pause'
  | 'resume'
  | 'skipBreak'
  | 'endRun'
  | 'finishTask'
  | 'extendSession'
  | 'startNext'
  | 'addTime'
  | 'restartPomodoro'

type HelperAvailability = 'starting' | 'ready' | 'unavailable'

const protocolVersion = 5

export class NotchHelper {
  public onCalendarResume?: () => void
  /** Every status the notch receives, after its pause and sleep freezes. */
  public onStatus?: (status: FloatingStatusUpdate) => void
  public onCalendarResponse?: (id: string, action: 'pause' | 'keep') => void
  private calendarNotice: CalendarPauseNotice | null = null
  private calendarPauseUntilMs: number | null = null
  private calendarFreezeAtMs: number | null = null
  private child: ChildProcessWithoutNullStreams | null = null
  private lineBuffer = ''
  private lastStatus: FloatingStatusUpdate | null = null
  private availability: HelperAvailability = 'starting'
  private restartCount = 0
  private stopped = false
  /** Main-process lifetime dedupe survives a helper-only restart. */
  private deliveredTransitionNoticeIds = new Set<string>()
  /** A fallback beep was already played while the helper was unavailable. */
  private externallyChimedTransitionNoticeIds = new Set<string>()
  /** The state to restore after only the system-owned freeze reasons clear. */
  private trackingStateBeforeSystemSuspension: FloatingStatusUpdate['trackingState'] | null = null
  private systemFreezeAtMs: number | null = null
  private awaitingSystemActivityIds: string[] | null = null
  private mainWindow: () => BrowserWindow | null

  constructor(mainWindow: () => BrowserWindow | null) {
    this.mainWindow = mainWindow
  }

  get state(): HelperAvailability {
    return this.availability
  }

  get visible(): boolean {
    return this.availability === 'ready' && this.child !== null
  }

  async start(): Promise<void> {
    if (process.platform !== 'darwin') {
      this.setAvailability('unavailable')
      return
    }
    this.stopped = false
    if (this.child) return
    const executable = this.helperExecutablePath()
    try {
      this.child = spawn(executable, [], { stdio: 'pipe', windowsHide: true })
    } catch (error) {
      console.error('Could not start Tempo Notch Helper:', error)
      this.handleExit()
      return
    }
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (chunk: string) => this.handleStdout(chunk))
    this.child.stderr.on('data', () => {
      // The helper must never write activity context to its stderr stream.
    })
    this.child.on('error', () => this.handleExit())
    this.child.on('exit', () => this.handleExit())
    this.setAvailability('starting')
  }

  stop(): void {
    this.stopped = true
    this.restartCount = 0
    if (!this.child) return
    this.send({ version: protocolVersion, type: 'shutdown' })
    this.child.kill()
    this.child = null
  }

  retry(): void {
    this.stop()
    this.stopped = false
    void this.start()
  }

  show(): void {
    this.send({ version: protocolVersion, type: 'show' })
  }
  hide(): void {
    this.send({ version: protocolVersion, type: 'hide' })
  }
  refreshGeometry(): void {
    this.send({ version: protocolVersion, type: 'refreshGeometry' })
  }

  /**
   * A distraction card is transient by design. The main process calls this
   * only when it has accepted the same scheduled reminder for Notification
   * Center, and the helper independently verifies the current activity.
   */
  presentDistractionNotice(notice: DistractionAttentionNotice): void {
    if (!this.canPresentDistractionNotice(notice)) return
    this.send({ version: protocolVersion, type: 'distractionNotice', distractionNotice: notice })
  }

  presentCalendarNotice(notice: CalendarPauseNotice | null): void {
    this.calendarNotice = notice
    this.send({ version: protocolVersion, type: 'calendarNotice', calendarNotice: notice })
  }

  setCalendarPause(untilMs: number | null): void {
    if (untilMs && !this.calendarPauseUntilMs) this.calendarFreezeAtMs = Date.now()
    this.calendarPauseUntilMs = untilMs
    if (!untilMs) this.calendarFreezeAtMs = null
    if (this.lastStatus) this.updateStatus(this.lastStatus)
  }

  updateStatus(status: FloatingStatusUpdate): void {
    const otherReasons = (status.suspensionReasons || []).filter(reason => reason !== 'calendar_event')
    if (this.calendarPauseUntilMs) {
      const frozen = freezeNotchClocks(this.lastStatus || status, this.calendarFreezeAtMs || Date.now())
      status = { ...status, productiveClock: frozen.productiveClock, distractedClock: frozen.distractedClock,
        dailyProductiveClock: frozen.dailyProductiveClock, dailyUnproductiveClock: frozen.dailyUnproductiveClock,
        phaseRemainingMs: frozen.phaseRemainingMs, phaseRemainingSampledAtMs: frozen.phaseRemainingSampledAtMs,
        trackingState: 'paused', suspensionReasons: [...otherReasons, 'calendar_event'], suspendedAtMs: this.calendarFreezeAtMs,
        pausedUntilMs: Math.max(this.calendarPauseUntilMs, status.pausedUntilMs || 0) }
    } else if (status.suspensionReasons?.includes('calendar_event')) {
      status = { ...status, suspensionReasons: otherReasons, pausedUntilMs: null,
        trackingState: otherReasons.length ? 'paused' : status.runtimeMode === 'normal' ? 'normal' : 'active' }
    }
    const newActivity = status.eventIds?.length && status.eventIds.some(id => !this.awaitingSystemActivityIds?.includes(id))
    if (this.systemFreezeAtMs === null && newActivity) this.awaitingSystemActivityIds = null
    if ((this.systemFreezeAtMs !== null || this.awaitingSystemActivityIds !== null) && this.lastStatus) {
      // In-flight renderer updates cannot reopen pre-sleep clocks.
      const previous = freezeNotchClocks(this.lastStatus, this.systemFreezeAtMs ?? Date.now())
      status = { ...status, productiveClock: previous.productiveClock,
        distractedClock: previous.distractedClock, dailyProductiveClock: previous.dailyProductiveClock,
        dailyUnproductiveClock: previous.dailyUnproductiveClock,
        ...(this.systemFreezeAtMs !== null ? { trackingState: 'paused', suspendedAtMs: this.systemFreezeAtMs,
          suspensionReasons: this.lastStatus.suspensionReasons } : {}) }
    }
    this.lastStatus = status
    this.onStatus?.(status)
    const noticeId = status.transitionNotice?.id
    const shouldSuppressNotice = Boolean(
      noticeId && this.deliveredTransitionNoticeIds.has(noticeId)
    )
    const shouldSuppressChime = Boolean(
      noticeId && this.externallyChimedTransitionNoticeIds.has(noticeId)
    )
    if (noticeId && this.availability === 'ready' && !shouldSuppressNotice) {
      this.deliveredTransitionNoticeIds.add(noticeId)
      if (this.deliveredTransitionNoticeIds.size > 64) {
        const oldest = this.deliveredTransitionNoticeIds.values().next().value
        if (oldest) this.deliveredTransitionNoticeIds.delete(oldest)
      }
    }
    this.send({
      version: protocolVersion,
      type: 'status',
      payload: {
        ...status,
        ...(shouldSuppressNotice ? { transitionNotice: null } : {}),
        ...(shouldSuppressChime ? { playSessionTransitionChime: false } : {})
      }
    })
  }

  /** Ensures an Electron fallback beep cannot be followed by a helper chime. */
  markTransitionChimeDeliveredElsewhere(noticeId: string): void {
    if (!noticeId) return
    this.externallyChimedTransitionNoticeIds.add(noticeId)
    if (this.externallyChimedTransitionNoticeIds.size > 64) {
      const oldest = this.externallyChimedTransitionNoticeIds.values().next().value
      if (oldest) this.externallyChimedTransitionNoticeIds.delete(oldest)
    }
  }

  /** Freeze immediately from main-process system events; renderer/server state can lag. */
  setSystemSuspension(state: {
    locked: boolean
    sleeping: boolean
    suspendedAtMs: number | null
  }): void {
    this.systemFreezeAtMs = state.locked || state.sleeping ? state.suspendedAtMs ?? Date.now() : null
    if (state.locked || state.sleeping) this.awaitingSystemActivityIds = this.lastStatus?.eventIds || []
    if (!this.lastStatus) return
    const systemReasons = [
      ...(state.locked ? ['screen_locked'] : []),
      ...(state.sleeping ? ['system_sleep'] : [])
    ]
    const previousReasons = this.lastStatus.suspensionReasons || []
    const hadSystemSuspension = previousReasons.some(
      (reason) => reason === 'screen_locked' || reason === 'system_sleep'
    )

    // Preserve manual pauses and Pomodoro breaks. A lock/sleep event must not
    // erase their reason, and clearing the system event must not leave Tempo
    // permanently "paused" just because that was the temporary frozen state.
    if (systemReasons.length && !hadSystemSuspension) {
      this.trackingStateBeforeSystemSuspension = this.lastStatus.trackingState || null
    }
    const retainedReasons = previousReasons.filter(
      (reason) => reason !== 'screen_locked' && reason !== 'system_sleep'
    )
    const suspensionReasons = [...retainedReasons, ...systemReasons]
    const restoredState = this.trackingStateBeforeSystemSuspension
    const trackingState = systemReasons.length
      ? 'paused'
      : retainedReasons.includes('manual_pause')
        ? 'paused'
        : retainedReasons.includes('pomodoro_break') || retainedReasons.includes('long_break')
          ? 'break'
          : restoredState || this.lastStatus.trackingState

    if (!systemReasons.length) this.trackingStateBeforeSystemSuspension = null
    const frozen = freezeNotchClocks(this.lastStatus, state.suspendedAtMs ?? Date.now())
    this.updateStatus({
      ...frozen,
      trackingState,
      suspensionReasons,
      suspendedAtMs: state.suspendedAtMs
    })
  }

  sendRecategorizeResult(result: { requestId: string; ok: boolean; message?: string }): void {
    this.send({ version: protocolVersion, type: 'recategorizeResult', ...result })
  }

  private canPresentDistractionNotice(notice: DistractionAttentionNotice): boolean {
    const status = this.lastStatus
    if (this.availability !== 'ready' || !status || status.showDistractionNotchAlerts === false) return false
    if (status.latestStatus !== 'unproductive') return false
    if (status.trackingState !== 'normal' && status.trackingState !== 'active') return false
    if ((status.suspensionReasons || []).length > 0) return false
    return Boolean(notice.eventId && status.eventIds?.includes(notice.eventId))
  }

  private helperExecutablePath(): string {
    if (app.isPackaged) {
      return join(
        process.resourcesPath,
        '..',
        'Helpers',
        'Tempo Notch Helper.app',
        'Contents',
        'MacOS',
        'Tempo Notch Helper'
      )
    }
    return join(
      app.getAppPath(),
      'build-resources',
      'Tempo Notch Helper.app',
      'Contents',
      'MacOS',
      'Tempo Notch Helper'
    )
  }

  private send(message: Record<string, unknown>): void {
    if (!this.child?.stdin.writable) return
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private handleStdout(chunk: string): void {
    this.lineBuffer += chunk
    const lines = this.lineBuffer.split('\n')
    this.lineBuffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const event = JSON.parse(line) as NotchEvent
        if (event.version !== protocolVersion) continue
        this.handleEvent(event)
      } catch {
        this.setAvailability('unavailable')
      }
    }
  }

  private handleEvent(event: NotchEvent): void {
    if (event.type === 'ready') {
      this.restartCount = 0
      this.setAvailability('ready')
      if (this.lastStatus) this.updateStatus(this.lastStatus)
      if (this.calendarNotice) this.presentCalendarNotice(this.calendarNotice)
      return
    }
    if (event.type === 'visibilityChanged') {
      this.mainWindow()?.webContents.send('floating-window-visibility-changed', event.visible)
      return
    }
    if (event.type === 'openMain') {
      const window = this.mainWindow()
      if (window?.isMinimized()) window.restore()
      window?.show()
      window?.focus()
      return
    }
    if (event.type === 'openFocusGoal') {
      const window = this.mainWindow()
      if (window?.isMinimized()) window.restore()
      window?.show()
      window?.focus()
      window?.webContents.send('tempo-desktop-command', 'start-focus')
      return
    }
    if (event.type === 'recategorize') {
      const eventIds = Array.isArray(event.eventIds) ? event.eventIds : []
      const captureId = typeof event.captureId === 'string' ? event.captureId : undefined
      if (!event.requestId || !event.categoryId || (!eventIds.length && !captureId)) return
      // The helper is deliberately token-free. Translate its protocol field
      // into the existing authenticated renderer mutation shape here.
      this.mainWindow()?.webContents.send('floating-recategorize-request', {
        requestId: event.requestId,
        eventIds,
        newCategoryId: event.categoryId,
        ...(eventIds.length ? {} : { captureId })
      })
      return
    }
    if (event.type === 'calendarResponse') {
      if (event.id && (event.action === 'pause' || event.action === 'keep')) this.onCalendarResponse?.(event.id, event.action)
      return
    }
    if (event.type === 'focusCommand') {
      if (event.action === 'resume' && this.calendarPauseUntilMs) { this.onCalendarResume?.(); return }
      this.mainWindow()?.webContents.send('floating-focus-command', event)
      return
    }
    if (event.type === 'error') this.setAvailability('unavailable')
  }

  private handleExit(): void {
    this.child = null
    if (this.stopped) return
    if (this.restartCount >= 3) {
      this.setAvailability('unavailable')
      return
    }
    this.restartCount += 1
    this.setAvailability('starting')
    const delay = 500 * this.restartCount
    setTimeout(() => void this.start(), delay)
  }

  private setAvailability(next: HelperAvailability): void {
    if (this.availability === next) return
    this.availability = next
    this.mainWindow()?.webContents.send('notch-helper-availability', next)
  }
}
