import type { PrRef, Result } from '@sb/kernel'
import type { Membership, PullRequestSnapshot } from '../domain/pull-request'
import type { BranchPr } from '../domain/stack'

export type SyncFailureReason = 'GitHub unreachable' | 'rate limited' | 'gh token rejected'

export interface GitHubReadFailure {
  readonly reason: SyncFailureReason
  readonly retryAt?: string
}

export interface SearchHit {
  readonly snapshot: PullRequestSnapshot
  readonly membership: Membership
}

export interface GitHubReader {
  /** Open PRs matching author:, review-requested: or reviewed-by: the viewer, merged per PR. */
  searchInbox(): Promise<Result<SearchHit[], GitHubReadFailure>>
  /** null when GitHub no longer shows the PR to you. */
  readPullRequest(ref: PrRef): Promise<Result<PullRequestSnapshot | null, GitHubReadFailure>>
  listOpenPullRequests(repo: string): Promise<Result<BranchPr[], GitHubReadFailure>>
}
