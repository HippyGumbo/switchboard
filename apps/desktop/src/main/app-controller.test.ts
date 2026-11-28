import type { ConnectionState } from '@sb/api-contract'
import { describe, expect, it } from 'vitest'
import { createAppController } from './app-controller'
import type { Settings } from './login-item'
import type { Supervisor } from './supervisor'
import type { TrayItem } from './tray-model'

function setup(
  opts: { isPackaged?: boolean; launchedAtLogin?: boolean; settings?: Settings } = {}
) {
  const calls: string[] = []
  const loginItem: boolean[] = []
  const renders: { items: TrayItem[]; tooltip: string }[] = []
  const sent: ConnectionState[] = []
  let stored: Settings = opts.settings ?? {}
  let finishStop = () => {}
  const supervisor: Supervisor = {
    start: () => calls.push('start'),
    retry: () => calls.push('retry'),
    resume: () => calls.push('resume'),
    stop: () => {
      calls.push('stop')
      return new Promise((resolve) => (finishStop = resolve))
    },
    state: { kind: 'starting' }
  }
  const controller = createAppController({
    window: {
      show: () => calls.push('show'),
      hide: () => calls.push('hide'),
      focus: () => calls.push('focus')
    },
    tray: { render: (items, tooltip) => renders.push({ items, tooltip }) },
    loginItem: { set: (enabled) => loginItem.push(enabled) },
    settings: {
      read: () => stored,
      write: (s) => {
        stored = s
      }
    },
    supervisor,
    sendStateToRenderer: (s) => sent.push(s),
    isPackaged: opts.isPackaged ?? true,
    launchedAtLogin: opts.launchedAtLogin ?? false,
    exit: () => calls.push('exit')
  })
  const lastRender = () => renders[renders.length - 1]!
  return {
    controller,
    calls,
    loginItem,
    sent,
    lastRender,
    stored: () => stored,
    finishStop: () => finishStop(),
    checked: () => lastRender().items.find((i) => i.id === 'start-at-login')!.checked
  }
}

describe('createAppController', () => {
  it('init registers the login item on first packaged run and checks the box', () => {
    const t = setup()
    t.controller.init()
    expect(t.loginItem).toEqual([true])
    expect(t.stored()).toEqual({ startAtLogin: true })
    expect(t.checked()).toBe(true)
    expect(t.calls).toContain('start')
  })

  it('later packaged launches leave the login item alone', () => {
    const t = setup({ settings: { startAtLogin: true } })
    t.controller.init()
    expect(t.loginItem).toEqual([])
    expect(t.checked()).toBe(true)
  })

  it('init in dev does not register', () => {
    const t = setup({ isPackaged: false })
    t.controller.init()
    expect(t.loginItem).toEqual([])
    expect(t.checked()).toBe(false)
  })

  it('unchecking start at login unregisters and persists false', () => {
    const t = setup()
    t.controller.init()
    t.controller.onMenu('start-at-login')
    expect(t.loginItem).toEqual([true, false])
    expect(t.stored()).toEqual({ startAtLogin: false })
    expect(t.checked()).toBe(false)
  })

  it('checking start at login registers again', () => {
    const t = setup({ settings: { startAtLogin: false } })
    t.controller.init()
    t.controller.onMenu('start-at-login')
    expect(t.loginItem).toEqual([true])
    expect(t.stored()).toEqual({ startAtLogin: true })
    expect(t.checked()).toBe(true)
  })

  it('launched at login keeps the window hidden', () => {
    const t = setup({ launchedAtLogin: true })
    t.controller.init()
    expect(t.calls).not.toContain('show')
  })

  it('manual launch shows the window', () => {
    const t = setup()
    t.controller.init()
    expect(t.calls).toContain('show')
  })

  it('closing the window hides it while the supervisor keeps running', () => {
    const t = setup()
    t.controller.init()
    expect(t.controller.onWindowClose()).toBe('hide')
    expect(t.calls).toContain('hide')
    expect(t.calls).not.toContain('stop')
  })

  it('tray click and Open show and focus the window', () => {
    const t = setup({ launchedAtLogin: true })
    t.controller.init()
    t.controller.onTrayClick()
    expect(t.calls.slice(-2)).toEqual(['show', 'focus'])
    t.controller.onMenu('open')
    expect(t.calls.slice(-4)).toEqual(['show', 'focus', 'show', 'focus'])
  })

  it('Quit stops the supervisor then exits', async () => {
    const t = setup()
    t.controller.init()
    t.controller.onMenu('quit')
    const second = t.controller.quit()
    expect(t.calls.filter((c) => c === 'stop')).toHaveLength(1)
    expect(t.calls).not.toContain('exit')
    t.finishStop()
    await second
    expect(t.calls.slice(-2)).toEqual(['stop', 'exit'])
    expect(t.calls.filter((c) => c === 'exit')).toHaveLength(1)
  })

  it('second instance shows and focuses the window', () => {
    const t = setup({ launchedAtLogin: true })
    t.controller.init()
    t.controller.onSecondInstance()
    expect(t.calls.slice(-2)).toEqual(['show', 'focus'])
  })

  it('resume forwards to the supervisor', () => {
    const t = setup()
    t.controller.init()
    t.controller.onResume()
    expect(t.calls).toContain('resume')
  })

  it('state change re-renders tray and notifies the renderer', () => {
    const t = setup()
    t.controller.init()
    t.controller.onState({ kind: 'waiting' })
    expect(t.lastRender().tooltip).toBe('Switchboard — waiting for GitHub')
    expect(t.lastRender().items.map((i) => i.id)).toContain('retry-now')
    expect(t.sent).toEqual([{ kind: 'waiting' }])
  })

  it('Retry and Retry now menu items call supervisor.retry', () => {
    const t = setup()
    t.controller.init()
    t.controller.onMenu('retry')
    t.controller.onMenu('retry-now')
    expect(t.calls.filter((c) => c === 'retry')).toHaveLength(2)
  })
})
