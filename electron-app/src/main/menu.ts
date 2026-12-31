import { app, BrowserWindow, Menu, MenuItemConstructorOptions } from 'electron'

export type TempoDesktopCommand =
  | 'dashboard'
  | 'analysis'
  | 'plan'
  | 'settings'
  | 'toggle-sidebar'
  | 'start-focus'
  | 'pause-or-resume'
  | 'set-today-plan'
  | 'set-weekly-focus'
  | 'day-view-timeline'
  | 'day-view-hours'
  | 'day-view-week'
  | 'previous-day'
  | 'next-day'
  | 'go-to-today'
  | 'welcome'

function showMainWindow(getWindow: () => BrowserWindow | null) {
  const window = getWindow()
  if (!window) return
  if (window.isMinimized()) window.restore()
  if (!window.isVisible()) window.show()
  window.focus()
}

function sendCommand(getWindow: () => BrowserWindow | null, command: TempoDesktopCommand) {
  showMainWindow(getWindow)
  getWindow()?.webContents.send('tempo-desktop-command', command)
}

export function installTempoMenu(getWindow: () => BrowserWindow | null) {
  const command = (label: string, accelerator: string, value: TempoDesktopCommand): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => sendCommand(getWindow, value)
  })

  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Tempo',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        command('Settings…', 'Command+,', 'settings'),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        command('Start Focus Session…', 'Command+N', 'start-focus'),
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    {
      label: 'View',
      submenu: [
        command('Today', 'Command+1', 'dashboard'),
        command('Analysis', 'Command+2', 'analysis'),
        command('Settings', 'Command+3', 'settings'),
        command('Plan', 'Command+4', 'plan'),
        { type: 'separator' },
        command('Timeline', 'Command+Control+1', 'day-view-timeline'),
        command('Hours', 'Command+Control+2', 'day-view-hours'),
        command('Week', 'Command+Control+3', 'day-view-week'),
        { type: 'separator' },
        command('Toggle Sidebar', 'Command+Control+S', 'toggle-sidebar'),
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Go',
      submenu: [
        // Shown in the menu but handled by the page, so Command+arrow still
        // moves the caret while a text field has focus.
        { ...command('Previous Day', 'Command+Left', 'previous-day'), registerAccelerator: false },
        { ...command('Next Day', 'Command+Right', 'next-day'), registerAccelerator: false },
        command('Today', 'Command+T', 'go-to-today')
      ]
    },
    {
      label: 'Focus',
      submenu: [
        command('Start Focus Session…', 'Command+N', 'start-focus'),
        command('Set Today’s Plan…', 'Command+Alt+T', 'set-today-plan'),
        command('Set This Week’s Focus…', 'Command+Alt+W', 'set-weekly-focus'),
        { type: 'separator' },
        command('Pause or Resume', 'Command+Shift+P', 'pause-or-resume')
      ]
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }] },
    {
      label: 'Help',
      submenu: [
        { label: 'Welcome to Tempo', click: () => sendCommand(getWindow, 'welcome') },
        { role: 'toggleDevTools', visible: process.env.NODE_ENV === 'development' }
      ]
    }
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  if (process.platform === 'darwin') {
    app.dock?.setMenu(Menu.buildFromTemplate([
      { label: 'Show Tempo', click: () => showMainWindow(getWindow) },
      { label: 'Start Focus Session…', click: () => sendCommand(getWindow, 'start-focus') },
      { label: 'Pause or Resume', click: () => sendCommand(getWindow, 'pause-or-resume') }
    ]))
  }
}
