import type { ConnectionState, EngineToMain, MainToEngine } from '@sb/api-contract'

export interface EngineHandle {
  onMessage(cb: (m: EngineToMain) => void): void
  onExit(cb: (code: number) => void): void
  send(m: MainToEngine): void
  kill(): void
}

export interface Supervisor {
  start(): void
  retry(): void
  resume(): void
  stop(): Promise<void>
  readonly state: ConnectionState
}

export const RESTART_LIMIT = 3,
  RESTART_WINDOW_MS = 60_000
export const CRASH_REASON = 'Engine stopped after repeated crashes'

function killAndWait(h: EngineHandle): Promise<void> {
  return new Promise((resolve) => {
    h.onExit(() => resolve())
    h.kill()
  })
}

function stateOf(m: Exclude<EngineToMain, { type: 'gh-auth-failed' }>): ConnectionState {
  return m.type === 'ready'
    ? { kind: 'running', port: m.port, token: m.token, login: m.login }
    : { kind: 'waiting' }
}

/**
 * Keeps one engine process alive and tracks its connection state: restarts it after a crash
 * unless it crashed more than RESTART_LIMIT times within RESTART_WINDOW_MS, and never restarts
 * after a gh-auth failure or once stopping.
 */
export function createSupervisor(deps: {
  launch: () => EngineHandle
  now: () => number
  onState: (s: ConnectionState) => void
}): Supervisor {
  let state: ConnectionState = { kind: 'starting' }
  let handle: EngineHandle | undefined
  let crashes: number[] = []
  let stopping = false

  const setState = (s: ConnectionState) => {
    state = s
    deps.onState(s)
  }

  const onCrash = () => {
    const now = deps.now()
    crashes = crashes.filter((t) => now - t < RESTART_WINDOW_MS)
    if (crashes.length >= RESTART_LIMIT) return setState({ kind: 'error', reason: CRASH_REASON })
    crashes.push(now)
    start()
  }

  const start = () => {
    if (stopping) return
    const h = deps.launch()
    handle = h
    let authFailure: string | undefined
    setState({ kind: 'starting' })
    h.onMessage((m) => {
      if (m.type === 'gh-auth-failed') authFailure = m.reason
      else setState(stateOf(m))
    })
    h.onExit(() => {
      handle = undefined
      if (stopping) return
      if (authFailure) setState({ kind: 'error', reason: authFailure })
      else onCrash()
    })
  }

  const retry = () => {
    if (state.kind === 'error') {
      crashes = []
      start()
    } else if (state.kind === 'waiting') {
      handle?.send({ type: 'retry-now' })
    }
  }

  return {
    start,
    retry,
    resume: () => {
      if (state.kind === 'error') retry()
      else if (state.kind === 'running' || state.kind === 'waiting')
        handle?.send({ type: 'resume' })
    },
    stop: () => {
      stopping = true
      return handle ? killAndWait(handle) : Promise.resolve()
    },
    get state() {
      return state
    }
  }
}
