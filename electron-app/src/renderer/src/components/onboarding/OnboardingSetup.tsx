import { Check } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { useOpenAtLogin } from '../../hooks/useOpenAtLogin'
import { localServerUrl } from '../../lib/serverConnection'

const ACCESSIBILITY = 0
const GRANTED = 1

type Browser = 'Firefox' | 'Chrome' | 'Safari'
const BROWSERS: Record<Browser, string> = {
  Firefox: 'A small extension tells Tempo what a page is about.',
  Chrome: 'View > Developer > Allow JavaScript from Apple Events.',
  Safari: 'Develop > Allow JavaScript from Apple Events.'
}

/** Runs `check` now, every few seconds and when the window is active again. */
function useRecheck(check: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return
    check()
    const interval = window.setInterval(() => {
      if (!document.hidden) check()
    }, 3000)
    window.addEventListener('focus', check)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', check)
    }
    // `check` only uses state setters; `active` decides when it runs.
  }, [active])
}

type LocalAi = { state: 'ready' | 'unavailable' | 'model_missing'; model: string }

function useLocalAi(): LocalAi | null {
  const [ai, setAi] = useState<LocalAi | null>(null)
  useRecheck(() => {
    void fetch(`${localServerUrl()}/health`)
      .then((response) => response.json())
      .then((health) => setAi({ state: health.ollama, model: health.model }))
      .catch(() => {})
  }, ai?.state !== 'ready')
  return ai
}

function useAccessibility() {
  const [granted, setGranted] = useState<boolean | null>(null)
  useRecheck(() => {
    void window.api
      .getPermissionStatus(ACCESSIBILITY)
      .then((status) => setGranted(Number(status) === GRANTED))
      .catch(() => {})
  }, granted !== true)
  return {
    granted,
    request: () => void window.api.requestPermission(ACCESSIBILITY).catch(() => {})
  }
}

function Row({
  title,
  detail,
  children
}: {
  title: string
  detail: ReactNode
  children: ReactNode
}) {
  return (
    <div className="onb-row">
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
      </div>
      {children}
    </div>
  )
}

const Done = ({ children }: { children: ReactNode }) => (
  <span className="onb-done">
    <Check size={15} aria-hidden="true" />
    {children}
  </span>
)

export function OnboardingSetup() {
  const ai = useLocalAi()
  const accessibility = useAccessibility()
  const openAtLogin = useOpenAtLogin()
  const [browser, setBrowser] = useState<Browser>('Firefox')

  return (
    <div className="onb-setup">
      <Row
        title="Local AI"
        detail={
          ai?.state === 'model_missing' ? (
            <>
              Run <code>ollama pull {ai.model}</code> in Terminal.
            </>
          ) : ai?.state === 'unavailable' ? (
            'Open Ollama on this Mac. Nothing goes to the cloud.'
          ) : (
            'Runs through Ollama on this Mac. Nothing goes to the cloud.'
          )
        }
      >
        {ai?.state === 'ready' ? (
          <Done>Ready</Done>
        ) : (
          <span className="onb-waiting" role="status">
            {!ai ? 'Checking…' : ai.state === 'unavailable' ? 'Not running' : 'Model missing'}
          </span>
        )}
      </Row>
      <Row
        title="Your browser"
        detail={
          <>
            {BROWSERS[browser]}{' '}
            {browser === 'Firefox' && (
              <button
                type="button"
                className="onb-link"
                onClick={() => window.api.revealFirefoxCompanionPackage()}
              >
                Show in Finder
              </button>
            )}
          </>
        }
      >
        <div className="onb-segments" role="group" aria-label="Your browser">
          {(Object.keys(BROWSERS) as Browser[]).map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={browser === name}
              onClick={() => setBrowser(name)}
            >
              {name}
            </button>
          ))}
        </div>
      </Row>
      <Row
        title="Window titles"
        detail="Optional. Accessibility access helps Tempo tell documents apart."
      >
        {accessibility.granted ? (
          <Done>Allowed</Done>
        ) : (
          <button type="button" className="onb-small-button" onClick={accessibility.request}>
            Allow…
          </button>
        )}
      </Row>
      <Row title="Open Tempo at login" detail="Off unless you turn it on.">
        <button
          type="button"
          role="switch"
          className="onb-switch"
          aria-label="Open Tempo at login"
          aria-checked={openAtLogin.enabled === true}
          disabled={openAtLogin.enabled === null}
          onClick={() => openAtLogin.change(!openAtLogin.enabled)}
        >
          <span />
        </button>
      </Row>
    </div>
  )
}
