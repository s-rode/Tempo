import type { FloatingStatusUpdate } from './notchHelper'

/**
 * Pure presentation for the menu bar timer: what the status item shows and
 * which commands its menu offers. Kept free of Electron so it can be tested.
 */

export type TrayCommand =
  | { action: 'startNext' }
  | { action: 'skipBreak' }
  | { action: 'addTime'; durationMinutes: number }
  | { action: 'restartPomodoro' }
  | { action: 'pause' }
  | { action: 'resume' }
  | { action: 'endRun' }
  | { action: 'chooseGoal' }
  | { action: 'openMain' }
  | { action: 'openPlan' }

export type TrayMenuEntry =
  | { type: 'separator' }
  | { type: 'header'; label: string }
  | { type: 'item'; label: string; command: TrayCommand; primary?: boolean }

export type TrayIconStyle = 'work' | 'break' | 'paused' | 'waiting' | 'idle'

/**
 * What the renderer knows beyond the notch status: whether the queue's timer
 * is set to Pomodoro, and whether a focus run is active at all. The notch
 * status can go stale when the view that sends it closes with the session,
 * so a run the renderer reports as over wins over it.
 */
export interface TrayContext {
  pomodoroTimer: boolean
  runActive: boolean
}

export interface TrayPresentation {
  visible: boolean
  title: string
  tooltip: string
  /** 0 to 1 of the current block or break that has passed. */
  progress: number
  style: TrayIconStyle
  /** Whether the title changes every second. */
  ticking: boolean
}

const hidden: TrayPresentation = {
  visible: false,
  title: '',
  tooltip: '',
  progress: 0,
  style: 'work',
  ticking: false
}

export const formatCountdown = (milliseconds: number): string => {
  const total = Math.max(0, Math.ceil(milliseconds / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/** No session: an empty ring, no time. Only shown when the timer is set to Pomodoro. */
const idle: TrayPresentation = {
  visible: true,
  title: '',
  tooltip: 'No Pomodoro running',
  progress: 0,
  style: 'idle',
  ticking: false
}

const sessionRuns = (
  status: FloatingStatusUpdate | null,
  context: TrayContext | null
): status is FloatingStatusUpdate =>
  context?.runActive !== false && Boolean(status?.runtimeMode) && status?.runtimeMode !== 'normal'

const formatClock = (atMs: number): string =>
  new Date(atMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const isBreak = (status: FloatingStatusUpdate) =>
  status.phaseKind === 'short_break' || status.phaseKind === 'long_break'

const isManuallyPaused = (status: FloatingStatusUpdate) =>
  (status.suspensionReasons || []).includes('manual_pause')

const isWaiting = (status: FloatingStatusUpdate) =>
  status.phaseState === 'awaiting_start' || status.phaseState === 'awaiting_goal'

/** The clock runs exactly where the notch's clock runs. */
const isTicking = (status: FloatingStatusUpdate) =>
  status.phaseState === 'running' &&
  (status.trackingState === 'active' || status.trackingState === 'break')

export const liveRemainingMs = (status: FloatingStatusUpdate, now: number): number | null => {
  if (status.phaseRemainingMs == null) return null
  const elapsed =
    isTicking(status) && status.phaseRemainingSampledAtMs != null
      ? Math.max(0, now - status.phaseRemainingSampledAtMs)
      : 0
  return Math.max(0, status.phaseRemainingMs - elapsed)
}

const blockLabel = (status: FloatingStatusUpdate) =>
  status.workBlockNumber && status.workBlockCount
    ? `${status.workBlockNumber} of ${status.workBlockCount}`
    : null

export function trayPresentation(
  status: FloatingStatusUpdate | null,
  now: number,
  context: TrayContext | null = null
): TrayPresentation {
  if (!sessionRuns(status, context)) return context?.pomodoroTimer ? idle : hidden
  const remaining = liveRemainingMs(status, now)
  const pomodoro = status.runtimeMode === 'pomodoro'
  if (isWaiting(status)) {
    const startingBreak = isBreak(status)
    const nextBlock =
      status.workBlockNumber && status.workBlockCount
        ? `Start ${status.workBlockNumber} of ${status.workBlockCount}`
        : 'Start next block'
    return {
      visible: true,
      title: startingBreak ? 'Start break' : nextBlock,
      tooltip: startingBreak
        ? 'Your break is ready. Start it from this menu.'
        : 'Your break is over. Start the next block from this menu.',
      progress: 0,
      style: 'waiting',
      ticking: false
    }
  }
  // An open-ended focus session counts up elsewhere; it has no countdown here.
  if (remaining === null) return hidden
  const duration = status.phaseDurationMs || 0
  const progress = duration > 0 ? Math.min(1, Math.max(0, 1 - remaining / duration)) : 0
  const paused = isManuallyPaused(status) || (!isTicking(status) && status.phaseState !== 'running')
  const style: TrayIconStyle = paused || status.trackingState === 'paused'
    ? 'paused'
    : isBreak(status)
      ? 'break'
      : 'work'
  const what = isBreak(status) ? 'Break' : pomodoro ? `Pomodoro ${blockLabel(status) ?? ''}`.trim() : 'Focus'
  return {
    visible: true,
    title: formatCountdown(remaining),
    tooltip: `${what}: ${formatCountdown(remaining)} left${style === 'paused' ? ' (paused)' : ''}`,
    progress,
    style,
    ticking: isTicking(status)
  }
}

export function trayMenu(
  status: FloatingStatusUpdate | null,
  now: number,
  context: TrayContext | null = null
): TrayMenuEntry[] {
  const open: TrayMenuEntry[] = [
    { type: 'separator' },
    { type: 'item', label: 'Open Tempo', command: { action: 'openMain' } }
  ]
  if (!sessionRuns(status, context)) {
    if (!context?.pomodoroTimer) return open.slice(1)
    return [
      { type: 'header', label: 'No Pomodoro running' },
      { type: 'separator' },
      {
        type: 'item',
        label: 'Start Working in Plan…',
        command: { action: 'openPlan' },
        primary: true
      },
      ...open
    ]
  }
  const pomodoro = status.runtimeMode === 'pomodoro'
  const remaining = liveRemainingMs(status, now)
  const block = blockLabel(status)
  const goal = status.phaseGoal?.trim() || null
  const entries: TrayMenuEntry[] = []
  const restart: TrayMenuEntry[] = pomodoro
    ? [{ type: 'item', label: 'Restart Pomodoro (Back to Block 1)', command: { action: 'restartPomodoro' } }]
    : []
  const end: TrayMenuEntry = { type: 'item', label: 'End Session', command: { action: 'endRun' } }
  const addFive: TrayMenuEntry = {
    type: 'item',
    label: 'Add 5 Minutes',
    command: { action: 'addTime', durationMinutes: 5 }
  }

  if (status.phaseState === 'awaiting_start' && isBreak(status)) {
    const minutes = Math.max(1, Math.round((status.phaseDurationMs || 0) / 60_000))
    entries.push(
      { type: 'header', label: block ? `Block ${block} done` : 'Work block done' },
      ...(goal ? [{ type: 'header' as const, label: goal }] : []),
      { type: 'separator' },
      { type: 'item', label: `Start ${minutes}-Minute Break`, command: { action: 'startNext' }, primary: true },
      { type: 'item', label: 'Skip Break and Keep Working', command: { action: 'skipBreak' } },
      { ...addFive, label: 'Work 5 More Minutes First' },
      { type: 'separator' },
      ...restart,
      end
    )
    return [...entries, ...open]
  }

  if (isWaiting(status)) {
    const canContinue = status.phaseState === 'awaiting_start' || Boolean(status.lastWorkGoal)
    const nextGoal = goal || status.lastWorkGoal || null
    entries.push(
      { type: 'header', label: 'Break is over' },
      ...(nextGoal ? [{ type: 'header' as const, label: `Next: ${nextGoal}` }] : []),
      { type: 'separator' },
      ...(canContinue
        ? [
            {
              type: 'item' as const,
              label: block ? `Start Pomodoro ${block}` : 'Start Next Block',
              command: { action: 'startNext' as const },
              primary: true
            }
          ]
        : []),
      ...(status.phaseState === 'awaiting_goal'
        ? [{ type: 'item' as const, label: 'Choose Another Goal…', command: { action: 'chooseGoal' as const } }]
        : []),
      { type: 'separator' },
      ...restart,
      end
    )
    return [...entries, ...open]
  }

  const breakNow = isBreak(status)
  const paused = isManuallyPaused(status)
  entries.push({
    type: 'header',
    label: breakNow
      ? status.phaseKind === 'long_break'
        ? 'Long break'
        : 'Short break'
      : pomodoro
        ? `Pomodoro ${block ?? ''}`.trim()
        : 'Focus session'
  })
  if (goal && !breakNow) entries.push({ type: 'header', label: goal })
  if (remaining !== null) {
    const ticking = isTicking(status)
    const endsAt = ticking ? ` · ${breakNow ? 'ends' : pomodoro ? 'break' : 'ends'} at ${formatClock(now + remaining)}` : ''
    entries.push({
      type: 'header',
      label: `${formatCountdown(remaining)} left${paused ? ' · paused' : endsAt}`
    })
  }
  entries.push({ type: 'separator' })
  if (breakNow) {
    entries.push(
      { type: 'item', label: 'Skip Break and Start Working', command: { action: 'skipBreak' }, primary: true },
      addFive
    )
  } else if (paused) {
    entries.push({ type: 'item', label: 'Resume', command: { action: 'resume' }, primary: true }, addFive)
  } else {
    entries.push({ type: 'item', label: 'Pause', command: { action: 'pause' } }, addFive)
  }
  entries.push({ type: 'separator' }, ...restart, end)
  return [...entries, ...open]
}

/**
 * Draws the status item's ring as a 2x bitmap (BGRA, premultiplied). The
 * passed part is solid, the rest a faint track; pause bars or a play
 * triangle sit inside when the clock is not running.
 */
export function drawTrayRing(
  progress: number,
  style: TrayIconStyle,
  size = 32
): Buffer {
  const pixels = Buffer.alloc(size * size * 4)
  const center = size / 2
  const outer = size * 0.42
  const inner = outer - size * 0.11
  // The idle ring is a little stronger, so the empty ring still reads at a glance.
  const trackAlpha = style === 'idle' ? 0.5 : 0.32
  // Amber on a break, so a break reads differently at a glance; else template black.
  const [r, g, b] = style === 'break' ? [0xe5, 0xaa, 0x50] : [0, 0, 0]
  const sweep = Math.min(1, Math.max(0, progress)) * Math.PI * 2
  const samples = 4
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let coverage = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = x + (sx + 0.5) / samples - center
          const py = y + (sy + 0.5) / samples - center
          const distance = Math.hypot(px, py)
          if (distance >= inner && distance <= outer) {
            let angle = Math.atan2(px, -py)
            if (angle < 0) angle += Math.PI * 2
            coverage += style !== 'waiting' && style !== 'idle' && angle <= sweep ? 1 : trackAlpha
            continue
          }
          if (style === 'paused') {
            const barHeight = size * 0.28
            const barWidth = size * 0.09
            const gap = size * 0.06
            const inBarY = Math.abs(py) <= barHeight / 2
            const inLeft = px >= -gap / 2 - barWidth && px <= -gap / 2
            const inRight = px >= gap / 2 && px <= gap / 2 + barWidth
            if (inBarY && (inLeft || inRight)) coverage += 1
          } else if (style === 'waiting') {
            // A small play triangle pointing right.
            const half = size * 0.15
            const left = -half * 0.75
            const right = half * 1.05
            if (px >= left && px <= right) {
              const reach = half * (1 - (px - left) / (right - left))
              if (Math.abs(py) <= reach) coverage += 1
            }
          }
        }
      }
      const alpha = Math.min(1, coverage / (samples * samples))
      const offset = (y * size + x) * 4
      pixels[offset] = Math.round(b * alpha)
      pixels[offset + 1] = Math.round(g * alpha)
      pixels[offset + 2] = Math.round(r * alpha)
      pixels[offset + 3] = Math.round(255 * alpha)
    }
  }
  return pixels
}
