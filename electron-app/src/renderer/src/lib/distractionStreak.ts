/**
 * Continuous distraction, for the pull-back. Switching between two distracting
 * apps, a brief uncertain capture or a quick look at work does not restart it:
 * coming back within the grace period keeps the original start.
 */
export const DISTRACTION_STREAK_GRACE_MS = 20_000

export type DistractionStreakState = 'distracted' | 'interrupted' | 'stopped'

export class DistractionStreak {
  private startedAtMs: number | null = null
  private interruptedAtMs: number | null = null

  constructor(private graceMs = DISTRACTION_STREAK_GRACE_MS) {}

  /** Returns the streak's start while distracted, otherwise null. */
  update(state: DistractionStreakState, nowMs: number): number | null {
    if (state === 'stopped') {
      // Pausing tracking is deliberate; it always ends the streak.
      this.startedAtMs = null
      this.interruptedAtMs = null
      return null
    }
    if (state === 'interrupted') {
      if (this.startedAtMs !== null && this.interruptedAtMs === null) this.interruptedAtMs = nowMs
      return null
    }
    if (
      this.startedAtMs === null ||
      (this.interruptedAtMs !== null && nowMs - this.interruptedAtMs > this.graceMs)
    ) {
      this.startedAtMs = nowMs
    }
    this.interruptedAtMs = null
    return this.startedAtMs
  }
}
