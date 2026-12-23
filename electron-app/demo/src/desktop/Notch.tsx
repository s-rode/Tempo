/**
 * The notch timers. In the app a native helper draws these from the payload
 * the renderer sends on 'update-floating-window-status'; here the same
 * payload drives a web version with the timers, the hover panel and the
 * pull-back.
 */
import { useEffect, useState } from 'react'
import type { DesktopHost } from './host'

interface Clock { accumulatedMs: number; runningSinceMs: number | null }

const elapsed = (clock: Clock | undefined, now: number) =>
  clock ? clock.accumulatedMs + (clock.runningSinceMs ? Math.max(0, now - clock.runningSinceMs) : 0) : 0

const format = (ms: number, seconds = true) => {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (!seconds) return h ? `${h}:${String(m).padStart(2, '0')}` : `${m}m`
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

export function Notch({ host, onOpenTempo, onPullBack, onCorrect }: { host: DesktopHost; onOpenTempo: () => void; onPullBack: (open: boolean) => void; onCorrect: () => void }) {
  const [status, setStatus] = useState<Record<string, any> | null>(host.notchStatus)
  const [now, setNow] = useState(Date.now())
  const [hover, setHover] = useState(false)
  const [dismissedStreak, setDismissedStreak] = useState<number | null>(null)
  const [pending, setPending] = useState<string | null>(null)

  useEffect(() => host.onNotch(setStatus), [host])
  useEffect(() => host.onRecategorizeResult(() => setPending(null)), [host])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])

  const focusedMs = elapsed(status?.productiveClock, now)
  const distractedMs = elapsed(status?.distractedClock, now)
  const latest: 'productive' | 'unproductive' | 'maybe' | null = status?.latestStatus ?? null
  const paused = status?.trackingState === 'paused'
  const dailyFocused = status?.dailyProductiveMs ?? 0
  const dailyDistracted = status?.dailyUnproductiveMs ?? 0
  const share = dailyFocused + dailyDistracted > 0 ? dailyFocused / (dailyFocused + dailyDistracted) : 0
  const ringLength = 2 * Math.PI * 6.5

  const streakStart: number | null = status?.distractionStreakStartedAtMs ?? null
  const pullBackAfterMs: number | null = status?.pullBackAfterMs ?? null
  const pullBack = Boolean(
    !paused && latest === 'unproductive' && streakStart && pullBackAfterMs && now - streakStart >= pullBackAfterMs &&
      status?.showDistractionNotchAlerts !== false && dismissedStreak !== streakStart
  )
  const expanded = pullBack || hover
  useEffect(() => onPullBack(pullBack), [pullBack, onPullBack])

  const recategorize = (productive: boolean) => {
    if (!status) return
    const category = (status.availableCategories || []).find((entry: any) => entry.isProductive === productive)
    if (!category) return
    const requestId = crypto.randomUUID()
    setPending(requestId)
    onCorrect()
    host.recategorize({
      requestId,
      eventIds: status.eventIds || [],
      newCategoryId: category._id,
      captureId: status.correctionCaptureId || undefined
    })
  }

  const sessionGoal: string | null = status?.phaseGoal ?? null
  const remaining: number | null =
    status?.phaseRemainingMs != null
      ? Math.max(0, status.phaseRemainingMs - (status.phaseRemainingSampledAtMs && !paused ? now - status.phaseRemainingSampledAtMs : 0))
      : null
  const label =
    latest === 'productive' ? 'Work' : latest === 'unproductive' ? 'Distraction' : latest === 'maybe' ? 'Uncertain' : 'Waiting'

  return (
    <div
      className={['notch', expanded ? 'expanded' : '', pullBack ? 'pull-back' : ''].join(' ')}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="notch-row">
        <span className="notch-timer">
          <svg width="17" height="17" viewBox="0 0 17 17" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="6.5" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="2.2" />
            <circle cx="8.5" cy="8.5" r="6.5" fill="none" stroke="#87a878" strokeWidth="2.2" strokeLinecap="round"
              strokeDasharray={`${(share * ringLength).toFixed(2)} ${ringLength}`} transform="rotate(-90 8.5 8.5)" />
          </svg>
          <span className={latest === 'productive' && !paused ? 'clock live' : 'clock'}>{paused ? 'Paused' : format(focusedMs)}</span>
        </span>
        <span className="notch-camera" />
        <span className="notch-timer right">
          <span className={'status-dot ' + (paused ? '' : latest || '')} />
          <span className={latest === 'unproductive' && !paused ? 'clock live distracted' : 'clock dim'}>{format(distractedMs)}</span>
        </span>
      </div>
      {expanded && (
        <div className="notch-panel">
          {pullBack ? (
            <>
              <div className="notch-eyebrow distracted">{format(now - (streakStart || now), now - (streakStart || now) < 60_000)} on {status?.activitySource || 'this'}</div>
              <div className="notch-title">Back to {sessionGoal || 'your task'}</div>
              <div className="notch-actions">
                <button type="button" className="primary" onClick={() => { setDismissedStreak(streakStart); onOpenTempo() }}>Open Tempo</button>
                <button type="button" onClick={() => { setDismissedStreak(streakStart); setHover(true) }}>Change category…</button>
                <button type="button" onClick={() => setDismissedStreak(streakStart)}>Not now</button>
              </div>
            </>
          ) : (
            <>
              <div className="notch-eyebrow">{status?.activitySource || 'No activity yet'}</div>
              <div className="notch-title">{status?.activityName || 'Tempo is starting'}</div>
              {status?.activitySummary && <div className="notch-summary">{status.activitySummary}</div>}
              <div className="notch-actions">
                <span className={'notch-label ' + (latest || '')}>{label}</span>
                <span className="notch-spacer" />
                <button type="button" disabled={!!pending || latest === 'productive'} onClick={() => recategorize(true)}>Work</button>
                <button type="button" disabled={!!pending || latest === 'unproductive'} onClick={() => recategorize(false)}>Distraction</button>
              </div>
              {sessionGoal && (
                <div className="notch-session">
                  <span className="notch-session-goal">{sessionGoal}</span>
                  {remaining !== null && <span className="clock">{format(remaining)} left</span>}
                  <button type="button" onClick={() => host.focusCommand({ action: paused ? 'resume' : 'pause', durationMinutes: 20 })}>{paused ? 'Resume' : 'Pause'}</button>
                  <button type="button" onClick={() => host.focusCommand({ action: 'endRun' })}>End</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
