import { Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { REPOSITORY_URL } from '../../lib/onboarding'
import {
  TILE_COUNT,
  completeLog,
  tileClock,
  tileDuration,
  weekDayX,
  type SessionLog
} from '../../lib/onboardingTiles'

export const SAMPLE_TASKS = [
  'Write the statistics chapter',
  'French: listening unit 13',
  'Review a pull request'
]

const count = (log: SessionLog) => {
  const distracted = log.filter(Boolean).length
  return { distracted, focused: log.length - distracted }
}

export function Caption({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="onb-caption onb-enter-late">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  )
}

export function TaskScene({
  value,
  onChange,
  onSubmit
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
}) {
  return (
    <form
      className="onb-task onb-enter"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <label htmlFor="onboarding-task">What do you want to work on first?</label>
      <input
        id="onboarding-task"
        value={value}
        maxLength={300}
        placeholder={SAMPLE_TASKS[0]}
        autoComplete="off"
        autoFocus
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="onb-ideas">
        {SAMPLE_TASKS.map((idea) => (
          <button
            key={idea}
            type="button"
            className="onb-small-button"
            onClick={() => onChange(idea)}
          >
            {idea}
          </button>
        ))}
      </div>
      <p>Your first session, still empty.</p>
    </form>
  )
}

export type SampleWindow = 'document' | 'search' | 'video'
const WINDOWS: ReadonlyArray<{ id: SampleWindow; label: string; app: string }> = [
  { id: 'document', label: 'Your document', app: 'Pages' },
  { id: 'search', label: 'A search about it', app: 'Firefox' },
  { id: 'video', label: 'A video', app: 'Firefox' }
]

const RING_LENGTH = 2 * Math.PI * 6
const MiniRing = ({ share }: { share: number }) => (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 15 15">
    <circle cx="7.5" cy="7.5" r="6" strokeOpacity=".28" />
    <circle
      cx="7.5"
      cy="7.5"
      r="6"
      strokeDasharray={`${share * RING_LENGTH} ${RING_LENGTH + 1}`}
      transform="rotate(-90 7.5 7.5)"
    />
  </svg>
)

const Line = ({ width }: { width: string }) => <i className="onb-line" style={{ width }} />

export function FillScene({
  task,
  log,
  open,
  onOpen
}: {
  task: string
  log: SessionLog
  open: SampleWindow
  onOpen: (window: SampleWindow) => void
}) {
  const { focused, distracted } = count(log)
  const share = log.length ? focused / log.length : 1
  const off = open === 'video'
  const current = WINDOWS.find((window) => window.id === open)!
  return (
    <>
      <div className="onb-heading onb-enter">
        <h2>Now fill it</h2>
        <p>Open the windows. Tempo checks whether each one fits your task.</p>
      </div>
      <div className="onb-mac onb-enter">
        <div className="onb-menubar" aria-hidden="true">
          <strong>{current.app}</strong>
          <span className="onb-timer onb-timer-left" data-idle={off || undefined}>
            <MiniRing share={share} />
            {tileClock(focused)}
          </span>
          <i className="onb-notch-small" />
          <span className="onb-timer onb-timer-right" data-idle={!off || undefined}>
            <MiniRing share={1 - share} />
            {tileClock(distracted)}
          </span>
          <span className="onb-menubar-clock">Fri 10:42</span>
        </div>
        <div className="onb-window">
          <div className="onb-window-title">
            <span>{open === 'document' ? task : open === 'search' ? 'Search' : 'YouTube'}</span>
          </div>
          <span className="onb-verdict" role="status" data-distraction={off || undefined}>
            <i />
            {off ? 'Distraction' : 'Work'}
          </span>
          {open === 'document' && (
            <div className="onb-page onb-page-document onb-enter">
              <strong>{task}</strong>
              <Line width="100%" />
              <Line width="94%" />
              <Line width="98%" />
              <Line width="61%" />
            </div>
          )}
          {open === 'search' && (
            <div className="onb-page onb-page-search onb-enter">
              <span className="onb-search-field">{task}</span>
              <div>
                <strong>A short guide to getting this done</strong>
                <Line width="92%" />
              </div>
              <div>
                <strong>Common questions, answered</strong>
                <Line width="78%" />
              </div>
            </div>
          )}
          {open === 'video' && (
            <div className="onb-page onb-page-video onb-enter">
              <span className="onb-player" aria-hidden="true">
                <svg width="54" height="54" viewBox="0 0 54 54" fill="#f8f7f4">
                  <circle cx="27" cy="27" r="26" fillOpacity=".16" />
                  <path d="M22 17l15 10-15 10z" />
                </svg>
              </span>
              <strong>The best goals of the season</strong>
            </div>
          )}
        </div>
        <div className="onb-dock" role="group" aria-label="Open a window">
          {WINDOWS.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={open === id} onClick={() => onOpen(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="onb-strip-note">
        {log.length < TILE_COUNT
          ? 'One tile is five minutes, sped up here.'
          : 'That’s your session. Continue to see where it goes.'}
      </p>
    </>
  )
}

export function NotchScene({ task, log }: { task: string; log: SessionLog }) {
  const { focused, distracted } = count(completeLog(log))
  return (
    <>
      <div className="onb-enter">
        <div className="onb-wallpaper" aria-hidden="true" />
        <div className="onb-notch" aria-hidden="true" />
        <div className="onb-ring" style={{ left: 158 }}>
          <strong>{tileDuration(focused)}</strong>
          focused
        </div>
        <div className="onb-ring" style={{ left: 766 }}>
          <strong>{tileDuration(distracted)}</strong>
          distracted
        </div>
      </div>
      <div className="onb-pull-back onb-drop">
        <div>
          <span>Back to</span>
          <strong>{task}</strong>
        </div>
        <span className="onb-pull-back-button">Not Now</span>
      </div>
    </>
  )
}

const HOURS = ['09:00', '10:00', '11:00', '12:00', '13:00']

export function TimelineScene() {
  return (
    <>
      <div className="onb-timeline-text onb-enter-late">
        <h2>Your day fills itself in</h2>
        <p>
          This is the session you just filled, detours included. If Tempo got something wrong,
          correct it and it remembers.
        </p>
      </div>
      <div className="onb-timeline onb-enter">
        {HOURS.map((hour, index) => (
          <div key={hour} className="onb-hour" style={{ top: 24 + index * 108 }}>
            <span>{hour}</span>
          </div>
        ))}
        <div className="onb-block" style={{ top: 42, height: 63 }}>
          <strong>French: listening unit 13</strong>
          <span>35m</span>
        </div>
        <div className="onb-block" style={{ top: 339, height: 68 }}>
          <strong>Review a pull request</strong>
          <span>38m</span>
        </div>
        <div className="onb-next-block">Your next session</div>
      </div>
    </>
  )
}

/** Lies over the tiles, once they have settled into the block. */
export function TimelineBlockLabel({ task, log }: { task: string; log: SessionLog }) {
  const { focused, distracted } = count(completeLog(log))
  return (
    <div className="onb-session onb-drop">
      <div>
        <strong>{task}</strong>
        <span>{tileDuration(TILE_COUNT)}</span>
      </div>
      <p>
        {distracted
          ? `${tileDuration(focused)} focused, ${tileDuration(distracted)} distracted`
          : 'All of it focused'}
      </p>
    </div>
  )
}

export function WeekScene() {
  return (
    <div className="onb-enter">
      <div className="onb-week-line" />
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => (
        <span key={day} className="onb-week-day" style={{ left: weekDayX(index) }}>
          {day}
        </span>
      ))}
    </div>
  )
}

export function StarScene({ starred, onStar }: { starred: boolean; onStar: () => void }) {
  return (
    <div className="onb-star onb-enter-late">
      <h2>Tempo is free and open source</h2>
      <p>
        I build Tempo on my own. If you end up liking it, a star on GitHub would make me really
        happy, and it helps others find it.
      </p>
      <p>Thank you for being here.</p>
      <a
        href={REPOSITORY_URL}
        target="_blank"
        rel="noreferrer"
        className="onb-star-button"
        data-starred={starred || undefined}
        onClick={onStar}
      >
        <Star size={17} strokeWidth={1.75} aria-hidden="true" />
        <span role="status">{starred ? 'Thank you!' : 'Star on GitHub'}</span>
      </a>
    </div>
  )
}
