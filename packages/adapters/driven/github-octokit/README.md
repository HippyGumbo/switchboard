# @sb/github-octokit

The driven GitHub adapter. It checks the gh CLI login (`createGitHubLoginCheck`) and implements the Work Tracking `GitHubReader` port over GitHub GraphQL (`createGitHubReader`), mapping GitHub's responses to domain types. It only reads: it never writes to GitHub and holds no state of its own.

## Boundaries

- May import: `@sb/kernel`, `@sb/tracking` (public index; `@sb/tracking/testing` in tests only), `@octokit/core`, Node built-ins.
- Must not import: another adapter, another context, or `@sb/tracking` internals (enforced by dependency-cruiser).

## Invariants

- Read-only: every request is a GraphQL `query`; no mutations, no REST writes (spec AC-003.4).
- The inbox is three searches for the viewer only: `is:pr is:open author:`, `review-requested:` and `reviewed-by:` with no repo or org qualifier. Hits are merged per PR, and every hit has at least one `Membership` flag set.
- Every time leaves this package as `new Date(x).toISOString()`; a deleted author maps to `ghost`.
- Failures map to `GitHubReadFailure`: 401, or 403 without rate-limit headers, is `gh token rejected`; rate-limit headers or a `RATE_LIMITED` GraphQL error is `rate limited`, with `retryAt` only when GitHub sends a reset time; anything else, including the per-request timeout (30 s by default), is `GitHub unreachable`.
- The gh token stays inside the Octokit instance of the `GitHubSession`.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md` (R-002, R-003, R-004, R-009).
- `docs/architecture.md`: github-octokit as `GitHubReader` (and later `ReviewPublisher`).
- Tests run the shared `describeGitHubReaderContract` against hand-written fixtures in `test/fixtures/` that follow GitHub's GraphQL response shape and encode `githubContract`.

## Entry points

`src/index.ts`: the only public surface.
