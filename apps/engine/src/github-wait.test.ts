import type { GitHubCheckFailure } from '@sb/github-octokit'
import { err, ok, type Result } from '@sb/kernel'
import { describe, expect, it, vi } from 'vitest'
import { createWaker, waitForGitHub, type Waker } from './github-wait'

function fakeWaker(): Waker & { sleeps: number[] } {
  const sleeps: number[] = []
  return {
    sleeps,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
    wake: () => {}
  }
}

function checkUnreachable(
  times: number,
  then: Result<string, GitHubCheckFailure>
): () => Promise<Result<string, GitHubCheckFailure>> {
  let calls = 0
  return async () => (calls++ < times ? err('unreachable') : then)
}

describe('waitForGitHub', () => {
  it('retries after 5s, 10s, 30s then every 60s', async () => {
    const waker = fakeWaker()
    const onWaiting = vi.fn()
    const check = checkUnreachable(6, ok('octocat'))

    const result = await waitForGitHub(check, { waker, onWaiting })

    expect(waker.sleeps).toEqual([5000, 10000, 30000, 60000, 60000, 60000])
    expect(onWaiting.mock.calls.map(([ms]) => ms)).toEqual(waker.sleeps)
    expect(result).toEqual(ok('octocat'))
  })

  it('returns gh-auth failure without waiting', async () => {
    const waker = fakeWaker()
    const onWaiting = vi.fn()

    const result = await waitForGitHub(checkUnreachable(0, err('token rejected')), {
      waker,
      onWaiting
    })

    expect(result).toEqual(err('token rejected'))
    expect(waker.sleeps).toEqual([])
    expect(onWaiting).not.toHaveBeenCalled()
  })

  it('wake skips the current wait', async () => {
    const waker = createWaker()
    const started = Date.now()
    const sleeping = waker.sleep(60_000)

    waker.wake()
    await sleeping

    expect(Date.now() - started).toBeLessThan(50)
  })

  it('wake while not sleeping skips the next wait', async () => {
    const waker = createWaker()
    waker.wake()
    const started = Date.now()

    await waker.sleep(60_000)

    expect(Date.now() - started).toBeLessThan(50)
  })
})
