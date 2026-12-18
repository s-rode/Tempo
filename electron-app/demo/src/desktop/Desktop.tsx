import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { APP_ACTIVITIES, BROWSER_TABS, type DemoAppName } from '../world/activities'
import type { DesktopHost } from './host'
import { appIconDataUrl } from './icons'
import { Notch } from './Notch'
import { BrowserContent, ChatContent, CodeContent, WriterContent } from './apps'

type WindowId = DemoAppName | 'Tempo'

interface WindowState {
  open: boolean
  x: number
  y: number
  w: number
  h: number
  z: number
}

/** The desktop is laid out at a MacBook-like size and scaled to the browser window. */
const SCREEN_W = 1512
const SCREEN_H = 945
const MENU_H = 32

const INITIAL: Record<WindowId, WindowState> = {
  Writer: { open: true, x: 36, y: 64, w: 700, h: 680, z: 2 },
  Browser: { open: true, x: 90, y: 92, w: 760, h: 640, z: 1 },
  Code: { open: false, x: 150, y: 120, w: 680, h: 520, z: 0 },
  Chat: { open: false, x: 220, y: 150, w: 420, h: 520, z: 0 },
  Tempo: { open: true, x: 476, y: 46, w: 1010, h: 812, z: 3 }
}

const DOCK: WindowId[] = ['Browser', 'Writer', 'Code', 'Chat', 'Tempo']

const REPO_URL = 'https://github.com/s-rode/Tempo'

function useScale() {
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const update = () => setScale(Math.min(window.innerWidth / SCREEN_W, window.innerHeight / SCREEN_H))
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])
  return scale
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function Desktop({ host }: { host: DesktopHost }) {
  const scale = useScale()
  const now = useClock()
  const [windows, setWindows] = useState(INITIAL)
  const [focused, setFocused] = useState<WindowId>('Tempo')
  /** The app Tempo sees as frontmost. Clicking into Tempo itself does not change it. */
  const [foreground, setForeground] = useState<DemoAppName>('Writer')
  const [tab, setTab] = useState(0)
  const [locked, setLocked] = useState(false)
  const [welcome, setWelcome] = useState(true)
  const [dark, setDark] = useState(host.dark)
  useEffect(() => host.host.onAppearance(setDark), [host])
  const zCounter = useRef(10)

  const focus = useCallback((id: WindowId) => {
    zCounter.current += 1
    const z = zCounter.current
    setWindows((current) => ({ ...current, [id]: { ...current[id], open: true, z } }))
    setFocused(id)
    if (id !== 'Tempo') setForeground(id)
  }, [])

  const close = useCallback((id: WindowId) => {
    setWindows((current) => ({ ...current, [id]: { ...current[id], open: false } }))
    setFocused((current) => {
      if (current !== id) return current
      const next = (Object.entries(windows) as Array<[WindowId, WindowState]>)
        .filter(([other, state]) => other !== id && state.open)
        .sort((a, b) => b[1].z - a[1].z)[0]
      if (next && next[0] !== 'Tempo') setForeground(next[0] as DemoAppName)
      return next ? next[0] : current
    })
  }, [windows])

  // Tell Tempo what is frontmost, the way the native observer would.
  useEffect(() => {
    if (locked) return
    const activity = foreground === 'Browser' ? BROWSER_TABS[tab] : APP_ACTIVITIES[foreground]
    host.setForeground({
      ownerName: activity.app,
      title: activity.title,
      type: activity.app === 'Browser' ? 'browser' : 'window',
      url: activity.url ? 'https://' + activity.url : undefined
    })
  }, [foreground, tab, locked, host])

  const toggleLock = () => {
    if (locked) {
      setLocked(false)
      host.unlock()
    } else {
      setLocked(true)
      host.lock()
    }
  }

  const appName = focused === 'Tempo' ? 'Tempo' : focused
  const timeText = now.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  const content: Record<WindowId, ReactNode> = {
    Browser: <BrowserContent tab={tab} onTab={(index) => { setTab(index); focus('Browser') }} />,
    Writer: <WriterContent />,
    Code: <CodeContent />,
    Chat: <ChatContent />,
    Tempo: <iframe className="tempo-frame" src="app.html" title="Tempo" />
  }

  return (
    <div className="stage">
      {scale < 0.62 && (
        <p className="small-screen-note">Tempo is a Mac app, so this demo is laid out like a laptop screen. It works best on a bigger window.</p>
      )}
      <div className={dark ? 'screen dark' : 'screen'} style={{ width: SCREEN_W, height: SCREEN_H, transform: `scale(${scale})` }}>
        <div className="wallpaper" />
        <header className="menubar" style={{ height: MENU_H }}>
          <span className="menubar-mark" aria-hidden="true" />
          <strong>{appName}</strong>
          <span>File</span>
          <span>Edit</span>
          <span>View</span>
          <span>Window</span>
          <span>Help</span>
          <span className="menubar-spacer" />
          <a className="menubar-link" href={REPO_URL} target="_blank" rel="noreferrer">Tempo on GitHub</a>
          <button
            type="button"
            className="menubar-button menubar-appearance"
            aria-label={dark ? 'Switch to light appearance' : 'Switch to dark appearance'}
            title={dark ? 'Light appearance' : 'Dark appearance'}
            onClick={() => host.setDark(!dark)}
          >
            {dark ? <SunGlyph /> : <MoonGlyph />}
          </button>
          <button type="button" className="menubar-button" onClick={toggleLock}>{locked ? 'Unlock' : 'Lock screen'}</button>
          <span className="menubar-clock">{timeText}</span>
        </header>
        <Notch host={host} onOpenTempo={() => focus('Tempo')} />

        {(Object.entries(windows) as Array<[WindowId, WindowState]>).map(([id, state]) =>
          state.open ? (
            <AppWindow
              key={id}
              id={id}
              state={state}
              active={focused === id}
              onFocus={() => focus(id)}
              onClose={() => close(id)}
              onMove={(x, y) => setWindows((current) => ({ ...current, [id]: { ...current[id], x, y } }))}
              scale={scale}
            >
              {content[id]}
            </AppWindow>
          ) : null
        )}

        {welcome && <Welcome onClose={() => setWelcome(false)} onTry={() => { setTab(3); focus('Browser') }} />}

        <nav className="dock" aria-label="Dock">
          {DOCK.map((id) => (
            <button key={id} type="button" className="dock-item" title={id} aria-label={id} onClick={() => focus(id)}>
              <img src={appIconDataUrl(id) || ''} alt="" draggable={false} />
              <span className={windows[id].open ? 'dock-dot open' : 'dock-dot'} />
            </button>
          ))}
        </nav>

        {locked && (
          <button type="button" className="lock-screen" onClick={toggleLock}>
            <span className="lock-time">{now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
            <span>Screen locked. Tempo pauses tracking. Click to unlock.</span>
          </button>
        )}
      </div>
    </div>
  )
}

function AppWindow(props: {
  id: WindowId
  state: WindowState
  active: boolean
  scale: number
  onFocus: () => void
  onClose: () => void
  onMove: (x: number, y: number) => void
  children: ReactNode
}) {
  const { id, state, active, scale, onFocus, onClose, onMove, children } = props
  const drag = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  const onPointerDown = (event: React.PointerEvent) => {
    if ((event.target as HTMLElement).closest('button')) return
    drag.current = { startX: event.clientX, startY: event.clientY, x: state.x, y: state.y }
    setDragging(true)
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag.current) return
    const x = drag.current.x + (event.clientX - drag.current.startX) / scale
    const y = Math.max(MENU_H, drag.current.y + (event.clientY - drag.current.startY) / scale)
    onMove(Math.round(x), Math.round(y))
  }
  const onPointerUp = () => {
    drag.current = null
    setDragging(false)
  }

  const isTempo = id === 'Tempo'
  return (
    <section
      className={['window', active ? 'active' : '', isTempo ? 'window-tempo' : '', `window-${id.toLowerCase()}`].join(' ')}
      style={{ left: state.x, top: state.y, width: state.w, height: state.h, zIndex: state.z }}
      onPointerDownCapture={onFocus}
      aria-label={id}
    >
      <div
        className={isTempo ? 'titlebar titlebar-overlay' : 'titlebar'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      >
        <span className="traffic">
          <button type="button" className="light close" aria-label={`Close ${id}`} onClick={onClose} />
          <span className="light minimize" />
          <span className="light zoom" />
        </span>
        {!isTempo && <span className="titlebar-title">{titleFor(id)}</span>}
      </div>
      <div className="window-body" style={{ pointerEvents: dragging ? 'none' : undefined }}>{children}</div>
      {/* A frame swallows clicks, so a transparent cover focuses the window first. */}
      {isTempo && !active && <div className="frame-cover" onPointerDown={onFocus} />}
    </section>
  )
}

const titleFor = (id: WindowId) =>
  id === 'Writer' ? APP_ACTIVITIES.Writer.title : id === 'Code' ? APP_ACTIVITIES.Code.title : id === 'Chat' ? 'Chat' : ''

function SunGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M3.2 12.8l1.1-1.1M11.7 4.3l1.1-1.1" />
      </g>
    </svg>
  )
}

function MoonGlyph() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  )
}

function Welcome({ onClose, onTry }: { onClose: () => void; onTry: () => void }) {
  return (
    <aside className="welcome" aria-label="About this demo">
      <div className="welcome-head">
        <img src={appIconDataUrl('Tempo') || ''} alt="" />
        <div>
          <strong>Tempo, in your browser</strong>
          <span>A focus tracker for macOS</span>
        </div>
        <button type="button" className="welcome-close" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <p>
        This is a pretend Mac. Tempo watches which app and page is in front and compares it with the task you
        are working on. The windows on the left are made-up apps you can use.
      </p>
      <ol>
        <li>In Tempo, start <em>Write results section 4.2</em> from Today’s plan or the Plan tab.</li>
        <li>Work in Writer, then open the video tab in the browser.</li>
        <li>Watch the timers by the notch. Stay distracted for a minute and Tempo pulls you back.</li>
      </ol>
      <p className="welcome-note">
        Simplified for the web: rules stand in for the local language model, and all data is sample data that
        stays in this tab.
      </p>
      <div className="welcome-actions">
        <a href={REPO_URL} target="_blank" rel="noreferrer">View on GitHub</a>
        <button type="button" onClick={onTry}>Open a distraction</button>
      </div>
    </aside>
  )
}

