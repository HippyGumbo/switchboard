# Validation — sb-1-2-github-and-jira-sync

- **Date:** 2026-11-29 · **HEAD:** 4aa8836 · **Spec:** v4
- **Verdict:** GO

| Gate             | Result | Evidence                                                                                                                                                                                                                                                                                           |
| ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build/lint/tests | PASS   | `pnpm lint` → 0 errors, 2 warnings (react-refresh, pre-existing), no dependency violations (164 modules) · `pnpm format:check` → clean · `pnpm typecheck --force` → 13/13, 0 cached · `pnpm build --force` → 2/2, 0 cached · `pnpm test --force` → 12 packages, 39 files, 348/348 passed, 0 cached |
| Spec conformance | PASS   | 89/89 Met; no unaccepted unspecified behavior — see drift.md                                                                                                                                                                                                                                       |
| Bugs             | PASS   | 0 confirmed (7 reported: 3 downgraded, 4 nits; all but one carried over)                                                                                                                                                                                                                           |
| Security         | PASS   | 0 findings                                                                                                                                                                                                                                                                                         |
| Quality          | PASS   | 0 Critical, 0 Important (2 Minor)                                                                                                                                                                                                                                                                  |

The 0856463 blocker is resolved:

- **Stale stack positions for inbox PRs on a cached list (R-005):** 4aa8836 (plan Task 20) overlays each hit's `baseRef`/`headRef`/`isCrossRepository` onto the repository's list, drops stored open PRs this sync read as merged, closed or gone, and writes the list back with its original `listedAt` (`sync-github.ts:80-93`). The 10:02 merge case now gives #2 no position at 10:03 and still none at 10:04 without a re-list (`a PR this sync reads as merged leaves the cached list`); a retarget within 10 min takes its position from the new base (`an inbox PR retargeted within 10 min takes its position from the new base`).
- **No regression found in the fix:** keeping `listedAt` keeps AC-005.5's TTL counting from the real listing, and AC-005.6's `numbers.every` check runs against the overlaid list, so a new inbox PR still forces a re-list. If a later repository's listing fails after an earlier entry was rewritten, the rewritten entry holds only data GitHub just returned. Nothing is committed, so the next sync reads those PRs again and drops them again. Traced by me and the quality reviewer independently.

## Blockers

None.

## Non-blocking

New:

- [Quality minor, confirmed] `packages/contexts/tracking/src/application/sync-github.ts:61,86-91`: the drop runs only for repositories that have a hit in the same sync. Example: at 10:00 the cached `acme/api` list is [#1, #2], with #2 based on #1. At 10:02 no PR of `acme/api` matches your searches (for example, a review request on #2 is removed), #1 is read as merged and stored as merged, and the cache is left as it was. At 10:03 #2 is back in your inbox, the cache is reused, and #2 shows `2 of 2` until 10:10. I reproduced this with a throwaway test (since deleted). R-005 allows a list up to 10 min old, and the trigger needs every inbox PR of the repository to leave and come back within 10 min, so it is not a blocker. Fix direction: apply the `gone` filter to every cached repository that has a PR in `missing`, not only to repositories with hits.
- [Docs] `packages/contexts/tracking/README.md:16` says only "positions of PRs outside your inbox may be up to 10 min old". An inbox PR's position also still reflects changes to PRs outside your inbox (merged, opened or retargeted by someone else) only at the next listing, as plan Task 20's assumptions accept. Reword it to "positions may not reflect changes to PRs outside your inbox for up to 10 min".
- [Bugs nit, new] `packages/adapters/driven/github-octokit/src/github-reader.ts:285`: every 403 without `x-ratelimit-remaining: 0` or `retry-after` maps to "gh token rejected". That includes a secondary rate limit sent without `retry-after` and an IP allow-list block. The footer then blames the token and each poll runs the gh recheck. It recovers on the next successful sync, because the recheck finds the same account. The spec's failure table names only 401.
- [Quality minor, accuracy only] `sync-github.ts:91`: a hit missing from a just-fetched list (listing lag) is not added by the overlay, so it gets no position that sync. Behavior is unchanged from before 4aa8836, and the next sync lists again (AC-005.6).

Carried over (unchanged by 4aa8836, not re-graded):

- [Bugs, downgraded: carried over] `sync-github.ts:141-157`: `run()` has no `catch`, so a sync that throws (a SQLite error in `commitSync`, or the `retryAtOf` RangeError below) leaves the previous status, and the footer keeps showing "Synced …". New detail: `apps/engine/src/engine.ts:164-172` then also skips `bus.deliverPending()` and `linkIssues.queueDue()` for that poll.
- [Bugs, downgraded: matches the 2026-11-28 decision] `sync-github.ts:121-125`: an open PR missing from one sync's search hits is removed. If it comes back later, it re-announces ReviewRequested and loses its stored head SHA. "PRs you drop out of disappear at once", and search lag is a non-goal.
- [Bugs, downgraded: matches spec] `jira.ts:29`: titles with `UTF-8`, `SHA-256`, `ISO-8601` or `CVE-2024-…` get a Jira key and a `claude -p` lookup every 15 min. AC-010.1 defines bare title keys this way. This is still a spec question.
- Bugs nits:
  - `github-reader.ts:270`: an HTTP-date `retry-after` throws a RangeError.
  - `github-reader.ts:396`: `listOpenPullRequests` reads `d.repository.pullRequests` without a null guard.
  - `jira.ts:61`: a "not found" refresh keeps showing the old issue.
  - `link-issues.ts:82`: a `queueDue` in the `.finally` gap waits for the next sync.
  - `InboxTable.tsx:138`: Enter on a link also toggles the row.
  - `tracking-store.ts:65`: closed PRs are never deleted.
  - `Membership` and `InboxEntry` are not in `docs/glossary.md`.
- Quality minors:
  - The github-octokit fixtures lack `createdAt`.
  - `OPEN_LIST_TTL_MS` is declared inside the factory.
  - The f092c8f minor items, not re-graded.
- Not observable: `openLists` never evicts repositories that leave the inbox.

Quality reviewer declined to judge, and I agree with each:

- PRs outside your inbox merged by someone else stay in the list for up to 10 min. R-005 and the v4 Decision allow this.
- A `read` PR that is still open keeps its cached branches. This is a plan Task 20 assumption.
- A PR reopened outside your inbox is missing from the list until the next listing.
- Files untouched since 5483e14 were not re-reviewed beyond the code-review pass.
