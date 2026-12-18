/**
 * Tempo's real renderer inside the demo's window. Electron's preload API and
 * the HTTP connection to the local server are provided by the desktop page
 * that hosts this frame; then the unchanged renderer entry point runs.
 */
import type { DemoHost } from '../bridge'

const host = window.parent.tempoDemo as DemoHost
const SERVER_ORIGIN = 'http://127.0.0.1:3001'

declare global {
  interface Window {
    process?: { env: Record<string, string> }
  }
}

const nativeFetch = window.fetch.bind(window)
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith(SERVER_ORIGIN)) return host.handleServerRequest(new Request(input, init))
  return nativeFetch(input, init)
}

const ipcListeners = new Map<string, Set<(...args: any[]) => void>>()
window.electron = {
  ipcRenderer: {
    send(channel: string, payload?: any) {
      if (channel === 'update-floating-window-status') host.updateNotch(payload)
    },
    invoke: async () => undefined,
    on(channel: string, listener: (...args: any[]) => void) {
      if (!ipcListeners.has(channel)) ipcListeners.set(channel, new Set())
      ipcListeners.get(channel)!.add(listener)
      return () => ipcListeners.get(channel)?.delete(listener)
    },
    removeListener(channel: string, listener: (...args: any[]) => void) {
      ipcListeners.get(channel)?.delete(listener)
    },
    removeAllListeners: () => undefined,
    once: () => undefined,
    postMessage: () => undefined,
    sendSync: () => undefined,
    sendTo: () => undefined,
    sendToHost: () => undefined
  },
  process: { platform: 'darwin', versions: {}, env: {} },
  webFrame: {} as any,
  webUtils: {} as any
} as any

const unsubscribe = () => () => undefined
const implemented: Record<string, (...args: any[]) => any> = {
  getEnvVariables: async () => ({ isDev: false, LOCAL_MODE: true, REMINDERS_AVAILABLE: false, SERVER_URL: SERVER_ORIGIN }),
  getAppleCalendarStatus: async (range?: { startMs: number; endMs: number }) => host.calendarStatus(range),
  onActivityCapture: (listener: (capture: any) => void) => host.onCapture(listener),
  markActivityPipelineReady: () => host.markPipelineReady(),
  acknowledgeActivityCapture: (captureId: string) => host.acknowledgeCapture(captureId),
  onFloatingFocusCommand: (listener: (command: any) => void) => host.onFocusCommand(listener),
  onFloatingRecategorizeRequest: (listener: (request: any) => void) => host.onRecategorize(listener),
  sendFloatingRecategorizeResult: (result: any) => host.recategorizeResult(result),
  onTempoDesktopCommand: (listener: (command: any) => void) => host.onDesktopCommand(listener),
  getAppIconDataUrl: async (appName: string) => host.appIcon(appName),
  showNotification: (options: any) => host.showNotification(options),
  refreshCurrentActivity: async () => { host.refreshCurrentActivity(); return true },
  getDashboardVisibility: async () => true,
  getFloatingWindowVisibility: async () => true,
  getNotchHelperAvailability: async () => 'ready',
  getMonitoringHealth: async () => ({ state: 'active', lastNativeDetectionAtMs: Date.now(), lastDeliveredAtMs: Date.now() }),
  getPermissionRequestStatus: async () => true,
  getPermissionStatus: async () => 1,
  getPermissionsForTitleExtraction: async () => true,
  getPermissionsForContentExtraction: async () => true,
  getChromeTrackingEnabled: async () => true,
  getSystemAccentColor: async () => null,
  getFirefoxCompanionStatus: async () => ({ connection: 'connected', lastPageAtMs: Date.now(), sinceMs: Date.now(), usingScreenCapture: false }),
  hasSignedFirefoxCompanion: async () => true,
  getAudioDataUrl: async () => null,
  claimDistractionSound: async () => ({ allowed: false, retryAfterMs: 60_000 }),
  resumeAfterSystemSuspension: async () => ({ cleared: true, captureScheduled: true }),
  resumeManualTracking: async () => ({ cleared: true, captureScheduled: true }),
  restartActivityMonitoring: async () => true,
  openExternalUrl: (url: string) => window.open(url, '_blank', 'noopener'),
  readFile: async () => new ArrayBuffer(0),
  deleteFile: async () => undefined
}

window.api = new Proxy(implemented, {
  get(target, key: string) {
    if (key in target) return target[key]
    if (key.startsWith('on')) return unsubscribe
    return async () => undefined
  }
}) as any

window.process = { env: { NODE_ENV: 'production' } }
// The desktop draws a blurred material behind the window, like macOS vibrancy.
document.documentElement.classList.add('tempo-vibrancy')

// The renderer follows the system appearance ('system' theme), which here is
// the desktop's appearance switch rather than the visitor's own setting.
const nativeMatchMedia = window.matchMedia.bind(window)
const appearanceListeners = new Set<(event: MediaQueryListEvent) => void>()
host.onAppearance((dark) => {
  const event = { matches: dark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent
  for (const listener of appearanceListeners) listener(event)
})
window.matchMedia = (query: string) => {
  if (!/prefers-color-scheme:\s*dark/.test(query)) return nativeMatchMedia(query)
  return {
    get matches() { return host.isDark() },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => appearanceListeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => appearanceListeners.delete(listener),
    addListener: (listener: (event: MediaQueryListEvent) => void) => appearanceListeners.add(listener),
    removeListener: (listener: (event: MediaQueryListEvent) => void) => appearanceListeners.delete(listener),
    dispatchEvent: () => false
  } as unknown as MediaQueryList
}

void host.ready.then(() => import('../../../src/renderer/src/main'))
