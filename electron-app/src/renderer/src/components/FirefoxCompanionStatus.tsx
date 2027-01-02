import { Copy, ExternalLink, FolderOpen } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

/** Mirrors the main process FirefoxCompanionMonitor snapshot. */
export interface FirefoxCompanionStatusSnapshot {
  connection: 'connected' | 'disconnected' | 'never_connected'
  lastPageAtMs: number | null
  sinceMs: number
  usingScreenCapture: boolean
}

type Presentation = {
  label: string
  headline: string
  detail: string
  dot: string
  showSteps: boolean
}

export function describeFirefoxCompanion(
  status: FirefoxCompanionStatusSnapshot | null,
  nowMs: number,
  signed = false
): Presentation {
  if (status?.connection === 'connected') {
    return {
      label: 'Firefox connected',
      headline: 'Firefox companion connected',
      detail: status.lastPageAtMs
        ? `Last page received ${relativeTime(status.lastPageAtMs, nowMs)}. Tempo reads pages through the add-on, with no screen capture, and remembers corrections by page address.`
        : 'Tempo is reading pages through the add-on, with no screen capture, and remembers corrections by page address.',
      dot: 'bg-emerald-500',
      showSteps: false
    }
  }
  if (status?.usingScreenCapture) {
    return {
      label: 'Firefox companion off',
      headline: 'Firefox companion is off',
      detail: signed
        ? 'The add-on is not running in Firefox, so Tempo is reading Firefox with screen capture. That is the recording indicator in the menu bar. Install the companion to switch back.'
        : 'Firefox restarted or the add-on was removed, so Tempo is reading Firefox with screen capture. That is the recording indicator in the menu bar. Load the companion again to switch back.',
      dot: 'bg-amber-500',
      showSteps: true
    }
  }
  if (status?.connection === 'disconnected') {
    return {
      label: 'Firefox companion off',
      headline: 'Firefox companion disconnected',
      detail: signed
        ? `Disconnected ${relativeTime(status.sinceMs, nowMs)}, usually because Firefox quit. It reconnects when Firefox opens again.`
        : `Disconnected ${relativeTime(status.sinceMs, nowMs)}, usually because Firefox quit. Firefox forgets temporary add-ons when it restarts, so you may need to load it again.`,
      dot: 'bg-muted-foreground/50',
      showSteps: true
    }
  }
  return {
    label: 'Firefox companion not loaded',
    headline: 'Firefox companion not loaded',
    detail:
      'Tempo has not heard from the Firefox add-on since it started. Without it, Tempo reads Firefox with screen capture.',
    dot: 'bg-muted-foreground/50',
    showSteps: true
  }
}

function relativeTime(atMs: number, nowMs: number): string {
  const seconds = Math.max(0, Math.round((nowMs - atMs) / 1000))
  if (seconds < 10) return 'just now'
  if (seconds < 60) return `${seconds} s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return `${hours} h ago`
}

const buttonClass =
  'inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function FirefoxCompanionStatus({
  status,
  open,
  onOpenChange
}: {
  status: FirefoxCompanionStatusSnapshot | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [addressCopied, setAddressCopied] = useState(false)
  const [signed, setSigned] = useState(false)
  useEffect(() => {
    let cancelled = false
    void window.api?.hasSignedFirefoxCompanion?.().then((available) => {
      if (!cancelled) setSigned(Boolean(available))
    })
    return () => {
      cancelled = true
    }
  }, [])
  useEffect(() => {
    setNowMs(Date.now())
    if (!open) return () => {}
    const timer = window.setInterval(() => setNowMs(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [open, status])
  const current = describeFirefoxCompanion(status, nowMs, signed)

  const copyDebuggingAddress = () => {
    window.api?.copyFirefoxRuntimeDebuggingAddress?.()
    setAddressCopied(true)
    window.setTimeout(() => setAddressCopied(false), 2_000)
  }
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="firefox-companion-status"
          className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          title={current.label}
          aria-label={`${current.label}. Show Firefox companion details.`}
        >
          <span className={`h-2 w-2 shrink-0 rounded-full ${current.dot}`} aria-hidden="true" />
          <span className="tempo-sidebar-status-label truncate">{current.label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-80 p-3">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${current.dot}`} aria-hidden="true" />
          <p className="text-sm font-semibold">{current.headline}</p>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{current.detail}</p>
        {current.showSteps && signed && (
          <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
            <p className="font-medium text-foreground">Install the companion in Firefox</p>
            <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
              <li>
                Reveal package shows <code>Tempo-Firefox-Companion.xpi</code> in Finder.
              </li>
              <li>Drag it onto a Firefox window and click Add.</li>
              <li>Firefox keeps it installed after restarts, so this is needed only once.</li>
            </ol>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                className={buttonClass}
                onClick={() => window.api?.revealFirefoxCompanionPackage?.()}
              >
                <FolderOpen size={12} aria-hidden="true" />
                Reveal package
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={() => void window.api?.openFirefoxRuntimeDebugging?.()}
              >
                Open Firefox
                <ExternalLink size={12} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {current.showSteps && !signed && (
          <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
            <p className="font-medium text-foreground">Load the companion in Firefox</p>
            <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
              <li>
                Copy the address below and paste it into Firefox’s address bar.
              </li>
              <li>
                Click <span className="font-medium text-foreground">Load Temporary Add-on…</span>.
              </li>
              <li>
                Choose <code>Tempo-Firefox-Companion-UNSIGNED.zip</code>. Reveal package shows it in
                Finder.
              </li>
            </ol>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button type="button" className={buttonClass} onClick={copyDebuggingAddress}>
                <Copy size={12} aria-hidden="true" />
                {addressCopied ? 'Copied' : 'Copy address'}
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={() => window.api?.revealFirefoxCompanionPackage?.()}
              >
                <FolderOpen size={12} aria-hidden="true" />
                Reveal package
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={() => void window.api?.openFirefoxRuntimeDebugging?.()}
              >
                Open Firefox
                <ExternalLink size={12} aria-hidden="true" />
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Tempo sends a notification when Firefox is in use without the companion.
            </p>
          </div>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          Visible page text is processed on this Mac and discarded after classification. URLs and
          page text are never stored.
        </p>
      </PopoverContent>
    </Popover>
  )
}
