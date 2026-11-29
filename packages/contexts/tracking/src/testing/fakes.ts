import { err, ok, type PrRef } from '@sb/kernel'
import {
  prKey,
  type BranchPr,
  type GitHubReader,
  type GitHubReadFailure,
  type IssueLookupFailure,
  type IssueTracker,
  type JiraCache,
  type JiraCacheEntry,
  type JiraIssue,
  type PullRequest,
  type PullRequestRepository,
  type PullRequestSnapshot,
  type SearchHit,
  type TrackingEvent
} from '../index'

/** What the fake GitHub shows; `pullRequests` is keyed by `prKey(ref)`, `openByRepo` by repo. */
export interface FakeGitHubWorld {
  hits: SearchHit[]
  pullRequests: Map<string, PullRequestSnapshot | null>
  openByRepo: Map<string, BranchPr[]>
}

export interface FakeGitHubReader extends GitHubReader, FakeGitHubWorld {
  fail: Partial<Record<keyof GitHubReader, GitHubReadFailure>>
  calls: { method: keyof GitHubReader; arg?: string }[]
}

/** A GitHubReader over a mutable world; a method set in `fail` returns that failure instead. */
export function createFakeGitHubReader(init: Partial<FakeGitHubWorld> = {}): FakeGitHubReader {
  const reader: FakeGitHubReader = {
    hits: init.hits ?? [],
    pullRequests: init.pullRequests ?? new Map(),
    openByRepo: init.openByRepo ?? new Map(),
    fail: {},
    calls: [],
    async searchInbox() {
      reader.calls.push({ method: 'searchInbox' })
      const failure = reader.fail.searchInbox
      return failure ? err(failure) : ok(reader.hits)
    },
    async readPullRequest(ref: PrRef) {
      reader.calls.push({ method: 'readPullRequest', arg: prKey(ref) })
      const failure = reader.fail.readPullRequest
      return failure ? err(failure) : ok(reader.pullRequests.get(prKey(ref)) ?? null)
    },
    async listOpenPullRequests(repo: string) {
      reader.calls.push({ method: 'listOpenPullRequests', arg: repo })
      const failure = reader.fail.listOpenPullRequests
      return failure ? err(failure) : ok(reader.openByRepo.get(repo) ?? [])
    }
  }
  return reader
}

export interface FakeIssueTracker extends IssueTracker {
  calls: string[]
  signals: AbortSignal[]
  maxConcurrent: number
  gate?: Promise<void>
}

/**
 * An IssueTracker over fixed answers; an unknown key is not found. Each lookup awaits `gate` if
 * set, and an aborted lookup settles at once as Jira unavailable.
 */
export function createFakeIssueTracker(
  issues: Record<string, JiraIssue | IssueLookupFailure> = {}
): FakeIssueTracker {
  let inFlight = 0
  const tracker: FakeIssueTracker = {
    calls: [],
    signals: [],
    maxConcurrent: 0,
    async lookup(key: string, signal: AbortSignal) {
      tracker.calls.push(key)
      tracker.signals.push(signal)
      inFlight++
      tracker.maxConcurrent = Math.max(tracker.maxConcurrent, inFlight)
      const aborted = new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        signal.addEventListener('abort', () => resolve(), { once: true })
      })
      await Promise.race([tracker.gate, aborted])
      inFlight--
      if (signal.aborted) return err({ status: 'Jira unavailable', detail: 'lookup aborted' })
      const answer = issues[key]
      if (!answer) return err({ status: 'not found', detail: `${key} does not exist` })
      return 'status' in answer ? err(answer) : ok(answer)
    }
  }
  return tracker
}

/**
 * An in-memory PullRequestRepository and JiraCache. Like SQLite, every event is serialised
 * before anything changes, so an unserialisable event stores nothing.
 */
export function createFakeStore(): {
  repository: PullRequestRepository
  cache: JiraCache
  events(): TrackingEvent[]
} {
  const prs = new Map<string, PullRequest>()
  const log: string[] = []
  const entries = new Map<string, JiraCacheEntry>()
  return {
    repository: {
      all: () => [...prs.values()],
      commitSync({ upserts, removals }, events) {
        const serialised = events.map((event) => JSON.stringify(event))
        for (const pr of upserts) prs.set(prKey(pr.ref), pr)
        for (const ref of removals) prs.delete(prKey(ref))
        log.push(...serialised)
      }
    },
    cache: {
      get: (key) => entries.get(key),
      save: (entry) => void entries.set(entry.key, entry)
    },
    events: () => log.map((json) => JSON.parse(json) as TrackingEvent)
  }
}
