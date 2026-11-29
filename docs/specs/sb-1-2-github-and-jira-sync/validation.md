# Validation — sb-1-2-github-and-jira-sync

- **Date:** 2026-11-29 · **HEAD:** 5483e14 · **Spec:** v4
- **Verdict:** NO-GO

| Gate             | Result | Evidence                                                                                                                                                                                                                                                                                           |
| ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build/lint/tests | PASS   | `pnpm lint` → 0 errors, 2 warnings (react-refresh, pre-existing), no dependency violations (164 modules) · `pnpm format:check` → clean · `pnpm typecheck --force` → 13/13, 0 cached · `pnpm build --force` → 2/2, 0 cached · `pnpm test --force` → 12 packages, 39 files, 346/346 passed, 0 cached |
| Spec conformance | PASS   | 89/89 Met; no unaccepted unspecified behavior — see drift.md                                                                                                                                                                                                                                       |
| Bugs             | FAIL   | 1 confirmed (10 reported: 1 confirmed, 2 downgraded, 7 nits)                                                                                                                                                                                                                                       |
| Security         | PASS   | 0 findings                                                                                                                                                                                                                                                                                         |
| Quality          | FAIL   | 0 Critical, 1 Important (same defect as the Bugs finding)                                                                                                                                                                                                                                          |

The f092c8f blockers are resolved:

- **Open-PR listing cost (AC-005.5, AC-005.6):** 5483e14 caches each repository's list in `createSyncGitHub` (`sync-github.ts:41-42`, `:65-78`). The engine builds one `SyncGitHub` for its lifetime behind a delegating reader (`apps/engine/src/engine.ts:144-148`), so the cache survives polls and the gh-recheck reader swap. Three new tests pass: reuse at +0/+1/+9 min and a re-list at +10 min, a re-list when an inbox PR is missing from the list, and no caching of a failed listing.
- **Zero-commit PR crash (AC-004.7):** 1ccea24 seeds the push-time reduce with `createdAt` (`github-reader.ts:243`) and tests it.
- **The two unspecified behaviors:** both are accepted in the spec's v4 Decisions log.

## Blockers

1. [Bugs, Quality] `packages/contexts/tracking/src/application/sync-github.ts:65-79`: stale stack positions for PRs in your own inbox.
   - **What happens:** the cached list is reused whenever every inbox PR's number is in it. `stackPositions(open)` then runs on the cached branches, not this sync's `baseRef`/`headRef` for the hits, and it still counts PRs that this same sync read as merged or closed (`read`, `:53-58`).
   - **Example:** you merge the bottom of your stack, #1, at 10:02. At 10:03, #2 still shows "2 of 2", and it stays that way until 10:10. A retarget of an inbox PR is ignored in the same way.
   - **Why it blocks:** R-005's text ("the list may be up to 10 min old") arguably allows this. But the v4 Decision and the tracking README invariant say only positions of PRs _outside_ your inbox may be stale, and before 5483e14 these positions were always fresh. Code review and the quality reviewer each flagged it on their own, and I traced the 10:03 case through the code.
   - **Fix:** before `stackPositions`, overlay each hit's `{number, baseRef, headRef, isCrossRepository}` onto the cached list and drop the numbers this sync read as merged, closed or gone. This needs no extra GitHub calls. Add a test: cached stack #1 ← #2, #1 merged at +3 min, #2 has no position. Or accept the staleness explicitly through `/spec`, extending AC-005.6 or the Decision.

## Non-blocking

- [Bugs, downgraded: carried over] `sync-github.ts:127-145`: `run()` has `try/finally` and no `catch`, so a sync that throws (for example a SQLite error in `commitSync`) leaves the previous status, and the footer can keep showing "Synced …" while every sync fails. Already listed as non-blocking at d330406 and f092c8f. It needs a storage failure to trigger.
- [Bugs, downgraded: matches spec] `packages/contexts/tracking/src/domain/jira.ts:29`: titles with `UTF-8`, `SHA-256` or `ISO-8601` get a Jira key and a `claude -p` lookup every 15 min. AC-010.1 defines bare title keys this way. Still a spec question (carried over).
- [Bugs nit, carried over] `github-reader.ts:270`: an HTTP-date `retry-after` makes `Number(after)` NaN, and `toISOString()` throws, so `searchInbox` rejects instead of reporting "rate limited".
- [Bugs nit, carried over] `sync-github.ts:109`: a PR missing from one lagging search is removed, then re-announces ReviewRequested when it returns. Search lag is a non-goal (2026-11-28 decision).
- [Bugs nit, carried over] `link-issues.ts:82`: `worker` is cleared in a `.finally` microtask, so a `queueDue` in that gap waits for the next sync.
- [Bugs nit, carried over] `jira.ts:61`: a refresh that returns "not found" keeps showing the old issue as found. AC-012.3 doesn't separate "not found" from "Jira unavailable".
- [Bugs nit, carried over] `apps/desktop/src/renderer/src/inbox/InboxTable.tsx:138`: Enter on a link inside an expandable row also toggles the row.
- [Bugs nit, carried over] `packages/adapters/driven/sqlite/src/tracking-store.ts:65`: closed PRs are never deleted; `all()` scans them every sync and every `GET /inbox`.
- [Bugs nit, carried over] `pull-request.ts:15`, `get-inbox.ts`: `Membership` and `InboxEntry` are not in `docs/glossary.md`. AGENTS.md wants new domain terms there first.
- [Quality minor] `packages/adapters/driven/github-octokit/test/fixtures/{search-*,pr-merged}.json`: the `Pr` fragment now queries `createdAt`, but no recorded fixture has it; only the AC-004.7 test patches it in. Add it so the fixtures stay faithful recordings.
- [Quality minor] `sync-github.ts:41`: `OPEN_LIST_TTL_MS` is declared inside the factory, while the other policy constants (`RECENTLY_CLOSED_MS`, the Jira TTLs) are module-level.
- [Quality minor, carried over] `github-reader.ts:396`: `listOpenPullRequests` reads `d.repository.pullRequests` unguarded.
- Not observable: `openLists` never evicts repositories that leave the inbox (plan Task 19 assumption).
- The f092c8f Quality minor items not re-raised here (plan text for Task 18 Step 3, unbounded `/health` polling in the AC-009.7 test, the teams query every sync, the `organizations.nodes` nullability, squashing migrations 0001/0002, the table re-rendering every second) are unchanged by these commits and were not re-graded.
- Quality reviewer declined to judge: GitHub's real behavior for a head force-pushed onto its base (1ccea24 handles both cases); a zero-commit PR's `PullRequestPushed` taking the creation time (follows AC-004.7); a backward wall-clock jump extending a cache entry; items the v4 Decisions log accepts. I agree with all of these.
