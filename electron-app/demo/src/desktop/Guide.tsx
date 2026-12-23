/**
 * Explains Tempo without steering the visitor. Three parts: one introduction
 * on arrival, captions that answer what the visitor just did, and a list of
 * things to try in any order that ticks itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopHost } from './host'
import { appIconDataUrl } from './icons'

export type DiscoveryId = 'drift' | 'pullback' | 'correct' | 'switch' | 'day'

const DISCOVERIES: Array<{ id: DiscoveryId; title: string; hint: string }> = [
  { id: 'drift', title: 'Get distracted', hint: 'Open a video in the browser' },
  { id: 'pullback', title: 'Ignore Tempo for a bit', hint: 'Stay on the video for 15 seconds' },
  { id: 'correct', title: 'Disagree with Tempo', hint: 'Hover over the notch and correct it' },
  { id: 'switch', title: 'Work on something else', hint: 'Start the French task and open its page' },
  { id: 'day', title: 'See where the day went', hint: 'Open Analysis in Tempo' }
]

const CAPTIONS: Record<DiscoveryId | 'back', { title: string; text: string }> = {
  drift: { title: 'Tempo noticed.', text: 'The task is “Write results section 4.2” and this is a racing video, so the red timer is running.' },
  pullback: { title: 'This is the pull-back.', text: 'It stays until you are back at work. It takes 15 seconds here and a minute in the app, unless you change it.' },
  back: { title: 'Back on task.', text: 'The green timer picks up again. The detour stays visible in today’s timeline.' },
  correct: { title: 'Corrected.', text: 'Tempo asks you when it is unsure, and it remembers what you tell it.' },
  switch: { title: 'Same page, different answer.', text: 'During the thesis this page was a distraction. Now French is the task, so it counts as work.' },
  day: { title: 'Two weeks of sample data.', text: 'Which goals got your time, and where it went instead.' }
}

type TempoView = 'dashboard' | 'plan' | 'analysis' | 'start-focus'

export const MORE: Array<{ title: string; text: string; open: TempoView }> = [
  { title: 'Planning', text: 'Goals, a week plan and a queue for today', open: 'plan' },
  { title: 'Timeline', text: 'Your day as blocks, detours included', open: 'dashboard' },
  { title: 'Analysis', text: 'When you focus best and what pulls you away', open: 'analysis' },
  { title: 'Focus sessions', text: 'A simple countdown or Pomodoro', open: 'start-focus' }
]

interface Actions {
  openVideo: () => void
  openFrench: () => void
  openTempo: (view: TempoView) => void
}

export function useGuide(host: DesktopHost, actions: Actions) {
  const [intro, setIntro] = useState(true)
  const [listOpen, setListOpen] = useState(true)
  const [done, setDone] = useState<Set<DiscoveryId>>(new Set())
  const [builtOpen, setBuiltOpen] = useState(false)
  const [caption, setCaption] = useState<keyof typeof CAPTIONS | null>(null)
  const seen = useRef(new Set<string>())
  const pulledBack = useRef(false)
  const introRef = useRef(true)
  introRef.current = intro

  /** Each caption shows once, so exploring further stays quiet. */
  const say = useCallback((id: keyof typeof CAPTIONS) => {
    if (seen.current.has(id)) return
    seen.current.add(id)
    setCaption(id)
  }, [])
  const discover = useCallback((id: DiscoveryId) => {
    setDone((current) => (current.has(id) ? current : new Set(current).add(id)))
    say(id)
  }, [say])

  useEffect(() => {
    if (!caption) return
    const timer = window.setTimeout(() => setCaption(null), 9000)
    return () => window.clearTimeout(timer)
  }, [caption])

  useEffect(() => host.onNotch((status) => {
    if (introRef.current || !status) return
    const goal = String(status.phaseGoal || '')
    if (status.latestStatus === 'unproductive' && goal.startsWith('Write results') && status.activitySource === 'Browser') discover('drift')
    if (status.latestStatus === 'productive' && pulledBack.current) { pulledBack.current = false; say('back') }
    if (status.latestStatus === 'productive' && goal.startsWith('French') && status.activitySource === 'Browser') discover('switch')
  }), [host, discover, say])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setIntro(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The Tempo window keeps its current page in localStorage.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!introRef.current && localStorage.getItem('tempoDesktopPage') === 'analysis') discover('day')
    }, 500)
    return () => window.clearInterval(timer)
  }, [discover])

  const onPullBack = useCallback((open: boolean) => {
    if (!open || introRef.current) return
    pulledBack.current = true
    discover('pullback')
  }, [discover])
  const onCorrect = useCallback(() => discover('correct'), [discover])

  /** Sets the scene for one thing to try; doing it stays up to the visitor. */
  const show = (id: DiscoveryId) => {
    if (id === 'drift' || id === 'pullback' || id === 'correct') actions.openVideo()
    if (id === 'switch') {
      // The running session has to end before another task can start.
      host.focusCommand({ action: 'endRun' })
      actions.openTempo('dashboard')
    }
    if (id === 'day') actions.openTempo('analysis')
  }

  return {
    intro, listOpen, builtOpen, toggleBuilt: () => setBuiltOpen((open) => !open), done, caption, onPullBack, onCorrect, show,
    openIntro: () => setIntro(true),
    closeIntro: () => setIntro(false),
    distract: () => { introRef.current = false; setIntro(false); actions.openVideo() },
    openFeature: (view: TempoView) => { setIntro(false); actions.openTempo(view) },
    toggleList: () => setListOpen((open) => !open),
    dismissCaption: () => setCaption(null)
  }
}

type Guide = ReturnType<typeof useGuide>

/** What Tempo does, in three pictures. */
export function Story() {
  return (
    <ol className="intro-story">
      <li>
        <div className="intro-picture">
          <span className="intro-task"><i />Write results section 4.2</span>
        </div>
        <strong>You pick a task</strong>
        <span>From your plan for today.</span>
      </li>
      <li>
        <div className="intro-picture">
          <span className="intro-app"><img src={appIconDataUrl('Writer') || ''} alt="" />Thesis draft<b className="work">Work</b></span>
          <span className="intro-app"><img src={appIconDataUrl('Browser') || ''} alt="" />Racing video<b className="off">Distraction</b></span>
        </div>
        <strong>Tempo compares</strong>
        <span>Is this part of the task or a detour?</span>
      </li>
      <li>
        <div className="intro-picture top">
          <span className="intro-notch"><small>1m on Browser</small>Back to Write results section 4.2</span>
        </div>
        <strong>It calls you back</strong>
        <span>And shows you later where the day went.</span>
      </li>
    </ol>
  )
}

export function Intro({ guide }: { guide: Guide }) {
  return (
    <div className="intro-backdrop" onClick={guide.closeIntro}>
      <section className="intro" aria-label="What is Tempo?" onClick={(event) => event.stopPropagation()}>
        <header className="intro-head">
          <img src={appIconDataUrl('Tempo') || ''} alt="" />
          <div>
            <h1>Tempo</h1>
            <p>A focus tracker for macOS</p>
          </div>
        </header>
        <p className="intro-lead">Pick a task, and Tempo notices when you drift off and brings you back.</p>
        <Story />
        <h2 className="intro-more-title">And much more</h2>
        <div className="intro-more">
          {MORE.map(({ title, text, open }) => (
            <button key={title} type="button" onClick={() => guide.openFeature(open)}>
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
          ))}
        </div>
        <div className="intro-foot">
          <p>Behind this window is a pretend Mac with Tempo running. Click whatever you like, nothing can break.</p>
          <button type="button" className="quiet" onClick={guide.distract}>Distract me</button>
          <button type="button" className="main" onClick={guide.closeIntro}>Look around</button>
        </div>
      </section>
    </div>
  )
}

export function Caption({ guide }: { guide: Guide }) {
  if (!guide.caption || guide.intro) return null
  const { title, text } = CAPTIONS[guide.caption]
  return (
    <button key={guide.caption} type="button" className={guide.caption === 'pullback' ? 'caption below-panel' : 'caption'} aria-live="polite" title="Dismiss" onClick={guide.dismissCaption}>
      <strong>{title}</strong> {text}
    </button>
  )
}

export function Discoveries({ guide }: { guide: Guide }) {
  if (guide.intro || !guide.listOpen) return null
  return (
    <aside className="discoveries" aria-label="Things to try">
      <header>
        <strong>Things to try</strong>
        <span>in any order, or not at all</span>
        <button type="button" aria-label="Hide" title="Hide (stays in the menu bar)" onClick={guide.toggleList}>×</button>
      </header>
      {DISCOVERIES.map(({ id, title, hint }) => (
        <button key={id} type="button" className={guide.done.has(id) ? 'discovery done' : 'discovery'} onClick={() => guide.show(id)}>
          <i aria-hidden="true">{guide.done.has(id) ? '✓' : ''}</i>
          <span><b>{title}</b>{!guide.done.has(id) && <small>{hint}</small>}</span>
        </button>
      ))}
    </aside>
  )
}

/** For visitors who care how it is made. Opened from the menu bar only. */
export function HowItsBuilt({ guide }: { guide: Guide }) {
  if (!guide.builtOpen) return null
  return (
    <aside className="built" aria-label="How it’s built">
      <button type="button" className="built-close" aria-label="Close" onClick={guide.toggleBuilt}>×</button>
      <h2>How it’s built</h2>
      <p>The Tempo window here is the app’s real interface, and its real server code answers it inside this tab.</p>
      <dl>
        <dt>On the Mac</dt><dd>Electron and React, with native helpers for the notch and for seeing which app is in front</dd>
        <dt>Deciding what counts</dt><dd>A language model that runs on the Mac. This page uses simple rules in its place.</dd>
        <dt>Your data</dt><dd>Stays in a database on the Mac. Here it is sample data that is gone after a reload.</dd>
      </dl>
      <a href="https://github.com/s-rode/Tempo" target="_blank" rel="noreferrer">Read the code on GitHub</a>
    </aside>
  )
}
