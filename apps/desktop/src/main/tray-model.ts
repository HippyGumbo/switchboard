import type { ConnectionState } from '@sb/api-contract'

export type TrayItemId = 'open' | 'start-at-login' | 'retry' | 'retry-now' | 'quit'

export interface TrayItem {
  id: TrayItemId
  label: string
  checked?: boolean
}

/** Tray menu items for the connection state; error adds Retry and waiting adds Retry now. */
export function trayMenu(state: ConnectionState, startAtLogin: boolean): TrayItem[] {
  const items: TrayItem[] = [{ id: 'open', label: 'Open Switchboard' }]
  if (state.kind === 'error') items.push({ id: 'retry', label: 'Retry' })
  if (state.kind === 'waiting') items.push({ id: 'retry-now', label: 'Retry now' })
  items.push({ id: 'start-at-login', label: 'Start at login', checked: startAtLogin })
  items.push({ id: 'quit', label: 'Quit' })
  return items
}

/** Tray tooltip describing the connection state. */
export function trayTooltip(state: ConnectionState): string {
  switch (state.kind) {
    case 'running':
      return `Switchboard — signed in as ${state.login}`
    case 'starting':
      return 'Switchboard — starting'
    case 'waiting':
      return 'Switchboard — waiting for GitHub'
    case 'error':
      return `Switchboard — ${state.reason}`
  }
}
