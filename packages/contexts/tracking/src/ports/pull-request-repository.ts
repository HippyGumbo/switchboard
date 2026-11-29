import type { PrRef } from '@sb/kernel'
import type { TrackingEvent } from '../domain/events'
import type { PullRequest } from '../domain/pull-request'

export interface PullRequestRepository {
  all(): PullRequest[]
  /** One transaction: upserts by PrRef, removals, then events appended in the given order. */
  commitSync(change: { upserts: PullRequest[]; removals: PrRef[] }, events: TrackingEvent[]): void
}
