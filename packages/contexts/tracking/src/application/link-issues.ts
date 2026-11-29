import type { Clock, Logger, Result } from '@sb/kernel'
import { isLookupDue, recordLookup, type JiraIssue } from '../domain/jira'
import { isRecentlyClosed, type PullRequest } from '../domain/pull-request'
import type { IssueLookupFailure, IssueTracker } from '../ports/issue-tracker'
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

  /** A throwing cache or listener is logged; it never kills the worker or strands a key in pending. */
  async function drain(): Promise<void> {
    while (!stopped && queue.length > 0) {
      const key = queue.shift()!
      try {
        const result = await tracker.lookup(key, controller.signal)
        if (stopped) return
        record({ cache, clock, logger }, key, result)
        onChange()
      } catch (error) {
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
      for (const key of shownJiraKeys(repository.all(), now)) {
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

function shownJiraKeys(prs: PullRequest[], now: Date): Set<string> {
  return new Set(
    prs
      .filter((pr) => pr.state === 'open' || isRecentlyClosed(pr, now))
      .flatMap((pr) => (pr.jiraKey ? [pr.jiraKey] : []))
  )
}

function record(
  deps: { cache: JiraCache; clock: Clock; logger: Logger },
  key: string,
  result: Result<JiraIssue, IssueLookupFailure>
): void {
  if (!result.ok) {
    const { status, detail } = result.error
    deps.logger.warn('jira lookup failed', { key, status, detail })
  }
  const outcome = result.ok ? result : { ok: false as const, error: result.error.status }
  deps.cache.save(recordLookup(deps.cache.get(key), key, outcome, deps.clock.now()))
}
