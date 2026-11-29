import { Sha, type PrRef } from '@sb/kernel'
import { describe, expect, it } from 'vitest'
import { prKey, type BranchPr, type PullRequestSnapshot } from '../index'
import type { GitHubReader, SearchHit } from '../ports/github-reader'

const authored: PullRequestSnapshot = {
  ref: { repo: 'acme/api', number: 1 },
  title: 'Add login endpoint',
  body: 'Adds POST /login.',
  url: 'https://github.com/acme/api/pull/1',
  author: 'octo',
  isDraft: false,
  state: 'open',
  baseRef: 'main',
  headRef: 'feat/login',
  isCrossRepository: false,
  headSha: Sha('1111111111111111111111111111111111111111'),
  ciState: 'passing',
  lastPushAt: '2026-11-01T10:00:00.000Z',
  lastReviewAt: null,
  lastCommentAt: '2026-11-01T10:30:00.000Z',
  reviewRequestedAt: null,
  latestChangesRequested: null,
  closedAt: null
}

const teamRequested: PullRequestSnapshot = {
  ref: { repo: 'acme/web', number: 7 },
  title: 'Redesign the settings page',
  body: '',
  url: 'https://github.com/acme/web/pull/7',
  author: 'alice',
  isDraft: false,
  state: 'open',
  baseRef: 'main',
  headRef: 'settings-redesign',
  isCrossRepository: false,
  headSha: Sha('7777777777777777777777777777777777777777'),
  ciState: 'pending',
  lastPushAt: '2026-11-01T09:00:00.000Z',
  lastReviewAt: '2026-11-01T11:00:00.000Z',
  lastCommentAt: null,
  reviewRequestedAt: '2026-11-01T09:05:00.000Z',
  latestChangesRequested: {
    reviewId: 'PRR_kwDOAAAAAc4AAAAB',
    reviewer: 'bob',
    submittedAt: '2026-11-01T11:00:00.000Z'
  },
  closedAt: null
}

const forkReviewed: PullRequestSnapshot = {
  ref: { repo: 'other/lib', number: 3 },
  title: 'Fix typo in README',
  body: '',
  url: 'https://github.com/other/lib/pull/3',
  author: 'ghost',
  isDraft: false,
  state: 'open',
  baseRef: 'main',
  headRef: 'patch-1',
  isCrossRepository: true,
  headSha: Sha('3333333333333333333333333333333333333333'),
  ciState: 'none',
  lastPushAt: '2026-10-30T08:00:00.000Z',
  lastReviewAt: '2026-10-31T08:00:00.000Z',
  lastCommentAt: null,
  reviewRequestedAt: null,
  latestChangesRequested: null,
  closedAt: null
}

const merged: PullRequestSnapshot = {
  ref: { repo: 'acme/api', number: 2 },
  title: 'Bump dependencies',
  body: '',
  url: 'https://github.com/acme/api/pull/2',
  author: 'octo',
  isDraft: false,
  state: 'merged',
  baseRef: 'main',
  headRef: 'chore/deps',
  isCrossRepository: false,
  headSha: Sha('2222222222222222222222222222222222222222'),
  ciState: 'passing',
  lastPushAt: '2026-10-31T12:00:00.000Z',
  lastReviewAt: '2026-10-31T13:00:00.000Z',
  lastCommentAt: null,
  reviewRequestedAt: null,
  latestChangesRequested: null,
  closedAt: '2026-10-31T14:00:00.000Z'
}

/** The GitHub world every GitHubReader contract run must reproduce; the viewer is `octo`. */
export const githubContract: {
  hits: SearchHit[]
  merged: PullRequestSnapshot
  hidden: PrRef
  repo: string
  open: BranchPr[]
} = {
  hits: [
    { snapshot: authored, membership: { author: true, reviewRequested: false, reviewedBy: false } },
    {
      snapshot: teamRequested,
      membership: { author: false, reviewRequested: true, reviewedBy: false }
    },
    {
      snapshot: forkReviewed,
      membership: { author: false, reviewRequested: false, reviewedBy: true }
    }
  ],
  merged,
  hidden: { repo: 'acme/api', number: 9 },
  repo: 'acme/api',
  open: [
    { number: 1, baseRef: 'main', headRef: 'feat/login', isCrossRepository: false },
    { number: 4, baseRef: 'feat/login', headRef: 'feat/login-ui', isCrossRepository: false }
  ]
}

const byKey = (hits: SearchHit[]): SearchHit[] =>
  [...hits].sort((a, b) => prKey(a.snapshot.ref).localeCompare(prKey(b.snapshot.ref)))

const byNumber = (prs: BranchPr[]): BranchPr[] => [...prs].sort((a, b) => a.number - b.number)

/**
 * The behaviour every GitHubReader must show. `make('inbox')` serves the `githubContract`
 * world; the failure scenarios fail every call the way GitHub does.
 */
export function describeGitHubReaderContract(
  name: string,
  make: (scenario: 'inbox' | 'rate limited' | 'token rejected' | 'unreachable') => GitHubReader
): void {
  describe(name, () => {
    it('searchInbox returns the contract hits', async () => {
      const result = await make('inbox').searchInbox()
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(byKey(result.value)).toEqual(byKey(githubContract.hits))
    })

    it('readPullRequest returns a merged PR', async () => {
      const result = await make('inbox').readPullRequest(githubContract.merged.ref)
      expect(result).toEqual({ ok: true, value: githubContract.merged })
    })

    it('readPullRequest returns null for a PR that is not visible', async () => {
      const result = await make('inbox').readPullRequest(githubContract.hidden)
      expect(result).toEqual({ ok: true, value: null })
    })

    it("listOpenPullRequests returns every open PR's branches", async () => {
      const result = await make('inbox').listOpenPullRequests(githubContract.repo)
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(byNumber(result.value)).toEqual(byNumber(githubContract.open))
    })

    it('rate limited → reason rate limited with retryAt', async () => {
      const result = await make('rate limited').searchInbox()
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.error.reason).toBe('rate limited')
      expect(Number.isNaN(Date.parse(result.error.retryAt ?? ''))).toBe(false)
    })

    it('401 → gh token rejected', async () => {
      const result = await make('token rejected').searchInbox()
      expect(result).toEqual({ ok: false, error: { reason: 'gh token rejected' } })
    })

    it('unreachable → GitHub unreachable', async () => {
      const result = await make('unreachable').searchInbox()
      expect(result).toEqual({ ok: false, error: { reason: 'GitHub unreachable' } })
    })
  })
}
