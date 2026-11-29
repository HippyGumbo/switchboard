import { describe, expect, it } from 'vitest'
import type { IssueLookupStatus, JiraIssue } from '../index'
import type { IssueTracker } from '../ports/issue-tracker'

/** The Jira issues every IssueTracker contract run must reproduce. */
export const issueContract: {
  key: string
  issue: JiraIssue
  withoutAc: JiraIssue
  missingKey: string
} = {
  key: 'ABC-1',
  issue: {
    key: 'ABC-1',
    summary: 'Fix the session leak',
    url: 'https://acme.atlassian.net/browse/ABC-1',
    acceptanceCriteria: 'Sessions close on logout.\nNo handles leak after 100 logins.'
  },
  withoutAc: {
    key: 'ABC-2',
    summary: 'Tidy the login page',
    url: 'https://acme.atlassian.net/browse/ABC-2',
    acceptanceCriteria: null
  },
  missingKey: 'ABC-404'
}

/**
 * The behaviour every IssueTracker must show. The found scenarios serve `issueContract`; the
 * failure scenarios fail the lookup of `issueContract.key`.
 */
export function describeIssueTrackerContract(
  name: string,
  make: (
    scenario: 'found' | 'found without AC' | 'not found' | 'mcp error' | 'invalid output'
  ) => IssueTracker
): void {
  const signal = (): AbortSignal => new AbortController().signal

  const expectFailure = async (
    tracker: IssueTracker,
    key: string,
    status: IssueLookupStatus
  ): Promise<void> => {
    const result = await tracker.lookup(key, signal())
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.status).toBe(status)
    expect(result.error.detail).not.toBe('')
  }

  describe(name, () => {
    it('found → issue with plain-text AC', async () => {
      const result = await make('found').lookup(issueContract.key, signal())
      expect(result).toEqual({ ok: true, value: issueContract.issue })
    })

    it('found without AC → acceptanceCriteria null', async () => {
      const result = await make('found without AC').lookup(issueContract.withoutAc.key, signal())
      expect(result).toEqual({ ok: true, value: issueContract.withoutAc })
    })

    it('not found → status not found', async () => {
      await expectFailure(make('not found'), issueContract.missingKey, 'not found')
    })

    it('MCP error → Jira unavailable', async () => {
      await expectFailure(make('mcp error'), issueContract.key, 'Jira unavailable')
    })

    it('invalid output → Jira unavailable', async () => {
      await expectFailure(make('invalid output'), issueContract.key, 'Jira unavailable')
    })
  })
}
