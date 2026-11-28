import type { GhAuthFailureReason, GitHubCheckFailure } from '@sb/github-octokit'
import { err, type Result } from '@sb/kernel'

export const RETRY_DELAYS_MS = [5_000, 10_000, 30_000] as const,
  STEADY_DELAY_MS = 60_000

export interface Waker {
  /** Resolves after `ms`, or earlier if `wake` is called while sleeping. */
  sleep(ms: number): Promise<void>
  /** Ends the current sleep early, or makes the next sleep return at once if none is in progress. */
  wake(): void
}

/** Creates a waker backed by a timer that is cleared on wake. */
export function createWaker(): Waker {
  let current: (() => void) | undefined
  let pending = false
  return {
    sleep: (ms) =>
      new Promise((resolve) => {
        if (pending) {
          pending = false
          return resolve()
        }
        const timer = setTimeout(() => {
          current = undefined
          resolve()
        }, ms)
        current = () => {
          clearTimeout(timer)
          current = undefined
          resolve()
        }
      }),
    wake: () => {
      if (current) current()
      else pending = true
    }
  }
}

/** Runs `check` until it returns anything but 'unreachable', backing off between attempts. */
export async function waitForGitHub<T>(
  check: () => Promise<Result<T, GitHubCheckFailure>>,
  opts: { waker: Waker; onWaiting: (nextRetryInMs: number) => void }
): Promise<Result<T, GhAuthFailureReason>> {
  for (let attempt = 0; ; attempt++) {
    const result = await check()
    if (result.ok) return result
    if (result.error !== 'unreachable') return err(result.error)
    const delay = RETRY_DELAYS_MS[attempt] ?? STEADY_DELAY_MS
    opts.onWaiting(delay)
    await opts.waker.sleep(delay)
  }
}
