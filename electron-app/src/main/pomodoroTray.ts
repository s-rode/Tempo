import { BrowserWindow, Menu, MenuItemConstructorOptions, nativeImage, Tray } from 'electron'
import type { FloatingStatusUpdate } from './notchHelper'
import {
  drawTrayRing,
  trayMenu,
  trayPresentation,
  type TrayCommand,
  type TrayContext,
  type TrayIconStyle
} from './pomodoroTrayModel'

const ICON_PIXELS = 32
/** One frame per 1/120 of a turn is smoother than the eye can tell apart. */
const RING_STEPS = 120

/**
 * The menu bar status item for a running Pomodoro or focus session: a small
 * progress ring and the time left, with a native menu of session commands.
 * With the queue timer set to Pomodoro it stays as an empty ring between
 * sessions, so it is clear no Pomodoro runs; otherwise it only exists while
 * a session runs, so normal tracking adds no icon.
 */
export class PomodoroTray {
  private tray: Tray | null = null
  private status: FloatingStatusUpdate | null = null
  private context: TrayContext | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private lastTitle = ''
  private lastIconKey = ''
  private icons = new Map<string, Electron.NativeImage>()

  constructor(private mainWindow: () => BrowserWindow | null) {}

  update(status: FloatingStatusUpdate): void {
    this.status = status
    this.render()
  }

  setContext(context: TrayContext): void {
    this.context = {
      pomodoroTimer: context?.pomodoroTimer === true,
      runActive: context?.runActive === true
    }
    this.render()
  }

  destroy(): void {
    this.stopTicker()
    this.tray?.destroy()
    this.tray = null
  }

  private render(): void {
    if (process.platform !== 'darwin') return
    const now = Date.now()
    const view = trayPresentation(this.status, now, this.context)
    if (!view.visible) {
      this.destroy()
      return
    }
    if (!this.tray) this.createTray()
    const tray = this.tray!
    if (view.title !== this.lastTitle) {
      tray.setTitle(view.title, { fontType: 'monospacedDigit' })
      this.lastTitle = view.title
    }
    const step = Math.round(view.progress * RING_STEPS)
    const iconKey = `${view.style}:${step}`
    if (iconKey !== this.lastIconKey) {
      tray.setImage(this.iconFor(view.style, step))
      this.lastIconKey = iconKey
    }
    tray.setToolTip(view.tooltip)
    if (view.ticking) this.startTicker()
    else this.stopTicker()
  }

  private createTray(): void {
    this.tray = new Tray(this.iconFor('work', 0))
    this.lastTitle = ''
    this.lastIconKey = ''
    // Build the menu when it opens, so its times are current.
    const open = () => this.tray?.popUpContextMenu(this.buildMenu())
    this.tray.on('click', open)
    this.tray.on('right-click', open)
  }

  private iconFor(style: TrayIconStyle, step: number): Electron.NativeImage {
    const key = `${style}:${step}`
    const cached = this.icons.get(key)
    if (cached) return cached
    const image = nativeImage.createFromBitmap(
      drawTrayRing(step / RING_STEPS, style, ICON_PIXELS),
      { width: ICON_PIXELS, height: ICON_PIXELS, scaleFactor: 2 }
    )
    // Template images follow the menu bar's light or dark appearance; the
    // amber break ring is the one deliberate colour.
    image.setTemplateImage(style !== 'break')
    if (this.icons.size > 4 * (RING_STEPS + 1)) this.icons.clear()
    this.icons.set(key, image)
    return image
  }

  private startTicker(): void {
    if (this.ticker) return
    this.ticker = setInterval(() => this.render(), 1000)
  }

  private stopTicker(): void {
    if (!this.ticker) return
    clearInterval(this.ticker)
    this.ticker = null
  }

  private buildMenu(): Menu {
    const template: MenuItemConstructorOptions[] = trayMenu(
      this.status,
      Date.now(),
      this.context
    ).map((entry) => {
      if (entry.type === 'separator') return { type: 'separator' }
      if (entry.type === 'header') return { label: entry.label, enabled: false }
      return { label: entry.label, click: () => this.run(entry.command) }
    })
    return Menu.buildFromTemplate(template)
  }

  private run(command: TrayCommand): void {
    const window = this.mainWindow()
    if (
      command.action === 'openMain' ||
      command.action === 'chooseGoal' ||
      command.action === 'openPlan'
    ) {
      if (window?.isMinimized()) window.restore()
      window?.show()
      window?.focus()
      if (command.action === 'chooseGoal')
        window?.webContents.send('tempo-desktop-command', 'start-focus')
      if (command.action === 'openPlan') window?.webContents.send('tempo-desktop-command', 'plan')
      return
    }
    window?.webContents.send('floating-focus-command', command)
  }
}
