import './env'
import './desktop.css'
import { createRoot } from 'react-dom/client'
import { seedDemo } from '../backend/seed'
import { createHost } from './host'
import { Desktop } from './Desktop'
import { PhonePage } from './PhonePage'

// A fresh sample account on every visit; nothing is kept between page loads.
localStorage.clear()
localStorage.setItem('tempoDesktopPage', 'dashboard')
// Tempo follows the desktop's appearance switch. Sage Glass in light mode and
// Sage Solid in dark mode, as in the README screenshots.
localStorage.setItem('theme', 'system')
localStorage.setItem('lightStyle', 'sage-glass')
localStorage.setItem('darkStyle', 'sage-solid')

let markReady: () => void = () => undefined
const ready = new Promise<void>((resolve) => (markReady = resolve))
const desktop = createHost(ready)
window.tempoDemo = desktop.host

const root = createRoot(document.getElementById('root')!)

const openDesktop = () => {
  root.render(<Desktop host={desktop} />)
  seedDemo()
    .catch((error) => console.error('Demo data could not be created', error))
    .finally(markReady)
}

const isPhone = Math.min(window.innerWidth, window.innerHeight) < 500 && window.matchMedia('(pointer: coarse)').matches
if (isPhone) root.render(<PhonePage onOpenDesktop={openDesktop} />)
else openDesktop()
