import { ok, type Clock, type PrRef, type Result } from '@sb/kernel'
import type { TrackingEvent } from '../domain/events'
import {
  observe,
  prKey,
  roleOf,
  type PullRequest,
  type PullRequestSnapshot
} from '../domain/pull-request'
import { stackPositions, type BranchPr } from '../domain/stack'
import type {
  GitHubReader,
  GitHubReadFailure,
  SearchHit,
  SyncFailureReason
} from '../ports/github-reader'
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
const OPEN_LIST_TTL_MS = 10 * 60 * 1000

interface OpenList {
  listedAt: number
  open: BranchPr[]
}

type ReadSnapshots = Map<string, PullRequestSnapshot | null>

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
  const openLists = new Map<string, OpenList>()

  async function sync(): Promise<SyncOutcome> {
    const search = await reader.searchInbox()
    if (!search.ok) return { ok: false, failure: search.error }
    const hits = search.value

    const hitKeys = new Set(hits.map((hit) => prKey(hit.snapshot.ref)))
    const missing = repository
      .all()
      .filter((pr) => pr.state === 'open' && !hitKeys.has(prKey(pr.ref)))
    const read = await readMissing(reader, missing)
    if (!read.ok) return { ok: false, failure: read.error }

    const stacks = new Map<string, ReturnType<typeof stackPositions>>()
    for (const repo of new Set(hits.map((hit) => hit.snapshot.ref.repo))) {
      const repoHits = hits.filter((hit) => hit.snapshot.ref.repo === repo)
      const listed = await openListOf({ reader, clock, openLists }, repo, repoHits)
      if (!listed.ok) return { ok: false, failure: listed.error }
      const open = overlay(listed.value.open, repoHits, goneIn(repo, missing, read.value))
      openLists.set(repo, { listedAt: listed.value.listedAt, open })
      stacks.set(repo, stackPositions(open))
    }

    const stored = new Map(repository.all().map((pr) => [prKey(pr.ref), pr]))
    const plan = planSync({ hits, missing, read: read.value, stacks, stored, now: clock.now() })
    repository.commitSync({ upserts: plan.upserts, removals: plan.removals }, plan.events)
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

async function readMissing(
  reader: GitHubReader,
  missing: PullRequest[]
): Promise<Result<ReadSnapshots, GitHubReadFailure>> {
  const read: ReadSnapshots = new Map()
  for (const pr of missing) {
    const result = await reader.readPullRequest(pr.ref)
    if (!result.ok) return result
    read.set(prKey(pr.ref), result.value)
  }
  return ok(read)
}

function goneIn(repo: string, missing: PullRequest[], read: ReadSnapshots): Set<number> {
  return new Set(
    missing
      .filter((pr) => pr.ref.repo === repo && read.get(prKey(pr.ref))?.state !== 'open')
      .map((pr) => pr.ref.number)
  )
}

/** Drops gone PRs and replaces listed branches with the hits' current ones. */
function overlay(open: BranchPr[], repoHits: SearchHit[], gone: Set<number>): BranchPr[] {
  const fresh = new Map<number, BranchPr>(
    repoHits.map(({ snapshot: { ref, baseRef, headRef, isCrossRepository } }) => [
      ref.number,
      { number: ref.number, baseRef, headRef, isCrossRepository }
    ])
  )
  return open.filter((pr) => !gone.has(pr.number)).map((pr) => fresh.get(pr.number) ?? pr)
}

function planSync(input: {
  hits: SearchHit[]
  missing: PullRequest[]
  read: ReadSnapshots
  stacks: Map<string, ReturnType<typeof stackPositions>>
  stored: Map<string, PullRequest>
  now: Date
}): { upserts: PullRequest[]; removals: PrRef[]; events: TrackingEvent[] } {
  const { hits, missing, read, stacks, stored, now } = input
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
  return { upserts, removals, events }
}

/** The cached open list while fresh and holding every hit, else a new listing. */
async function openListOf(
  deps: { reader: GitHubReader; clock: Clock; openLists: Map<string, OpenList> },
  repo: string,
  repoHits: SearchHit[]
): Promise<Result<OpenList, GitHubReadFailure>> {
  const cached = deps.openLists.get(repo)
  const now = deps.clock.now().getTime()
  const isFresh = cached !== undefined && now - cached.listedAt < OPEN_LIST_TTL_MS
  const holdsHits = repoHits.every((hit) =>
    cached?.open.some((pr) => pr.number === hit.snapshot.ref.number)
  )
  if (isFresh && holdsHits) return ok(cached)
  const listed = await deps.reader.listOpenPullRequests(repo)
  return listed.ok ? ok({ listedAt: deps.clock.now().getTime(), open: listed.value }) : listed
}
