import { describe, expect, it } from 'vitest'
import { trayMenu, trayTooltip } from './tray-model'

const running = { kind: 'running', port: 4100, token: 't', login: 'octocat' } as const

describe('trayMenu', () => {
  it('running menu has Open, Start at login, Quit', () => {
    expect(trayMenu(running, true)).toEqual([
      { id: 'open', label: 'Open Switchboard' },
      { id: 'start-at-login', label: 'Start at login', checked: true },
      { id: 'quit', label: 'Quit' }
    ])
  })

  it('error menu adds Retry', () => {
    const items = trayMenu({ kind: 'error', reason: 'x' }, false)
    expect(items.map((i) => i.id)).toEqual(['open', 'retry', 'start-at-login', 'quit'])
    expect(items[1]!.label).toBe('Retry')
  })

  it('waiting menu adds Retry now', () => {
    const items = trayMenu({ kind: 'waiting' }, false)
    expect(items.map((i) => i.id)).toEqual(['open', 'retry-now', 'start-at-login', 'quit'])
    expect(items[1]!.label).toBe('Retry now')
  })
})

describe('trayTooltip', () => {
  it('tooltip per state', () => {
    expect(trayTooltip(running)).toBe('Switchboard — signed in as octocat')
    expect(trayTooltip({ kind: 'starting' })).toBe('Switchboard — starting')
    expect(trayTooltip({ kind: 'waiting' })).toBe('Switchboard — waiting for GitHub')
    expect(trayTooltip({ kind: 'error', reason: 'gh not installed' })).toBe(
      'Switchboard — gh not installed'
    )
  })
})
