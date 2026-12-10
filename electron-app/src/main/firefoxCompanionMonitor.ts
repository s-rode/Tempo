/**
 * Tracks whether the Firefox companion is actually delivering pages and
 * decides when to tell the user it is missing.
 *
 * The companion is a temporary add-on, so Firefox drops it on every restart.
 * Tempo then silently falls back to screen-capture OCR, which works but shows
 * macOS's recording indicator and makes page identity weaker. The monitor
 * notices Firefox being used while nothing is connected and raises one
 * notification per disconnected stretch.
 */

export type FirefoxCompanionConnection = 'connected' | 'disconnected' | 'never_connected'

export interface FirefoxCompanionStatusSnapshot {
  connection: FirefoxCompanionConnection
  /** When the companion last delivered a page, if ever in this app session. */
  lastPageAtMs: number | null
  /** When the current connection state began. */
  sinceMs: number
  /** Firefox has been used without the companion, so Tempo is reading it with OCR. */
  usingScreenCapture: boolean
}

/**
 * After Tempo or Firefox starts, the extension only reconnects on its next tab
 * event. Give it this long after Firefox activity before calling it missing.
 */
export const FIREFOX_COMPANION_GRACE_MS = 15_000
/** Never repeat the reminder sooner than this, even if the connection flaps. */
export const FIREFOX_COMPANION_NOTIFY_COOLDOWN_MS = 60 * 60 * 1000

type Timer = ReturnType<typeof setTimeout>

export class FirefoxCompanionMonitor {
  private connection: FirefoxCompanionConnection = 'never_connected'
  private sinceMs: number
  private lastPageAtMs: number | null = null
  private usingScreenCapture = false
  private notifiedThisEpisode = false
  private lastNotifiedAtMs: number | null = null
  private graceTimer: Timer | null = null

  constructor(
    private readonly broadcast: (status: FirefoxCompanionStatusSnapshot) => void,
    private readonly notify: () => void,
    private readonly now: () => number = Date.now,
    private readonly schedule: (callback: () => void, ms: number) => Timer = setTimeout,
    private readonly cancel: (timer: Timer) => void = clearTimeout
  ) {
    this.sinceMs = now()
  }

  snapshot(): FirefoxCompanionStatusSnapshot {
    return {
      connection: this.connection,
      lastPageAtMs: this.lastPageAtMs,
      sinceMs: this.sinceMs,
      usingScreenCapture: this.usingScreenCapture
    }
  }

  setConnected(connected: boolean): void {
    const next: FirefoxCompanionConnection = connected
      ? 'connected'
      : this.connection === 'never_connected'
        ? 'never_connected'
        : 'disconnected'
    if (next === this.connection) return
    this.connection = next
    this.sinceMs = this.now()
    if (connected) {
      this.usingScreenCapture = false
      this.notifiedThisEpisode = false
      this.clearGrace()
    }
    this.broadcast(this.snapshot())
  }

  notePage(): void {
    this.lastPageAtMs = this.now()
    // A delivered page proves the connection even if the socket event raced.
    if (this.connection !== 'connected') this.setConnected(true)
    else this.broadcast(this.snapshot())
  }

  /** Called for every frontmost-window capture. */
  noteActivity(isFirefox: boolean): void {
    if (!isFirefox || this.connection === 'connected' || this.graceTimer) return
    this.graceTimer = this.schedule(() => {
      this.graceTimer = null
      if (this.connection === 'connected') return
      if (!this.usingScreenCapture) {
        this.usingScreenCapture = true
        this.broadcast(this.snapshot())
      }
      this.maybeNotify()
    }, FIREFOX_COMPANION_GRACE_MS)
  }

  dispose(): void {
    this.clearGrace()
  }

  private maybeNotify(): void {
    if (this.notifiedThisEpisode) return
    const now = this.now()
    if (
      this.lastNotifiedAtMs !== null &&
      now - this.lastNotifiedAtMs < FIREFOX_COMPANION_NOTIFY_COOLDOWN_MS
    )
      return
    this.notifiedThisEpisode = true
    this.lastNotifiedAtMs = now
    this.notify()
  }

  private clearGrace(): void {
    if (this.graceTimer) this.cancel(this.graceTimer)
    this.graceTimer = null
  }
}
