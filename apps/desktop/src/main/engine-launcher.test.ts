import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const child = vi.hoisted(() => ({ current: undefined as unknown }))

vi.mock('electron', () => ({ utilityProcess: {} }))
vi.mock('node:child_process', () => ({ fork: () => child.current }))

const { launchEngine } = await import('./engine-launcher')

function fakeChild(pid: number | undefined) {
  return Object.assign(new EventEmitter(), { pid, send: vi.fn(), kill: vi.fn() })
}

function launchDev(pid: number | undefined) {
  const c = fakeChild(pid)
  child.current = c
  const handle = launchEngine({ entry: 'main.cjs', env: {}, packaged: false })
  const exits: number[] = []
  handle.onExit((code) => exits.push(code))
  return { c, handle, exits }
}

describe('launchEngine (dev)', () => {
  it('reports a spawn failure as one exit with code 1', () => {
    const { c, exits } = launchDev(undefined)
    c.emit('error', new Error('spawn node ENOENT'))
    c.emit('exit', null)
    expect(exits).toEqual([1])
  })

  it('ignores errors after spawn and reports the real exit once', () => {
    const { c, exits } = launchDev(1234)
    c.emit('error', new Error('channel closed'))
    c.emit('exit', 0)
    expect(exits).toEqual([0])
  })

  it('passes a callback to send so a closed channel does not emit error', () => {
    const { c, handle } = launchDev(1234)
    handle.send({ type: 'resume' })
    expect(c.send).toHaveBeenCalledWith({ type: 'resume' }, expect.any(Function))
  })
})
