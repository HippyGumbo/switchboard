import type { PrRef, Sha } from '@sb/kernel'
import type { TrackingEvent } from './events'
import { detectJiraKey } from './jira'

export type PrRole = 'author' | 'review requested' | 'reviewed'
export type PrState = 'open' | 'merged' | 'closed'
export type CiState = 'passing' | 'failing' | 'pending' | 'none'

/** "index of size", 1-based. */
export interface StackPosition {
  readonly index: number
  readonly size: number
}

export interface Membership {
  readonly author: boolean
  readonly reviewRequested: boolean
  readonly reviewedBy: boolean
}

export interface ChangesRequestedReview {
  readonly reviewId: string
  readonly reviewer: string
  readonly submittedAt: string
}

/** What GitHub says about one PR, already in domain terms. Times are ISO-8601 UTC. */
export interface PullRequestSnapshot {
  ref: PrRef
  title: string
  body: string
  url: string
  author: string
  isDraft: boolean
  state: PrState
  baseRef: string
  headRef: string
  isCrossRepository: boolean
  headSha: Sha
  ciState: CiState
  lastPushAt: string
  lastReviewAt: string | null
  lastCommentAt: string | null
  reviewRequestedAt: string | null
  latestChangesRequested: ChangesRequestedReview | null
  closedAt: string | null
}

export interface PullRequest {
  ref: PrRef
  title: string
  url: string
  author: string
  isDraft: boolean
  state: PrState
  baseRef: string
  headRef: string
  headSha: Sha
  role: PrRole
  reviewRequested: boolean
  ciState: CiState
  stack: StackPosition | null
  lastActivityAt: string
  closedAt: string | null
  jiraKey: string | null
  latestChangesRequestedId: string | null
  latestChangesRequestedAt: string | null
}

export interface Observation {
  snapshot: PullRequestSnapshot
  role: PrRole
  reviewRequested: boolean
  stack: StackPosition | null
}

export const RECENTLY_CLOSED_MS = 24 * 60 * 60 * 1000

export const prKey = (ref: PrRef): string => `${ref.repo}#${ref.number}`

/** Author wins over review requested, which wins over reviewed; null when nothing matched. */
export function roleOf(m: Membership): PrRole | null {
  if (m.author) return 'author'
  if (m.reviewRequested) return 'review requested'
  if (m.reviewedBy) return 'reviewed'
  return null
}

/** The latest of the last push, review and comment times. */
export function lastActivityOf(s: PullRequestSnapshot): string {
  return [s.lastPushAt, s.lastReviewAt, s.lastCommentAt]
    .filter((t): t is string => t !== null)
    .reduce((latest, t) => (t > latest ? t : latest))
}

/**
 * Folds a fresh observation into the stored PullRequest and returns the new state plus the
 * events that follow from the change. A first sight emits only a pending ReviewRequested.
 */
export function observe(
  stored: PullRequest | undefined,
  obs: Observation,
  now: Date
): { pr: PullRequest; events: TrackingEvent[] } {
  const s = obs.snapshot
  const review = s.latestChangesRequested
  const pr: PullRequest = {
    ref: s.ref,
    title: s.title,
    url: s.url,
    author: s.author,
    isDraft: s.isDraft,
    state: s.state,
    baseRef: s.baseRef,
    headRef: s.headRef,
    headSha: s.headSha,
    role: obs.role,
    reviewRequested: obs.reviewRequested,
    ciState: s.ciState,
    stack: obs.stack,
    lastActivityAt: lastActivityOf(s),
    closedAt: s.closedAt,
    jiraKey: detectJiraKey(s.title, s.body),
    latestChangesRequestedId: review?.reviewId ?? null,
    latestChangesRequestedAt: review?.submittedAt ?? null
  }

  const events: TrackingEvent[] = []
  if (obs.reviewRequested && !stored?.reviewRequested) {
    events.push({
      type: 'ReviewRequested',
      occurredAt: s.reviewRequestedAt ?? now.toISOString(),
      payload: { pr: s.ref }
    })
  }
  if (stored && stored.headSha !== s.headSha) {
    events.push({
      type: 'PullRequestPushed',
      occurredAt: s.lastPushAt,
      payload: { pr: s.ref, previousSha: stored.headSha, headSha: s.headSha }
    })
  }
  if (
    stored &&
    review &&
    review.reviewId !== stored.latestChangesRequestedId &&
    (stored.latestChangesRequestedAt === null ||
      Date.parse(review.submittedAt) > Date.parse(stored.latestChangesRequestedAt))
  ) {
    events.push({
      type: 'ChangesRequested',
      occurredAt: review.submittedAt,
      payload: { pr: s.ref, reviewer: review.reviewer, reviewId: review.reviewId }
    })
  }
  if (stored && stored.state === 'open' && s.state !== 'open') {
    events.push({
      type: 'PullRequestClosed',
      occurredAt: s.closedAt ?? now.toISOString(),
      payload: { pr: s.ref, merged: s.state === 'merged' }
    })
  }
  return { pr, events }
}

export function isRecentlyClosed(pr: PullRequest, now: Date): boolean {
  if (pr.state === 'open' || pr.closedAt === null) return false
  return now.getTime() - new Date(pr.closedAt).getTime() < RECENTLY_CLOSED_MS
}
