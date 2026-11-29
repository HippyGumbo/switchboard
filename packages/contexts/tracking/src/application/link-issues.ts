import type { Clock, Logger } from '@sb/kernel'
import { isLookupDue, recordLookup } from '../domain/jira'
import { isRecentlyClosed } from '../domain/pull-request'
import type { IssueTracker } from '../ports/issue-tracker'
import type { JiraCache } from '../ports/jira-cache'
import type { PullRequestRepository } from '../ports/pull-request-repository'

export interface LinkIssues {
  /**
   * Queues a lookup for every distinct jiraKey of open or recently closed PRs that isLookupDue and
   * is not already queued.
   */
  queueDue(): void
  /** Resolves when the queue is empty and nothing is in flight. */
  idle(): Promise<void>
  /** Drops the queue, aborts the lookup in flight, saves nothing more; resolves once it settles. */
  stop(): Promise<void>
}

/**
 * Looks Jira issues up one at a time so a burst of new PRs never floods Jira. A failed lookup
 * is cached with its status and retried by a later `queueDue`.
 */
export function createLinkIssues(deps: {
  tracker: IssueTracker
  repository: PullRequestRepository
  cache: JiraCache
  clock: Clock
  logger: Logger
  onChange: () => void
}): LinkIssues {
  const { tracker, repository, cache, clock, logger, onChange } = deps
  const pending = new Set<string>()
  const queue: string[] = []
  const controller = new AbortController()
  let worker: Promise<void> | null = null
  let stopped = false

  async function drain(): Promise<void> {
    while (!stopped && queue.length > 0) {
      const key = queue.shift()!
      try {
        const result = await tracker.lookup(key, controller.signal)
        if (stopped) return
        if (!result.ok) {
          const { status, detail } = result.error
          logger.warn('jira lookup failed', { key, status, detail })
        }
        cache.save(
          recordLookup(
            cache.get(key),
            key,
            result.ok ? result : { ok: false, error: result.error.status },
            clock.now()
          )
        )
        onChange()
      } catch (error) {
        // A throwing cache or listener must not kill the worker or leave the key stuck in pending.
        logger.error('jira lookup could not be recorded', { key, error: String(error) })
      } finally {
        pending.delete(key)
      }
    }
  }

  return {
    queueDue() {
      if (stopped) return
      const now = clock.now()
      const keys = new Set(
        repository
          .all()
          .filter((pr) => pr.state === 'open' || isRecentlyClosed(pr, now))
          .flatMap((pr) => (pr.jiraKey ? [pr.jiraKey] : []))
      )
      for (const key of keys) {
        if (pending.has(key) || !isLookupDue(cache.get(key), now)) continue
        pending.add(key)
        queue.push(key)
      }
      if (queue.length > 0 && worker === null) {
        worker = drain().finally(() => {
          worker = null
        })
      }
    },
    async idle() {
      await worker
    },
    async stop() {
      stopped = true
      queue.length = 0
      controller.abort()
      await worker
    }
  }
}
