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
  const events = [reviewRequested(stored, obs, now)]
  if (stored) events.push(pushed(stored, s), changesRequested(stored, s), closed(stored, s, now))
  return { pr: toPullRequest(obs), events: events.filter(isEvent) }
}

const isEvent = (e: TrackingEvent | null): e is TrackingEvent => e !== null

function toPullRequest(obs: Observation): PullRequest {
  const s = obs.snapshot
  const review = s.latestChangesRequested
  return {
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
}

function reviewRequested(
  stored: PullRequest | undefined,
  obs: Observation,
  now: Date
): TrackingEvent | null {
  if (!obs.reviewRequested || stored?.reviewRequested) return null
  const s = obs.snapshot
  return {
    type: 'ReviewRequested',
    occurredAt: s.reviewRequestedAt ?? now.toISOString(),
    payload: { pr: s.ref }
  }
}

function pushed(stored: PullRequest, s: PullRequestSnapshot): TrackingEvent | null {
  if (stored.headSha === s.headSha) return null
  return {
    type: 'PullRequestPushed',
    occurredAt: s.lastPushAt,
    payload: { pr: s.ref, previousSha: stored.headSha, headSha: s.headSha }
  }
}

function changesRequested(stored: PullRequest, s: PullRequestSnapshot): TrackingEvent | null {
  const review = s.latestChangesRequested
  if (!review || review.reviewId === stored.latestChangesRequestedId) return null
  const storedAt = stored.latestChangesRequestedAt
  const isNewer = storedAt === null || Date.parse(review.submittedAt) > Date.parse(storedAt)
  if (!isNewer) return null
  return {
    type: 'ChangesRequested',
    occurredAt: review.submittedAt,
    payload: { pr: s.ref, reviewer: review.reviewer, reviewId: review.reviewId }
  }
}

function closed(stored: PullRequest, s: PullRequestSnapshot, now: Date): TrackingEvent | null {
  if (stored.state !== 'open' || s.state === 'open') return null
  return {
    type: 'PullRequestClosed',
    occurredAt: s.closedAt ?? now.toISOString(),
    payload: { pr: s.ref, merged: s.state === 'merged' }
  }
}

export function isRecentlyClosed(pr: PullRequest, now: Date): boolean {
  if (pr.state === 'open' || pr.closedAt === null) return false
  return now.getTime() - new Date(pr.closedAt).getTime() < RECENTLY_CLOSED_MS
}
