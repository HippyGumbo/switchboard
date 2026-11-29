import { readFileSync } from 'node:fs'
import { Octokit } from '@octokit/core'
import { prKey, type SearchHit } from '@sb/tracking'
import { describeGitHubReaderContract, githubContract } from '@sb/tracking/testing'
import { describe, expect, it } from 'vitest'
import { createGitHubReader } from './index'

type Variables = Record<string, unknown>
type Respond = (variables: Variables, init?: RequestInit) => Promise<Response>

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8'))

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

const reviewRequestedPages = fixture('search-review-requested.json') as unknown[]

const inboxFixture = (variables: Variables): unknown => {
  const q = String(variables.q ?? '')
  if (q.includes('author:')) return fixture('search-author.json')
  if (q.includes('review-requested:')) return reviewRequestedPages[variables.after ? 1 : 0]
  if (q.includes('reviewed-by:')) return fixture('search-reviewed-by.json')
  if ('number' in variables) {
    return fixture(variables.number === 2 ? 'pr-merged.json' : 'pr-hidden.json')
  }
  return fixture(variables.after ? 'repo-open-page2.json' : 'repo-open-page1.json')
}

const inbox: Respond = async (variables) => json(200, inboxFixture(variables))

interface Sent {
  url: string
  method: string
  query: string
  variables: Variables
}

function github(respond: Respond = inbox, login = 'octo', timeoutMs?: number) {
  const sent: Sent[] = []
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    const { query, variables } = JSON.parse(String(init?.body)) as {
      query: string
      variables: Variables
    }
    sent.push({ url: String(url), method: init?.method ?? 'GET', query, variables })
    return respond(variables, init)
  }
  const octokit = new Octokit({ auth: 'x', request: { fetch } })
  const reader = createGitHubReader({ login, octokit }, timeoutMs ? { timeoutMs } : undefined)
  return { reader, sent }
}

const hitFor = (hits: SearchHit[], repo: string, number: number): SearchHit | undefined =>
  hits.find((h) => prKey(h.snapshot.ref) === prKey({ repo, number }))

const scenarios: Record<string, Respond> = {
  inbox,
  'rate limited': async () =>
    json(
      403,
      { message: 'API rate limit exceeded' },
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1795000000' }
    ),
  'token rejected': async () => json(401, { message: 'Bad credentials' }),
  unreachable: () => Promise.reject(new TypeError('fetch failed'))
}

describeGitHubReaderContract('octokit', (scenario) => github(scenarios[scenario]).reader)

describe('createGitHubReader', () => {
  it('searches author, review-requested and reviewed-by for the viewer only', async () => {
    const { reader, sent } = github(inbox, 'octocat')
    await reader.searchInbox()
    const queries = [...new Set(sent.map((s) => s.variables.q))]
    expect(queries).toEqual([
      'is:pr is:open author:octocat',
      'is:pr is:open review-requested:octocat',
      'is:pr is:open reviewed-by:octocat'
    ])
    const banned = ['involves:', 'mentions:', 'commenter:', 'assignee:', 'repo:', 'org:', 'user:']
    for (const q of queries) {
      for (const qualifier of banned) expect(q).not.toContain(qualifier)
    }
  })

  it('sends only GraphQL queries', async () => {
    const { reader, sent } = github()
    await reader.searchInbox()
    await reader.readPullRequest(githubContract.merged.ref)
    await reader.listOpenPullRequests(githubContract.repo)
    expect(sent.length).toBeGreaterThan(0)
    for (const s of sent) {
      expect(s.method).toBe('POST')
      expect(s.url).toBe('https://api.github.com/graphql')
      expect(s.query.trimStart().startsWith('query')).toBe(true)
      expect(s.query).not.toContain('mutation')
    }
  })

  it.each([
    ['SUCCESS', 'passing'],
    ['FAILURE', 'failing'],
    ['ERROR', 'failing'],
    ['PENDING', 'pending'],
    ['EXPECTED', 'pending'],
    [null, 'none']
  ])('maps the check rollup %s to CI state %s', async (state, ciState) => {
    const body = fixture('pr-merged.json') as {
      data: {
        repository: {
          pullRequest: {
            commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] }
          }
        }
      }
    }
    body.data.repository.pullRequest.commits.nodes[0]!.commit.statusCheckRollup =
      state === null ? null : { state }
    const { reader } = github(async () => json(200, body))
    const result = await reader.readPullRequest(githubContract.merged.ref)
    expect(result.ok && result.value?.ciState).toBe(ciState)
  })

  it('maps push, review and comment times', async () => {
    const { reader } = github()
    const result = await reader.searchInbox()
    if (!result.ok) throw new Error(result.error.reason)
    const authored = hitFor(result.value, 'acme/api', 1)?.snapshot
    expect(authored?.lastPushAt).toBe('2026-11-01T10:00:00.000Z')
    expect(authored?.lastCommentAt).toBe('2026-11-01T10:30:00.000Z')
    const requested = hitFor(result.value, 'acme/web', 7)?.snapshot
    expect(requested?.lastPushAt).toBe('2026-11-01T09:00:00.000Z')
    expect(requested?.lastReviewAt).toBe('2026-11-01T11:00:00.000Z')
    expect(requested?.reviewRequestedAt).toBe('2026-11-01T09:05:00.000Z')
    expect(requested?.latestChangesRequested).toEqual({
      reviewId: 'PRR_kwDOAAAAAc4AAAAB',
      reviewer: 'bob',
      submittedAt: '2026-11-01T11:00:00.000Z'
    })
    const merged = await reader.readPullRequest(githubContract.merged.ref)
    expect(merged.ok && merged.value?.lastPushAt).toBe('2026-10-31T12:00:00.000Z')
    expect(merged.ok && merged.value?.closedAt).toBe('2026-10-31T14:00:00.000Z')
  })

  it('follows search and repository pagination', async () => {
    const { reader, sent } = github()
    const hits = await reader.searchInbox()
    const open = await reader.listOpenPullRequests(githubContract.repo)
    expect(hits.ok && hitFor(hits.value, 'acme/web', 7)).toBeTruthy()
    expect(open.ok && open.value.map((pr) => pr.number)).toContain(4)
    const reviewRequested = sent.filter((s) => String(s.variables.q).includes('review-requested:'))
    expect(reviewRequested.map((s) => s.variables.after ?? null)).toEqual([null, 'Y3Vyc29yOjE='])
    const repoPages = sent.filter((s) => s.variables.owner === 'acme' && !('number' in s.variables))
    expect(repoPages.map((s) => s.variables.after ?? null)).toEqual([
      null,
      'Y3Vyc29yOnYyOpHOAAAAAQ=='
    ])
  })

  it('review request time is the latest request for the viewer or a team of theirs', async () => {
    const body = fixture('pr-merged.json') as {
      data: { repository: { pullRequest: { reviewRequests: { nodes: unknown[] } } } }
    }
    body.data.repository.pullRequest.reviewRequests.nodes = [
      { createdAt: '2026-10-30T08:00:00Z', requestedReviewer: { login: 'octo' } },
      {
        createdAt: '2026-10-30T09:00:00Z',
        requestedReviewer: { members: { nodes: [{ login: 'octopus' }, { login: 'Octo' }] } }
      },
      { createdAt: '2026-10-30T10:00:00Z', requestedReviewer: { login: 'carol' } },
      { createdAt: '2026-10-30T11:00:00Z', requestedReviewer: { members: { nodes: [] } } },
      { createdAt: '2026-10-30T12:00:00Z', requestedReviewer: null }
    ]
    const { reader } = github(async () => json(200, body))
    const result = await reader.readPullRequest(githubContract.merged.ref)
    expect(result.ok && result.value?.reviewRequestedAt).toBe('2026-10-30T09:00:00.000Z')
  })

  it('asks only for submitted reviews and passes the viewer login', async () => {
    const { reader, sent } = github()
    await reader.searchInbox()
    expect(sent[0]!.query).toContain(
      'reviews(last: 1, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED])'
    )
    expect(sent[0]!.variables.login).toBe('octo')
  })

  it('keeps the rest of a search when some nodes are forbidden', async () => {
    const respond: Respond = async (variables) => {
      const body = inboxFixture(variables) as { data: { search: { nodes: unknown[] } } }
      if (!String(variables.q).includes('author:')) return json(200, body)
      return json(200, {
        data: { search: { ...body.data.search, nodes: [null, ...body.data.search.nodes] } },
        errors: [
          {
            type: 'FORBIDDEN',
            path: ['search', 'nodes', 0],
            message: 'Resource protected by organization SAML enforcement.'
          }
        ]
      })
    }
    const result = await github(respond).reader.searchInbox()
    expect(result.ok && hitFor(result.value, 'acme/api', 1)?.membership.author).toBe(true)
  })

  it('a query-level error still fails the search', async () => {
    const { reader } = github(async () =>
      json(200, { data: null, errors: [{ type: 'INTERNAL', message: 'Something went wrong' }] })
    )
    expect(await reader.searchInbox()).toEqual({
      ok: false,
      error: { reason: 'GitHub unreachable' }
    })
  })

  it('a secondary rate limit waits for retry-after, not the primary reset', async () => {
    const now = Date.now()
    const { reader } = github(async () =>
      json(
        403,
        { message: 'You have exceeded a secondary rate limit.' },
        { 'retry-after': '60', 'x-ratelimit-remaining': '4000', 'x-ratelimit-reset': '1795000000' }
      )
    )
    const result = await reader.searchInbox()
    if (result.ok || !result.error.retryAt) throw new Error('expected a retryAt')
    const wait = Date.parse(result.error.retryAt) - now
    expect(wait).toBeGreaterThanOrEqual(59_000)
    expect(wait).toBeLessThan(65_000)
  })

  it('keeps the worst-case search cost under 10 points a page', async () => {
    const { reader, sent } = github()
    await reader.searchInbox()
    const query = sent.find((s) => 'q' in s.variables)!.query
    const size = (re: RegExp) => Number(query.match(re)![1])
    // GitHub prices every nested connection at its full first/last size before running the query;
    // Team.members under each review request dominates: hits × review requests connections.
    const members =
      size(/search\([^)]*first: (\d+)/) * size(/reviewRequests: timelineItems\(last: (\d+)/)
    expect(members).toBeLessThanOrEqual(500)
  })

  it('a primary rate limit waits for x-ratelimit-reset', async () => {
    const { reader } = github(async () =>
      json(
        403,
        { message: 'API rate limit exceeded' },
        { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1795000000' }
      )
    )
    const result = await reader.searchInbox()
    expect(result).toEqual({
      ok: false,
      error: { reason: 'rate limited', retryAt: new Date(1795000000 * 1000).toISOString() }
    })
  })

  it('maps a deleted author to ghost', async () => {
    const { reader } = github()
    const result = await reader.searchInbox()
    expect(result.ok && hitFor(result.value, 'other/lib', 3)?.snapshot.author).toBe('ghost')
  })

  it('reads a deleted or inaccessible PR as null', async () => {
    const { reader } = github(async () =>
      json(200, {
        data: { repository: null },
        errors: [
          {
            type: 'NOT_FOUND',
            path: ['repository'],
            message: "Could not resolve to a Repository with the name 'acme/gone'."
          }
        ]
      })
    )
    const result = await reader.readPullRequest({ repo: 'acme/gone', number: 1 })
    expect(result).toEqual({ ok: true, value: null })
  })

  it('rate limit without reset headers has no retryAt', async () => {
    const { reader } = github(async () =>
      json(200, {
        data: null,
        errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }]
      })
    )
    const result = await reader.searchInbox()
    expect(result).toEqual({ ok: false, error: { reason: 'rate limited' } })
    expect(!result.ok && result.error.retryAt).toBeUndefined()
  })

  it('times out as GitHub unreachable', async () => {
    const never: Respond = (_variables, init) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      )
    const { reader } = github(never, 'octo', 20)
    const result = await reader.searchInbox()
    expect(result).toEqual({ ok: false, error: { reason: 'GitHub unreachable' } })
  })
})
