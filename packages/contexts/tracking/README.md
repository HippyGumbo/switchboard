# @sb/tracking

The Work Tracking context: the PullRequest model that backs the inbox, and the events it emits when a PR changes. It holds no I/O; GitHub and Jira reach it through ports implemented by adapters.

## Boundaries

- May import: `@sb/kernel` only in `src/domain`; its own domain and ports in `src/application`.
- Must not import: another context, an adapter, Node built-ins or zod in the domain (enforced by dependency-cruiser).

## Invariants

- `observe` is a pure function: given the stored PullRequest, a fresh observation and `now`, it returns the new PullRequest and the events that follow. No change means no events.
- Missed intermediate changes collapse into one event carrying the latest state (three missed pushes give one `PullRequestPushed`).
- A sync commits all its PR changes and events in one transaction (spec R-009 decision). This is the deliberate exception to one aggregate per transaction.
- `./testing` is for tests only; production code must not import it.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md`.
- Terms: `docs/glossary.md` (PullRequest, PR role, CI state, Stack position, Jira link, Sync status).

## Entry points

`src/index.ts`: the only public surface.
