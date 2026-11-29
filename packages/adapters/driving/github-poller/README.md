# @sb/github-poller

The driving adapter that triggers the GitHub sync. It runs a timer (60 s after each sync finishes), keeps at most one sync in flight and waits out a GitHub rate-limit reset. It holds no business logic: what a sync does is the injected `sync` function.

## Boundaries

- May import: `@sb/kernel`, `@sb/tracking` (public index).
- Must not import: another adapter, another context, or `@sb/tracking` internals (enforced by dependency-cruiser).

## Invariants

- One sync at a time. Calls to `syncNow` during a sync share one follow-up sync.
- After every sync the timer is reset to `max(intervalMs, retryAt - now)`, so the interval counts from the end of a sync and a rate-limit reset is respected (spec AC-003.1, AC-003.3, AC-009.2).
- A sync never starts before a pending `retryAt`.
- A failed or thrown sync never stops the polling (AC-009.1).
- No sync on creation: the catch-up job makes the first one.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md` (R-003, R-009).

## Entry points

`src/index.ts`: the only public surface.
