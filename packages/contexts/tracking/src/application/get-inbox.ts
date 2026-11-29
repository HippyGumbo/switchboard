import type { Clock } from '@sb/kernel'
import { jiraLinkFor, type JiraLink } from '../domain/jira'
import { isRecentlyClosed, type PullRequest } from '../domain/pull-request'
import type { JiraCache } from '../ports/jira-cache'
import type { PullRequestRepository } from '../ports/pull-request-repository'

export interface InboxEntry {
  readonly pr: PullRequest
  readonly jira: JiraLink | null
}

/** Open PRs and PRs closed less than 24 h ago, newest last activity first. */
export function createGetInbox(deps: {
  repository: PullRequestRepository
  cache: JiraCache
  clock: Clock
}): () => InboxEntry[] {
  const { repository, cache, clock } = deps
  return () => {
    const now = clock.now()
    return repository
      .all()
      .filter((pr) => pr.state === 'open' || isRecentlyClosed(pr, now))
      .sort((x, y) => Date.parse(y.lastActivityAt) - Date.parse(x.lastActivityAt))
      .map((pr) => ({
        pr,
        jira: pr.jiraKey === null ? null : jiraLinkFor(pr.jiraKey, cache.get(pr.jiraKey))
      }))
  }
}
