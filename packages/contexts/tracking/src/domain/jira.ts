import type { Result } from '@sb/kernel'

export interface JiraIssue {
  readonly key: string
  readonly summary: string
  readonly url: string
  readonly acceptanceCriteria: string | null
}

export type IssueLookupStatus = 'not found' | 'Jira unavailable'

export interface JiraCacheEntry {
  readonly key: string
  readonly issue: JiraIssue | null
  readonly failure: IssueLookupStatus | null
  readonly lastSuccessAt: string | null
  readonly lastAttemptAt: string
}

export type JiraLink =
  | { status: 'waiting'; key: string }
  | { status: 'found'; key: string; issue: JiraIssue }
  | { status: 'not found' | 'Jira unavailable'; key: string }

export const JIRA_REFRESH_MS = 24 * 60 * 60 * 1000
export const JIRA_RETRY_MS = 15 * 60 * 1000

const KEY = '[A-Z][A-Z0-9_]+-\\d+'
const TITLE_KEY = new RegExp(`\\b${KEY}\\b`)
const BROWSE_URL = new RegExp(`https?://[^/\\s]+\\.atlassian\\.net/browse/(${KEY})\\b`)

/**
 * The Jira key a PR links to: the earliest key or browse URL in the title, else the first
 * browse URL in the body. Bare keys in the body are ignored.
 */
export function detectJiraKey(title: string, body: string): string | null {
  return title.match(TITLE_KEY)?.[0] ?? body.match(BROWSE_URL)?.[1] ?? null
}

/** Whether the entry is missing, or its retry (after a failure) or refresh (after a success) has elapsed. */
export function isLookupDue(entry: JiraCacheEntry | undefined, now: Date): boolean {
  if (!entry) return true
  if (entry.failure !== null) {
    return now.getTime() - Date.parse(entry.lastAttemptAt) >= JIRA_RETRY_MS
  }
  if (entry.lastSuccessAt === null) return true
  return now.getTime() - Date.parse(entry.lastSuccessAt) >= JIRA_REFRESH_MS
}

/** Folds a lookup result into the cache entry; a failure keeps the last successful issue. */
export function recordLookup(
  previous: JiraCacheEntry | undefined,
  key: string,
  result: Result<JiraIssue, IssueLookupStatus>,
  now: Date
): JiraCacheEntry {
  const at = now.toISOString()
  if (result.ok) {
    return { key, issue: result.value, failure: null, lastSuccessAt: at, lastAttemptAt: at }
  }
  const kept = previous?.key === key ? previous : undefined
  return {
    key,
    issue: kept?.issue ?? null,
    failure: result.error,
    lastSuccessAt: kept?.lastSuccessAt ?? null,
    lastAttemptAt: at
  }
}

/** What the PR shows for its Jira link: the cached issue if any, else the failure, else waiting. */
export function jiraLinkFor(
  key: string | null,
  entry: JiraCacheEntry | undefined
): JiraLink | null {
  if (key === null) return null
  if (entry?.issue) return { status: 'found', key, issue: entry.issue }
  if (entry?.failure) return { status: entry.failure, key }
  return { status: 'waiting', key }
}
