/**
 * macOS can deliver the end of a sleep or lock late, or not at all: the
 * screen lock/unlock notifications are distributed notifications, which
 * AppKit holds back while Tempo is not the active app, and a wake can be
 * missed when the Mac wakes in several stages. Until the matching wake or
 * unlock arrives Tempo stays frozen, so work after opening the lid went
 * uncounted for a long time.
 *
 * While a sleep or lock is in force, Tempo therefore asks the system directly
 * every few seconds. Only when the session is no longer locked AND someone
 * has used the keyboard or mouse in the last few seconds is the suspension
 * treated as over. Timers do not run while the Mac sleeps, and a dark wake
 * (Power Nap) has no user input, so time asleep is never counted.
 */
export const SUSPENSION_CHECK_INTERVAL_MS = 2_000
/** Ignore the first seconds: the Mac may still be on its way to sleep. */
export const MIN_SUSPENSION_MS = 10_000
/** Input this recent means someone is at the Mac now. */
export const RECENT_INPUT_MS = 5_000

export interface SuspensionState {
  locked: boolean
  sleeping: boolean
  suspendedAtMs: number | null
}

export interface SuspensionProbe {
  now: number
  /** The login session reports a locked screen (CGSession, read live). */
  screenLocked: boolean
  /** Milliseconds since the last keyboard or mouse input. */
  idleMs: number
}

/** The wake/unlock boundaries that macOS has not delivered yet, oldest first. */
export const missedResumeBoundaries = (
  state: SuspensionState,
  probe: SuspensionProbe
): Array<'wake' | 'unlock'> => {
  if (!state.locked && !state.sleeping) return []
  if (probe.screenLocked) return []
  if (!Number.isFinite(probe.idleMs) || probe.idleMs < 0 || probe.idleMs > RECENT_INPUT_MS) return []
  const since = state.suspendedAtMs ?? probe.now
  if (probe.now - since < MIN_SUSPENSION_MS) return []
  return [...(state.sleeping ? (['wake'] as const) : []), ...(state.locked ? (['unlock'] as const) : [])]
}
