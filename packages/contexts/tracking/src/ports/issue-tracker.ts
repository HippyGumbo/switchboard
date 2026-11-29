import type { Result } from '@sb/kernel'
import type { IssueLookupStatus, JiraIssue } from '../domain/jira'

export interface IssueLookupFailure {
  readonly status: IssueLookupStatus
  readonly detail: string
}

export interface IssueTracker {
  lookup(key: string, signal: AbortSignal): Promise<Result<JiraIssue, IssueLookupFailure>>
}
