import { err, ok, Sha } from '@sb/kernel'
import { describe, expect, it } from 'vitest'
import {
  detectJiraKey,
  isLookupDue,
  jiraLinkFor,
  recordLookup,
  type JiraCacheEntry,
  type JiraIssue
} from './jira'
import { observe, type Observation, type PullRequestSnapshot } from './pull-request'

const T0 = new Date('2026-11-02T12:00:00.000Z')
const MIN = 60 * 1000
const HOUR = 60 * MIN
const after = (ms: number): Date => new Date(T0.getTime() + ms)

const issue: JiraIssue = {
  key: 'ABC-1',
  summary: 'Fix leak',
  url: 'https://acme.atlassian.net/browse/ABC-1',
  acceptanceCriteria: 'No leaks'
}

const successEntry = (): JiraCacheEntry => recordLookup(undefined, 'ABC-1', ok(issue), T0)

function snapshot(overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
  return {
    ref: { repo: 'acme/app', number: 7 },
    title: 'Add thing',
    body: '',
    url: 'https://github.com/acme/app/pull/7',
    author: 'bob',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: 'feat/thing',
    isCrossRepository: false,
    headSha: Sha('a1'),
    ciState: 'passing',
    lastPushAt: '2026-11-01T10:00:00.000Z',
    lastReviewAt: null,
    lastCommentAt: null,
    reviewRequestedAt: null,
    latestChangesRequested: null,
    closedAt: null,
    ...overrides
  }
}

const observation = (snap: PullRequestSnapshot): Observation => ({
  snapshot: snap,
  role: 'author',
  reviewRequested: false,
  stack: null
})

describe('detectJiraKey', () => {
  it.each([
    ['ABC-123: Fix leak', '', 'ABC-123'],
    ['Fix leak', 'See https://acme.atlassian.net/browse/OTT-42', 'OTT-42'],
    ['ABC-1 Fix leak', 'https://acme.atlassian.net/browse/OTT-42', 'ABC-1'],
    ['Fix leak', 'Uses SHA-256 and UTF-8, part of OTT-42', null]
  ])('detects the Jira key in %j / %j', (title, body, expected) => {
    expect(detectJiraKey(title, body)).toBe(expected)
  })
})

describe('observe', () => {
  it('a changed title relinks the PR', () => {
    const first = observe(undefined, observation(snapshot({ title: 'ABC-1 Fix' })), T0).pr
    expect(first.jiraKey).toBe('ABC-1')
    const { pr } = observe(first, observation(snapshot({ title: 'ABC-2 Fix' })), T0)
    expect(pr.jiraKey).toBe('ABC-2')
  })
})

describe('isLookupDue', () => {
  it('no entry is due', () => {
    expect(isLookupDue(undefined, T0)).toBe(true)
  })

  it('a 23 h old success is not due; 24 h is', () => {
    expect(isLookupDue(successEntry(), after(23 * HOUR))).toBe(false)
    expect(isLookupDue(successEntry(), after(24 * HOUR))).toBe(true)
  })

  it('a failure is due again after 15 minutes', () => {
    const failed = recordLookup(undefined, 'ABC-1', err('Jira unavailable'), T0)
    expect(isLookupDue(failed, after(15 * MIN - 1000))).toBe(false)
    expect(isLookupDue(failed, after(15 * MIN))).toBe(true)
  })
})

describe('recordLookup', () => {
  it('a failed refresh keeps the old issue', () => {
    const failed = recordLookup(successEntry(), 'ABC-1', err('Jira unavailable'), after(HOUR))
    expect(failed.issue).toEqual(issue)
    expect(failed.failure).toBe('Jira unavailable')
    expect(failed.lastSuccessAt).toBe(T0.toISOString())
    expect(jiraLinkFor('ABC-1', failed)).toEqual({ status: 'found', key: 'ABC-1', issue })
  })
})

describe('jiraLinkFor', () => {
  it('link states', () => {
    expect(jiraLinkFor('ABC-1', undefined)).toEqual({ status: 'waiting', key: 'ABC-1' })
    const missing = recordLookup(undefined, 'ABC-1', err('not found'), T0)
    expect(jiraLinkFor('ABC-1', missing)).toEqual({ status: 'not found', key: 'ABC-1' })
    const bare = recordLookup(undefined, 'ABC-1', ok({ ...issue, acceptanceCriteria: null }), T0)
    const link = jiraLinkFor('ABC-1', bare)
    expect(link?.status === 'found' && link.issue.acceptanceCriteria).toBeNull()
    expect(jiraLinkFor(null, undefined)).toBeNull()
  })
})
