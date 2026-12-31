import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ONBOARDING_STEPS,
  STAGE,
  TILE_COUNT,
  layoutTiles,
  type OnboardingStep
} from '../../lib/onboardingTiles'
import {
  Caption,
  FillScene,
  NotchScene,
  SAMPLE_TASKS,
  StarScene,
  TaskScene,
  TimelineBlockLabel,
  TimelineScene,
  WeekScene,
  type SampleWindow
} from './OnboardingScenes'
import { OnboardingSetup } from './OnboardingSetup'

const FOOTER_HEIGHT = 66
const MAX_SCALE = 1.35
/** How long one five-minute tile takes on the page where they fill up. */
const FILL_INTERVAL_MS = 850
const CLOSE_MS = 240

function useStageScale(): number {
  const measure = () =>
    Math.min(
      window.innerWidth / STAGE.width,
      (window.innerHeight - FOOTER_HEIGHT) / STAGE.height,
      MAX_SCALE
    )
  const [scale, setScale] = useState(measure)
  useEffect(() => {
    const resized = () => setScale(measure())
    window.addEventListener('resize', resized)
    return () => window.removeEventListener('resize', resized)
  }, [])
  return scale
}

function useDarkMode(): boolean {
  const read = () => document.documentElement.classList.contains('dark')
  const [dark, setDark] = useState(read)
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(read()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

/**
 * Tiles leave one after another. On the way into the Timeline they land first
 * and only then stretch into the block. The order follows `transition` of
 * `.onb-tile`: left, top, width, height, transform, color, radius.
 */
const tileDelay = (step: OnboardingStep, index: number, filling: boolean): string => {
  const move = filling ? 0 : index * 16
  const stretch = step === 'timeline' ? move + 380 : move
  return [move, move, stretch, stretch, move, move, stretch].map((ms) => `${ms}ms`).join(', ')
}

interface OnboardingProps {
  /** False while a session is already running; the last page then only closes. */
  canStart: boolean
  /** Called with the task, or null if none was entered. */
  onStart: (task: string | null) => void
  onClose: () => void
}

/**
 * The introduction. The tiles of the app icon travel through all pages, and
 * on the third one the user fills them by opening sample windows. It covers
 * the running app, so tracking and the notch behave as usual underneath.
 */
export function Onboarding({ canStart, onStart, onClose }: OnboardingProps) {
  const [index, setIndex] = useState(0)
  const [taskInput, setTaskInput] = useState('')
  const [openWindow, setOpenWindow] = useState<SampleWindow>('document')
  const [log, setLog] = useState<boolean[]>([false, false, false])
  const [starred, setStarred] = useState(false)
  const [closing, setClosing] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const scale = useStageScale()
  const dark = useDarkMode()

  const step = ONBOARDING_STEPS[index]
  const isLast = index === ONBOARDING_STEPS.length - 1
  const task = taskInput.trim() || SAMPLE_TASKS[0]
  const next = () => setIndex((current) => Math.min(current + 1, ONBOARDING_STEPS.length - 1))
  const back = () => setIndex((current) => Math.max(current - 1, 0))

  const close = (then?: () => void) => {
    if (closing) return
    setClosing(true)
    window.setTimeout(() => {
      onClose()
      then?.()
    }, CLOSE_MS)
  }
  const start = () => close(canStart ? () => onStart(taskInput.trim() || null) : undefined)

  // The app stays mounted underneath, but out of reach of keyboard and VoiceOver.
  useEffect(() => {
    const app = document.getElementById('root')
    app?.setAttribute('inert', '')
    root.current?.focus()
    return () => app?.removeAttribute('inert')
  }, [])

  const filling = step === 'fill' && log.length < TILE_COUNT && !closing
  useEffect(() => {
    if (!filling) return
    const interval = window.setInterval(
      () =>
        setLog((current) =>
          current.length < TILE_COUNT ? [...current, openWindow === 'video'] : current
        ),
      FILL_INTERVAL_MS
    )
    return () => window.clearInterval(interval)
  }, [filling, openWindow])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    const target = event.target as HTMLElement
    if (target.closest('input')) return
    if (event.key === 'ArrowRight') next()
    else if (event.key === 'ArrowLeft') back()
    else if (event.key === 'Enter' && !target.closest('button, a')) {
      // Otherwise the same key press also submits the task field it reveals.
      event.preventDefault()
      if (isLast) start()
      else next()
    }
  }

  const tiles = layoutTiles(step, { log, dark, starred })

  return createPortal(
    <div
      ref={root}
      className="onb"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Tempo"
      tabIndex={-1}
      data-closing={closing || undefined}
      onKeyDown={onKeyDown}
    >
      <div className="onb-titlebar">
        {!isLast && (
          <button type="button" className="onb-quiet-button" onClick={() => close()}>
            Skip
          </button>
        )}
      </div>

      <div className="onb-stage-area">
        <div
          className="onb-stage"
          style={{ width: STAGE.width, height: STAGE.height, transform: `scale(${scale})` }}
        >
          <div className="onb-plate" data-step={step} aria-hidden="true" />
          {step === 'task' && (
            <TaskScene value={taskInput} onChange={setTaskInput} onSubmit={next} />
          )}
          {step === 'fill' && (
            <FillScene task={task} log={log} open={openWindow} onOpen={setOpenWindow} />
          )}
          {step === 'notch' && <NotchScene task={task} log={log} />}
          {step === 'timeline' && <TimelineScene />}
          {step === 'week' && <WeekScene />}

          <div aria-hidden="true">
            {tiles.map((tile, tileIndex) => (
              <span
                key={tileIndex}
                className="onb-tile"
                style={{
                  left: tile.x,
                  top: tile.y,
                  width: tile.width,
                  height: tile.height,
                  borderRadius: tile.radius,
                  backgroundColor: tile.color,
                  transform: `rotate(${tile.rotation}deg)`,
                  transitionDelay: tileDelay(step, tileIndex, step === 'fill' && log.length > 3),
                  animationDelay: `${tileIndex * 45}ms`
                }}
              />
            ))}
          </div>

          {step === 'timeline' && <TimelineBlockLabel task={task} log={log} />}
          {step === 'icon' && (
            <Caption title="Tempo">
              A focus tracker for macOS. Every tile is a bit of your time: green is focused, red is
              distracted, yellow is unsure.
            </Caption>
          )}
          {step === 'notch' && (
            <Caption title="The notch keeps count">
              Focused on the left, distracted on the right. If you’re away too long, it opens and
              points you back.
            </Caption>
          )}
          {step === 'week' && (
            <Caption title="Tile by tile, a week">
              Set goals and plan your tasks per day. Analysis shows when you focus best and which
              goals got the time.
            </Caption>
          )}
          {step === 'star' && <StarScene starred={starred} onStar={() => setStarred(true)} />}
          {step === 'setup' && (
            <div className="onb-ready onb-enter-late">
              <h2>Ready when you are</h2>
              <p>Nothing here is required. All of it is in Settings, too.</p>
              <OnboardingSetup />
            </div>
          )}
        </div>
      </div>

      <footer className="onb-footer">
        <div>
          {index > 0 && (
            <button type="button" className="onb-quiet-button" onClick={back}>
              Back
            </button>
          )}
        </div>
        <div className="onb-dots">
          {ONBOARDING_STEPS.map((name, position) => (
            <button
              key={name}
              type="button"
              aria-label={`Page ${position + 1} of ${ONBOARDING_STEPS.length}`}
              aria-current={position === index ? 'step' : undefined}
              onClick={() => setIndex(position)}
            >
              <span />
            </button>
          ))}
        </div>
        <div className="onb-actions">
          {isLast && canStart && (
            <button type="button" className="onb-quiet-button" onClick={() => close()}>
              Look Around First
            </button>
          )}
          <button type="button" className="onb-button" onClick={isLast ? start : next}>
            {!isLast ? 'Continue' : canStart ? 'Start First Session' : 'Done'}
          </button>
        </div>
      </footer>
    </div>,
    document.body
  )
}
