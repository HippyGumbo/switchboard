import type { ConnectionState, EngineToMain, MainToEngine } from '@sb/api-contract'
import { describe, expect, it } from 'vitest'
import { CRASH_REASON, createSupervisor, type EngineHandle } from './supervisor'

interface FakeHandle extends EngineHandle {
  sent: MainToEngine[]
  killed: boolean
  emit(m: EngineToMain): void
  exit(code: number): void
}

function fakeHandle(): FakeHandle {
  const messageCbs: ((m: EngineToMain) => void)[] = []
  const exitCbs: ((code: number) => void)[] = []
  const handle: FakeHandle = {
    sent: [],
    killed: false,
    onMessage: (cb) => messageCbs.push(cb),
    onExit: (cb) => exitCbs.push(cb),
    send: (m) => handle.sent.push(m),
    kill: () => {
      handle.killed = true
    },
    emit: (m) => messageCbs.forEach((cb) => cb(m)),
    exit: (code) => exitCbs.forEach((cb) => cb(code))
  }
  return handle
}

function setup() {
  const handles: FakeHandle[] = []
  const states: ConnectionState[] = []
  let clock = 0
  const supervisor = createSupervisor({
    launch: () => {
      const h = fakeHandle()
      handles.push(h)
      return h
    },
    now: () => clock,
    onState: (s) => states.push(s)
  })
  return {
    supervisor,
    handles,
    states,
    last: () => handles[handles.length - 1]!,
    advance: (ms: number) => {
      clock += ms
    }
  }
}

const ready: EngineToMain = { type: 'ready', port: 4100, token: 't', login: 'octocat' }

describe('createSupervisor', () => {
  it('ready message → running state', () => {
    const t = setup()
    t.supervisor.start()
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
    t.last().emit(ready)
    expect(t.supervisor.state).toEqual({
      kind: 'running',
      port: 4100,
      token: 't',
      login: 'octocat'
    })
    expect(t.states.map((s) => s.kind)).toEqual(['starting', 'running'])
  })

  it('waiting message → waiting state, and retry sends retry-now', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit({ type: 'waiting-for-github', nextRetryInMs: 5000 })
    expect(t.supervisor.state).toEqual({ kind: 'waiting' })
    t.supervisor.retry()
    expect(t.last().sent).toEqual([{ type: 'retry-now' }])
    expect(t.handles).toHaveLength(1)
  })

  it('unexpected exit restarts the engine', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit(ready)
    t.last().exit(1)
    expect(t.handles).toHaveLength(2)
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('fourth crash within 60s → error, no relaunch', () => {
    const t = setup()
    t.supervisor.start()
    for (let i = 0; i < 3; i++) {
      t.advance(1000)
      t.last().exit(1)
    }
    expect(t.handles).toHaveLength(4)
    t.advance(1000)
    t.last().exit(1)
    expect(t.handles).toHaveLength(4)
    expect(t.supervisor.state).toEqual({ kind: 'error', reason: CRASH_REASON })
  })

  it('crashes spread over more than 60s keep restarting', () => {
    const t = setup()
    t.supervisor.start()
    for (let i = 0; i < 6; i++) {
      t.advance(25_000)
      t.last().exit(1)
    }
    expect(t.handles).toHaveLength(7)
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('gh-auth failure → error with reason, no restart', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit({ type: 'gh-auth-failed', reason: 'gh not logged in' })
    t.last().exit(78)
    expect(t.handles).toHaveLength(1)
    expect(t.supervisor.state).toEqual({ kind: 'error', reason: 'gh not logged in' })
  })

  it('retry from error relaunches', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit({ type: 'gh-auth-failed', reason: 'token rejected' })
    t.last().exit(78)
    t.supervisor.retry()
    expect(t.handles).toHaveLength(2)
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('retry from crash error clears restart history', () => {
    const t = setup()
    t.supervisor.start()
    for (let i = 0; i < 4; i++) t.last().exit(1)
    expect(t.supervisor.state).toEqual({ kind: 'error', reason: CRASH_REASON })
    t.supervisor.retry()
    t.last().exit(1)
    expect(t.handles).toHaveLength(6)
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('resume from error relaunches', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit({ type: 'gh-auth-failed', reason: 'gh not installed' })
    t.last().exit(78)
    t.supervisor.resume()
    expect(t.handles).toHaveLength(2)
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('resume while running sends resume to the engine', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit(ready)
    t.supervisor.resume()
    expect(t.last().sent).toEqual([{ type: 'resume' }])
  })

  it('resume while waiting sends resume to the engine', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit({ type: 'waiting-for-github', nextRetryInMs: 5000 })
    t.supervisor.resume()
    expect(t.last().sent).toEqual([{ type: 'resume' }])
  })

  it('retry or resume while starting launches nothing', () => {
    const t = setup()
    t.supervisor.start()
    t.supervisor.retry()
    t.supervisor.resume()
    expect(t.handles).toHaveLength(1)
    expect(t.last().sent).toEqual([])
    expect(t.supervisor.state).toEqual({ kind: 'starting' })
  })

  it('retry while running is ignored', () => {
    const t = setup()
    t.supervisor.start()
    t.last().emit(ready)
    t.supervisor.retry()
    expect(t.handles).toHaveLength(1)
    expect(t.last().sent).toEqual([])
  })

  it.each([
    ['starting', () => {}],
    ['waiting', (h: FakeHandle) => h.emit({ type: 'waiting-for-github', nextRetryInMs: 5000 })]
  ])('stop while %s does not restart', async (_, prepare) => {
    const t = setup()
    t.supervisor.start()
    prepare(t.last())
    const stopped = t.supervisor.stop()
    expect(t.last().killed).toBe(true)
    t.last().exit(1)
    await expect(stopped).resolves.toBeUndefined()
    expect(t.handles).toHaveLength(1)
  })
})
