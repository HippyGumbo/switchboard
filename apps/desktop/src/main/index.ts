import { app, BrowserWindow, ipcMain, Menu, nativeImage, powerMonitor, shell, Tray } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createAppController, type AppController } from './app-controller'
import { launchEngine } from './engine-launcher'
import { externalLinkHandler } from './external-links'
import { launchedAtLogin, type Settings } from './login-item'
import { createSupervisor } from './supervisor'

function settingsStore(): { read(): Settings; write(s: Settings): void } {
  const file = join(app.getPath('userData'), 'settings.json')
  return {
    read: () => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
        return typeof parsed === 'object' && parsed !== null ? parsed : {}
      } catch {
        return {}
      }
    },
    write: (s) => writeFileSync(file, JSON.stringify(s))
  }
}

function engineEnv(): Record<string, string> {
  const env = {
    ...process.env,
    SB_DATA_DIR: app.getPath('userData'),
    SB_APP_VERSION: app.getVersion()
  }
  return Object.fromEntries(
    Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined)
  )
}

/** The main window, loaded but hidden; `show` before it is ready shows it once it is. */
function createWindow(): { win: BrowserWindow; show: () => void } {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })
  win.webContents.setWindowOpenHandler(externalLinkHandler(shell.openExternal))
  let ready = false
  let showWhenReady = false
  win.once('ready-to-show', () => {
    ready = true
    if (showWhenReady) win.show()
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  const show = () => {
    if (!ready) {
      showWhenReady = true
      return
    }
    if (win.isMinimized()) win.restore()
    win.show()
  }
  return { win, show }
}

function start(): void {
  const { win, show } = createWindow()
  const entry = app.isPackaged
    ? join(app.getAppPath(), 'engine/main.cjs')
    : join(app.getAppPath(), '../engine/dist/main.cjs')
  const supervisor = createSupervisor({
    launch: () => launchEngine({ entry, env: engineEnv(), packaged: app.isPackaged }),
    now: Date.now,
    onState: (s) => controller.onState(s)
  })

  const tray = new Tray(nativeImage.createFromPath(join(app.getAppPath(), 'resources/tray.png')))
  const controller: AppController = createAppController({
    window: {
      show,
      hide: () => win.hide(),
      focus: () => win.focus()
    },
    tray: {
      render: (items, tooltip) => {
        tray.setToolTip(tooltip)
        tray.setContextMenu(
          Menu.buildFromTemplate(
            items.map((i) => ({
              label: i.label,
              type: i.checked === undefined ? 'normal' : 'checkbox',
              checked: i.checked,
              click: () => controller.onMenu(i.id)
            }))
          )
        )
      }
    },
    loginItem: {
      set: (enabled) => app.setLoginItemSettings({ openAtLogin: enabled, args: ['--hidden'] })
    },
    settings: settingsStore(),
    supervisor,
    sendStateToRenderer: (s) => win.webContents.send('engine:state', s),
    isPackaged: app.isPackaged,
    launchedAtLogin: launchedAtLogin(process.argv, app.getLoginItemSettings().wasOpenedAtLogin),
    exit: () => app.exit()
  })

  win.on('close', (e) => {
    if (controller.onWindowClose() === 'hide') e.preventDefault()
  })
  tray.on('click', () => controller.onTrayClick())
  app.on('second-instance', () => controller.onSecondInstance())
  powerMonitor.on('resume', () => controller.onResume())
  ipcMain.handle('engine:get-state', () => supervisor.state)
  ipcMain.on('engine:retry', () => controller.onMenu('retry'))
  app.on('before-quit', (e) => {
    e.preventDefault()
    void controller.quit()
  })

  controller.init()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.whenReady().then(start)
}
