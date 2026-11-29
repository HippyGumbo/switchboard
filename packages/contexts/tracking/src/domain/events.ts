import type { DomainEvent, PrRef, Sha } from '@sb/kernel'

export type ReviewRequested = DomainEvent<'ReviewRequested', { pr: PrRef }>
export type PullRequestPushed = DomainEvent<
  'PullRequestPushed',
  { pr: PrRef; previousSha: Sha; headSha: Sha }
>
export type ChangesRequested = DomainEvent<
  'ChangesRequested',
  { pr: PrRef; reviewer: string; reviewId: string }
>
export type PullRequestClosed = DomainEvent<'PullRequestClosed', { pr: PrRef; merged: boolean }>

export type TrackingEvent =
  ReviewRequested | PullRequestPushed | ChangesRequested | PullRequestClosed
