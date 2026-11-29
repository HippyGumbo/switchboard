# SB-1.2 GitHub and Jira sync Implementation Plan

> **For agentic workers:** Execute with the spec-implement skill. Steps use checkbox (- [ ]) syntax.

**Goal:** The engine polls GitHub every 60 s for every open PR you author, are asked to review or have reviewed, stores them as PullRequests in a new Work Tracking context with ordered domain events, links each to its Jira story through `claude -p`, and the window shows them in a three-tab inbox.

**Architecture:** `@sb/tracking` holds pure domain functions (PR diff → events, stack positions, Jira key detection, cache policy), three use cases (`SyncGitHub`, `LinkIssues`, `GetInbox`) and four ports (`GitHubReader`, `IssueTracker`, `PullRequestRepository`, `JiraCache`). A `@sb/tracking/testing` subpath exports in-memory fakes and port contract suites that both the fakes and the real adapters run. A sync reads everything first, then commits all PR changes and its events, sorted by GitHub time, in one SQLite transaction. `apps/engine` wires the Octokit reader, the SQLite repository and cache, the jira-mcp tracker and the `@sb/github-poller` timer, registers the sync as a catch-up job, serves `GET /inbox` and broadcasts `inbox.changed`. The renderer reads `/inbox` through TanStack Query and renders it with TanStack Table into shadcn components.

**Tech Stack:** TypeScript ~6.0, Vitest, zod 4, `@octokit/core` GraphQL, Drizzle + better-sqlite3, Hono, `claude -p` (Claude Code 2.1), React 19, Tailwind CSS v4 (`@tailwindcss/vite`), shadcn/ui, `@tanstack/react-query`, `@tanstack/react-table`, Testing Library + jsdom.

**Spec:** `docs/specs/sb-1-2-github-and-jira-sync/spec.md`
**Spec version:** 4

**Revised for spec v2 (2026-11-29):** Tasks 1 to 14 were built on spec v1 and are complete (drift on HEAD 2d9d908: every criterion Met but AC-008.4). The ten criteria spec v2 added were built in 16a3ee9 and earlier tasks. Task 15 closes the two test gaps drift found; Traceability lists all v2 criteria.

**Revised for spec v3 (2026-11-29):** Tasks 16 to 18 fix the validation blockers at d330406: a dismissed review re-announcing an older one (AC-006.6), the GraphQL cost of `Team.members` and the 10-request window (AC-007.3, AC-007.4), and a rejected gh token that never recovers (AC-009.7).

**Revised for spec v4 (2026-11-29):** AC-004.7 (creation time when a PR has no pushes) was built in 1ccea24 and needs no task. Task 19 adds the per-repository open-PR list cache (AC-005.5, AC-005.6), the remaining validation blocker: every sync still lists every inbox repository's open PRs. The two accepted limits (team matching, pre-0002 review time) are decisions only and need no task.

**Revised after v4 validation (0856463):** Task 20 fixes the remaining blocker: a reused open-PR list ignored this sync's branches for inbox PRs and still counted PRs this sync read as merged, closed or gone.

## Global Constraints

- TypeScript strict, `~6.0`; Prettier style per AGENTS.md (no semicolons, single quotes, no trailing commas, 100 columns); packages named `@sb/<name>`.
- New packages: `@sb/tracking` (`packages/contexts/tracking`), `@sb/github-poller` (`packages/adapters/driving/github-poller`), `@sb/jira-mcp` (`packages/adapters/driven/jira-mcp`). `github-octokit` gains `GitHubReader`; `sqlite` gains the `PullRequestRepository` and Jira cache tables and migrations. Each new package has a `README.md` (template `docs/package-readme-template.md`) and a `CLAUDE.md` containing only `@./README.md`.
- GitHub: github.com only, Octokit GraphQL, the token from the SB-1.1 login check (`GitHubSession.octokit`). Poll interval 60 s. Reads only.
- Jira: `claude` (native `claude.exe`, or an npm `claude.cmd` shim on Windows) on PATH, signed in to claude.ai with the Atlassian connector. A lookup times out after 120 s. One lookup at a time. Only the connector's three read tools (`getAccessibleAtlassianResources`, `getJiraIssue`, `searchJiraIssuesUsingJql`).
- Time values: recently closed 24 h; Jira refresh 24 h; Jira failure retry 15 min.
- The architecture's dependency rules apply to every new package; the renderer imports only `@sb/api-client` and `@sb/api-contract`.
- `GitHubReader` and `IssueTracker` contract tests run against the in-memory fake and the real adapter: GitHub against recorded GraphQL responses, Jira against recorded `claude -p` output.
- Done means `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test` all pass.
- Add dependencies with `pnpm add` at their latest version at implementation time; don't hand-pin.

## Review Focus

1. **A stored open PR that GitHub no longer shows** (repo deleted, access revoked, PR deleted). Expected: the leaving check gets "not visible", the PR is removed like one you left, and the sync succeeds. It must not fail every sync from then on. Tests in Task 8 (`readPullRequest returns null for a PR that is not visible`) and Task 5 (`a PR GitHub no longer shows is removed`).
2. **More than one page of search results** (over 50 PRs in one search, or over 100 open PRs in a repo for stacks). Expected: every page is read through the cursor. Test in Task 8 (`follows search and repository pagination`).
3. **A PR whose author account is deleted** (`author: null`, shown by GitHub as ghost). Expected: author login `ghost`, no crash. Test in Task 8 (`maps a deleted author to ghost`).
4. **A branch cycle** (A's base is B's head and B's base is A's head). Expected: stack computation ends, and each position has 1 ≤ n ≤ m. Test in Task 2 (`a branch cycle terminates`).
5. **Quitting during a Jira lookup.** Expected: `stop` aborts the `claude` child, writes nothing to the cache after the database closes, and resolves. Tests in Task 6 (`stop aborts the lookup in flight and saves nothing`) and Task 9 (`passes the abort signal to the claude process`).

---

## File map

```
docs/glossary.md                                   new terms (AC-001.4)
packages/contexts/tracking/                        @sb/tracking
  src/domain/pull-request.ts                       PullRequest, roles, observe() → events, recently closed
  src/domain/stack.ts                              stack positions
  src/domain/jira.ts                               key detection, JiraIssue, cache entry policy, JiraLink
  src/domain/events.ts                             the four event types
  src/ports/*.ts                                   GitHubReader, IssueTracker, PullRequestRepository, JiraCache
  src/application/sync-github.ts                   SyncGitHub + SyncStatus
  src/application/link-issues.ts                   LinkIssues (serial lookup queue)
  src/application/get-inbox.ts                     GetInbox
  src/testing/                                     fakes + contract suites (subpath export ./testing)
  src/index.ts                                     public surface
packages/adapters/driven/sqlite/                   pull_requests + jira_cache tables, migration 0001, repository, cache
packages/adapters/driven/github-octokit/           github-reader.ts + recorded fixtures
packages/adapters/driven/jira-mcp/                 @sb/jira-mcp: claude -p tracker + recorded fixtures
packages/adapters/driving/github-poller/           @sb/github-poller: 60 s timer, single flight, rate-limit wait
packages/api-contract/src/inbox.ts                 INBOX_PATH, InboxResponse, inbox.changed
packages/adapters/driving/http-api/                GET /inbox
packages/api-client/                               getInbox()
apps/engine/src/                                   wiring, inbox-dto.ts, main.ts
apps/desktop/                                      Tailwind v4, shadcn, TanStack; src/renderer/src/inbox/*; main external links
```

Test files sit next to their source as `*.test.ts(x)`. New packages copy the shape of `@sb/kernel`: `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, scripts `test: vitest run` and `typecheck: tsc --noEmit`, a `tsconfig.json` extending `@sb/config/tsconfig.base.json`, devDeps `@sb/config`, `vitest`.

---

### Task 1: Glossary, tracking package and the PullRequest model

**Covers:** R-001, AC-001.1, AC-001.4, R-002 (role), AC-002.2, R-004 (fields), AC-004.3, R-006, AC-006.1, AC-006.2, AC-006.3, AC-006.4, AC-006.5, R-007 (event time), AC-007.2, R-008, AC-008.2 (domain rule)

**Files:**

- Modify: `docs/glossary.md`
- Create: `packages/contexts/tracking/{package.json,tsconfig.json,README.md,CLAUDE.md}`, `src/domain/{pull-request,events}.ts`, `src/application/.gitkeep`, `src/ports/.gitkeep`, `src/index.ts`
- Test: `packages/contexts/tracking/src/domain/pull-request.test.ts`, `packages/contexts/tracking/src/package.test.ts`

**Interfaces:**

- Consumes: `PrRef`, `Sha`, `DomainEvent` from `@sb/kernel`.
- Produces (`src/domain/pull-request.ts` and `events.ts`, re-exported from `src/index.ts`):

  ```ts
  type PrRole = 'author' | 'review requested' | 'reviewed'
  type PrState = 'open' | 'merged' | 'closed'
  type CiState = 'passing' | 'failing' | 'pending' | 'none'
  interface StackPosition {
    readonly index: number
    readonly size: number
  } // "index of size", 1-based
  interface Membership {
    readonly author: boolean
    readonly reviewRequested: boolean
    readonly reviewedBy: boolean
  }
  interface ChangesRequestedReview {
    readonly reviewId: string
    readonly reviewer: string
    readonly submittedAt: string
  }
  /** What GitHub says about one PR, already in domain terms. Times are ISO-8601 UTC. */
  interface PullRequestSnapshot {
    ref: PrRef
    title: string
    body: string
    url: string
    author: string
    isDraft: boolean
    state: PrState
    baseRef: string
    headRef: string
    isCrossRepository: boolean
    headSha: Sha
    ciState: CiState
    lastPushAt: string
    lastReviewAt: string | null
    lastCommentAt: string | null
    reviewRequestedAt: string | null
    latestChangesRequested: ChangesRequestedReview | null
    closedAt: string | null // mergedAt for merged PRs
  }
  interface PullRequest {
    ref: PrRef
    title: string
    url: string
    author: string
    isDraft: boolean
    state: PrState
    baseRef: string
    headRef: string
    headSha: Sha
    role: PrRole
    reviewRequested: boolean
    ciState: CiState
    stack: StackPosition | null
    lastActivityAt: string
    closedAt: string | null
    jiraKey: string | null
    latestChangesRequestedId: string | null
  }
  interface Observation {
    snapshot: PullRequestSnapshot
    role: PrRole
    reviewRequested: boolean
    stack: StackPosition | null
  }
  const RECENTLY_CLOSED_MS = 24 * 60 * 60 * 1000
  function roleOf(m: Membership): PrRole | null // null when nothing matched
  function lastActivityOf(s: PullRequestSnapshot): string
  function observe(
    stored: PullRequest | undefined,
    obs: Observation,
    now: Date
  ): { pr: PullRequest; events: TrackingEvent[] }
  function isRecentlyClosed(pr: PullRequest, now: Date): boolean
  const prKey: (ref: PrRef) => string // "owner/name#123"

  type ReviewRequested = DomainEvent<'ReviewRequested', { pr: PrRef }>
  type PullRequestPushed = DomainEvent<
    'PullRequestPushed',
    { pr: PrRef; previousSha: Sha; headSha: Sha }
  >
  type ChangesRequested = DomainEvent<
    'ChangesRequested',
    { pr: PrRef; reviewer: string; reviewId: string }
  >
  type PullRequestClosed = DomainEvent<'PullRequestClosed', { pr: PrRef; merged: boolean }>
  type TrackingEvent = ReviewRequested | PullRequestPushed | ChangesRequested | PullRequestClosed
  ```

  `observe` sets `jiraKey` from `detectJiraKey` (Task 3). Until Task 3 lands, set it to `null`; Task 3 replaces that line.

- [x] **Step 1: Glossary.** Add rows (context Work Tracking): **PullRequest** (an open or recently closed GitHub PR in your inbox, keyed by PrRef; holds role, CI state, stack position, last activity and its Jira link), **PR role** (author, review requested or reviewed; author wins over review requested, which wins over reviewed), **CI state** (passing, failing, pending or none, from the head commit's check rollup), **Stack position** (`n of m` for a PR whose base is another open PR's head, or whose head is another open PR's base), **Jira link** (the Jira key detected on a PR and the cached issue it points to: waiting, found, not found or Jira unavailable), **Sync status** (last successful GitHub sync, whether one is running, and the current failure reason).
- [x] **Step 2: Write the failing tests** in `pull-request.test.ts`, using a `snapshot(overrides)` builder:
  - `roleOf: author wins over review requested, which wins over reviewed` — `{author,reviewRequested,reviewedBy}` all true → `'author'`; `{reviewRequested,reviewedBy}` → `'review requested'`; `{reviewedBy}` → `'reviewed'`; none → `null`.
  - `last activity is the latest push, review or comment` — push 10:00, review 10:20, comment 10:10 → `'…10:20…'`; a different `title`/`body` with the same three times gives the same value.
  - `first sight emits ReviewRequested only when a request is pending` — `observe(undefined, {reviewRequested: true})` → one `ReviewRequested`; `reviewRequested: false` with a `latestChangesRequested` and a closed state → no events.
  - `review newly requested emits ReviewRequested at the request time` — stored `reviewRequested: false`, snapshot `reviewRequestedAt: '2026-11-01T10:00:00.000Z'` → `occurredAt` equals it; with `reviewRequestedAt: null` it equals `now`.
  - `new head SHA emits PullRequestPushed with both SHAs at the push time` — payload `{ pr, previousSha: 'a1', headSha: 'b2' }`, `occurredAt` = `lastPushAt`.
  - `a new changes-requested review emits ChangesRequested` — stored `latestChangesRequestedId: 'R1'`, snapshot review `{ reviewId: 'R2', reviewer: 'alice', submittedAt }` → payload `{ pr, reviewer: 'alice', reviewId: 'R2' }`, `occurredAt` = `submittedAt`; same id `'R1'` → none.
  - `merge or close emits PullRequestClosed at the close time` — stored open, snapshot `merged` → `{ merged: true }`; `closed` → `{ merged: false }`; `occurredAt` = `closedAt`. Stored already closed → none.
  - `no change, no event` — `observe(stored, sameSnapshot)` → `[]`.
  - `three missed pushes collapse to one event with the latest head` — stored `a1`, snapshot `c3` → exactly one `PullRequestPushed` with `headSha: 'c3'`.
  - `observe stores every R-004 field` — assert the returned `pr` has `ref, title, url, author, isDraft, state, baseRef, headRef, headSha, role, ciState, stack, lastActivityAt, closedAt`.
  - `recently closed lasts 24 hours` — `closedAt` T: `isRecentlyClosed` at T+23h59m true, at T+24h false; open PR false.
- [x] **Step 3: Write** `package.test.ts::has the standard context shape`: assert `package.json` name `@sb/tracking`, `src/{domain,application,ports}` are directories, `src/index.ts` exists, `README.md` exists, and `CLAUDE.md` content trimmed equals `@./README.md`. Also `glossary defines the new terms`: `docs/glossary.md` has a table row for each of PullRequest, PR role, stack position and Jira link (case-insensitive).
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test`. Expected: FAIL, modules missing.
- [x] **Step 5: Implement** the package and `pull-request.ts`/`events.ts`. `@sb/tracking` dependencies: `@sb/kernel` only. README states: domain imports only the kernel; a sync commits all its PR changes and events in one transaction (spec R-009 decision), the deliberate exception to one aggregate per transaction; `./testing` is for tests only.
- [x] **Step 6: Run** `pnpm --filter @sb/tracking test` and `pnpm lint`. Expected: PASS, 0 violations.
- [x] **Step 7: Commit** `Add Work Tracking context with the PullRequest model`.

### Task 2: Stack positions

**Covers:** R-005, AC-005.1, AC-005.2, AC-005.3, AC-005.4

**Files:**

- Create: `packages/contexts/tracking/src/domain/stack.ts`
- Test: `packages/contexts/tracking/src/domain/stack.test.ts`

**Interfaces:**

- Produces:

  ```ts
  interface BranchPr {
    readonly number: number
    readonly baseRef: string
    readonly headRef: string
    readonly isCrossRepository: boolean
  }
  /** Positions for every open PR of one repository that is in a stack. Standalone PRs are absent. */
  function stackPositions(open: BranchPr[]): Map<number, StackPosition>
  ```

  Parent of X: the PR Y ≠ X with `!Y.isCrossRepository && Y.headRef === X.baseRef` (lowest number if several). A cross-repository PR's head is never a parent, but its base can have a parent. `index` = 1 + number of ancestors. `size` = `index` + height of the longest chain of descendants. Walks keep a visited set so a cycle ends.

- [x] **Step 1: Write the failing tests:**
  - `linear stack gives n of 3` — #1 `main←a`, #2 `a←b`, #3 `b←c` → #1 `{1,3}`, #2 `{2,3}`, #3 `{3,3}`.
  - `standalone PR has no position` — #4 `main←x` alone → `get(4)` undefined.
  - `branching stack counts from the bottom and the longest chain above` — #1 `main←a`; #2 `a←b`; #3 `a←c`; #4 `c←d` → #1 `{1,3}`, #2 `{2,2}`, #3 `{2,3}`, #4 `{3,3}`.
  - `a fork's head branch is not followed` — #1 `main←a` (fork, `isCrossRepository: true`), #2 `a←b` in repo → neither has a position.
  - `a branch cycle terminates` (Review Focus 4) — #1 `b←a`, #2 `a←b` → returns, each position has `1 ≤ index ≤ size`.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- stack`. Expected: FAIL.
- [x] **Step 3: Implement** `stackPositions`; export it and `BranchPr` from `index.ts`.
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit** `Compute PR stack positions`.

### Task 3: Jira key detection and cache policy

**Covers:** R-010, AC-010.1, AC-010.2 (domain), R-012 (policy), AC-012.2, AC-012.3 (policy), AC-012.4 (policy), AC-011.2 (link view)

**Files:**

- Create: `packages/contexts/tracking/src/domain/jira.ts`
- Modify: `packages/contexts/tracking/src/domain/pull-request.ts` (`jiraKey: detectJiraKey(title, body)`)
- Test: `packages/contexts/tracking/src/domain/jira.test.ts`

**Interfaces:**

- Produces:

  ```ts
  function detectJiraKey(title: string, body: string): string | null
  interface JiraIssue {
    readonly key: string
    readonly summary: string
    readonly url: string
    readonly acceptanceCriteria: string | null
  }
  type IssueLookupStatus = 'not found' | 'Jira unavailable'
  interface JiraCacheEntry {
    readonly key: string
    readonly issue: JiraIssue | null // last successful lookup, kept across later failures
    readonly failure: IssueLookupStatus | null // last attempt's failure, null after a success
    readonly lastSuccessAt: string | null
    readonly lastAttemptAt: string
  }
  type JiraLink =
    | { status: 'waiting'; key: string }
    | { status: 'found'; key: string; issue: JiraIssue }
    | { status: 'not found' | 'Jira unavailable'; key: string }
  const JIRA_REFRESH_MS = 24 * 60 * 60 * 1000,
    JIRA_RETRY_MS = 15 * 60 * 1000
  function isLookupDue(entry: JiraCacheEntry | undefined, now: Date): boolean
  function recordLookup(
    previous: JiraCacheEntry | undefined,
    key: string,
    result: Result<JiraIssue, IssueLookupStatus>,
    now: Date
  ): JiraCacheEntry
  function jiraLinkFor(key: string | null, entry: JiraCacheEntry | undefined): JiraLink | null
  ```

  Key pattern `[A-Z][A-Z0-9_]+-\d+` with word boundaries; browse URL `https://<site>.atlassian.net/browse/<KEY>`. In the title, the earliest match of either form wins; then the first browse URL in the body; bare keys in the body are ignored. Due: no entry; or `failure` set and `now - lastAttemptAt ≥ JIRA_RETRY_MS`; or no failure and `now - lastSuccessAt ≥ JIRA_REFRESH_MS`. `jiraLinkFor`: `issue` → found; else `failure` → that status; else waiting; `key` null → null.

- [x] **Step 1: Write the failing tests:**
  - `detects the Jira key` — `it.each` over the four AC-010.1 rows exactly (`'ABC-123: Fix leak','' → 'ABC-123'`; `'Fix leak','See https://acme.atlassian.net/browse/OTT-42' → 'OTT-42'`; `'ABC-1 Fix leak','https://acme.atlassian.net/browse/OTT-42' → 'ABC-1'`; `'Fix leak','Uses SHA-256 and UTF-8, part of OTT-42' → null`).
  - `a changed title relinks the PR` — `observe` with stored `jiraKey: 'ABC-1'` and title `'ABC-2 Fix'` → `pr.jiraKey === 'ABC-2'`.
  - `a 23 h old success is not due; 24 h is` — `isLookupDue` false at +23h, true at +24h.
  - `a failure is due again after 15 minutes` — false at +14m59s, true at +15m.
  - `a failed refresh keeps the old issue` — `recordLookup(okEntry, 'ABC-1', err('Jira unavailable'), now)` keeps `issue`, sets `failure`; `jiraLinkFor` → `found` with the old issue.
  - `link states` — no entry → `waiting`; `not found` entry → `{status:'not found', key}`; success with `acceptanceCriteria: null` → `found` with `issue.acceptanceCriteria === null`; key null → null.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- jira`. Expected: FAIL.
- [x] **Step 3: Implement** `jira.ts`, wire `detectJiraKey` into `observe`, export from `index.ts`.
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test`. Expected: PASS.
- [x] **Step 5: Commit** `Detect Jira keys and add the Jira cache policy`.

### Task 4: Ports, fakes and contract suites

**Covers:** R-001 (ports), AC-001.2

**Files:**

- Create: `packages/contexts/tracking/src/ports/{github-reader,issue-tracker,pull-request-repository,jira-cache}.ts`, `src/testing/{fakes,github-reader.contract,issue-tracker.contract,repository.contract,index}.ts`
- Modify: `packages/contexts/tracking/package.json` (`"exports": { ".": "./src/index.ts", "./testing": "./src/testing/index.ts" }`, dependency `vitest` because `testing/` imports it), `src/index.ts` (export ports)
- Test: `packages/contexts/tracking/src/testing/fakes.test.ts`

**Interfaces:**

- Produces (ports, exported from `@sb/tracking`):

  ```ts
  type SyncFailureReason = 'GitHub unreachable' | 'rate limited' | 'gh token rejected'
  interface GitHubReadFailure {
    readonly reason: SyncFailureReason
    readonly retryAt?: string
  }
  interface SearchHit {
    readonly snapshot: PullRequestSnapshot
    readonly membership: Membership
  }
  interface GitHubReader {
    /** Open PRs matching author:, review-requested: or reviewed-by: the viewer, merged per PR. */
    searchInbox(): Promise<Result<SearchHit[], GitHubReadFailure>>
    /** null when GitHub no longer shows the PR to you. */
    readPullRequest(ref: PrRef): Promise<Result<PullRequestSnapshot | null, GitHubReadFailure>>
    listOpenPullRequests(repo: string): Promise<Result<BranchPr[], GitHubReadFailure>>
  }
  interface IssueLookupFailure {
    readonly status: IssueLookupStatus
    readonly detail: string
  }
  interface IssueTracker {
    lookup(key: string, signal: AbortSignal): Promise<Result<JiraIssue, IssueLookupFailure>>
  }
  interface PullRequestRepository {
    all(): PullRequest[]
    /** One transaction: upserts by PrRef, removals, then events appended in the given order. */
    commitSync(change: { upserts: PullRequest[]; removals: PrRef[] }, events: TrackingEvent[]): void
  }
  interface JiraCache {
    get(key: string): JiraCacheEntry | undefined
    save(entry: JiraCacheEntry): void
  }
  ```

- Produces (`@sb/tracking/testing`):

  ```ts
  function createFakeGitHubReader(init?: Partial<FakeGitHubWorld>): FakeGitHubReader
  interface FakeGitHubWorld {
    hits: SearchHit[]
    pullRequests: Map<string, PullRequestSnapshot | null>
    openByRepo: Map<string, BranchPr[]>
  } // keys: prKey(ref) / repo
  interface FakeGitHubReader extends GitHubReader, FakeGitHubWorld {
    fail: Partial<Record<keyof GitHubReader, GitHubReadFailure>>
    calls: { method: keyof GitHubReader; arg?: string }[]
  }
  function createFakeIssueTracker(
    issues?: Record<string, JiraIssue | IssueLookupFailure>
  ): FakeIssueTracker // unknown key → not found
  interface FakeIssueTracker extends IssueTracker {
    calls: string[]
    maxConcurrent: number
    gate?: Promise<void>
  } // awaits gate if set
  function createFakeStore(): {
    repository: PullRequestRepository
    cache: JiraCache
    events(): TrackingEvent[]
  }
  const githubContract: {
    hits: SearchHit[]
    merged: PullRequestSnapshot
    hidden: PrRef
    repo: string
    open: BranchPr[]
  }
  function describeGitHubReaderContract(
    name: string,
    make: (scenario: 'inbox' | 'rate limited' | 'token rejected' | 'unreachable') => GitHubReader
  ): void
  const issueContract: { key: string; issue: JiraIssue; withoutAc: JiraIssue; missingKey: string }
  function describeIssueTrackerContract(
    name: string,
    make: (
      scenario: 'found' | 'found without AC' | 'not found' | 'mcp error' | 'invalid output'
    ) => IssueTracker
  ): void
  function describeRepositoryContract(
    name: string,
    make: () => { repository: PullRequestRepository; cache: JiraCache; events(): TrackingEvent[] }
  ): void
  ```

  `githubContract.hits` has three PRs: `acme/api#1` authored, CI `passing`, in a stack; `acme/web#7` team review requested, CI `pending`, with a changes-requested review; `other/lib#3` reviewed, opened from a fork, `author` `ghost`, CI `none`. `merged` is `acme/api#2` merged; `hidden` is `acme/api#9`. The fake store `JSON.stringify`s each event before it changes anything, so an unserialisable payload throws and nothing is stored, like SQLite.

- [x] **Step 1: Write the contract suites.** Each `describe(name, …)` holds these `it`s:
  - GitHubReader: `searchInbox returns the contract hits` (deep equal, sorted by `prKey`), `readPullRequest returns a merged PR`, `readPullRequest returns null for a PR that is not visible`, `listOpenPullRequests returns every open PR's branches`, `rate limited → reason rate limited with retryAt`, `401 → gh token rejected`, `unreachable → GitHub unreachable`.
  - IssueTracker: `found → issue with plain-text AC`, `found without AC → acceptanceCriteria null`, `not found → status not found`, `MCP error → Jira unavailable`, `invalid output → Jira unavailable`. Failures carry a non-empty `detail`.
  - Repository: `two upserts of the same PrRef are one PullRequest` (AC-001.2), `commitSync applies upserts and removals and appends events in order`, `an unserialisable event rolls back the whole change`, `the Jira cache returns saved entries by key`.
- [x] **Step 2: Write** `fakes.test.ts`, which runs all three suites against the fakes (`make` for the fake GitHub reader builds a world from `githubContract`, with `fail` set per scenario).
- [x] **Step 3: Run** `pnpm --filter @sb/tracking test -- fakes`. Expected: FAIL, modules missing.
- [x] **Step 4: Implement** the ports and fakes.
- [x] **Step 5: Run** `pnpm --filter @sb/tracking test` and `pnpm lint`. Expected: PASS, 0 violations.
- [x] **Step 6: Commit** `Add tracking ports, fakes and contract suites`.

### Task 5: SyncGitHub use case

**Covers:** R-002, AC-002.1, AC-002.3, AC-002.4, R-004, AC-004.1, R-005 (wiring), AC-005.1, R-006, AC-006.1, R-007, AC-007.1, AC-007.2, R-008, AC-008.1, AC-008.3, R-009, AC-009.1 (status), AC-009.3, AC-009.4, AC-010.2

**Files:**

- Create: `packages/contexts/tracking/src/application/sync-github.ts`
- Test: `packages/contexts/tracking/src/application/sync-github.test.ts`

**Interfaces:**

- Consumes: Task 1 to 4.
- Produces:

  ```ts
  interface SyncStatus {
    readonly lastSyncedAt: string | null
    readonly running: boolean
    readonly failure: SyncFailureReason | null
  }
  type SyncOutcome = { ok: true } | { ok: false; failure: GitHubReadFailure }
  interface SyncGitHub {
    run(): Promise<SyncOutcome>
    status(): SyncStatus
  }
  function createSyncGitHub(deps: {
    reader: GitHubReader
    repository: PullRequestRepository
    clock: Clock
    onChange: () => void
  }): SyncGitHub
  ```

  `run`: set `running`, `onChange()`. Read phase, returning the failure on the first error: `searchInbox`; `readPullRequest` for each stored PR with `state === 'open'` that is not in the hits; `listOpenPullRequests` for each repo among the hits. Then, with nothing read failing: for each hit, `observe(stored, { snapshot, role: roleOf(membership)!, reviewRequested: membership.reviewRequested, stack }, now)`; for each missing PR, a `null` or still-open snapshot → removal (no event), a merged or closed one → `observe(stored, { snapshot, role: stored.role, reviewRequested: stored.reviewRequested, stack: null }, now)`. Sort all events by `Date.parse(occurredAt)`, stable, and call `commitSync` once. Finish: on success `lastSyncedAt = now`, `failure = null`; on failure `failure = reason`, `lastSyncedAt` unchanged; `running = false`; `onChange()`. `running` resets in `finally`.

- [x] **Step 1: Write the failing tests** (fake reader + fake store, fixed clock):
  - `stores matching PRs with their role` — `it.each` over the four AC-002.1 rows as memberships (`author`; `reviewRequested`; `reviewRequested` for a team request; `reviewedBy` only) → stored `state 'open'`, role `author | review requested | review requested | reviewed`.
  - `stores PRs from any repository` — hits in `acme/api` and `other/lib` → both stored; `listOpenPullRequests` called with exactly those two repos.
  - `a PR matching no search is not stored` — the fake reader returns no hit for a PR that exists only in `pullRequests` → `all()` empty (AC-002.3: membership comes only from the three searches; the query strings are pinned in Task 8).
  - `stores every R-004 field and the stack position` — hit `acme/api#2` with open PRs #1/#2/#3 as in AC-005.1 → stored `stack {index: 2, size: 3}` and the other fields from the snapshot.
  - `events are committed in GitHub time order across PRs` — AC-007.1: stored A (sha `a1`) and B open; hits A with sha `a2` pushed 10:00 and changes requested 10:10; B missing, `readPullRequest(B)` closed 10:05 → `events()` types `[PullRequestPushed, PullRequestClosed, ChangesRequested]` with refs A, B, A, and each `occurredAt` is the GitHub time, not the clock.
  - `a merged PR stays stored as merged` — AC-008.1: stored open, missing from hits, read back merged at T → stored `state 'merged'`, `closedAt` T, one `PullRequestClosed { merged: true }`.
  - `leaving removes the PR without an event` — AC-008.3: stored with `reviewRequested`, missing from hits, read back open → not in `all()`, `events()` empty.
  - `a PR GitHub no longer shows is removed` (Review Focus 1) — `readPullRequest` → `ok(null)` → removed, run returns `{ ok: true }`.
  - `a failed query stores nothing` — AC-009.4: `fail.listOpenPullRequests` set → `all()` and `events()` unchanged; outcome `{ ok: false, failure }`.
  - `failure is reported with the last successful sync time` — success at T1, then `fail.searchInbox = { reason: 'rate limited', retryAt }` → `status()` `{ lastSyncedAt: T1, running: false, failure: 'rate limited' }`; `it.each` over the three reasons.
  - `a later success clears the failure` — AC-009.3: then success at T2 → `{ lastSyncedAt: T2, failure: null }`.
  - `running is reported and onChange fires at start and end` — `status().running` is true inside a gated `searchInbox`; `onChange` called twice per run.
  - `a retitled PR is relinked` — AC-010.2: stored `jiraKey 'ABC-1'`, hit titled `'ABC-2 …'` → stored `jiraKey 'ABC-2'`.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- sync-github`. Expected: FAIL.
- [x] **Step 3: Implement** `sync-github.ts`; export from `index.ts`.
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test`. Expected: PASS.
- [x] **Step 5: Commit** `Add SyncGitHub use case`.

### Task 6: LinkIssues and GetInbox use cases

**Covers:** R-011 (use-case side), AC-011.1, AC-011.2, AC-011.3 (status, key kept, logged), AC-011.4, R-012, AC-012.1, AC-012.2, AC-012.3, AC-012.4, AC-012.5, R-008, AC-008.2, R-014 (order), AC-014.3 (data order)

**Files:**

- Create: `packages/contexts/tracking/src/application/{link-issues,get-inbox}.ts`
- Test: `packages/contexts/tracking/src/application/{link-issues,get-inbox}.test.ts`

**Interfaces:**

- Produces:

  ```ts
  interface LinkIssues {
    /** Queues a lookup for every distinct jiraKey of stored PRs that isLookupDue and is not already queued. */
    queueDue(): void
    /** Resolves when the queue is empty and nothing is in flight. */
    idle(): Promise<void>
    /** Drops the queue, aborts the lookup in flight, saves nothing more; resolves once it settles. */
    stop(): Promise<void>
  }
  function createLinkIssues(deps: {
    tracker: IssueTracker
    repository: PullRequestRepository
    cache: JiraCache
    clock: Clock
    logger: Logger
    onChange: () => void
  }): LinkIssues
  interface InboxEntry {
    readonly pr: PullRequest
    readonly jira: JiraLink | null
  }
  /** Open PRs and PRs closed less than 24 h ago, newest last activity first. */
  function createGetInbox(deps: {
    repository: PullRequestRepository
    cache: JiraCache
    clock: Clock
  }): () => InboxEntry[]
  ```

  One worker processes the queue serially. After each lookup: `cache.save(recordLookup(...))`, on failure `logger.warn('jira lookup failed', { key, status, detail })`, then `onChange()`.

- [x] **Step 1: Write the failing tests** in `link-issues.test.ts`:
  - `found issue is cached and linked` — AC-011.1: tracker has `ABC-1` → after `queueDue(); await idle()`, `jiraLinkFor('ABC-1', cache.get('ABC-1'))` is `found` with key, summary, url, AC.
  - `issue without AC is linked with no AC` — AC-011.2.
  - `a failed lookup keeps the key, records the status and logs the reason` — AC-011.3: `it.each(['not found', 'Jira unavailable'])` → link `{ status, key }`, `logger.warn` called with `{ key, status, detail }`.
  - `runs one lookup at a time` — AC-011.4: three keys, gated tracker → `maxConcurrent === 1`.
  - `a new key is queued` — AC-012.1.
  - `a 23 h old success is not looked up again` — AC-012.2: `calls` empty.
  - `a 24 h old success is refreshed and shown until it succeeds` — AC-012.3: entry 24 h old, gated tracker → during the lookup `jiraLinkFor` still `found` with old summary; after, the new summary.
  - `a failure is retried after 15 minutes` — AC-012.4: fail at T; `queueDue()` at T+14m → no call; at T+15m → one call.
  - `one lookup serves every PR with the key` — AC-012.5: two PRs with `ABC-1` → `calls` `['ABC-1']`.
  - `stop aborts the lookup in flight and saves nothing` (Review Focus 5) — the gated tracker sees `signal.aborted === true` after `stop()`; `cache.get` undefined; `stop()` resolves.
- [x] **Step 2: Write the failing tests** in `get-inbox.test.ts`:
  - `recently closed lasts 24 hours` — AC-008.2: PR closed at T is in the result at T+23h59m and absent at T+24h.
  - `entries are newest last activity first` — three open PRs at 09:00, 11:00, 10:00 → order 11, 10, 09.
  - `each entry carries its Jira link` — PR with `jiraKey` and no cache entry → `{ status: 'waiting', key }`; no key → `null`.
- [x] **Step 3: Run** `pnpm --filter @sb/tracking test -- link-issues get-inbox`. Expected: FAIL.
- [x] **Step 4: Implement** both; export from `index.ts`.
- [x] **Step 5: Run** `pnpm --filter @sb/tracking test`. Expected: PASS.
- [x] **Step 6: Commit** `Add LinkIssues and GetInbox use cases`.

### Task 7: SQLite repository, Jira cache and migration

**Covers:** R-001 (adapter), AC-001.2, R-004, AC-004.4 (storage), R-006 (same transaction), R-012, AC-012.6

**Files:**

- Modify: `packages/adapters/driven/sqlite/src/schema.ts`, `src/index.ts`, `package.json` (dep `@sb/tracking`), `src/database.test.ts` (schema version 1 → 2; table list becomes `['jira_cache', 'outbox', 'pull_requests']`, test renamed `creates the outbox, pull_requests and jira_cache tables`)
- Create: `packages/adapters/driven/sqlite/src/tracking-store.ts`, `drizzle/0001_*.sql` + `drizzle/meta/*` (generated)
- Test: `packages/adapters/driven/sqlite/src/tracking-store.test.ts`

**Interfaces:**

- Consumes: `PullRequestRepository`, `JiraCache`, `describeRepositoryContract` from Task 4; `Outbox` (existing).
- Produces (`@sb/sqlite`):

  ```ts
  function createPullRequestRepository(db: Db, outbox: Outbox): PullRequestRepository
  function createJiraCache(db: Db): JiraCache
  ```

  Tables: `pull_requests` with primary key `(repo, number)`, one column per `PullRequest` field (`stack_index`, `stack_size` nullable integers; booleans as integer mode boolean). `jira_cache` with primary key `key`, `issue` JSON text nullable, `failure`, `last_success_at`, `last_attempt_at`. `commitSync` runs inside `db.transaction`: upsert with `onConflictDoUpdate`, delete removals, `outbox.append` each event in order.

- [x] **Step 1: Write the failing test** `tracking-store.test.ts`: `describeRepositoryContract('sqlite', …)` on a temp migrated database, with `events()` reading `outbox.pending()`; plus `stored PRs and cache entries survive reopening the database` (AC-004.4, AC-012.6: commit, close, reopen, `all()` and `get()` return the same values).
- [x] **Step 2: Run** `pnpm --filter @sb/sqlite test`. Expected: FAIL.
- [x] **Step 3: Implement** the schema and run `pnpm --filter @sb/sqlite db:generate`. Expected: a new `drizzle/0001_*.sql` creating exactly the two tables.
- [x] **Step 4: Implement** `tracking-store.ts`, export both factories.
- [x] **Step 5: Run** `pnpm --filter @sb/sqlite test`. Expected: PASS, including the updated `database.test.ts`.
- [x] **Step 6: Commit** `Store PullRequests and the Jira cache in SQLite`.

### Task 8: Octokit GitHubReader

**Covers:** R-002, AC-002.1 (queries), AC-002.3, AC-002.4, R-003, AC-003.4, R-004, AC-004.1, AC-004.2, AC-004.3 (fields), AC-005.4 (fork flag), R-009, AC-009.1 (mapping), AC-009.2 (reset time)

**Files:**

- Create: `packages/adapters/driven/github-octokit/src/github-reader.ts`, `test/fixtures/*.json`, `README.md`, `CLAUDE.md`
- Modify: `src/index.ts`, `package.json` (dep `@sb/tracking`)
- Test: `packages/adapters/driven/github-octokit/src/github-reader.test.ts`

**Interfaces:**

- Consumes: `GitHubSession` (existing), `GitHubReader` + `describeGitHubReaderContract` + `githubContract` (Task 4).
- Produces: `function createGitHubReader(session: GitHubSession, opts?: { timeoutMs?: number }): GitHubReader` (default timeout 30 000 ms per request).

  Searches, each `search(type: ISSUE, first: 50, after: $cursor)` paged until `hasNextPage` is false: `is:pr is:open author:<login>`, `is:pr is:open review-requested:<login>` (GitHub includes team requests), `is:pr is:open reviewed-by:<login>`. No repo or org qualifier. Hits are merged by `nameWithOwner#number` with one `Membership` flag per search. Per-PR fields:

  ```graphql
  fragment Pr on PullRequest {
    number
    url
    title
    body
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
    reviewRequests: timelineItems(last: 1, itemTypes: [REVIEW_REQUESTED_EVENT]) {
      nodes {
        ... on ReviewRequestedEvent {
          createdAt
        }
      }
    }
    reviews(last: 1) {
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
  }
  ```

  `readPullRequest`: `repository(owner, name) { pullRequest(number) { ...Pr } }`; a null repository or PR, or a `NOT_FOUND` GraphQL error → `ok(null)`. `listOpenPullRequests`: `repository { pullRequests(states: OPEN, first: 100, after) { nodes { number baseRefName headRefName isCrossRepository } pageInfo { hasNextPage endCursor } } }`. Mapping: rollup `SUCCESS` → passing, `FAILURE | ERROR` → failing, `PENDING | EXPECTED` → pending, null → none; `lastPushAt` = later of the head commit's `committedDate` and the last force push; `author` null → `'ghost'`; state `MERGED|CLOSED|OPEN` lowercased; `closedAt` = `mergedAt ?? closedAt`; all times through `new Date(x).toISOString()`. Failures: status 401, or 403 without rate-limit headers → `gh token rejected`; `x-ratelimit-remaining: 0`, `retry-after`, or GraphQL error `type: 'RATE_LIMITED'` → `rate limited` with `retryAt` from `x-ratelimit-reset` (epoch seconds) or `retry-after` (seconds from now), absent if neither header exists; anything else (network, timeout, 5xx) → `GitHub unreachable`.

- [x] **Step 1: Record the fixtures.** Capture one real search response with `gh api graphql -f query=<the search query> -F q="is:pr is:open author:<you>" -F first=1` and use it as the shape reference. Write the fixtures in that exact response shape, anonymised, encoding `githubContract`: `search-author.json`, `search-review-requested.json` (two pages, the first with `hasNextPage: true`), `search-reviewed-by.json`, `pr-merged.json`, `pr-hidden.json` (`{ data: { repository: { pullRequest: null } } }`), `repo-open-page1.json` and `repo-open-page2.json`.
- [x] **Step 2: Write the failing tests** in `github-reader.test.ts`, with a fake `fetch` that routes on the request body's `variables` to a fixture, records every request, and builds an Octokit with `new Octokit({ auth: 'x', request: { fetch } })`:
  - `describeGitHubReaderContract('octokit', …)`: scenario `rate limited` answers 403 with `x-ratelimit-remaining: 0` and `x-ratelimit-reset: 1795000000`; `token rejected` answers 401; `unreachable` rejects with `TypeError('fetch failed')`.
  - `searches author, review-requested and reviewed-by for the viewer only` — the recorded `q` variables are exactly the three strings above with login `octocat`; none contains `involves:`, `mentions:`, `commenter:`, `assignee:`, `repo:`, `org:` or `user:`.
  - `sends only GraphQL queries` — AC-003.4: every request is `POST https://api.github.com/graphql` and every body's `query` starts with `query` and contains no `mutation`.
  - `maps the check rollup to CI state` — `it.each` over `SUCCESS, FAILURE, ERROR, PENDING, EXPECTED, null` → `passing, failing, failing, pending, pending, none`.
  - `maps push, review and comment times` — `lastPushAt` is the later of commit date and force push; `lastReviewAt`, `lastCommentAt`, `reviewRequestedAt`, `latestChangesRequested { reviewId, reviewer, submittedAt }` match the fixture.
  - `follows search and repository pagination` (Review Focus 2) — the PR from page 2 of each is in the result and the second request carries the first page's `endCursor`.
  - `maps a deleted author to ghost` (Review Focus 3).
  - `rate limit without reset headers has no retryAt` — 200 with GraphQL error `RATE_LIMITED` and no headers → `{ reason: 'rate limited' }`, `retryAt` undefined.
  - `times out as GitHub unreachable` — a fetch that never answers, `timeoutMs: 20`.
- [x] **Step 3: Run** `pnpm --filter @sb/github-octokit test`. Expected: FAIL.
- [x] **Step 4: Implement** `github-reader.ts`; export `createGitHubReader`. Write the package README (it implements `GitHubReader` and the login check, reads only, maps GitHub to domain types) and CLAUDE.md.
- [x] **Step 5: Run** `pnpm --filter @sb/github-octokit test`. Expected: PASS.
- [x] **Step 6: Commit** `Read the inbox from GitHub GraphQL`.

### Task 9: jira-mcp IssueTracker

**Covers:** R-011, AC-011.1, AC-011.2, AC-011.3 (adapter causes), AC-011.5

**Files:**

- Create: `packages/adapters/driven/jira-mcp/{package.json,tsconfig.json,README.md,CLAUDE.md}`, `src/{jira-mcp,index}.ts`, `test/fixtures/{found,found-no-ac,not-found,mcp-error,invalid}.json`
- Test: `packages/adapters/driven/jira-mcp/src/jira-mcp.test.ts`

**Interfaces:**

- Consumes: `IssueTracker`, `describeIssueTrackerContract`, `issueContract` (Task 4).
- Produces (`@sb/jira-mcp`, deps `@sb/kernel`, `@sb/tracking`, `zod`):

  ```ts
  /** Rejects with { code: 'ENOENT' } when claude is missing and { killed: true } on timeout or abort. */
  type RunClaude = (
    args: string[],
    opts: { timeoutMs: number; signal: AbortSignal }
  ) => Promise<{ code: number; stdout: string }>
  const JIRA_TIMEOUT_MS = 120_000
  const JIRA_READ_TOOLS = [
    'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
    'mcp__claude_ai_Atlassian__getJiraIssue',
    'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
  ]
  function createJiraMcpTracker(deps?: { run?: RunClaude; timeoutMs?: number }): IssueTracker
  ```

  Default `run` is `execFile('claude', args, { timeout, signal, maxBuffer: 10 MB })`. Arguments: `['-p', prompt(key), '--output-format', 'json', '--json-schema', JSON.stringify(LOOKUP_SCHEMA), '--tools', '', '--allowedTools', JIRA_READ_TOOLS.join(','), '--permission-mode', 'dontAsk']`. Prompt (exact copy):

  > Look up the Jira issue `<KEY>` with the Atlassian tools. Do not change anything. Reply with `status` "found", "not found" (the issue does not exist or you cannot see it) or "error" (a tool failed, with `error` saying why). For "found", give `summary`, the browse `url`, and `acceptanceCriteria`: the value of a field named Acceptance Criteria if the issue has one, else the description section headed Acceptance Criteria, else null. Give acceptanceCriteria as plain text with no markup.

  `LOOKUP_SCHEMA` is the JSON Schema of the zod object `{ status: 'found' | 'not found' | 'error', summary?: string, url?: string, acceptanceCriteria?: string | null, error?: string }`, generated with `z.toJSONSchema`. The adapter parses stdout as Claude's JSON result, reads its structured output (the field the recorded `found.json` shows), and validates it with the zod object. Mapping: ENOENT, killed, non-zero exit, `is_error: true`, unparsable or invalid output, or `status: 'error'` → `Jira unavailable` with a `detail`; `not found` → `not found`; `found` → `ok({ key, summary, url, acceptanceCriteria: acceptanceCriteria ?? null })`.

- [x] **Step 1: Record the fixtures.** Run the exact command once against a real issue with AC, one without, and a made-up key, and save stdout as `found.json`, `found-no-ac.json`, `not-found.json`. Rewrite issue content to match `issueContract`. Hand-derive `mcp-error.json` (structured output `{ status: 'error', error: '…' }`) and `invalid.json` (structured output missing `status`) from `found.json`.
- [x] **Step 2: Write the failing tests** in `jira-mcp.test.ts`, with `run` replaced by a stub returning a fixture and recording its args:
  - `describeIssueTrackerContract('jira-mcp', …)` over the five fixtures.
  - `missing claude → Jira unavailable` (rejects `{ code: 'ENOENT' }`).
  - `timeout → Jira unavailable` (rejects `{ killed: true }`), and `uses a 120 s timeout` (`opts.timeoutMs === 120_000`).
  - `allows only read-only Jira tools` — AC-011.5: args contain `--tools` followed by `''`, `--permission-mode` followed by `dontAsk`, and `--allowedTools` followed by exactly `JIRA_READ_TOOLS.join(',')`; no tool name contains `create`, `edit`, `update`, `add`, `transition` or `delete`.
  - `passes the abort signal to the claude process` (Review Focus 5) — the stub receives the same `signal` given to `lookup`.
- [x] **Step 3: Run** `pnpm --filter @sb/jira-mcp test`. Expected: FAIL.
- [x] **Step 4: Implement** `jira-mcp.ts`, README (headless `claude -p` through the claude.ai Atlassian connector, read-only allow-list, 120 s timeout, validates output with zod as the anti-corruption layer) and CLAUDE.md.
- [x] **Step 5: Run** `pnpm --filter @sb/jira-mcp test`. Expected: PASS.
- [x] **Step 6: Commit** `Look up Jira issues through claude -p`.

### Task 10: GitHub poller

**Covers:** R-003, AC-003.1, AC-003.3, R-009, AC-009.1 (keeps polling), AC-009.2

**Files:**

- Create: `packages/adapters/driving/github-poller/{package.json,tsconfig.json,README.md,CLAUDE.md}`, `src/{poller,index}.ts`
- Test: `packages/adapters/driving/github-poller/src/poller.test.ts`

**Interfaces:**

- Consumes: `SyncOutcome` from `@sb/tracking`; `Clock`, `Logger` from `@sb/kernel`.
- Produces (`@sb/github-poller`):

  ```ts
  const SYNC_INTERVAL_MS = 60_000
  interface GitHubPoller {
    /** Asks for a sync. Calls during a sync share one follow-up sync; resolves when the sync that serves it finishes. */
    syncNow(): Promise<void>
    /** Clears the timer and waits for a running sync. */
    stop(): Promise<void>
  }
  function createGitHubPoller(opts: {
    sync: () => Promise<SyncOutcome>
    clock: Clock
    logger: Logger
    intervalMs?: number
  }): GitHubPoller
  ```

  No sync on creation; the catch-up job makes the first. After every sync finishes, the timer is set to `max(intervalMs, retryAt − now)`, replacing any earlier timer. A sync never starts before a pending `retryAt`; a `syncNow` in that window waits for it. A thrown `sync` is logged and treated like a failure without `retryAt`.

- [x] **Step 1: Write the failing tests** with `vi.useFakeTimers()`:
  - `syncs again 60 s after a sync finishes` — AC-003.1: a sync taking 5 s; the second starts at 65 s, not at 60 s.
  - `the timer restarts from a requested sync` — `syncNow()` at 30 s → next timer sync at 30 s + duration + 60 s.
  - `one sync at a time, with one follow-up` — AC-003.3: three `syncNow()` calls during a running sync → `sync` called twice in total, never concurrently.
  - `keeps polling after a failure` — `sync` returns `{ ok: false, failure: { reason: 'GitHub unreachable' } }`, then rejects → still called again at each interval.
  - `waits for the rate-limit reset` — AC-009.2: failure with `retryAt` = now + 5 min → neither the timer nor `syncNow()` starts a sync before that time; one starts at it.
  - `stop clears the timer and waits for the running sync`.
- [x] **Step 2: Run** `pnpm --filter @sb/github-poller test`. Expected: FAIL.
- [x] **Step 3: Implement** the poller, README (a driving adapter: timer and single flight only, no business logic) and CLAUDE.md.
- [x] **Step 4: Run** `pnpm --filter @sb/github-poller test`. Expected: PASS.
- [x] **Step 5: Commit** `Add the 60 s GitHub poller`.

### Task 11: Inbox contract, route and client

**Covers:** R-013, AC-013.1 (route), AC-013.2, AC-013.4

**Files:**

- Create: `packages/api-contract/src/inbox.ts`
- Modify: `packages/api-contract/src/{index,wire-events}.ts`, `src/contract.test.ts`; `packages/adapters/driving/http-api/src/server.ts` (+ `server.test.ts`: `start()` passes `getInbox`); `packages/api-client/src/client.ts` (+ `client.test.ts`)

**Interfaces:**

- Produces (`@sb/api-contract`, each with its `z.infer` type):

  ```ts
  const INBOX_PATH = '/inbox'
  JiraLinkSchema = z.discriminatedUnion('status', [
    z.object({ status: z.literal('waiting'), key: z.string() }),
    z.object({
      status: z.literal('found'),
      key: z.string(),
      summary: z.string(),
      url: z.url(),
      acceptanceCriteria: z.string().nullable()
    }),
    z.object({ status: z.literal('not found'), key: z.string() }),
    z.object({ status: z.literal('Jira unavailable'), key: z.string() })
  ])
  InboxPullRequestSchema = z.object({
    repo: z.string(),
    number: z.number().int(),
    title: z.string(),
    url: z.url(),
    author: z.string(),
    isDraft: z.boolean(),
    state: z.enum(['open', 'merged', 'closed']),
    baseRef: z.string(),
    headRef: z.string(),
    headSha: z.string(),
    role: z.enum(['author', 'review requested', 'reviewed']),
    ciState: z.enum(['passing', 'failing', 'pending', 'none']),
    stack: z.object({ index: z.number().int(), size: z.number().int() }).nullable(),
    lastActivityAt: z.iso.datetime(),
    closedAt: z.iso.datetime().nullable(),
    jira: JiraLinkSchema.nullable()
  })
  SyncStatusSchema = z.object({
    lastSyncedAt: z.iso.datetime().nullable(),
    running: z.boolean(),
    failure: z.enum(['GitHub unreachable', 'rate limited', 'gh token rejected']).nullable()
  })
  InboxResponseSchema = z.object({
    pullRequests: z.array(InboxPullRequestSchema),
    sync: SyncStatusSchema
  })
  // WireEventSchema gains: z.object({ type: z.literal('inbox.changed') })
  ```

- Produces: `startHttpApi` option `getInbox: () => InboxResponse`, route `GET /inbox` behind the existing auth middleware; `ApiClient.getInbox(): Promise<InboxResponse>` (parses with `InboxResponseSchema`, throws on non-2xx like `getHealth`).

- [x] **Step 1: Write the failing tests:**
  - `contract.test.ts`: `inbox response round-trips` (a response with one PR per Jira link status), `inbox.changed event round-trips`, `rejects an inbox PR with an unknown role`.
  - `server.test.ts`: `GET /inbox returns getInbox() with the token`, `GET /inbox without the token → 401`, `GET /inbox with a non-localhost Host → 403` (as the existing `/health` cases).
  - `client.test.ts`: `getInbox returns the parsed inbox`, `getInbox rejects on 401 with a wrong token`.
- [x] **Step 2: Run** `pnpm --filter @sb/api-contract --filter @sb/http-api --filter @sb/api-client test`. Expected: FAIL.
- [x] **Step 3: Implement** the schemas, route and client method.
- [x] **Step 4: Run** the same command and `pnpm typecheck`. Expected: PASS. (The renderer's `e.health` access breaks typecheck once the wire union grows; Task 13 Step 3 narrows it. If typecheck fails only there, narrow it now with `if (e.type !== 'engine.health') return`.)
- [x] **Step 5: Commit** `Add the inbox API contract, route and client`.

### Task 12: Engine wiring

**Covers:** R-003, AC-003.2, R-004, AC-004.4, R-006 (delivery), R-007, AC-007.1 (end to end), R-009, AC-009.1 (engine keeps running), AC-011.3 (GitHub sync unaffected), R-012 (trigger), R-013, AC-013.1, AC-013.3

**Files:**

- Create: `apps/engine/src/inbox-dto.ts`
- Modify: `apps/engine/src/engine.ts`, `src/main.ts`, `package.json` (deps `@sb/tracking`, `@sb/github-poller`, `@sb/jira-mcp`), `src/engine.test.ts`
- Test: `apps/engine/src/engine.test.ts`

**Interfaces:**

- Consumes: Tasks 5 to 11.
- Produces: `EngineOptions` gains required `githubReader: (session: GitHubSession) => GitHubReader` and `issueTracker: IssueTracker`. `main.ts` passes `createGitHubReader` and `createJiraMcpTracker()`. `toInboxResponse(entries: InboxEntry[], sync: SyncStatus): InboxResponse` in `inbox-dto.ts`.

  After the GitHub check succeeds, `startEngine` builds the repository and cache on the open `db` and the outbox, `createSyncGitHub`, `createLinkIssues`, `createGetInbox` and `createGitHubPoller({ sync })` where `sync = async () => { const outcome = await syncGitHub.run(); await bus.deliverPending(); linkIssues.queueDue(); return outcome }`. Both `onChange` callbacks broadcast `{ type: 'inbox.changed' }`. It registers the catch-up job `{ name: 'github-sync', run: () => poller.syncNow() }` after `opts.catchUpJobs`, and passes `getInbox: () => toInboxResponse(getInbox(), syncGitHub.status())` to `startHttpApi`. `stop` order: `poller.stop()`, `linkIssues.stop()`, `await catchingUp`, `server.close()`, remove `engine.json`, `db.close()`.

- [x] **Step 1: Update existing tests.** `start()` defaults `githubReader: () => createFakeGitHubReader()` and `issueTracker: createFakeIssueTracker()`. `healthEvents` keeps only `engine.health` events, so the existing counts hold.
- [x] **Step 2: Write the failing tests** in `engine.test.ts`:
  - `github sync runs as a catch-up job on start and on resume` — AC-003.2: the fake reader's `searchInbox` calls go from 1 after start to 2 after `channel.emit({ type: 'resume' })`.
  - `GET /inbox returns the synced PRs and sync status` — AC-013.1: one hit with a Jira key; body passes `InboxResponseSchema`, has the PR with `jira.status` `found`, and `sync.lastSyncedAt` not null, `running` false, `failure` null.
  - `serves stored PRs before the first sync of a new launch` — AC-004.4: launch 1 syncs one hit, stop; launch 2 with a reader whose `searchInbox` never resolves → `GET /inbox` has the PR and `sync.running` true.
  - `subscribers receive missed events in GitHub time order` — AC-007.1: launch 1 stores A and B; launch 2's reader has A pushed 10:00 with a changes-requested review at 10:10 and B closed at 10:05 → subscriber sees `PullRequestPushed`, `PullRequestClosed`, `ChangesRequested`.
  - `a failing sync keeps serving and reports the reason` — AC-009.1: `fail.searchInbox = { reason: 'gh token rejected' }` → `GET /inbox` 200 with `sync.failure` `gh token rejected`; no `gh-auth-failed` message on the channel.
  - `a failing Jira lookup leaves GitHub sync unaffected` — tracker returns `Jira unavailable` → `sync.failure` null, PR `jira.status` `Jira unavailable`.
  - `sync and lookups broadcast inbox.changed` — AC-013.3: a socket receives at least one `inbox.changed` after start and another after a lookup finishes.
- [x] **Step 3: Run** `pnpm --filter @sb/engine test`. Expected: FAIL.
- [x] **Step 4: Implement** the wiring, `inbox-dto.ts` and `main.ts`.
- [x] **Step 5: Run** `pnpm --filter @sb/engine test`, then `pnpm --filter @sb/engine build`. Expected: PASS; `dist/main.cjs` and `dist/migrations/0001_*.sql` exist.
- [x] **Step 6: Commit** `Wire GitHub sync and Jira lookup into the engine`.

### Task 13: Renderer UI stack and inbox model

**Covers:** R-018, AC-018.1, AC-018.2 (stack), R-014, AC-014.1, AC-014.2, AC-014.3, R-015, AC-015.2, AC-015.6, R-017, AC-017.1

**Files:**

- Modify: `apps/desktop/package.json` (deps `tailwindcss`, `@tailwindcss/vite`, `@tanstack/react-query`, `@tanstack/react-table`, plus what `shadcn add` installs), `electron.vite.config.ts` (renderer plugin `tailwindcss()`, alias `@` → `src/renderer/src`), `tsconfig.web.json` (`baseUrl`/`paths` for `@/*`), `vitest.config.mts` (same alias), `src/renderer/src/main.tsx` (import `./index.css`), `src/renderer/src/engine-status.ts` (+ test)
- Create: `apps/desktop/components.json`, `src/renderer/src/index.css`, `src/renderer/src/lib/utils.ts`, `src/renderer/src/components/ui/{table,tabs,badge}.tsx` (via shadcn CLI), `src/renderer/src/inbox/{inbox-model,use-inbox}.ts`
- Test: `src/renderer/src/inbox/{inbox-model,use-inbox}.test.ts(x)`, `src/renderer/src/ui-stack.test.ts`

**Interfaces:**

- Consumes: `ApiClient.getInbox`, `InboxResponse`, `InboxPullRequest`, `JiraLink`, `SyncStatus`, `WireEvent` (Task 11).
- Produces:

  ```ts
  // engine-status.ts: the connected view now carries its client
  | { kind: 'connected'; health: Health; client: ApiClient }
  // inbox-model.ts
  type InboxTab = 'Needs review' | 'My PRs' | 'Waiting on others'
  const TABS: readonly InboxTab[] // in that order
  function tabOf(role: InboxPullRequest['role']): InboxTab
  /** Open and recently closed rows of one tab, each newest last activity first. */
  function tabRows(prs: InboxPullRequest[], tab: InboxTab): { open: InboxPullRequest[]; closed: InboxPullRequest[] }
  function rowAge(fromIso: string, now: Date): string // <1m | Nm | Nh (under 48 h) | Nd
  function footerText(sync: SyncStatus, now: Date): string
  function jiraText(link: JiraLink | null): string
  // use-inbox.ts
  const INBOX_QUERY_KEY = ['inbox']
  /** useQuery over client.getInbox; an inbox.changed event from client.subscribe invalidates it. */
  function useInbox(client: ApiClient): UseQueryResult<InboxResponse>
  ```

  `footerText`: no failure and `lastSyncedAt` null → `Syncing…`; no failure → `Synced <age> ago`; failure with `lastSyncedAt` → `Sync failing: <reason> · last synced <age> ago`; failure without → `Sync failing: <reason>`. Footer ages are `Ns` under a minute, else as `rowAge`. `jiraText`: null → `''`; waiting → `KEY`; found → `KEY Summary`; failures → `KEY · not found` / `KEY · Jira unavailable`.

- [x] **Step 1: Install the stack.** In `apps/desktop`: `pnpm add tailwindcss @tailwindcss/vite @tanstack/react-query @tanstack/react-table`; write `components.json` (style `new-york`, `tsx: true`, `rsc: false`, `tailwind.css` `src/renderer/src/index.css`, aliases `@/components`, `@/lib/utils`, `@/components/ui`); `index.css` starts with `@import 'tailwindcss';`; add the alias to the three configs; run `pnpm dlx shadcn@latest add table tabs badge`. Expected: the three components under `components/ui/`, `lib/utils.ts` with `cn`, deps added.
- [x] **Step 2: Write the failing tests:**
  - `ui-stack.test.ts::renderer uses Tailwind v4, TanStack Query and TanStack Table` — `package.json` deps include `@tanstack/react-query`, `@tanstack/react-table` and `tailwindcss` with a major of 4; `index.css` contains `@import 'tailwindcss'`.
  - `inbox-model.test.ts`: `each role maps to one tab` (`it.each` over AC-014.1 rows); `tab count is open PRs only` (5 review-requested open + 1 closed → `open.length === 5`); `rows are newest last activity first`; `row age is relative` (`it.each` over AC-015.2: 30 s `<1m`, 25 min `25m`, 26 h `26h`, 3 days `3d`); `footer text` (`it.each` over AC-017.1's four rows with reason `rate limited`, 42 s and 3 min); `Jira cell text` (`it.each` over AC-015.6's four rows plus found → `ABC-123 Fix leak`).
  - `use-inbox.test.tsx`: `reads /inbox through the client and refetches on inbox.changed` — AC-018.1: with a `QueryClientProvider` and a fake client, `getInbox` called once, then a second time after the fake emits `{ type: 'inbox.changed' }`; an `engine.health` event does not refetch.
  - `engine-status.test.tsx`: existing `connected` assertions switch to `toMatchObject({ kind: 'connected', health })`; add `connected view carries the client it built`.
- [x] **Step 3: Run** `pnpm --filter @sb/desktop test`. Expected: FAIL.
- [x] **Step 4: Implement** `inbox-model.ts`, `use-inbox.ts` and the engine-status change (narrow events to `engine.health` before reading `health`).
- [x] **Step 5: Run** `pnpm --filter @sb/desktop test` and `pnpm --filter @sb/desktop typecheck`. Expected: PASS.
- [x] **Step 6: Commit** `Adopt Tailwind v4, shadcn and TanStack in the renderer`.

### Task 14: Inbox screen

**Covers:** R-014, AC-014.1, AC-014.2, AC-014.3, AC-014.4, AC-014.5, AC-014.6, AC-014.7, R-015, AC-015.1, AC-015.3, AC-015.4, AC-015.5, AC-015.6, R-016, AC-016.1, AC-016.2, AC-016.3, R-017, AC-017.2, AC-017.3, R-018, AC-018.2, AC-018.3

**Files:**

- Create: `apps/desktop/src/renderer/src/inbox/{InboxScreen,InboxTable}.tsx`, `apps/desktop/src/main/external-links.ts`
- Modify: `apps/desktop/src/renderer/src/App.tsx` (wrap in `QueryClientProvider`; connected → `InboxScreen`, else `StatusView`), `StatusView.tsx` (drop the `connected` case; prop `view: Exclude<EngineView, { kind: 'connected' }>`), `StatusView.test.tsx` (drop the connected test; it moves to the footer test), `apps/desktop/src/main/index.ts` (`win.webContents.setWindowOpenHandler(externalLinkHandler(shell.openExternal))`)
- Test: `src/renderer/src/inbox/InboxScreen.test.tsx`, `src/renderer/src/App.test.tsx`, `src/main/external-links.test.ts`

**Interfaces:**

- Consumes: Task 13.
- Produces:

  ```ts
  function InboxScreen(props: { client: ApiClient; health: Health }): JSX.Element
  function InboxTable(props: {
    open: InboxPullRequest[]
    closed: InboxPullRequest[]
    now: Date
  }): JSX.Element
  /** Opens https URLs in the default browser and never opens an Electron window. */
  function externalLinkHandler(
    open: (url: string) => unknown
  ): (d: { url: string }) => { action: 'deny' }
  ```

  Layout: shadcn `Tabs` with one trigger per `TABS` entry labelled `<tab> <count>`; each panel renders `InboxTable` or `Nothing here` when both lists are empty. `InboxTable` builds a TanStack `useReactTable` (`getCoreRowModel`, `getExpandedRowModel`, `getRowCanExpand: row => row.original.jira?.status === 'found'`) and renders into shadcn `Table`/`TableRow`/`TableCell`. Cells: title as `<a href={url} target="_blank" rel="noreferrer">`, `owner/repo #number`, author, role, CI state, `index of size` or empty, `rowAge`, Jira cell (`found` → key as a link to `issue.url` followed by the summary; else `jiraText`). Draft rows get `opacity-60` and a `draft` Badge. Closed rows go under a `Recently closed` heading row, muted, with a `Merged` or `Closed` Badge. An expandable row has `tabIndex={0}` and `aria-expanded`; click or Enter toggles; link clicks call `stopPropagation`. The expanded row shows the AC with `whitespace-pre-wrap`, or `No acceptance criteria`. The footer shows `footerText(sync, now)` · `GitHub: <login>` · `Database: schema v<n>`; `now` ticks every second from a `setInterval`.

- [x] **Step 1: Write the failing tests** in `InboxScreen.test.tsx` (jsdom, `QueryClientProvider`, fake client with a fixed inbox, `vi.useFakeTimers({ shouldAdvanceTime: true })` where time matters):
  - `each PR appears only in its role's tab` — AC-014.1.
  - `tab shows its open count` — AC-014.2: tab named `Needs review 5`.
  - `rows are newest first` — AC-014.3: row titles in order.
  - `recently closed PRs are muted under Recently closed` — AC-014.4: heading present after the open rows; the closed row shows `Merged`.
  - `an inbox.changed event updates the rows without reload` — AC-014.6: the fake changes its inbox, emits the event, a new title appears.
  - `an empty tab shows Nothing here` — AC-014.7.
  - `row shows every field` — AC-015.1: `Fix leak`, `acme/api #12`, `alice`, `review requested`, `passing`, `2 of 3`, `5m`, `ABC-123 Fix leak story`.
  - `draft rows are dimmed and tagged` — AC-015.3: row has class `opacity-60` and text `draft`.
  - `title and Jira key link out in a new window` — AC-015.4, AC-015.5: anchors with the PR `url` and `issue.url`, `target="_blank"`.
  - `Jira cell states` — AC-015.6: `ABC-1 · not found`, `ABC-2 · Jira unavailable`, `ABC-3`.
  - `click or Enter expands and collapses a linked row` — AC-016.1: AC text appears after click, disappears after Enter on the focused row.
  - `a linked issue without AC shows No acceptance criteria` — AC-016.2.
  - `rows without a found link do not expand` — AC-016.3: no `aria-expanded`, click shows nothing.
  - `footer shows sync status, login and schema version` — AC-017.2: `Synced 42s ago`, `GitHub: octocat`, `Database: schema v2`.
  - `footer age ticks without an event` — AC-017.3: `Synced 10s ago`, advance 20 s, `Synced 30s ago`.
  - `rows render through shadcn table components` — AC-018.2: every data row has `data-slot="table-row"`.
- [x] **Step 2: Write** `App.test.tsx::other engine states show the SB-1.1 views` — AC-014.5: `it.each` over starting, waiting, reconnecting, error with a fake `window.switchboard` → `Starting engine…`, `Waiting for GitHub`, `Reconnecting…`, the reason. Write `external-links.test.ts`: `https URLs open in the default browser`, `other schemes are not opened`, `always denies a new window`.
- [x] **Step 3: Run** `pnpm --filter @sb/desktop test`. Expected: FAIL.
- [x] **Step 4: Implement** `InboxScreen`, `InboxTable`, `external-links.ts`, the App and StatusView changes and the main wiring.
- [x] **Step 5: Run** `pnpm --filter @sb/desktop test`. Expected: PASS.
- [x] **Step 6: Verify the whole change.** Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0; dependency-cruiser reports no violation (AC-001.3, AC-018.3).
- [x] **Step 7: Run the app.** `pnpm dev` with a logged-in `gh`: the inbox shows your PRs within one sync, the footer reads `Synced …s ago`, and a Jira-linked row expands to its AC.
- [x] **Step 8: Commit** `Show the inbox in the desktop window`.

---

### Task 15: Spec v2 test gaps

**Covers:** AC-008.4, AC-009.5

The behavior exists (`sync-github.ts:91-92`, `github-reader.ts` `retryAtOf`); these tests pin what the existing ones leave loose. Expected to pass on first run. If one fails, fix the code it names, not the test.

**Files:**

- Modify: `packages/contexts/tracking/src/application/sync-github.test.ts` (`a PR GitHub no longer shows is removed`)
- Modify: `packages/adapters/driven/github-octokit/src/github-reader.test.ts`

**Interfaces:** none new. Uses the existing `setup()` and `github()` / `json()` helpers in those files.

- [x] **Step 1: AC-008.4 "without an event".** In `a PR GitHub no longer shows is removed`, after the existing assertions add:

  ```ts
  expect(store.events()).toEqual([])
  ```

- [x] **Step 2: AC-009.5 row 2 "reset is T".** Add to `github-reader.test.ts`, next to `a secondary rate limit waits for retry-after, not the primary reset`:

  ```ts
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
  ```

- [x] **Step 3: Run** `pnpm --filter @sb/tracking test -- sync-github` and `pnpm --filter @sb/github-octokit test -- github-reader`. Expected: PASS. On a failure, fix `sync-github.ts` (an event emitted for a `null` read) or `retryAtOf` (reset not taken from `x-ratelimit-reset` when remaining is 0).
- [x] **Step 4: Verify the whole change.** Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 5: Commit** `Pin SB-1.2 v2 criteria AC-008.4 and AC-009.5 in tests`.

---

### Task 16: ChangesRequested only for a newer review

**Covers:** AC-006.6 (and AC-006.1 row 3, which the dismissal case broke)

**Files:**

- Modify: `packages/contexts/tracking/src/domain/pull-request.ts` (`PullRequest`, `observe`)
- Modify: `packages/contexts/tracking/src/domain/pull-request.test.ts`
- Modify: `packages/contexts/tracking/src/testing/repository.contract.ts` (fixture PR gets the new field)
- Modify: `packages/adapters/driven/sqlite/src/schema.ts`, `src/tracking-store.ts`
- Create: `packages/adapters/driven/sqlite/drizzle/0002_*.sql` and its `meta/` snapshot, generated by `pnpm --filter @sb/sqlite db:generate`

**Interfaces:**

- Produces: `PullRequest.latestChangesRequestedAt: string | null` (ISO time of the stored latest changes-requested review), set from `snapshot.latestChangesRequested?.submittedAt ?? null`. Column `latest_changes_requested_at` (text, nullable).

- [x] **Step 1: Write the failing tests** in `pull-request.test.ts` under `observe`, using the file's existing `snapshot()` / `observation()` helpers:
  - `a dismissed newest review does not re-announce the older one`: stored PR with `latestChangesRequestedId: 'r2'`, `latestChangesRequestedAt: '…T10:10:00.000Z'`; the snapshot's `latestChangesRequested` is `{ reviewId: 'r1', reviewer: 'alice', submittedAt: '…T10:00:00.000Z' }` → `events` has no `ChangesRequested`.
  - `a review newer than the stored one emits ChangesRequested`: same stored PR; snapshot review `r3` at `…T10:20:00.000Z` → one `ChangesRequested` with `payload.reviewId: 'r3'` and `occurredAt: '…T10:20:00.000Z'`, and the returned `pr.latestChangesRequestedAt` is `…T10:20:00.000Z`.
  - `a stored PR without a review time emits for a different review`: stored `latestChangesRequestedId: 'r1'`, `latestChangesRequestedAt: null` (a row from before migration 0002); snapshot review `r2` → one `ChangesRequested`.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- pull-request`. Expected: FAIL (type error on `latestChangesRequestedAt`, then the dismissal test emits).
- [x] **Step 3: Implement.** Add the field to `PullRequest`. In `observe`, emit `ChangesRequested` only when `review.reviewId !== stored.latestChangesRequestedId` **and** (`stored.latestChangesRequestedAt === null` or `Date.parse(review.submittedAt) > Date.parse(stored.latestChangesRequestedAt)`). Add the field to the repository contract's fixture PR, the Drizzle schema and both mappers in `tracking-store.ts`, then run `pnpm --filter @sb/sqlite db:generate`.
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test` and `pnpm --filter @sb/sqlite test`. Expected: PASS, including the repository contract round trip with the new field and the `database.test.ts` migrations.
- [x] **Step 5: Verify the whole change.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 6: Commit** `Emit ChangesRequested only for a newer review`.

---

### Task 17: Review request time without Team.members

**Covers:** AC-007.3, AC-007.4 (and the GraphQL cost blocker)

Drop `Team.members` from the PR fragment, because GitHub prices it once per review request per PR. Instead, read the viewer's teams once per `searchInbox` and match team reviewers by `org/slug`.

**Files:**

- Modify: `packages/adapters/driven/github-octokit/src/github-reader.ts` (PR fragment, `PrNode`, `viewerRequestedAt`, `searchInbox`, `readPullRequest`)
- Create: `packages/adapters/driven/github-octokit/test/fixtures/viewer-teams.json`
- Modify: `packages/adapters/driven/github-octokit/test/fixtures/search-*.json`, `pr-*.json` (team reviewers become `{ "slug", "organization": { "login" } }`, no `members`)
- Modify: `packages/adapters/driven/github-octokit/src/github-reader.test.ts`
- Modify: `packages/adapters/driven/github-octokit/README.md` (the review-request invariant)

**Interfaces:**

- Consumes: nothing new; the `GitHubReader` port is unchanged.
- Produces (internal): `VIEWER_TEAMS_QUERY`,

  ```graphql
  query ($login: String!) {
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
  }
  ```

  read through the existing `query()` helper, giving a `Set<string>` of `org/slug`. `reviewRequests: timelineItems(last: 100, …)` with `... on Team { slug organization { login } }`. `viewerRequestedAt(pr, viewer, teams: ReadonlySet<string>)`.

- [x] **Step 1: Write the failing tests** in `github-reader.test.ts`. In `inboxFixture`, route the teams query (its variables have no `q`, `number` or `owner`) to `viewer-teams.json`, which makes `octo` a member of `acme/core` only.
  - Replace `keeps the worst-case search cost under 10 points a page` with `the search reads the last 100 review requests and no team members`: the search query matches `/reviewRequests: timelineItems\(last: 100/` and does not contain `members(`.
  - Keep `review request time is the latest request for the viewer or a team of theirs` (AC-007.3: viewer at 09:00, `acme/core` at 09:30, another reviewer at 10:00 → `reviewRequestedAt` 09:30), now resolved through `viewer-teams.json`.
  - `a request for a team the viewer is not in does not count`: the only request is for `acme/web` → `reviewRequestedAt: null` (AC-007.4 row 1 at the adapter: no match in the returned window).
  - `a team whose membership GitHub hides does not count`: the teams response nulls one organization's `teams` with a path-carrying `FORBIDDEN` error, and a request for that org's team → `reviewRequestedAt: null`, with `searchInbox` still `ok` (AC-007.4 row 2).
  - `a failed teams query still searches`: the teams query answers with an error that has no path → `searchInbox` is `ok` and team requests don't match.
- [x] **Step 2: Run** `pnpm --filter @sb/github-octokit test -- github-reader`. Expected: FAIL.
- [x] **Step 3: Implement.** In `searchInbox`, read the teams first (any thrown error gives an empty set), then run the three searches as today, passing the set to `toSnapshot`. Keep the last set in the reader's closure for `readPullRequest`. Update the fixtures and the README invariant to: "the latest of the last 100 `ReviewRequestedEvent`s whose reviewer is the viewer or a team in the viewer's team list, read once per search; teams the token can't read don't count".
- [x] **Step 4: Run** `pnpm --filter @sb/github-octokit test`. Expected: PASS, including the reader contract.
- [x] **Step 5: Verify the whole change.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 6: Commit** `Match review requests against the viewer's teams instead of Team.members`.

---

### Task 18: Recover from a rejected gh token

**Covers:** AC-009.7

**Files:**

- Modify: `apps/engine/src/engine.ts` (reader wiring and the poller's `sync`)
- Modify: `apps/engine/src/engine.test.ts`
- Modify: `apps/engine/README.md` (invariant: after "gh token rejected", the gh check runs again before each sync, and only the starting account is adopted)

**Interfaces:**

- Consumes: `EngineOptions.checkGitHub`, `EngineOptions.githubReader`, `syncGitHub.status().failure`.
- Produces: no new exports. `SyncGitHub` gets a reader that delegates every call to a `let reader` the engine can replace.

- [x] **Step 1: Write the failing test** in `engine.test.ts`: `it.each` over the three AC-009.7 rows, titled `a rejected token recovers after the gh recheck: %s`. Each row starts with `checkSequence(ok(session), <second>)` and a `githubReader` factory whose first reader fails `searchInbox` with `gh token rejected` and whose later readers return `[hit(snapshot(1))]`. Wait for `sync.failure === 'gh token rejected'`, emit `{ type: 'resume' }` on the channel, then:
  - second `ok(session)` → `untilInbox` sees `sync.failure: null` and PR 1.
  - second `err('gh not logged in')` → after the resumed sync, `sync.failure` is still `gh token rejected`.
  - second `ok({ ...session, login: 'hubber' })` → `sync.failure` is still `gh token rejected`, and the factory was called once.
    In every row, `channel.sent` has no `gh-auth-failed`.
- [x] **Step 2: Run** `pnpm --filter @sb/engine test -- engine`. Expected: FAIL on row 1.
- [x] **Step 3: Implement.** In the poller's `sync`, before `syncGitHub.run()`: if `syncGitHub.status().failure === 'gh token rejected'`, `await opts.checkGitHub()`. On `ok` with `value.login === login`, replace the reader with `opts.githubReader(value)`. Otherwise log `gh recheck failed` with the reason or the other login, and sync with the current reader.
- [x] **Step 4: Run** `pnpm --filter @sb/engine test`. Expected: PASS.
- [x] **Step 5: Verify the whole change.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 6: Commit** `Recheck the gh login after a rejected token`.

---

### Task 19: Reuse each repository's open-PR list for 10 min

**Covers:** AC-005.5, AC-005.6 (and the GraphQL cost blocker: listing every inbox repository every 60 s)

Assumptions: the cache lives in memory inside `createSyncGitHub`, so an engine restart lists every repository again; the engine already builds one `SyncGitHub` for its lifetime, so the cache survives across polls (and across Task 18's reader swap). A listing is reused while `now - listedAt < 10 min`, so the sync at exactly 10 min lists again. A failed listing is not cached; the sync fails as today. Entries for repositories that leave the inbox are kept, as they are small and bounded by repositories you touch. No glossary change: "open-PR list" is an implementation detail, not a domain term.

**Files:**

- Modify: `packages/contexts/tracking/src/application/sync-github.ts` (the stack block in `sync()`)
- Modify: `packages/contexts/tracking/src/application/sync-github.test.ts`
- Modify: `packages/contexts/tracking/README.md` (invariant: a repository's open-PR list, used only for stack positions, is reused for up to 10 min and listed again early when an inbox PR in it is missing from the list, so positions of PRs outside your inbox may be up to 10 min old)

**Interfaces:**

- Consumes: `GitHubReader.listOpenPullRequests`, `Clock`, `BranchPr`, `stackPositions`; the port is unchanged.
- Produces: no new exports. Inside `createSyncGitHub`: `const OPEN_LIST_TTL_MS = 10 * 60 * 1000` and `const openLists = new Map<string, { listedAt: number; open: BranchPr[] }>()`.

- [x] **Step 1: Write the failing tests** in `sync-github.test.ts`, using `setup()`, `setNow`, `snapshot()` and `reader.calls`. Let `T0 = 2026-11-02T10:00:00.000Z` and `listed = () => reader.calls.filter((c) => c.method === 'listOpenPullRequests').length`.
  - `reuses a repository's open-PR list for 10 min`: hit #1 in `acme/api`, `openByRepo` has #1. Sync at T0, T0+1 min and T0+9 min → `listed()` is 1. Sync at T0+10 min → 2.
  - `an inbox PR missing from the cached list lists the repository again`: sync at T0 with hit #1 and `openByRepo` `[#1 (main ← feat/1)]`. At T0+3 min add hit #2 (base `feat/1`, head `feat/2`) and set `openByRepo` to `[#1, #2]`; sync → `listed()` is 2 and stored #2 has `stack: { index: 2, size: 2 }`.
  - `a failed listing is not reused`: at T0 `reader.fail.listOpenPullRequests` is set → sync fails; clear it and sync at T0+1 min → `listed()` is 2 and the sync succeeds.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- sync-github`. Expected: FAIL on the first test (`listed()` is 3 after three syncs).
- [x] **Step 3: Implement.** In the stack loop, for each repo: take its hits' numbers; reuse `openLists.get(repo)` when it exists, `clock.now().getTime() - listedAt < OPEN_LIST_TTL_MS` and every hit number is in its `open`. Otherwise call `listOpenPullRequests(repo)`, return the failure on error, and store `{ listedAt: clock.now().getTime(), open }`. Compute `stackPositions(open)` from whichever list was chosen. Update the README invariant.
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test` and `pnpm --filter @sb/engine test`. Expected: PASS, including the existing `stores every R-004 field and the stack position`.
- [x] **Step 5: Verify the whole change.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 6: Commit** `Reuse each repository's open-PR list for 10 min`.

---

### Task 20: Keep inbox PRs' stack positions fresh on a cached list

**Covers:** R-005, AC-005.1, AC-005.2, AC-005.5, AC-005.6 (validation blocker at 0856463: a reused list ignores this sync's branches for inbox PRs and still counts PRs this sync read as merged, closed or gone)

Assumptions:

- Overlay and drop use only data this sync already has: each hit's `baseRef`, `headRef` and `isCrossRepository`, and the `read` results for stored open PRs missing from the search. No extra GitHub calls.
- The overlaid list is written back to `openLists` with the original `listedAt`. Otherwise a PR dropped at 10:03 would come back at 10:04, because once stored as merged it is no longer in `missing` and is not read again. The TTL still counts from the real listing.
- A `read` PR that is still open (you left its inbox) stays in the list unchanged; it is outside your inbox, so the spec allows it to be up to 10 min old.
- Changes to PRs outside your inbox (for example the bottom of the stack merged by someone else and never stored) still wait for the next listing, as R-005 and the v4 Decision allow.
- Search hits are open PRs only (`is:open`), so every hit is overlaid, never dropped.
- Applied whether the list was reused or just listed; on a fresh list the overlay is a no-op in practice.
- No README change: the existing invariant ("positions of PRs outside your inbox may be up to 10 min old") becomes true. No spec or glossary change.

**Files:**

- Modify: `packages/contexts/tracking/src/application/sync-github.ts` (the stack loop in `sync()`, lines 60-80)
- Modify: `packages/contexts/tracking/src/application/sync-github.test.ts` (the `open-PR list reuse` block)

**Interfaces:**

- Consumes: `hits`, `read` (already built at `:53-58`), `openLists`, `stackPositions`, `BranchPr`; the port is unchanged.
- Produces: no new exports.

- [x] **Step 1: Write the failing tests** in the `open-PR list reuse` describe block of `sync-github.test.ts`, reusing `T0`, `at`, `b`, `pr1`, `pr2`, `setupAtT0` and `listed`:
  - `a PR this sync reads as merged leaves the cached list`: at T0, hits #1 (`snapshot(a)`) and #2 (`snapshot(b, { baseRef: 'feat/1', headRef: 'feat/2' })`), both `author`; `openByRepo` `[pr1, pr2]`; sync → stored #2 has `stack: { index: 2, size: 2 }`. At `at(3)`: hits are #2 only, `reader.pullRequests.set(prKey(a), snapshot(a, { state: 'merged', closedAt: at(2).toISOString() }))`, `openByRepo` is left as `[pr1, pr2]`; sync → `listed()` is 1, stored #1 is `merged`, stored #2 has `stack: null` (its base `feat/1` is no open PR's head and its head is no open PR's base: AC-005.2). At `at(4)` sync again → `listed()` is 1 and #2 still has `stack: null` (the drop survives once #1 is no longer read).
  - `an inbox PR retargeted within 10 min takes its position from the new base`: let `pr3 = { number: 3, baseRef: 'main', headRef: 'feat/3', isCrossRepository: false }` and `pr4 = { number: 4, baseRef: 'feat/3', headRef: 'feat/4', isCrossRepository: false }`. At T0, hit #2 (`baseRef: 'feat/1'`, `headRef: 'feat/2'`) only; `openByRepo` `[pr1, pr2, pr3, pr4]`; sync → #2 has `{ index: 2, size: 2 }`. At `at(4)`: hit #2 now has `baseRef: 'feat/4'`, `openByRepo` unchanged; sync → `listed()` is 1 and #2 has `{ index: 3, size: 3 }`.
- [x] **Step 2: Run** `pnpm --filter @sb/tracking test -- sync-github`. Expected: FAIL on both new tests (#2 still `{ index: 2, size: 2 }`).
- [x] **Step 3: Implement.** In the stack loop, after choosing `open` (cached or listed) and before `stackPositions`:
  - `fresh`: a `Map<number, BranchPr>` from this repo's hits, `{ number, baseRef, headRef, isCrossRepository }` from each `hit.snapshot`.
  - `gone`: the numbers of `missing` PRs in this repo whose `read` entry is `null` or not `state === 'open'`.
  - `open = open.filter((pr) => !gone.has(pr.number)).map((pr) => fresh.get(pr.number) ?? pr)`.
  - `openLists.set(repo, { listedAt, open })`, keeping the entry's `listedAt` (the one just set for a fresh listing).
  - Then `stacks.set(repo, stackPositions(open))` as today.
- [x] **Step 4: Run** `pnpm --filter @sb/tracking test`. Expected: PASS, including `reuses a repository's open-PR list for 10 min`, `an inbox PR missing from the cached list lists the repository again`, `a failed listing is not reused` and `stores every R-004 field and the stack position`.
- [x] **Step 5: Verify the whole change.** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Expected: all exit 0.
- [x] **Step 6: Commit** `Use this sync's branches for inbox PRs on a cached open-PR list`.

---

## Traceability

| Requirement | Tasks        | Tests                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-001.1    | 1            | `tracking/src/package.test.ts::has the standard context shape`                                                                                                                                                                                                                                                                                                                       |
| AC-001.2    | 4, 7         | `tracking/src/testing/repository.contract.ts::two upserts of the same PrRef are one PullRequest` (fake in `fakes.test.ts`, sqlite in `tracking-store.test.ts`)                                                                                                                                                                                                                       |
| AC-001.3    | 1, 14        | `pnpm lint` (Task 14 Step 6); `config/test/rules.test.ts::domain importing zod → domain-only-kernel`                                                                                                                                                                                                                                                                                 |
| AC-001.4    | 1            | `tracking/src/package.test.ts::glossary defines the new terms`                                                                                                                                                                                                                                                                                                                       |
| AC-002.1    | 5, 8         | `sync-github.test.ts::stores matching PRs with their role`; `github-reader.test.ts::searches author, review-requested and reviewed-by for the viewer only`                                                                                                                                                                                                                           |
| AC-002.2    | 1            | `pull-request.test.ts::roleOf > author wins over review requested, which wins over reviewed`                                                                                                                                                                                                                                                                                         |
| AC-002.3    | 5, 8         | `sync-github.test.ts::a PR matching no search is not stored`; `github-reader.test.ts::searches author, review-requested and reviewed-by for the viewer only`                                                                                                                                                                                                                         |
| AC-002.4    | 5, 8         | `sync-github.test.ts::stores PRs from any repository`; `github-reader.test.ts::searches author, review-requested and reviewed-by for the viewer only`                                                                                                                                                                                                                                |
| AC-003.1    | 10           | `poller.test.ts::syncs again 60 s after a sync finishes`                                                                                                                                                                                                                                                                                                                             |
| AC-003.2    | 10, 12       | `engine.test.ts::github sync runs as a catch-up job on start and on resume`; `poller.test.ts::the timer restarts from a requested sync`                                                                                                                                                                                                                                              |
| AC-003.3    | 10           | `poller.test.ts::one sync at a time, with one follow-up`                                                                                                                                                                                                                                                                                                                             |
| AC-003.4    | 8            | `github-reader.test.ts::sends only GraphQL queries`                                                                                                                                                                                                                                                                                                                                  |
| AC-004.1    | 1, 5, 8      | `pull-request.test.ts::observe > stores every R-004 field`; `sync-github.test.ts::stores every R-004 field and the stack position`; `github-reader.contract.ts::searchInbox returns the contract hits`                                                                                                                                                                               |
| AC-004.2    | 8            | `github-reader.test.ts::maps the check rollup %s to CI state %s`                                                                                                                                                                                                                                                                                                                     |
| AC-004.3    | 1, 8         | `pull-request.test.ts::lastActivityOf > is the latest push, review or comment`; `github-reader.test.ts::maps push, review and comment times`                                                                                                                                                                                                                                         |
| AC-004.4    | 7, 12        | `tracking-store.test.ts::stored PRs and cache entries survive reopening the database`; `engine.test.ts::serves stored PRs before the first sync of a new launch`                                                                                                                                                                                                                     |
| AC-004.5    | 8            | `github-reader.test.ts::maps push, review and comment times`                                                                                                                                                                                                                                                                                                                         |
| AC-004.6    | 8            | `github-reader.test.ts::asks only for submitted reviews and passes the viewer login`                                                                                                                                                                                                                                                                                                 |
| AC-004.7    | (1ccea24)    | `github-reader.test.ts::a PR with no commits or force pushes takes its creation time as the push time`                                                                                                                                                                                                                                                                               |
| AC-005.1    | 2, 5, 20     | `stack.test.ts::linear stack gives n of 3`; `sync-github.test.ts::stores every R-004 field and the stack position`; `sync-github.test.ts::an inbox PR retargeted within 10 min takes its position from the new base`                                                                                                                                                                 |
| AC-005.2    | 2, 20        | `stack.test.ts::standalone PR has no position`; `sync-github.test.ts::a PR this sync reads as merged leaves the cached list`                                                                                                                                                                                                                                                         |
| AC-005.3    | 2            | `stack.test.ts::branching stack counts from the bottom and the longest chain above`                                                                                                                                                                                                                                                                                                  |
| AC-005.4    | 2, 8         | `stack.test.ts::a fork's head branch is not followed`; `github-reader.contract.ts::listOpenPullRequests returns every open PR's branches`                                                                                                                                                                                                                                            |
| AC-005.5    | 19, 20       | `sync-github.test.ts::reuses a repository's open-PR list for 10 min`, `::a failed listing is not reused`, `::a PR this sync reads as merged leaves the cached list`, `::an inbox PR retargeted within 10 min takes its position from the new base`                                                                                                                                   |
| AC-005.6    | 19, 20       | `sync-github.test.ts::an inbox PR missing from the cached list lists the repository again`                                                                                                                                                                                                                                                                                           |
| AC-006.1    | 1, 5         | `pull-request.test.ts::review newly requested emits ReviewRequested at the request time`, `::new head SHA emits PullRequestPushed with both SHAs at the push time`, `::a new changes-requested review emits ChangesRequested`, `::merge or close emits PullRequestClosed at the close time`; `sync-github.test.ts::events are committed in GitHub time order across PRs`             |
| AC-006.2    | 1            | the three payload tests above in `pull-request.test.ts`                                                                                                                                                                                                                                                                                                                              |
| AC-006.3    | 1            | `pull-request.test.ts::first sight emits ReviewRequested only when a request is pending`                                                                                                                                                                                                                                                                                             |
| AC-006.4    | 1            | `pull-request.test.ts::no change, no event`                                                                                                                                                                                                                                                                                                                                          |
| AC-006.5    | 1            | `pull-request.test.ts::three missed pushes collapse to one event with the latest head`                                                                                                                                                                                                                                                                                               |
| AC-006.6    | 16           | `pull-request.test.ts::a dismissed newest review does not re-announce the older one`, `::a review newer than the stored one emits ChangesRequested`, `::a stored PR without a review time emits for a different review`                                                                                                                                                              |
| AC-007.1    | 5, 12        | `sync-github.test.ts::events are committed in GitHub time order across PRs`; `engine.test.ts::subscribers receive missed events in GitHub time order`                                                                                                                                                                                                                                |
| AC-007.2    | 1, 5         | `pull-request.test.ts` event-time tests; `sync-github.test.ts::events are committed in GitHub time order across PRs`                                                                                                                                                                                                                                                                 |
| AC-007.3    | 8, 17        | `github-reader.test.ts::review request time is the latest request for the viewer or a team of theirs`                                                                                                                                                                                                                                                                                |
| AC-007.4    | 17           | `github-reader.test.ts::the search reads the last 100 review requests and no team members`, `::a request for a team the viewer is not in does not count`, `::a team whose membership GitHub hides does not count`, `::a failed teams query still searches`; `pull-request.test.ts::first sight emits ReviewRequested only when a request is pending` (null request time → sync time) |
| AC-008.1    | 5            | `sync-github.test.ts::a merged PR stays stored as merged`                                                                                                                                                                                                                                                                                                                            |
| AC-008.2    | 1, 6         | `pull-request.test.ts::recently closed lasts 24 hours`; `get-inbox.test.ts::recently closed lasts 24 hours`                                                                                                                                                                                                                                                                          |
| AC-008.3    | 5            | `sync-github.test.ts::leaving removes the PR without an event`                                                                                                                                                                                                                                                                                                                       |
| AC-008.4    | 5, 8, 15     | `sync-github.test.ts::a PR GitHub no longer shows is removed`; `github-reader.test.ts::reads a deleted or inaccessible PR as null`                                                                                                                                                                                                                                                   |
| AC-009.1    | 5, 8, 10, 12 | `sync-github.test.ts::failure is reported with the last successful sync time`; `github-reader.contract.ts::rate limited…`, `::401 → gh token rejected`, `::unreachable → GitHub unreachable`; `poller.test.ts::keeps polling after a failure`; `engine.test.ts::a failing sync keeps serving and reports the reason`                                                                 |
| AC-009.2    | 8, 10        | `github-reader.contract.ts::rate limited → reason rate limited with retryAt`; `poller.test.ts::waits for the rate-limit reset`                                                                                                                                                                                                                                                       |
| AC-009.3    | 5            | `sync-github.test.ts::a later success clears the failure`                                                                                                                                                                                                                                                                                                                            |
| AC-009.4    | 5            | `sync-github.test.ts::a failed query stores nothing`                                                                                                                                                                                                                                                                                                                                 |
| AC-009.5    | 8, 15        | `github-reader.test.ts::a secondary rate limit waits for retry-after, not the primary reset`, `::a primary rate limit waits for x-ratelimit-reset`, `::rate limit without reset headers has no retryAt`                                                                                                                                                                              |
| AC-009.6    | 8            | `github-reader.test.ts::keeps the rest of a search when some nodes are forbidden`, `::a query-level error still fails the search`                                                                                                                                                                                                                                                    |
| AC-009.7    | 18           | `engine.test.ts::a rejected token recovers after the gh recheck: %s` (three rows)                                                                                                                                                                                                                                                                                                    |
| AC-010.1    | 3            | `jira.test.ts::detects the Jira key`                                                                                                                                                                                                                                                                                                                                                 |
| AC-010.2    | 3, 5         | `jira.test.ts::a changed title relinks the PR`; `sync-github.test.ts::a retitled PR is relinked`                                                                                                                                                                                                                                                                                     |
| AC-011.1    | 6, 9         | `link-issues.test.ts::found issue is cached and linked`; `issue-tracker.contract.ts::found → issue with plain-text AC`                                                                                                                                                                                                                                                               |
| AC-011.2    | 3, 6, 9      | `jira.test.ts::link states`; `link-issues.test.ts::issue without AC is linked with no AC`; `issue-tracker.contract.ts::found without AC → acceptanceCriteria null`                                                                                                                                                                                                                   |
| AC-011.3    | 6, 9, 12     | `link-issues.test.ts::a failed lookup keeps the key, records the status and logs the reason`; `issue-tracker.contract.ts::not found…`, `::MCP error…`, `::invalid output…`; `jira-mcp.test.ts::missing claude → Jira unavailable`, `::timeout → Jira unavailable`; `engine.test.ts::a failing Jira lookup leaves GitHub sync unaffected`                                             |
| AC-011.4    | 6            | `link-issues.test.ts::runs one lookup at a time`                                                                                                                                                                                                                                                                                                                                     |
| AC-011.5    | 9            | `jira-mcp.test.ts::allows only read-only Jira tools`                                                                                                                                                                                                                                                                                                                                 |
| AC-011.6    | 9            | `jira-mcp.test.ts::found with url %s → Jira unavailable`                                                                                                                                                                                                                                                                                                                             |
| AC-011.7    | 9            | `jira-mcp.test.ts::runs an npm claude.cmd shim with every argument intact`                                                                                                                                                                                                                                                                                                           |
| AC-012.1    | 6            | `link-issues.test.ts::a new key is queued`                                                                                                                                                                                                                                                                                                                                           |
| AC-012.2    | 3, 6         | `jira.test.ts::a 23 h old success is not due; 24 h is`; `link-issues.test.ts::a 23 h old success is not looked up again`                                                                                                                                                                                                                                                             |
| AC-012.3    | 3, 6         | `jira.test.ts::a failed refresh keeps the old issue`; `link-issues.test.ts::a 24 h old success is refreshed and shown until it succeeds`                                                                                                                                                                                                                                             |
| AC-012.4    | 3, 6         | `jira.test.ts::a failure is due again after 15 minutes`; `link-issues.test.ts::a failure is retried after 15 minutes`                                                                                                                                                                                                                                                                |
| AC-012.5    | 6            | `link-issues.test.ts::one lookup serves every PR with the key`                                                                                                                                                                                                                                                                                                                       |
| AC-012.6    | 7            | `tracking-store.test.ts::stored PRs and cache entries survive reopening the database`                                                                                                                                                                                                                                                                                                |
| AC-012.7    | 6            | `link-issues.test.ts::only open or recently closed PRs drive lookups`                                                                                                                                                                                                                                                                                                                |
| AC-013.1    | 11, 12       | `server.test.ts::GET /inbox returns getInbox() with the token`; `engine.test.ts::GET /inbox returns the synced PRs and sync status`                                                                                                                                                                                                                                                  |
| AC-013.2    | 11           | `server.test.ts::GET /inbox without the token → 401`, `::GET /inbox with a non-localhost Host → 403`                                                                                                                                                                                                                                                                                 |
| AC-013.3    | 12           | `engine.test.ts::sync and lookups broadcast inbox.changed`                                                                                                                                                                                                                                                                                                                           |
| AC-013.4    | 11           | `contract.test.ts::inbox response round-trips`, `::inbox.changed event round-trips`                                                                                                                                                                                                                                                                                                  |
| AC-014.1    | 13, 14       | `inbox-model.test.ts::each role maps to one tab`; `InboxScreen.test.tsx::each PR appears only in its role’s tab`                                                                                                                                                                                                                                                                     |
| AC-014.2    | 13, 14       | `inbox-model.test.ts::tab count is open PRs only`; `InboxScreen.test.tsx::tab shows its open count`                                                                                                                                                                                                                                                                                  |
| AC-014.3    | 6, 13, 14    | `get-inbox.test.ts::entries are newest last activity first`; `inbox-model.test.ts::rows are newest last activity first`; `InboxScreen.test.tsx::rows are newest first`                                                                                                                                                                                                               |
| AC-014.4    | 14           | `InboxScreen.test.tsx::recently closed PRs are muted under Recently closed`                                                                                                                                                                                                                                                                                                          |
| AC-014.5    | 14           | `App.test.tsx::other engine states show the SB-1.1 views`                                                                                                                                                                                                                                                                                                                            |
| AC-014.6    | 13, 14       | `use-inbox.test.tsx::reads /inbox through the client and refetches on inbox.changed`; `InboxScreen.test.tsx::an inbox.changed event updates the rows without reload`                                                                                                                                                                                                                 |
| AC-014.7    | 14           | `InboxScreen.test.tsx::an empty tab shows Nothing here`                                                                                                                                                                                                                                                                                                                              |
| AC-014.8    | 14           | `InboxScreen.test.tsx::a failed load shows an error instead of loading`                                                                                                                                                                                                                                                                                                              |
| AC-015.1    | 14           | `InboxScreen.test.tsx::row shows every field`                                                                                                                                                                                                                                                                                                                                        |
| AC-015.2    | 13           | `inbox-model.test.ts::row age is relative`                                                                                                                                                                                                                                                                                                                                           |
| AC-015.3    | 14           | `InboxScreen.test.tsx::draft rows are dimmed and tagged`                                                                                                                                                                                                                                                                                                                             |
| AC-015.4    | 14           | `InboxScreen.test.tsx::title and Jira key link out in a new window`; `external-links.test.ts::https URLs open in the default browser`                                                                                                                                                                                                                                                |
| AC-015.5    | 14           | `InboxScreen.test.tsx::title and Jira key link out in a new window`; `external-links.test.ts::https URLs open in the default browser`                                                                                                                                                                                                                                                |
| AC-015.6    | 13, 14       | `inbox-model.test.ts::Jira cell text`; `InboxScreen.test.tsx::Jira cell states`                                                                                                                                                                                                                                                                                                      |
| AC-016.1    | 14           | `InboxScreen.test.tsx::click or Enter expands and collapses a linked row`                                                                                                                                                                                                                                                                                                            |
| AC-016.2    | 14           | `InboxScreen.test.tsx::a linked issue without AC shows No acceptance criteria`                                                                                                                                                                                                                                                                                                       |
| AC-016.3    | 14           | `InboxScreen.test.tsx::rows without a found link do not expand`                                                                                                                                                                                                                                                                                                                      |
| AC-017.1    | 13           | `inbox-model.test.ts::footer text`                                                                                                                                                                                                                                                                                                                                                   |
| AC-017.2    | 14           | `InboxScreen.test.tsx::footer shows sync status, login and schema version`                                                                                                                                                                                                                                                                                                           |
| AC-017.3    | 14           | `InboxScreen.test.tsx::footer age ticks without an event`                                                                                                                                                                                                                                                                                                                            |
| AC-018.1    | 13           | `use-inbox.test.tsx::reads /inbox through the client and refetches on inbox.changed`                                                                                                                                                                                                                                                                                                 |
| AC-018.2    | 13, 14       | `ui-stack.test.ts::renderer uses Tailwind v4, TanStack Query and TanStack Table`; `InboxScreen.test.tsx::rows render through shadcn table components`                                                                                                                                                                                                                                |
| AC-018.3    | 14           | `pnpm lint` (Task 14 Step 6); `config/test/rules.test.ts::renderer importing kernel → renderer-only-client`                                                                                                                                                                                                                                                                          |
