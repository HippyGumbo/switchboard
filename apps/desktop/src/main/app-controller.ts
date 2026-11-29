import type { ConnectionState } from '@sb/api-contract'
import { effectiveStartAtLogin, type Settings } from './login-item'
import type { Supervisor } from './supervisor'
import { trayMenu, trayTooltip, type TrayItem, type TrayItemId } from './tray-model'

export interface ControllerDeps {
  window: { show(): void; hide(): void; focus(): void }
  tray: { render(items: TrayItem[], tooltip: string): void }
  loginItem: { set(enabled: boolean): void }
  settings: { read(): Settings; write(s: Settings): void }
  supervisor: Supervisor
  sendStateToRenderer(s: ConnectionState): void
  isPackaged: boolean
  launchedAtLogin: boolean
  exit(): void
}

export interface AppController {
  init(): void
  onState(s: ConnectionState): void
  onWindowClose(): 'hide' | 'allow'
  onTrayClick(): void
  onMenu(id: TrayItemId): void
  onSecondInstance(): void
  onResume(): void
  quit(): Promise<void>
}

/**
 * App lifecycle without Electron: keeps the tray in step with the engine state, hides the window
 * on close instead of quitting, owns the start-at-login setting (registered on the first packaged
 * run and on toggle) and stops the supervisor before exiting.
 */
export function createAppController(deps: ControllerDeps): AppController {
  let startAtLogin = false
  let quitting: Promise<void> | undefined

  const render = (s: ConnectionState) => deps.tray.render(trayMenu(s, startAtLogin), trayTooltip(s))

  const showWindow = () => {
    deps.window.show()
    deps.window.focus()
  }

  const toggleStartAtLogin = () => {
    startAtLogin = !startAtLogin
    deps.settings.write({ ...deps.settings.read(), startAtLogin })
    if (deps.isPackaged) deps.loginItem.set(startAtLogin)
    render(deps.supervisor.state)
  }

  const quit = () => {
    quitting ??= deps.supervisor.stop().then(() => deps.exit())
    return quitting
  }

  return {
    /** Registers at login only on the first packaged run, so a later OS opt-out is not undone. */
    init: () => {
      const settings = deps.settings.read()
      startAtLogin = effectiveStartAtLogin(settings, deps.isPackaged)
      if (deps.isPackaged && settings.startAtLogin === undefined) {
        deps.loginItem.set(startAtLogin)
        deps.settings.write({ ...settings, startAtLogin })
      }
      render(deps.supervisor.state)
      if (!deps.launchedAtLogin) deps.window.show()
      deps.supervisor.start()
    },
    onState: (s) => {
      render(s)
      deps.sendStateToRenderer(s)
    },
    onWindowClose: () => {
      if (quitting) return 'allow'
      deps.window.hide()
      return 'hide'
    },
    onTrayClick: showWindow,
    onMenu: (id) => {
      if (id === 'open') showWindow()
      else if (id === 'start-at-login') toggleStartAtLogin()
      else if (id === 'retry' || id === 'retry-now') deps.supervisor.retry()
      else void quit()
    },
    onSecondInstance: showWindow,
    onResume: () => deps.supervisor.resume(),
    quit
  }
}
