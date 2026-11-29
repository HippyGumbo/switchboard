# @sb/tracking

The Work Tracking context: the PullRequest model that backs the inbox, and the events it emits when a PR changes. It holds no I/O; GitHub and Jira reach it through ports implemented by adapters.

## Boundaries

- May import: `@sb/kernel` only in `src/domain`; its own domain and the kernel in `src/ports`; its own domain and ports in `src/application`; vitest in `src/testing` (the `./testing` subpath).
- Must not import: another context, an adapter, Node built-ins or zod in the domain (enforced by dependency-cruiser).

## Invariants

- `observe` is a pure function: given the stored PullRequest, a fresh observation and `now`, it returns the new PullRequest and the events that follow. No change means no events.
- Missed intermediate changes collapse into one event carrying the latest state (three missed pushes give one `PullRequestPushed`).
- A sync commits all its PR changes and events in one transaction (spec R-009 decision). This is the deliberate exception to one aggregate per transaction.
- Only open or recently closed PRs, the ones the inbox shows, drive Jira lookups.
- A repository's open-PR list, used only for stack positions, is reused for up to 10 min and listed again early when an inbox PR in it is missing from the list. Each sync overlays its inbox PRs' current branches onto the list and drops PRs it read as merged, closed or gone, so changes to inbox PRs show at once. Changes to PRs outside your inbox wait for the next listing, so any stack position, including an inbox PR's, may lag those by up to 10 min. The cache is in memory; a failed listing is not cached.
- `./testing` is for tests only; production code must not import it.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md`.
- Terms: `docs/glossary.md` (PullRequest, PR role, CI state, Stack position, Jira link, Sync status).

## Entry points

`src/index.ts`: the only public surface, domain plus the ports `GitHubReader`, `IssueTracker`, `PullRequestRepository` and `JiraCache`.

`src/testing/index.ts` (`@sb/tracking/testing`): in-memory fakes of every port and the contract suites (`describeGitHubReaderContract`, `describeIssueTrackerContract`, `describeRepositoryContract`) that each adapter runs against its own fixtures, asserting the shared `githubContract` and `issueContract` data. `src/index.ts` never imports it.
