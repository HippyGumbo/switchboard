import { useEffect, useState } from 'react'
import { createApiClient, type ApiClient } from '@sb/api-client'
import type { ConnectionState, Health, SwitchboardBridge } from '@sb/api-contract'

export type EngineView =
  | { kind: 'starting' }
  | { kind: 'waiting' }
  | { kind: 'error'; reason: string }
  | { kind: 'connected'; health: Health; client: ApiClient }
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
    return followHealth(client, (view) => setLive({ key, view }))
  }, [port, token, key, makeClient])

  if (state.kind !== 'running') return state
  return live?.key === key ? live.view : { kind: 'starting' }
}

/**
 * Shows the engine's health from its events, reconnecting with backoff after a failure. Once an
 * event or a failure is shown, an attempt's initial health result is stale. Returns the cleanup.
 */
function followHealth(client: ApiClient, setView: (view: LiveView) => void): () => void {
  let closed = false
  let retries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let unsubscribe = () => {}
  const show = (view: LiveView) => {
    if (!closed) setView(view)
  }
  const connect = () => {
    let failed = false
    let shown = false
    const fail = () => {
      if (closed || failed) return
      failed = shown = true
      unsubscribe()
      show({ kind: 'reconnecting' })
      timer = setTimeout(connect, Math.min(1_000 * 2 ** retries++, 30_000))
    }
    unsubscribe = client.subscribe((e) => {
      if (e.type !== 'engine.health') return
      shown = true
      retries = 0
      show({ kind: 'connected', health: e.health, client })
    }, fail)
    client.getHealth().then(
      (health) => {
        if (shown) return
        retries = 0
        show({ kind: 'connected', health, client })
      },
      () => {
        if (!shown) fail()
      }
    )
  }
  connect()
  return () => {
    closed = true
    clearTimeout(timer)
    unsubscribe()
  }
}
