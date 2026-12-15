import { app, BrowserWindow, powerMonitor } from 'electron'
import { readFileSync, writeFileSync, renameSync, unlinkSync } from 'fs'
import { join } from 'path'
import { SystemBoundaryJournal, type SystemBoundary } from './systemBoundaryJournal'
import {
  LIVENESS_INTERVAL_MS,
  boundaryForUncleanExit,
  parseLivenessMarker,
  stopBoundary
} from './appLiveness'
import { tempoInternalRequest } from './localServer'
import { SUSPENSION_CHECK_INTERVAL_MS, missedResumeBoundaries } from './staleSystemSuspension'
import { randomUUID } from 'crypto'
import { ActiveWindowDetails } from 'shared/dist/types.js'
import { nativeWindows } from '../native-modules/native-windows'

export interface ActivityCaptureEnvelope {
  captureId: string
  sequence: number
  detectedAtMs: number
  committedAtMs: number
  details: ActiveWindowDetails
}

export interface MonitoringHealth {
  state: 'starting' | 'active' | 'paused' | 'degraded'
  lastNativeDetectionAtMs?: number
  lastDeliveredAtMs?: number
  pendingCaptureId?: string
  lastErrorCode?: string
  systemSuspension?: SystemSuspensionState
}

export interface SystemSuspensionState {
  locked: boolean
  sleeping: boolean
  suspendedAtMs: number | null
}

export interface ManualSystemResumeResult {
  /** The stale system-owned state was cleared in the native observer. */
  cleared: boolean
  /** A normal 750 ms stable capture can now run. False means another pause remains. */
  captureScheduled: boolean
}

/**
 * Keeps native monitoring alive independently of the dashboard's visible
 * state. The renderer receives only the newest committed capture after it has
 * authenticated, so an old hidden/destroyed dashboard cannot freeze Tempo.
 */
export class ActivityMonitoringCoordinator {
  /** Observes every frontmost-window capture, including ones that are not delivered. */
  onActivity: ((details: ActiveWindowDetails) => void) | null = null
  private journal: SystemBoundaryJournal | null = null
  private journalRetry: ReturnType<typeof setInterval> | null = null
  private livenessTimer: ReturnType<typeof setInterval> | null = null
  private suspensionCheckTimer: ReturnType<typeof setInterval> | null = null
  private readonly powerHandlers = {
    suspend: () => this.onPowerBoundary('sleep'),
    resume: () => this.onPowerBoundary('wake'),
    'lock-screen': () => this.onPowerBoundary('lock'),
    'unlock-screen': () => this.onPowerBoundary('unlock')
  }
  private onPowerBoundary(kind: SystemBoundary['kind']): void {
    const names = { sleep: 'Sleep', wake: 'Wake', lock: 'Lock', unlock: 'Unlock' }
    this.onNativeActivity({
      ownerName: `System ${names[kind]}`,
      title: `System ${names[kind]}`,
      type: 'system',
      timestamp: Date.now(),
      captureReason: `system_${kind}`
    } as ActiveWindowDetails)
    // Resume through the normal native stability path, even if its workspace
    // observer missed a wake notification. Never clear an actual screen lock.
    if (kind === 'wake' || kind === 'unlock') {
      if (powerMonitor.getSystemIdleState(1) !== 'locked' && !this.systemSuspension.locked) {
        nativeWindows.resumeAfterSystemSuspension()
      }
    }
  }
  private sequence = 0
  private latestCapture: ActivityCaptureEnvelope | null = null
  private deliveryRetryTimer: ReturnType<typeof setTimeout> | null = null
  private deliveryAttempts = 0
  private rendererReady = false
  private calendarPaused = false
  private paused = false
  private started = false
  private health: MonitoringHealth = { state: 'starting' }
  private systemSuspension: SystemSuspensionState = {
    locked: false,
    sleeping: false,
    suspendedAtMs: null
  }

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly onSystemSuspensionChange?: (state: SystemSuspensionState) => void
  ) {}

  start(): void {
    if (this.started) return
    this.started = true
    if (true && !this.journal) {
      const path = join(app.getPath('userData'), 'system-boundaries.json')
      let pending: SystemBoundary[] = []
      try {
        pending = JSON.parse(readFileSync(path, 'utf8'))
      } catch {}
      this.journal = new SystemBoundaryJournal(
        pending,
        (rows) => {
          writeFileSync(`${path}.tmp`, JSON.stringify(rows), { mode: 0o600 })
          renameSync(`${path}.tmp`, path)
        },
        (boundary) => tempoInternalRequest('/internal/system-boundary', boundary)
      )
    }
    this.startLiveness()
    for (const [event, listener] of Object.entries(this.powerHandlers))
      powerMonitor.on(event as any, listener)
    this.journalRetry = setInterval(() => void this.journal?.flush(), 30_000)
    this.journalRetry.unref()
    void this.journal?.flush()
    nativeWindows.startActiveWindowObserver((details) => this.onNativeActivity(details))
    this.health = { state: this.paused || this.calendarPaused ? 'paused' : 'active' }
  }

  private livenessPath(): string {
    return join(app.getPath('userData'), 'monitoring-alive.json')
  }

  /** See appLiveness.ts: closes the last session if the previous launch never stopped cleanly. */
  private startLiveness(): void {
    // A restart of the observer keeps the same launch, so it keeps its marker.
    if (this.livenessTimer) return
    const path = this.livenessPath()
    let raw: string | null = null
    try {
      raw = readFileSync(path, 'utf8')
    } catch {}
    const unclean = boundaryForUncleanExit(parseLivenessMarker(raw), Date.now())
    if (unclean) this.journal?.enqueue(unclean)
    const beat = () => {
      try {
        writeFileSync(`${path}.tmp`, JSON.stringify({ aliveAtMs: Date.now() }), { mode: 0o600 })
        renameSync(`${path}.tmp`, path)
      } catch {}
    }
    beat()
    this.livenessTimer = setInterval(beat, LIVENESS_INTERVAL_MS)
    this.livenessTimer.unref()
  }

  private stopLiveness(): void {
    if (this.livenessTimer) clearInterval(this.livenessTimer)
    this.livenessTimer = null
    // The journal commits to disk before delivery, so a quit that stops the
    // local server first still replays this boundary on the next launch.
    this.journal?.enqueue(stopBoundary(Date.now()))
    try {
      unlinkSync(this.livenessPath())
    } catch {}
  }

  /** Quitting Tempo: ends the open session now, then stops monitoring. */
  shutdown(): void {
    if (this.started) this.stopLiveness()
    this.stop()
  }

  stop(): void {
    if (!this.started) return
    for (const [event, listener] of Object.entries(this.powerHandlers))
      powerMonitor.removeListener(event as any, listener)
    if (this.journalRetry) clearInterval(this.journalRetry)
    this.journalRetry = null
    this.stopSuspensionCheck()
    nativeWindows.stopActiveWindowObserver()
    this.started = false
    this.rendererReady = false
    this.clearDeliveryRetry()
    this.health = { state: 'starting' }
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    if (paused) this.clearDeliveryRetry()
    nativeWindows.setActivityCapturePaused(paused || this.calendarPaused)
    this.health = { ...this.health, state: paused || this.calendarPaused ? 'paused' : 'active' }
  }

  setCalendarPaused(paused: boolean): void {
    const changed = this.calendarPaused !== paused
    this.calendarPaused = paused
    if (paused) { this.clearDeliveryRetry(); this.latestCapture = null }
    nativeWindows.setActivityCapturePaused(this.paused || paused)
    this.health = { ...this.health, state: this.paused || paused ? 'paused' : 'active' }
    if (changed && !paused && !this.paused) nativeWindows.refreshActiveWindow()
  }

  markRendererReady(): void {
    this.rendererReady = true
    this.deliverLatest()
  }

  acknowledge(captureId: string): void {
    if (this.latestCapture?.captureId === captureId) {
      this.clearDeliveryRetry()
      this.deliveryAttempts = 0
      this.health = { ...this.health, pendingCaptureId: undefined }
    }
  }

  getHealth(): MonitoringHealth {
    return { ...this.health, systemSuspension: { ...this.systemSuspension } }
  }

  restart(): boolean {
    if (this.paused) return false
    try {
      const rendererWasReady = this.rendererReady
      this.stop()
      this.start()
      this.rendererReady = rendererWasReady
      // Native refresh uses the normal stability path, avoiding an immediate
      // expensive capture while the frontmost application is still changing.
      nativeWindows.refreshActiveWindow()
      return true
    } catch {
      this.health = { ...this.health, state: 'degraded', lastErrorCode: 'observer_restart_failed' }
      return false
    }
  }

  /**
   * User-triggered recovery for a missed macOS wake/unlock notification.
   * It intentionally clears only native system gates; manual pauses and focus
   * break gates remain in force.
   */
  resumeAfterSystemSuspension(): ManualSystemResumeResult {
    try {
      const captureScheduled = nativeWindows.resumeAfterSystemSuspension()
      this.systemSuspension = { locked: false, sleeping: false, suspendedAtMs: null }
      this.onSystemSuspensionChange?.(this.systemSuspension)
      this.health = {
        ...this.health,
        state: this.paused || this.calendarPaused || !captureScheduled ? 'paused' : 'active',
        lastErrorCode: undefined
      }
      return { cleared: true, captureScheduled }
    } catch {
      this.health = {
        ...this.health,
        state: 'degraded',
        lastErrorCode: 'manual_system_resume_failed'
      }
      return { cleared: false, captureScheduled: false }
    }
  }

  /**
   * Resumes an explicit monitoring pause after the server has cleared its
   * matching persisted pause. Keeping this as one main-process operation
   * prevents a renderer state update from briefly leaving the native observer
   * paused, which would otherwise make the first post-wake activity look
   * stuck until the user changes apps again.
   */
  resumeManualTracking(): ManualSystemResumeResult {
    this.setPaused(false)
    return this.resumeAfterSystemSuspension()
  }

  private onNativeActivity(details: ActiveWindowDetails | null): void {
    if (!details) return
    if (details.type !== 'system') this.onActivity?.(details)
    if (this.calendarPaused && details.type !== 'system') return
    if (
      details.type !== 'system' &&
      (this.systemSuspension.locked || this.systemSuspension.sleeping)
    )
      return
    const now = Date.now()
    this.updateSystemSuspension(details, now)
    const envelope: ActivityCaptureEnvelope = {
      captureId: randomUUID(),
      sequence: ++this.sequence,
      detectedAtMs: details.timestamp || now,
      committedAtMs: now,
      details
    }
    if (details.type === 'system') {
      const kind =
        details.ownerName === 'System Sleep'
          ? 'sleep'
          : details.ownerName === 'System Wake'
            ? 'wake'
            : details.ownerName === 'System Lock'
              ? 'lock'
              : details.ownerName === 'System Unlock'
                ? 'unlock'
                : null
      if (kind)
        this.journal?.enqueue({
          captureId: envelope.captureId,
          kind,
          timestamp: envelope.detectedAtMs
        })
    }
    this.latestCapture = envelope
    this.clearDeliveryRetry()
    this.deliveryAttempts = 0
    this.health = {
      state:
        this.paused || this.systemSuspension.locked || this.systemSuspension.sleeping
          ? 'paused'
          : 'active',
      lastNativeDetectionAtMs: now,
      pendingCaptureId: envelope.captureId
    }
    this.deliverLatest()
  }

  private updateSystemSuspension(details: ActiveWindowDetails, now: number): void {
    if (details.type !== 'system') return
    const text = `${details.ownerName || ''} ${details.title || ''}`.toLowerCase()
    const next = { ...this.systemSuspension }
    if (text.includes('unlock')) next.locked = false
    else if (text.includes('wake')) next.sleeping = false
    else if (text.includes('sleep')) next.sleeping = true
    else if (text.includes('lock')) next.locked = true
    else return
    next.suspendedAtMs =
      next.locked || next.sleeping ? (this.systemSuspension.suspendedAtMs ?? now) : null
    this.systemSuspension = next
    this.onSystemSuspensionChange?.(next)
    if (next.locked || next.sleeping) this.startSuspensionCheck()
    else this.stopSuspensionCheck()
  }

  /** See staleSystemSuspension.ts: ends a sleep/lock whose wake/unlock macOS held back. */
  private startSuspensionCheck(): void {
    if (this.suspensionCheckTimer) return
    this.suspensionCheckTimer = setInterval(() => this.checkForMissedResume(), SUSPENSION_CHECK_INTERVAL_MS)
  }

  private stopSuspensionCheck(): void {
    if (this.suspensionCheckTimer) clearInterval(this.suspensionCheckTimer)
    this.suspensionCheckTimer = null
  }

  private checkForMissedResume(): void {
    if (!this.started) return this.stopSuspensionCheck()
    let missed: Array<'wake' | 'unlock'>
    try {
      missed = missedResumeBoundaries(this.systemSuspension, {
        now: Date.now(),
        screenLocked: powerMonitor.getSystemIdleState(1) === 'locked',
        idleMs: powerMonitor.getSystemIdleTime() * 1_000
      })
    } catch {
      return
    }
    // Same path as a real notification: records the boundary, releases the
    // native gate and lets the next stable capture resume the session.
    for (const kind of missed) this.onPowerBoundary(kind)
  }

  private deliverLatest(): void {
    const window = this.getMainWindow()
    if (!this.rendererReady || !this.latestCapture || !window || window.isDestroyed()) return
    window.webContents.send('activity-capture', this.latestCapture)
    this.health = { ...this.health, lastDeliveredAtMs: Date.now() }
    this.scheduleDeliveryRetry(this.latestCapture.captureId)
  }

  private scheduleDeliveryRetry(captureId: string): void {
    this.clearDeliveryRetry()
    // Rendering/server work can take several seconds. If it never commits,
    // resend the same opaque capture ID; the server deduplicates it.
    const delayMs = this.deliveryAttempts === 0 ? 12_000 : 5_000
    this.deliveryRetryTimer = setTimeout(() => {
      this.deliveryRetryTimer = null
      if (!this.latestCapture || this.latestCapture.captureId !== captureId) return
      if (this.paused || !this.rendererReady) return
      this.deliveryAttempts += 1
      this.deliverLatest()
    }, delayMs)
  }

  private clearDeliveryRetry(): void {
    if (this.deliveryRetryTimer !== null) clearTimeout(this.deliveryRetryTimer)
    this.deliveryRetryTimer = null
  }
}
