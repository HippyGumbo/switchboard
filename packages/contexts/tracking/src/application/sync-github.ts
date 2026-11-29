import type { Clock, PrRef } from '@sb/kernel'
import type { TrackingEvent } from '../domain/events'
import {
  observe,
  prKey,
  roleOf,
  type PullRequest,
  type PullRequestSnapshot
} from '../domain/pull-request'
import { stackPositions, type BranchPr } from '../domain/stack'
import type { GitHubReader, GitHubReadFailure, SyncFailureReason } from '../ports/github-reader'
import type { PullRequestRepository } from '../ports/pull-request-repository'

export interface SyncStatus {
  readonly lastSyncedAt: string | null
  readonly running: boolean
  readonly failure: SyncFailureReason | null
}

export type SyncOutcome = { ok: true } | { ok: false; failure: GitHubReadFailure }

export interface SyncGitHub {
  run(): Promise<SyncOutcome>
  status(): SyncStatus
}

/**
 * Reads the GitHub inbox and commits the result in one transaction. Nothing is stored unless every
 * read succeeds; a failure only updates the reported status.
 */
export function createSyncGitHub(deps: {
  reader: GitHubReader
  repository: PullRequestRepository
  clock: Clock
  onChange: () => void
}): SyncGitHub {
  const { reader, repository, clock, onChange } = deps
  let lastSyncedAt: string | null = null
  let running = false
  let failure: SyncFailureReason | null = null
  const OPEN_LIST_TTL_MS = 10 * 60 * 1000
  const openLists = new Map<string, { listedAt: number; open: BranchPr[] }>()

  async function sync(): Promise<SyncOutcome> {
    const search = await reader.searchInbox()
    if (!search.ok) return { ok: false, failure: search.error }
    const hits = search.value

    const hitKeys = new Set(hits.map((hit) => prKey(hit.snapshot.ref)))
    const missing = repository
      .all()
      .filter((pr) => pr.state === 'open' && !hitKeys.has(prKey(pr.ref)))
    const read = new Map<string, PullRequestSnapshot | null>()
    for (const pr of missing) {
      const result = await reader.readPullRequest(pr.ref)
      if (!result.ok) return { ok: false, failure: result.error }
      read.set(prKey(pr.ref), result.value)
    }

    const stacks = new Map<string, ReturnType<typeof stackPositions>>()
    for (const repo of new Set(hits.map((hit) => hit.snapshot.ref.repo))) {
      const repoHits = hits.filter((hit) => hit.snapshot.ref.repo === repo)
      const numbers = repoHits.map((hit) => hit.snapshot.ref.number)
      const cached = openLists.get(repo)
      let open: BranchPr[]
      let listedAt: number
      if (
        cached &&
        clock.now().getTime() - cached.listedAt < OPEN_LIST_TTL_MS &&
        numbers.every((n) => cached.open.some((pr) => pr.number === n))
      ) {
        open = cached.open
        listedAt = cached.listedAt
      } else {
        const listed = await reader.listOpenPullRequests(repo)
        if (!listed.ok) return { ok: false, failure: listed.error }
        open = listed.value
        listedAt = clock.now().getTime()
      }
      const fresh = new Map<number, BranchPr>(
        repoHits.map(({ snapshot: { ref, baseRef, headRef, isCrossRepository } }) => [
          ref.number,
          { number: ref.number, baseRef, headRef, isCrossRepository }
        ])
      )
      const gone = new Set(
        missing
          .filter((pr) => pr.ref.repo === repo && read.get(prKey(pr.ref))?.state !== 'open')
          .map((pr) => pr.ref.number)
      )
      open = open.filter((pr) => !gone.has(pr.number)).map((pr) => fresh.get(pr.number) ?? pr)
      openLists.set(repo, { listedAt, open })
      stacks.set(repo, stackPositions(open))
    }

    const now = clock.now()
    const stored = new Map(repository.all().map((pr) => [prKey(pr.ref), pr]))
    const upserts: PullRequest[] = []
    const removals: PrRef[] = []
    const events: TrackingEvent[] = []
    const apply = (result: { pr: PullRequest; events: TrackingEvent[] }) => {
      upserts.push(result.pr)
      events.push(...result.events)
    }

    for (const { snapshot, membership } of hits) {
      const stack = stacks.get(snapshot.ref.repo)?.get(snapshot.ref.number) ?? null
      apply(
        observe(
          stored.get(prKey(snapshot.ref)),
          {
            snapshot,
            role: roleOf(membership)!,
            reviewRequested: membership.reviewRequested,
            stack
          },
          now
        )
      )
    }
    for (const pr of missing) {
      const snapshot = read.get(prKey(pr.ref)) ?? null
      if (snapshot === null || snapshot.state === 'open') {
        removals.push(pr.ref)
        continue
      }
      apply(
        observe(
          pr,
          { snapshot, role: pr.role, reviewRequested: pr.reviewRequested, stack: null },
          now
        )
      )
    }

    events.sort((x, y) => Date.parse(x.occurredAt) - Date.parse(y.occurredAt))
    repository.commitSync({ upserts, removals }, events)
    return { ok: true }
  }

  return {
    async run() {
      running = true
      onChange()
      try {
        const outcome = await sync()
        if (outcome.ok) {
          lastSyncedAt = clock.now().toISOString()
          failure = null
        } else {
          failure = outcome.failure.reason
        }
        return outcome
      } finally {
        running = false
        onChange()
      }
    },
    status: () => ({ lastSyncedAt, running, failure })
  }
}
