# Validation — sb-1-2-github-and-jira-sync

- **Date:** 2026-11-29 · **HEAD:** f092c8f · **Spec:** v3
- **Verdict:** NO-GO

| Gate             | Result | Evidence                                                                                                                                                                                                                               |
| ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build/lint/tests | PASS   | `pnpm lint` → 0 errors, 2 warnings, no dependency violations (164 modules) · `pnpm format:check` → clean · `pnpm typecheck --force` → 13/13 · `pnpm build --force` → 2/2 · `pnpm test --force` → 12 packages, 39 files, 342/342 passed |
| Spec conformance | FAIL   | 86/86 Met; 2 minor unspecified behaviors not yet accepted — see drift.md                                                                                                                                                               |
| Bugs             | FAIL   | 1 confirmed (10 reported: 1 confirmed, 1 dropped, 3 downgraded, 5 nits)                                                                                                                                                                |
| Security         | PASS   | 0 findings                                                                                                                                                                                                                             |
| Quality          | FAIL   | 0 Critical, 1 Important                                                                                                                                                                                                                |

The three d330406 blockers in code are fixed and tested: ChangesRequested compares review times (8d61eea), the `Team.members` cost is gone (cb22e97; a search page is now about 3 points plus 1 for the teams query), and a rejected gh token recovers through a same-account recheck that never syncs on the old token (9729e8b, 4c9d9bc). The 10-request window is replaced by AC-007.4's 100.

## Blockers

1. [Bugs] `packages/adapters/driven/github-octokit/src/github-reader.ts:241` — `lastPushAt` reduces `pushes` with no seed. A PR whose head is force-pushed onto its base auto-closes with zero commits, so `commits(last: 1)` and `forcePushes` are both empty and `reduce` throws a TypeError. That PR is exactly the one `sync-github.ts:52` reads through `readPullRequest` after it drops out of the open search, so `failureOf` reports "GitHub unreachable" on every poll and no sync commits again. — Fix: fall back when `pushes` is empty (for example `closedAt` or the stored push time); add a reader test with empty `commits` and `forcePushes`.
2. [Quality] `packages/contexts/tracking/src/application/sync-github.ts:59-63` with `github-reader.ts:115` — every 60 s sync pages through all open PRs of every repo in the inbox (≥ 1 point per repo, plus 1 per 100 open PRs) for stack positions. 15 repos is about 25 points a minute with the searches, roughly 30% of the 5,000 points an hour the user's `gh` CLI shares; one monorepo with 2,000 open PRs adds 20 a minute. R-005 requires every open PR in the repo, so this is a spec question. — Fix: through `/spec`, allow a longer freshness for stack data (cache `listOpenPullRequests` per repo for 5–10 min, or re-list only when a repo's hits or a hit's base/head change).
3. [Spec conformance] drift.md "Unspecified behavior" — (a) the teams query reads only the first 100 organizations and 100 teams per organization; (b) rows written before migration `0002` have no review time, so the first dismissal after upgrade can re-announce an older review once. — Fix: accept both in the spec's Decisions log via `/spec`.

## Non-blocking

- [Bugs, downgraded: matches spec] `packages/contexts/tracking/src/domain/jira.ts:61,77` — a refresh that returns "not found" (issue deleted or moved) keeps showing the old issue as found. AC-012.3 says the old data is shown until a new lookup succeeds and doesn't separate "not found" from "Jira unavailable". Raise as a spec question.
- [Bugs, downgraded: matches spec] `jira.ts:29` — titles with tokens like `UTF-8`, `SHA-256` or `CVE-2024-3094` get a Jira key and a `claude -p` lookup every 15 minutes. AC-010.1 defines the detection. Carried over from d330406; still a spec question.
- [Bugs, downgraded: unverified] `github-reader.ts:391` — `listOpenPullRequests` reads `d.repository.pullRequests` unguarded; a path-carrying error on `repository` would throw and fail the sync. The repo was just returned by search, so the trigger is unlikely. Guard it like `readPullRequest` (`ok([])`).
- [Bugs, dropped] `pull-request.ts:129` / `sync-github.ts:93` — a PR missing from a lagging search is removed and re-emits ReviewRequested when it returns. Already triaged: search is the source of truth and the 2026-11-28 decision makes search lag a non-goal.
- [Bugs nit] `sync-github.ts:50` — closed PRs are never deleted after their 24 h window; `repository.all()` scans them every sync and `GET /inbox`. (Quality reviewer raised the same.)
- [Bugs nit] `github-reader.ts:265` — an HTTP-date `retry-after` makes `Number(after)` NaN, and `toISOString()` throws a RangeError, so `searchInbox` rejects and the footer keeps the previous status.
- [Bugs nit] `link-issues.ts:83` — `worker` is cleared in a `.finally` microtask; a `queueDue` in that gap waits for the next sync (carried over).
- [Bugs nit] `InboxTable.tsx:139` — Enter on a link inside an expandable row also toggles the row (carried over).
- [Bugs nit] `pull-request.ts:15` — `Membership`, `Observation` and the Jira cache entry are not in `docs/glossary.md`; AGENTS.md wants new domain terms there first. Confirm whether they are domain terms.
- [Quality minor] `plan.md:1088` — Task 18 Step 3 says to sync with the current reader after a failed recheck; 4c9d9bc skips the sync instead, which AC-009.7's unreachable row requires. Update the plan text.
- [Quality minor] `apps/engine/src/engine.test.ts` (AC-009.7 test) — `while (before === null)` and `while (after === before)` poll `/health` with no delay or bound; use an `until`-style helper.
- [Quality minor] `github-reader.ts:333` — the teams query runs every sync (1 point a minute); it could be cached per reader.
- [Quality minor] `github-reader.ts:319-326` — `viewer.organizations.nodes` is typed non-null though the code guards SAML-nulled orgs with `org?.`; widen the type.
- [Quality minor] `drizzle/0001_*.sql`, `0002_big_toxin.sql` — two unreleased migrations on this branch could be squashed.
- [Quality minor] `InboxScreen.tsx:16`, `InboxTable.tsx:93` — the table re-renders every second for row ages; only the footer needs 1 s.
- Carried over from d330406, not re-graded: an open `develop→main` release PR is a stack parent for every PR on `develop` (matches R-005); any path-carrying GraphQL error counts as partial success in `readPullRequest`; `bus.deliverPending()` throwing after a committed sync is reported as a failed sync; a sync that throws leaves the previous status.
- Quality reviewer declined to judge (all unverifiable offline or already triaged): live `review-requested:` team coverage; `teams(userLogins:)` and child teams (README documents the fallback); real `claude -p` envelope through the cmd.exe shim; two changes-requested reviews in the same second under strict `>`.
