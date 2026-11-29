import { describe, expect, it } from 'vitest'
import type { InboxPullRequest, JiraLink, SyncStatus } from '@sb/api-contract'
import { footerText, jiraText, rowAge, tabOf, tabRows } from './inbox-model'

const now = new Date('2026-01-10T12:00:00.000Z')
const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const DAY = 24 * HOUR

function pr(over: Partial<InboxPullRequest> = {}): InboxPullRequest {
  return {
    repo: 'o/r',
    number: 1,
    title: 't',
    url: 'https://github.com/o/r/pull/1',
    author: 'a',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: 'f',
    headSha: 'abc',
    role: 'review requested',
    ciState: 'none',
    stack: null,
    lastActivityAt: now.toISOString(),
    closedAt: null,
    jira: null,
    ...over
  }
}

describe('inbox model', () => {
  it.each([
    ['review requested', 'Needs review'],
    ['author', 'My PRs'],
    ['reviewed', 'Waiting on others']
  ] as const)('each role maps to one tab: %s -> %s', (role, tab) => {
    expect(tabOf(role)).toBe(tab)
  })

  it('tab count is open PRs only', () => {
    const prs = [
      ...[1, 2, 3, 4, 5].map((number) => pr({ number })),
      pr({ number: 6, state: 'merged', closedAt: now.toISOString() })
    ]
    const rows = tabRows(prs, 'Needs review')
    expect(rows.open).toHaveLength(5)
    expect(rows.closed).toHaveLength(1)
  })

  it('rows are newest last activity first', () => {
    const prs = [
      pr({ number: 1, lastActivityAt: ago(3 * HOUR) }),
      pr({ number: 2, lastActivityAt: ago(MIN) }),
      pr({ number: 3, lastActivityAt: ago(HOUR) }),
      pr({ number: 4, state: 'closed', lastActivityAt: ago(5 * DAY) }),
      pr({ number: 5, state: 'closed', lastActivityAt: ago(2 * DAY) })
    ]
    const rows = tabRows(prs, 'Needs review')
    expect(rows.open.map((p) => p.number)).toEqual([2, 3, 1])
    expect(rows.closed.map((p) => p.number)).toEqual([5, 4])
  })

  it.each([
    [30 * SEC, '<1m'],
    [25 * MIN, '25m'],
    [26 * HOUR, '26h'],
    [3 * DAY, '3d']
  ])('row age is relative: %i ms', (ms, label) => {
    expect(rowAge(ago(ms), now)).toBe(label)
  })

  it.each([
    [{ lastSyncedAt: null, running: true, failure: null }, 'Syncing…'],
    [{ lastSyncedAt: ago(42 * SEC), running: false, failure: null }, 'Synced 42s ago'],
    [
      { lastSyncedAt: ago(3 * MIN), running: false, failure: 'rate limited' },
      'Sync failing: rate limited · last synced 3m ago'
    ],
    [{ lastSyncedAt: null, running: false, failure: 'rate limited' }, 'Sync failing: rate limited']
  ] as [SyncStatus, string][])('footer text: %j', (sync, text) => {
    expect(footerText(sync, now)).toBe(text)
  })

  it.each([
    [null, ''],
    [{ status: 'waiting', key: 'ABC-123' }, 'ABC-123'],
    [
      {
        status: 'found',
        key: 'ABC-123',
        summary: 'Fix leak',
        url: 'https://example.atlassian.net/browse/ABC-123',
        acceptanceCriteria: null
      },
      'ABC-123 Fix leak'
    ],
    [{ status: 'not found', key: 'ABC-123' }, 'ABC-123 · not found'],
    [{ status: 'Jira unavailable', key: 'ABC-123' }, 'ABC-123 · Jira unavailable']
  ] as [JiraLink | null, string][])('Jira cell text: %j', (link, text) => {
    expect(jiraText(link)).toBe(text)
  })
})
