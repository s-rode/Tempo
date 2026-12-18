/**
 * The contract between the simulated desktop (index.html) and the Tempo
 * window (app.html, an iframe). The desktop plays the part of Electron's main
 * process and the native helpers; the iframe runs the unchanged renderer.
 */
import type { CalendarStatus } from 'shared/calendar'

export interface DemoCapture {
  captureId: string
  sequence: number
  detectedAtMs: number
  committedAtMs: number
  details: {
    id: number
    windowId: number
    ownerName: string
    type: 'window' | 'browser' | 'system'
    browser?: 'chrome'
    title: string
    url?: string
    captureReason: 'app_switch' | 'periodic_backup' | 'system_lock' | 'system_unlock'
    timestamp: number
    contentSource?: 'title'
  }
}

export type FocusCommand = {
  action: 'pause' | 'resume' | 'skipBreak' | 'endRun' | 'finishTask' | 'extendSession' | 'startNext' | 'addTime' | 'restartPomodoro'
  durationMinutes?: number
  noticeId?: string
}

export type DesktopCommand = 'dashboard' | 'analysis' | 'plan' | 'settings' | 'start-focus' | 'pause-or-resume'

export interface DemoHost {
  handleServerRequest(request: Request): Promise<Response>
  ready: Promise<void>
  onCapture(listener: (capture: DemoCapture) => void): () => void
  markPipelineReady(): void
  acknowledgeCapture(captureId: string): void
  /** The renderer's notch payload ('update-floating-window-status'). */
  updateNotch(status: Record<string, any>): void
  onFocusCommand(listener: (command: FocusCommand) => void): () => void
  onRecategorize(listener: (request: { requestId: string; eventIds: string[]; newCategoryId: string; captureId?: string }) => void): () => void
  recategorizeResult(result: { requestId: string; ok: boolean; message?: string }): void
  onDesktopCommand(listener: (command: DesktopCommand) => void): () => void
  appIcon(appName: string): string | null
  calendarStatus(range?: { startMs: number; endMs: number }): CalendarStatus
  showNotification(options: Record<string, any>): void
  refreshCurrentActivity(): void
  /** The simulated system appearance (System Settings > Appearance). */
  isDark(): boolean
  onAppearance(listener: (dark: boolean) => void): () => void
}

declare global {
  interface Window {
    tempoDemo?: DemoHost
  }
}
