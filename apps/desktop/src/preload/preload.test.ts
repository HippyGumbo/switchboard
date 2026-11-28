import { describe, expect, it, vi } from 'vitest'
import type { SwitchboardBridge } from '@sb/api-contract'

const { exposed, send } = vi.hoisted(() => ({ exposed: new Map<string, unknown>(), send: vi.fn() }))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: unknown) => exposed.set(key, api) },
  ipcRenderer: { send, invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }
}))

await import('./index')

describe('preload', () => {
  it("exposes only getState, onState and retry under 'switchboard'", () => {
    expect([...exposed.keys()]).toEqual(['switchboard'])
    expect(Object.keys(exposed.get('switchboard') as object).sort()).toEqual([
      'getState',
      'onState',
      'retry'
    ])
  })

  it('retry sends engine:retry', () => {
    ;(exposed.get('switchboard') as SwitchboardBridge).retry()
    expect(send).toHaveBeenCalledWith('engine:retry')
  })
})
