import type { Clock, Logger } from '@sb/kernel'
import type { SyncOutcome } from '@sb/tracking'

export const SYNC_INTERVAL_MS = 60_000

export interface GitHubPoller {
  /** Asks for a sync. Calls during a sync share one follow-up sync; resolves when the sync that serves it finishes. */
  syncNow(): Promise<void>
  /** Clears the timer and waits for a running sync. */
  stop(): Promise<void>
}

/**
 * Runs `sync` every `intervalMs` after the previous sync finished, one at a time, and never
 * before a rate-limit `retryAt` reported by the previous sync.
 */
export function createGitHubPoller(opts: {
  sync: () => Promise<SyncOutcome>
  clock: Clock
  logger: Logger
  intervalMs?: number
}): GitHubPoller {
  const { sync, clock, logger } = opts
  const intervalMs = opts.intervalMs ?? SYNC_INTERVAL_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  let followUp: Promise<void> | undefined
  let notBefore = 0
  let cancelWait: (() => void) | undefined
  let stopped = false

  const schedule = (delayMs: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void syncNow(), delayMs)
  }

  const runSync = async (): Promise<void> => {
    clearTimeout(timer)
    const wait = notBefore - clock.now().getTime()
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const handle = setTimeout(resolve, wait)
        cancelWait = () => {
          clearTimeout(handle)
          resolve()
        }
      })
      cancelWait = undefined
    }
    if (stopped) return
    const outcome = await loggedSync(sync, logger)
    const retryAt = outcome.ok ? undefined : outcome.failure.retryAt
    notBefore = retryAt === undefined ? 0 : new Date(retryAt).getTime()
    if (!stopped) schedule(Math.max(intervalMs, notBefore - clock.now().getTime()))
  }

  const syncNow = (): Promise<void> => {
    if (stopped) return Promise.resolve()
    if (running === undefined) {
      running = runSync().finally(() => {
        running = undefined
      })
      return running
    }
    followUp ??= running.then(() => {
      followUp = undefined
      return syncNow()
    })
    return followUp
  }

  return {
    syncNow,
    async stop() {
      stopped = true
      clearTimeout(timer)
      cancelWait?.()
      await running
    }
  }
}

/** A throwing sync counts as GitHub unreachable. */
async function loggedSync(sync: () => Promise<SyncOutcome>, logger: Logger): Promise<SyncOutcome> {
  let outcome: SyncOutcome
  try {
    outcome = await sync()
  } catch (err) {
    logger.error('GitHub sync threw', { error: String(err) })
    outcome = { ok: false, failure: { reason: 'GitHub unreachable' } }
  }
  if (!outcome.ok) logger.warn('GitHub sync failed', { reason: outcome.failure.reason })
  return outcome
}
