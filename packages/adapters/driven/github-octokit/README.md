# @sb/github-octokit

The driven GitHub adapter. It checks the gh CLI login (`createGitHubLoginCheck`) and implements the Work Tracking `GitHubReader` port over GitHub GraphQL (`createGitHubReader`), mapping GitHub's responses to domain types. It only reads: it never writes to GitHub and holds no state of its own.

## Boundaries

- May import: `@sb/kernel`, `@sb/tracking` (public index; `@sb/tracking/testing` in tests only), `@octokit/core`, Node built-ins.
- Must not import: another adapter, another context, or `@sb/tracking` internals (enforced by dependency-cruiser).

## Invariants

- Read-only: every request is a GraphQL `query`; no mutations, no REST writes (spec AC-003.4).
- The inbox is three searches for the viewer only: `is:pr is:open author:`, `review-requested:` and `reviewed-by:` with no repo or org qualifier. Hits are merged per PR, and every hit has at least one `Membership` flag set.
- Every time leaves this package as `new Date(x).toISOString()`; a deleted author maps to `ghost`.
- Push time is the head commit's `committedDate` or the latest force push, whichever is later, or the PR's creation time when it has neither (a PR GitHub auto-closed after its head was force-pushed onto its base has no commits). GraphQL has no reliable push time, so this approximates it (spec R-004).
- The review request time is the latest of the last 100 `ReviewRequestedEvent`s whose reviewer is the viewer or a team in the viewer's team list. That list (`org/slug`) is read once per `searchInbox` rather than through `Team.members` under every request, which GitHub prices once per request per PR; teams the token can't read don't count and never fail the search (spec AC-007.4). Unverified against live GitHub: `teams(userLogins:)` may list only teams the viewer belongs to directly, so a request for a parent team the viewer is in only through a child team may fall back to the sync time. Only the first 100 organizations and 100 teams per organization are read. The last review is the latest submitted one, never a pending draft.
- A GraphQL response whose errors all carry a `path` is a partial success: the failed nodes come back null and are skipped, and the rest is used. Any error without a path fails the request.
- Failures map to `GitHubReadFailure`: 401, or 403 without rate-limit headers, is `gh token rejected`; rate-limit headers or a `RATE_LIMITED` GraphQL error is `rate limited`. `retryAt` comes from `retry-after` first, else from `x-ratelimit-reset` when `x-ratelimit-remaining` is `0`, else is absent. Anything else, including the per-request timeout (30 s by default), is `GitHub unreachable`.
- The gh token stays inside the Octokit instance of the `GitHubSession`.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md` (R-002, R-003, R-004, R-009).
- `docs/architecture.md`: github-octokit as `GitHubReader` (and later `ReviewPublisher`).
- Tests run the shared `describeGitHubReaderContract` against hand-written fixtures in `test/fixtures/` that follow GitHub's GraphQL response shape and encode `githubContract`.

## Entry points

`src/index.ts`: the only public surface.
