import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Logger } from '@sb/kernel'
import type { SyncOutcome } from '@sb/tracking'
import { createGitHubPoller } from './poller'

const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const clock = { now: () => new Date(Date.now()) }
const OK: SyncOutcome = { ok: true }

const slowSync = (durationMs: number, starts: number[]) =>
  vi.fn(async (): Promise<SyncOutcome> => {
    starts.push(Date.now())
    await new Promise((resolve) => setTimeout(resolve, durationMs))
    return OK
  })

describe('createGitHubPoller', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('syncs again 60 s after a sync finishes', async () => {
    const starts: number[] = []
    const poller = createGitHubPoller({ sync: slowSync(5_000, starts), clock, logger })
    void poller.syncNow()
    await vi.advanceTimersByTimeAsync(64_999)
    expect(starts).toEqual([0])
    await vi.advanceTimersByTimeAsync(1)
    expect(starts).toEqual([0, 65_000])
    await vi.advanceTimersByTimeAsync(5_000)
    await poller.stop()
  })

  it('the timer restarts from a requested sync', async () => {
    const starts: number[] = []
    const poller = createGitHubPoller({ sync: slowSync(5_000, starts), clock, logger })
    void poller.syncNow()
    await vi.advanceTimersByTimeAsync(30_000)
    void poller.syncNow()
    await vi.advanceTimersByTimeAsync(5_000 + 60_000)
    expect(starts).toEqual([0, 30_000, 95_000])
    await vi.advanceTimersByTimeAsync(5_000)
    await poller.stop()
  })

  it('one sync at a time, with one follow-up', async () => {
    let active = 0
    let maxActive = 0
    const sync = vi.fn(async (): Promise<SyncOutcome> => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      active -= 1
      return OK
    })
    const poller = createGitHubPoller({ sync, clock, logger })
    const calls = [poller.syncNow(), poller.syncNow(), poller.syncNow()]
    await vi.advanceTimersByTimeAsync(2_000)
    await Promise.all(calls)
    expect(sync).toHaveBeenCalledTimes(2)
    expect(maxActive).toBe(1)
    await poller.stop()
  })

  it('keeps polling after a failure', async () => {
    const sync = vi
      .fn<() => Promise<SyncOutcome>>()
      .mockResolvedValueOnce({ ok: false, failure: { reason: 'GitHub unreachable' } })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(OK)
    const poller = createGitHubPoller({ sync, clock, logger })
    await poller.syncNow()
    expect(sync).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sync).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(sync).toHaveBeenCalledTimes(3)
    await poller.stop()
  })

  it('waits for the rate-limit reset', async () => {
    const starts: number[] = []
    const sync = vi.fn(async (): Promise<SyncOutcome> => {
      starts.push(Date.now())
      if (starts.length > 1) return OK
      return {
        ok: false,
        failure: { reason: 'rate limited', retryAt: new Date(Date.now() + 300_000).toISOString() }
      }
    })
    const poller = createGitHubPoller({ sync, clock, logger })
    await poller.syncNow()
    await vi.advanceTimersByTimeAsync(60_000)
    const requested = poller.syncNow()
    await vi.advanceTimersByTimeAsync(239_999)
    expect(starts).toEqual([0])
    await vi.advanceTimersByTimeAsync(1)
    await requested
    expect(starts).toEqual([0, 300_000])
    await poller.stop()
  })

  it('stop ends a rate-limit wait without running another sync', async () => {
    const sync = vi.fn(async (): Promise<SyncOutcome> => ({
      ok: false,
      failure: { reason: 'rate limited', retryAt: new Date(Date.now() + 300_000).toISOString() }
    }))
    const poller = createGitHubPoller({ sync, clock, logger })
    await poller.syncNow()
    const requested = poller.syncNow()
    await vi.advanceTimersByTimeAsync(1_000)
    await poller.stop()
    await requested
    await vi.advanceTimersByTimeAsync(600_000)
    expect(sync).toHaveBeenCalledTimes(1)
  })

  it('stop clears the timer and waits for the running sync', async () => {
    const starts: number[] = []
    const poller = createGitHubPoller({ sync: slowSync(5_000, starts), clock, logger })
    void poller.syncNow()
    await vi.advanceTimersByTimeAsync(1_000)
    let stopped = false
    const stopping = poller.stop().then(() => {
      stopped = true
    })
    await vi.advanceTimersByTimeAsync(3_999)
    expect(stopped).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await stopping
    await vi.advanceTimersByTimeAsync(120_000)
    expect(starts).toEqual([0])
  })
})
