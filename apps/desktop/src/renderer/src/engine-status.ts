import { useEffect, useState } from 'react'
import { createApiClient } from '@sb/api-client'
import type { ConnectionState, Health, SwitchboardBridge } from '@sb/api-contract'

export type EngineView =
  | { kind: 'starting' }
  | { kind: 'waiting' }
  | { kind: 'error'; reason: string }
  | { kind: 'connected'; health: Health }
  | { kind: 'reconnecting' }

type LiveView = Extract<EngineView, { kind: 'connected' | 'reconnecting' }>

/**
 * Follows the engine's connection state from the bridge and, while it is running, the engine's
 * health over the API. A new port or token closes the old subscription and builds a new client.
 */
export function useEngineStatus(
  bridge: SwitchboardBridge,
  makeClient: typeof createApiClient = createApiClient
): EngineView {
  const [state, setState] = useState<ConnectionState>({ kind: 'starting' })
  const [live, setLive] = useState<{ key: string; view: LiveView }>()

  useEffect(() => {
    let pushed = false
    const unsubscribe = bridge.onState((s) => {
      pushed = true
      setState(s)
    })
    void bridge.getState().then((s) => {
      if (!pushed) setState(s)
    })
    return unsubscribe
  }, [bridge])

  const port = state.kind === 'running' ? state.port : undefined
  const token = state.kind === 'running' ? state.token : undefined
  const key = `${port}:${token}`

  useEffect(() => {
    if (port === undefined || token === undefined) return
    const client = makeClient({ port, token })
    let closed = false
    const show = (view: LiveView) => {
      if (!closed) setLive({ key, view })
    }
    const unsubscribe = client.subscribe(
      (e) => show({ kind: 'connected', health: e.health }),
      () => show({ kind: 'reconnecting' })
    )
    client.getHealth().then(
      (health) => show({ kind: 'connected', health }),
      () => show({ kind: 'reconnecting' })
    )
    return () => {
      closed = true
      unsubscribe()
    }
  }, [port, token, key, makeClient])

  if (state.kind !== 'running') return state
  return live?.key === key ? live.view : { kind: 'starting' }
}
