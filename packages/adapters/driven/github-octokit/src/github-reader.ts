import { err, ok, Sha, type PrRef } from '@sb/kernel'
import {
  prKey,
  type BranchPr,
  type ChangesRequestedReview,
  type CiState,
  type GitHubReader,
  type GitHubReadFailure,
  type Membership,
  type PrState,
  type PullRequestSnapshot,
  type SearchHit
} from '@sb/tracking'
import type { GitHubSession } from './gh-login'

const DEFAULT_TIMEOUT_MS = 30_000

const PR_FRAGMENT = `
fragment Pr on PullRequest {
  number
  url
  title
  body
  createdAt
  isDraft
  state
  isCrossRepository
  mergedAt
  closedAt
  author {
    login
  }
  repository {
    nameWithOwner
  }
  baseRefName
  headRefName
  headRefOid
  commits(last: 1) {
    nodes {
      commit {
        committedDate
        statusCheckRollup {
          state
        }
      }
    }
  }
  forcePushes: timelineItems(last: 1, itemTypes: [HEAD_REF_FORCE_PUSHED_EVENT]) {
    nodes {
      ... on HeadRefForcePushedEvent {
        createdAt
      }
    }
  }
  reviewRequests: timelineItems(last: 100, itemTypes: [REVIEW_REQUESTED_EVENT]) {
    nodes {
      ... on ReviewRequestedEvent {
        createdAt
        requestedReviewer {
          ... on User {
            login
          }
          ... on Team {
            slug
            organization {
              login
            }
          }
        }
      }
    }
  }
  reviews(last: 1, states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]) {
    nodes {
      submittedAt
    }
  }
  changesRequested: reviews(last: 1, states: [CHANGES_REQUESTED]) {
    nodes {
      id
      submittedAt
      author {
        login
      }
    }
  }
  comments(last: 1) {
    nodes {
      createdAt
    }
  }
}`

const SEARCH_QUERY = `query ($q: String!, $after: String) {
  search(type: ISSUE, query: $q, first: 50, after: $after) {
    pageInfo {
      hasNextPage
      endCursor
    }
    nodes {
      ...Pr
    }
  }
}
${PR_FRAGMENT}`

const PULL_REQUEST_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      ...Pr
    }
  }
}
${PR_FRAGMENT}`

const OPEN_PULL_REQUESTS_QUERY = `query ($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: 100, after: $after) {
      nodes {
        number
        baseRefName
        headRefName
        isCrossRepository
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}`

/** The viewer's teams, read once per search instead of Team.members under every review request. */
const VIEWER_TEAMS_QUERY = `query ($login: String!) {
  viewer {
    organizations(first: 100) {
      nodes {
        login
        teams(first: 100, userLogins: [$login]) {
          nodes {
            slug
          }
        }
      }
    }
  }
}`

interface Nodes<T> {
  nodes: T[]
}

interface Page<T> {
  nodes: (T | null)[]
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
}

interface PrNode {
  number: number
  url: string
  title: string
  body: string
  createdAt: string
  isDraft: boolean
  state: 'OPEN' | 'MERGED' | 'CLOSED'
  isCrossRepository: boolean
  mergedAt: string | null
  closedAt: string | null
  author: { login: string } | null
  repository: { nameWithOwner: string }
  baseRefName: string
  headRefName: string
  headRefOid: string
  commits: Nodes<{ commit: { committedDate: string; statusCheckRollup: { state: string } | null } }>
  forcePushes: Nodes<{ createdAt: string }>
  reviewRequests: Nodes<{
    createdAt: string
    requestedReviewer: { login?: string; slug?: string; organization?: { login: string } } | null
  }>
  reviews: Nodes<{ submittedAt: string | null }>
  changesRequested: Nodes<{ id: string; submittedAt: string; author: { login: string } | null }>
  comments: Nodes<{ createdAt: string }>
}

interface OpenPrNode {
  number: number
  baseRefName: string
  headRefName: string
  isCrossRepository: boolean
}

const SEARCHES: [keyof Membership, string][] = [
  ['author', 'author'],
  ['reviewRequested', 'review-requested'],
  ['reviewedBy', 'reviewed-by']
]

const CI_STATES: Record<string, CiState> = {
  SUCCESS: 'passing',
  FAILURE: 'failing',
  ERROR: 'failing',
  PENDING: 'pending',
  EXPECTED: 'pending'
}

const iso = (time: string): string => new Date(time).toISOString()
const isoOrNull = (time: string | null | undefined): string | null => (time ? iso(time) : null)
const loginOf = (actor: { login: string } | null): string => actor?.login ?? 'ghost'

/** The viewer's login and teams (`org/slug`, lower case) that review requests are matched against. */
interface Viewer {
  login: string
  teams: ReadonlySet<string>
}

/** The latest review request for the viewer or one of the viewer's teams. */
function viewerRequestedAt(pr: PrNode, viewer: Viewer): string | null {
  const isViewer = ({ requestedReviewer: r }: PrNode['reviewRequests']['nodes'][number]) =>
    r?.login?.toLowerCase() === viewer.login.toLowerCase() ||
    viewer.teams.has(`${r?.organization?.login}/${r?.slug}`.toLowerCase())
  return isoOrNull(pr.reviewRequests.nodes.filter(isViewer).at(-1)?.createdAt)
}

/** The later of the head commit and the latest force push, else the PR's creation. */
function lastPushOf(pr: PrNode): string {
  const pushes = [pr.commits.nodes[0]?.commit.committedDate, pr.forcePushes.nodes[0]?.createdAt]
    .filter((t): t is string => t !== undefined)
    .map(iso)
  return pushes.reduce((latest, t) => (t > latest ? t : latest), pushes[0] ?? iso(pr.createdAt))
}

function changesRequestedOf(pr: PrNode): ChangesRequestedReview | null {
  const changes = pr.changesRequested.nodes[0]
  if (!changes) return null
  return {
    reviewId: changes.id,
    reviewer: loginOf(changes.author),
    submittedAt: iso(changes.submittedAt)
  }
}

const ciStateOf = (pr: PrNode): CiState =>
  CI_STATES[pr.commits.nodes[0]?.commit.statusCheckRollup?.state ?? ''] ?? 'none'

function toSnapshot(pr: PrNode, viewer: Viewer): PullRequestSnapshot {
  return {
    ref: { repo: pr.repository.nameWithOwner, number: pr.number },
    title: pr.title,
    body: pr.body,
    url: pr.url,
    author: loginOf(pr.author),
    isDraft: pr.isDraft,
    state: pr.state.toLowerCase() as PrState,
    baseRef: pr.baseRefName,
    headRef: pr.headRefName,
    isCrossRepository: pr.isCrossRepository,
    headSha: Sha(pr.headRefOid),
    ciState: ciStateOf(pr),
    lastPushAt: lastPushOf(pr),
    lastReviewAt: isoOrNull(pr.reviews.nodes[0]?.submittedAt),
    lastCommentAt: isoOrNull(pr.comments.nodes[0]?.createdAt),
    reviewRequestedAt: viewerRequestedAt(pr, viewer),
    latestChangesRequested: changesRequestedOf(pr),
    closedAt: isoOrNull(pr.mergedAt ?? pr.closedAt)
  }
}

interface OctokitFailure {
  status?: unknown
  headers?: Record<string, string | undefined>
  response?: { headers?: Record<string, string | undefined> }
  errors?: { type?: string; path?: unknown[] }[]
}

function retryAtOf(headers: Record<string, string | undefined>): string | undefined {
  const after = headers['retry-after']
  if (after !== undefined) return new Date(Date.now() + Number(after) * 1000).toISOString()
  const reset = headers['x-ratelimit-reset']
  if (reset !== undefined && headers['x-ratelimit-remaining'] === '0') {
    return new Date(Number(reset) * 1000).toISOString()
  }
  return undefined
}

function isRateLimited(headers: Record<string, string | undefined>, failure: OctokitFailure) {
  return (
    headers['x-ratelimit-remaining'] === '0' ||
    headers['retry-after'] !== undefined ||
    failure.errors?.some((e) => e.type === 'RATE_LIMITED') === true
  )
}

function failureOf(error: unknown): GitHubReadFailure {
  const failure = error as OctokitFailure
  const { status, response } = failure
  const headers = response?.headers ?? failure.headers ?? {}
  const rateLimited = isRateLimited(headers, failure)
  if (status === 401 || (status === 403 && !rateLimited)) return { reason: 'gh token rejected' }
  if (!rateLimited) return { reason: 'GitHub unreachable' }
  const retryAt = retryAtOf(headers)
  return retryAt ? { reason: 'rate limited', retryAt } : { reason: 'rate limited' }
}

type Query = <T>(document: string, variables: Record<string, unknown>) => Promise<T>

const NO_MEMBERSHIP: Membership = { author: false, reviewRequested: false, reviewedBy: false }

/**
 * A GraphQL query that aborts after `timeoutMs`. Errors that all carry a path are node-level (e.g.
 * a PR in an org whose SAML SSO the token isn't authorized for); GitHub nulls those nodes and still
 * returns the rest.
 */
function createQuery(session: GitHubSession, timeoutMs: number): Query {
  return async <T>(document: string, variables: Record<string, unknown>): Promise<T> => {
    try {
      return await session.octokit.graphql<T>(document, {
        ...variables,
        request: { signal: AbortSignal.timeout(timeoutMs) }
      })
    } catch (error) {
      const { name, data, errors } = error as { name?: string; data?: T | null } & OctokitFailure
      if (name === 'GraphqlResponseError' && data && errors?.every((e) => e.path)) return data
      throw error
    }
  }
}

async function paged<T, D>(
  query: Query,
  document: string,
  variables: Record<string, unknown>,
  pageOf: (data: D) => Page<T>
): Promise<T[]> {
  const found: T[] = []
  let after: string | null = null
  for (;;) {
    const page: Page<T> = pageOf(await query<D>(document, { ...variables, after }))
    found.push(...page.nodes.filter((node) => node !== null))
    if (!page.pageInfo.hasNextPage) return found
    after = page.pageInfo.endCursor
  }
}

/** Teams the token can't read (an error, or a null org) don't count; they never fail a search. */
async function readTeams(query: Query, login: string): Promise<ReadonlySet<string>> {
  try {
    const { viewer } = await query<{
      viewer: { organizations: Nodes<{ login: string; teams: Nodes<{ slug: string }> | null }> }
    }>(VIEWER_TEAMS_QUERY, { login })
    return new Set(
      viewer.organizations.nodes.flatMap((org) =>
        (org?.teams?.nodes ?? []).map((team) => `${org.login}/${team.slug}`.toLowerCase())
      )
    )
  } catch {
    return new Set()
  }
}

const toBranchPr = (pr: OpenPrNode): BranchPr => ({
  number: pr.number,
  baseRef: pr.baseRefName,
  headRef: pr.headRefName,
  isCrossRepository: pr.isCrossRepository
})

const isNotFound = (error: unknown): boolean =>
  (error as OctokitFailure).errors?.some((e) => e.type === 'NOT_FOUND') === true

/**
 * Creates a read-only GitHubReader over GitHub GraphQL for the session's viewer. Every request
 * is aborted after `timeoutMs` (default 30 s) and reported as GitHub unreachable.
 */
export function createGitHubReader(
  session: GitHubSession,
  opts: { timeoutMs?: number } = {}
): GitHubReader {
  const query = createQuery(session, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  /** The teams of the last search, so readPullRequest in the same sync matches the same way. */
  let viewer: Viewer = { login: session.login, teams: new Set() }

  return {
    async searchInbox() {
      viewer = { login: session.login, teams: await readTeams(query, session.login) }
      const hits = new Map<string, SearchHit>()
      try {
        for (const [flag, qualifier] of SEARCHES) {
          const q = `is:pr is:open ${qualifier}:${session.login}`
          const prs = await paged(
            query,
            SEARCH_QUERY,
            { q },
            (d: { search: Page<PrNode> }) => d.search
          )
          for (const pr of prs) {
            const snapshot = toSnapshot(pr, viewer)
            const key = prKey(snapshot.ref)
            const membership = hits.get(key)?.membership ?? NO_MEMBERSHIP
            hits.set(key, { snapshot, membership: { ...membership, [flag]: true } })
          }
        }
      } catch (error) {
        return err(failureOf(error))
      }
      return ok([...hits.values()])
    },

    async readPullRequest(ref: PrRef) {
      const [owner, name] = ref.repo.split('/')
      try {
        const { repository } = await query<{
          repository: { pullRequest: PrNode | null } | null
        }>(PULL_REQUEST_QUERY, { owner, name, number: ref.number })
        const pr = repository?.pullRequest
        return ok(pr ? toSnapshot(pr, viewer) : null)
      } catch (error) {
        return isNotFound(error) ? ok(null) : err(failureOf(error))
      }
    },

    async listOpenPullRequests(repo: string) {
      const [owner, name] = repo.split('/')
      try {
        const open = await paged(
          query,
          OPEN_PULL_REQUESTS_QUERY,
          { owner, name },
          (d: { repository: { pullRequests: Page<OpenPrNode> } }) => d.repository.pullRequests
        )
        return ok(open.map(toBranchPr))
      } catch (error) {
        return err(failureOf(error))
      }
    }
  }
}
