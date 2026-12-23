/**
 * Phones get this page: a laptop screen scaled to a phone is unreadable. It
 * tells the same story as the introduction, with details from the README
 * screenshots, and can still open the simulated Mac.
 */
import { useEffect } from 'react'
import planning from './phone/planning.webp'
import timeline from './phone/timeline.webp'
import analysis from './phone/analysis.webp'
import session from './phone/session.webp'
import { MORE, Story } from './Guide'
import { appIconDataUrl } from './icons'

/** Details cut from the README screenshots in docs/images. */
const SHOTS: Record<string, string> = { Planning: planning, Timeline: timeline, Analysis: analysis, 'Focus sessions': session }

export function PhonePage({ onOpenDesktop }: { onOpenDesktop: () => void }) {
  useEffect(() => {
    document.documentElement.classList.add('phone')
    return () => document.documentElement.classList.remove('phone')
  }, [])
  return (
    <main className="phone-page">
      <header className="intro-head">
        <img src={appIconDataUrl('Tempo') || ''} alt="" />
        <div>
          <h1>Tempo</h1>
          <p>A focus tracker for macOS</p>
        </div>
      </header>
      <p className="intro-lead">Pick a task, and Tempo notices when you drift off and brings you back.</p>
      <Story />
      <h2>And much more</h2>
      {MORE.map(({ title, text }) => (
        <figure key={title}>
          <img className="phone-shot" src={SHOTS[title]} alt="" loading="lazy" />
          <figcaption><strong>{title}</strong><br /><span>{text}</span></figcaption>
        </figure>
      ))}
      <div className="phone-links">
        <a href="https://github.com/s-rode/Tempo">See the project on GitHub</a>
        <button type="button" onClick={onOpenDesktop}>Open the simulated Mac anyway</button>
      </div>
      <p className="phone-note">On a computer, this page is a small Mac you can try Tempo on.</p>
    </main>
  )
}
