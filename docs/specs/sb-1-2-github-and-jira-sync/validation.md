# Validation — sb-1-2-github-and-jira-sync

- **Date:** 2026-11-29 · **HEAD:** 50e3541 · **Spec:** v1
- **Verdict:** NO-GO

| Gate             | Result | Evidence                                                                                                                                                           |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Build/lint/tests | PASS   | `pnpm lint` → 0 errors, 2 warnings, no dependency violations · `pnpm format:check` → clean · `pnpm typecheck` → 13/13 · `pnpm build` → 2/2 · `pnpm test` → 322/322 |
| Spec conformance | FAIL   | 73/73 Met; 4 unspecified behaviors not yet accepted — see drift.md                                                                                                 |
| Bugs             | FAIL   | 6 confirmed (10 reported: 2 dropped, 2 nits)                                                                                                                       |
| Security         | PASS   | 0 findings                                                                                                                                                         |
| Quality          | FAIL   | 0 Critical, 1 Important (2 reported, 1 downgraded)                                                                                                                 |

## Blockers

1. [Bugs, Quality] `packages/adapters/driven/github-octokit/src/github-reader.ts:290` — `@octokit/graphql` throws whenever the response contains `errors`, even when it also carries data. One FORBIDDEN or NOT_FOUND search node, such as an org with SAML SSO the token isn't authorized for, fails `searchInbox`. `failureOf` (`:234`) then maps it to "GitHub unreachable", so every sync fails from then on. Not checked against live GitHub. — Fix: on a `GraphqlResponseError` whose errors are all node-level, use `error.data` and skip the null nodes. Add a recorded partial-error fixture.
2. [Bugs] `github-reader.ts:218-223` — `retryAtOf` uses `x-ratelimit-reset` before `retry-after`. On a secondary rate limit, `retry-after` is often about 60 s while the primary reset can be up to an hour away, so the poller stays idle until the primary reset. — Fix: use `retry-after` first. Use `x-ratelimit-reset` only when `x-ratelimit-remaining` is `0`.
3. [Bugs] `github-reader.ts:54` — `reviewRequests: timelineItems(last: 1, [REVIEW_REQUESTED_EVENT])` returns the latest request for anyone, so ReviewRequested's `occurredAt` can be another reviewer's request time. That breaks AC-007.2, and AC-007.1's ordering with it. — Fix: fetch `requestedReviewer` and take the latest event that targets the viewer or one of the viewer's teams.
4. [Bugs] `github-reader.ts:61` — `reviews(last: 1)` can return the viewer's own PENDING draft review, whose `submittedAt` is null. `lastReviewAt` then becomes null and last activity falls back to an older time (AC-004.3). — Fix: filter by `states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]`.
5. [Bugs] `packages/contexts/tracking/src/application/link-issues.ts:49-57,77` — `drain()` has no error handling around `cache.save` and `onChange`, and the `worker` promise has no rejection handler. If SQLite throws there, the result is an unhandled rejection, which exits the engine process under Node's default mode. The key also stays in `pending`, so it is never queued again. — Fix: try/catch per item, log the error, and delete the key from `pending` in a `finally`.
6. [Bugs] `packages/adapters/driven/jira-mcp/src/jira-mcp.ts:47` — `execFile('claude', …)` runs without a shell, so on Windows it can't start the `claude.cmd` shim that an npm install puts on PATH. libuv only resolves `.exe` and `.com`. Every lookup then becomes "Jira unavailable / not installed", although the spec only requires `claude` on PATH. — Fix: on win32, resolve `claude.exe` or `claude.cmd` and run the `.cmd` with safe quoting. Otherwise, narrow the spec to the native install and document it.
7. [Spec conformance] drift.md "Unspecified behavior" — accept or specify 4 items: a PR GitHub no longer shows is removed; only open or recently closed PRs drive lookups; the inbox load-error state; https-only Jira URLs. — Fix: record them in the spec via `/spec`. No code change needed.

## Non-blocking

- [Quality #2, downgraded from Important] `sync-github.ts:90-93` — a stored open PR missing from a lagging search is removed. If it comes back while your review is pending, it is treated as first sight and emits ReviewRequested again. This matches the spec, which treats the searches as the source of truth and lists the search-lag workaround as a non-goal. Raise it as a spec question: should the leaving read check membership (author is the viewer, or review still requested)?
- [Bugs, dropped to non-blocking] `github-reader.ts:179` — push time comes from the head commit's `committedDate`, not the time it was pushed. GraphQL has no reliable push time (`pushedDate` is deprecated), so this is a spec wording issue for R-004 and R-007, not a code bug. Record the approximation in the spec and the adapter README.
- [Bugs, dropped] `github-reader.ts:196` — `pushes.reduce` with no initial value would throw on a PR with no commits. Dropped: an open PR always has at least one commit (GitHub closes a PR whose head has no diff), and merged or closed PRs keep theirs.
- [Bugs nit] `apps/engine/src/engine.ts:146` — if `bus.deliverPending()` throws after a committed sync, the poller reports it as a failed sync and `queueDue()` is skipped.
- [Bugs nit, Quality minor] `apps/desktop/src/renderer/src/inbox/InboxTable.tsx:138` — Enter on a focused link inside an expandable row also toggles the row.
- [Quality minor] `sync-github.ts` `run()` — a sync that throws instead of returning a failure leaves the previous `failure` in the status.
- [Quality minor] `jira-mcp.ts:14-18` — tool names are fixed to the claude.ai Atlassian connector. The spec says "your Jira MCP", so a locally configured Atlassian MCP under another name gets every tool denied, which can show up as "not found". Confirm which the spec means.
- [Quality minor] `detectJiraKey` links bare tokens such as `SHA-256` or `UTF-8` in titles, as the spec defines. That may be a spec gap.
- [Quality minor] Stack reads fetch every open PR in each inbox repo every 60 s, which is costly in large monorepos. Closed PRs are never deleted from `pull_requests`. `inbox.changed` fires twice per sync even when nothing changed. The table rebuilds every second.
- [Lint] 2 `react-refresh/only-export-components` warnings in shadcn `components/ui/` (including `tabs.tsx:80`).
