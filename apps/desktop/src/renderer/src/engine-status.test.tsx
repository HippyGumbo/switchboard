/** @vitest-environment jsdom */
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, type Mock } from 'vitest'
import type { ApiClient } from '@sb/api-client'
import type { ConnectionState, Health, SwitchboardBridge, WireEvent } from '@sb/api-contract'
import { useEngineStatus } from './engine-status'

const health = (schemaVersion: number): Health => ({
  version: '1.0.0',
  db: { status: 'ok', schemaVersion },
  github: { login: 'octocat' },
  lastCatchUpAt: null
})

function fakeBridge(initial: ConnectionState) {
  let listener: ((s: ConnectionState) => void) | undefined
  const bridge: SwitchboardBridge = {
    getState: () => Promise.resolve(initial),
    onState: (cb) => {
      listener = cb
      return () => (listener = undefined)
    },
    retry: () => {}
  }
  return { bridge, push: (s: ConnectionState) => listener?.(s) }
}

function fakeClients(getHealth: () => Promise<Health> = () => Promise.resolve(health(1))) {
  type Made = {
    conn: { port: number; token: string }
    emit: (e: WireEvent) => void
    close: () => void
    unsubscribe: Mock<() => void>
    subscribes: number
    client?: ApiClient
  }
  const made: Made[] = []
  const makeClient = (conn: { port: number; token: string }): ApiClient => {
    const entry: Made = {
      conn,
      emit: () => {},
      close: () => {},
      unsubscribe: vi.fn(),
      subscribes: 0
    }
    made.push(entry)
    const client: ApiClient = {
      getHealth,
      getInbox: () => Promise.reject(new Error('unused')),
      subscribe: (onEvent, onClose) => {
        entry.subscribes++
        entry.emit = onEvent
        entry.close = () => onClose?.()
        return entry.unsubscribe
      }
    }
    entry.client = client
    return client
  }
  return { made, makeClient }
}

const running = (port: number, token: string): ConnectionState => ({
  kind: 'running',
  port,
  token,
  login: 'octocat'
})

describe('useEngineStatus', () => {
  it('running state fetches health and shows connected', async () => {
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() =>
      expect(result.current).toMatchObject({ kind: 'connected', health: health(1) })
    )
    expect(made.map((m) => m.conn)).toEqual([{ port: 4000, token: 't1' }])
  })

  it('connected view carries the client it built', async () => {
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current.kind).toBe('connected'))
    expect(result.current).toHaveProperty('client', made[0]!.client)
  })

  it('health event updates the view without reload', async () => {
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current.kind).toBe('connected'))
    act(() => made[0]!.emit({ type: 'engine.health', health: health(2) }))
    expect(result.current).toMatchObject({ kind: 'connected', health: health(2) })
    expect(made).toHaveLength(1)
  })

  it('new port and token after restart creates a new client and closes the old one', async () => {
    const { bridge, push } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current.kind).toBe('connected'))
    act(() => made[0]!.close())
    expect(result.current).toEqual({ kind: 'reconnecting' })
    act(() => push(running(5000, 't2')))
    await waitFor(() => expect(result.current.kind).toBe('connected'))
    expect(made.map((m) => m.conn)).toEqual([
      { port: 4000, token: 't1' },
      { port: 5000, token: 't2' }
    ])
    expect(made[0]!.unsubscribe).toHaveBeenCalled()
    expect(made[1]!.unsubscribe).not.toHaveBeenCalled()
  })

  it('socket close with the same port and token retries and reconnects', async () => {
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current.kind).toBe('connected'))

    act(() => made[0]!.close())
    expect(result.current).toEqual({ kind: 'reconnecting' })

    await waitFor(() => expect(result.current.kind).toBe('connected'), { timeout: 3000 })
    expect(made).toHaveLength(1)
    expect(made[0]!.subscribes).toBe(2)
  })

  it('socket close after a health event still shows reconnecting', async () => {
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current.kind).toBe('connected'))
    act(() => made[0]!.emit({ type: 'engine.health', health: health(2) }))

    act(() => made[0]!.close())

    expect(result.current).toEqual({ kind: 'reconnecting' })
  })

  it('a late initial health response does not overwrite a newer event', async () => {
    let resolveHealth: (h: Health) => void = () => {}
    const { bridge } = fakeBridge(running(4000, 't1'))
    const { made, makeClient } = fakeClients(
      () => new Promise((resolve) => (resolveHealth = resolve))
    )
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(made).toHaveLength(1))

    act(() => made[0]!.emit({ type: 'engine.health', health: health(2) }))
    await act(async () => resolveHealth(health(1)))

    expect(result.current).toMatchObject({ kind: 'connected', health: health(2) })
  })

  it('waiting state maps to waiting', async () => {
    const { bridge, push } = fakeBridge({ kind: 'starting' })
    const { makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() => expect(result.current).toEqual({ kind: 'starting' }))
    act(() => push({ kind: 'waiting' }))
    expect(result.current).toEqual({ kind: 'waiting' })
  })

  it('error state maps to error with reason', async () => {
    const { bridge } = fakeBridge({ kind: 'error', reason: 'gh not signed in' })
    const { makeClient } = fakeClients()
    const { result } = renderHook(() => useEngineStatus(bridge, makeClient))
    await waitFor(() =>
      expect(result.current).toEqual({ kind: 'error', reason: 'gh not signed in' })
    )
  })
})
