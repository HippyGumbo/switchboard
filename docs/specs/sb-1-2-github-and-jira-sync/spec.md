# SB-1.2 GitHub and Jira sync — Spec

- **Status:** Approved
- **Version:** 4
- **Updated:** 2026-11-29
- **Sources:**
  - [Switchboard: Project Design](https://claude.ai/artifact/3PLRU7pSFm4igfdVx8rUHb) — E1, SB-1.2; Engine components (GitHub sync, Jira lookup); Revised entity model
  - [docs/architecture.md](../../architecture.md) — Domain model (Work Tracking); System components; Repo structure; Data flow and IPC
  - [Switchboard: UI Mockups](https://claude.ai/artifact/3FFbp96UbMMTLmrDyV6J4V) — 1 · Inbox
  - [SB-1.1 spec](../sb-1-1-app-shell-and-engine/spec.md) — R-005, R-006, R-009, R-015, R-016
  - `apps/engine/src/engine.ts`, `apps/engine/src/catch-up.ts`, `packages/adapters/driven/github-octokit/src/gh-login.ts`, `packages/adapters/driving/http-api/src/server.ts`, `packages/api-contract/src/wire-events.ts`

## Goal

"See all PRs I'm part of." The engine polls GitHub for every open PR you author, are asked to review or have reviewed. It stores them as PullRequests in a new Work Tracking context, emits domain events for changes, and links each PR to its Jira story. The desktop window shows them in a three-tab inbox with role, CI state, stack position, last activity and the Jira story with its AC.

## Non-goals

- Priority score and its reasons (SB-1.3). Rows are sorted by last activity.
- WorkItems, Workspaces and repo profiles (SB-1.4). PullRequests are not linked to WorkItems yet.
- Agent run status in rows (SB-1.5 onward).
- Syncing review threads and comment bodies, and the ThreadAdded event (E4).
- PRs that match only `involves:@me` (mentions, comments, assignments).
- A repository allow-list. GitHub Enterprise Server.
- A guaranteed end-to-end latency from a change on GitHub to the inbox.
- Fetching known PRs directly, outside the search queries, to work around search index lag.
- A direct Jira REST adapter.
- Any write to GitHub or Jira.
- TanStack Router, `sb://` links, notifications, the `sb inbox` CLI command.

## Requirements

### R-001: Work Tracking context with a PullRequest aggregate

A new `@sb/tracking` package holds the Work Tracking context. It has a PullRequest aggregate keyed by `PrRef`, the `GitHubReader`, `IssueTracker` and `PullRequestRepository` ports, and the use cases for this story. It follows the architecture's layer rules.

**Acceptance:**

```gherkin
Scenario: AC-001.1 Context package exists with the standard shape
  Given the workspace
  When packages/contexts/tracking is inspected
  Then it is a package named @sb/tracking with domain/, application/, ports/ and index.ts
  And it has a README.md and a CLAUDE.md containing only @./README.md

Scenario: AC-001.2 PullRequest is identified by PrRef
  Given two synced PRs with the same repo and number
  When they are stored
  Then they are the same PullRequest

Scenario: AC-001.3 Layer rules hold
  Given the tracking context and its adapters
  When pnpm lint runs
  Then dependency-cruiser reports no violation
  And tracking's domain imports only @sb/kernel

Scenario: AC-001.4 Glossary defines the new terms
  Given docs/glossary.md
  When it is read
  Then it defines PullRequest, PR role, stack position and Jira link before they appear in code
```

### R-002: Inbox membership

A PR is in the inbox when it is open and matches at least one of these GitHub searches: `author:@me`, `review-requested:@me` (direct or through a team), or `reviewed-by:@me`. Every repository on github.com counts.

**Acceptance:**

```gherkin
Scenario Outline: AC-002.1 Matching open PRs are included
  Given an open PR where <relation>
  When a sync runs
  Then the PR is stored as open with role "<role>"

  Examples:
    | relation                                           | role             |
    | you are the author                                 | author           |
    | your review is requested directly                  | review requested |
    | a team you belong to is requested                  | review requested |
    | you submitted a review and no request is pending   | reviewed         |

Scenario: AC-002.2 Role precedence
  Given an open PR that matches more than one search
  When its role is set
  Then author wins over review requested, and review requested wins over reviewed

Scenario: AC-002.3 Mentions alone do not include a PR
  Given an open PR where you are only mentioned, commented or assigned
  When a sync runs
  Then the PR is not in the inbox

Scenario: AC-002.4 Any repository
  Given matching PRs in repositories of different owners
  When a sync runs
  Then all of them are stored, with no repository configuration
```

### R-003: Polling and catch-up

The engine syncs every 60 s through Octokit GraphQL, using the session from the SB-1.1 login check. Sync is registered as a catch-up job, so it also runs on start and on wake.

**Acceptance:**

```gherkin
Scenario: AC-003.1 Sync runs every 60 seconds
  Given a running engine
  When 60 s pass after a sync finishes
  Then the next sync starts

Scenario: AC-003.2 Sync is a catch-up job
  Given the production composition root
  When the engine starts or the machine wakes
  Then the GitHub sync job runs (SB-1.1 R-015)
  And the 60 s timer restarts from when that sync finishes

Scenario: AC-003.3 One sync at a time
  Given a sync in progress
  When the timer or a catch-up asks for another
  Then it starts only after the current one finishes
  And requests made during a sync lead to one follow-up sync, not several

Scenario: AC-003.4 Read only
  Given any sync
  When its GitHub calls are inspected
  Then they are all reads
```

### R-004: Stored PR fields

Each sync stores, per PR, its repo, number, title, URL, author login, draft flag, state (open, merged, closed), base and head branch, head SHA, role, CI state, stack position, last activity and the time it was merged or closed.

GitHub exposes no reliable push time, so a PR's push time is the later of its head commit's commit time and its latest force push, or the PR's creation time when it has neither. Its review time is its latest submitted review; a pending draft review does not count.

**Acceptance:**

```gherkin
Scenario: AC-004.1 Fields are stored
  Given a matching open PR
  When a sync runs
  Then the stored PullRequest holds every field listed in R-004

Scenario Outline: AC-004.2 CI state from the head commit's check rollup
  Given a PR whose head commit's status check rollup is <rollup>
  When a sync runs
  Then its CI state is "<ci>"

  Examples:
    | rollup              | ci      |
    | SUCCESS             | passing |
    | FAILURE or ERROR    | failing |
    | PENDING or EXPECTED | pending |
    | absent              | none    |

Scenario: AC-004.3 Last activity is the latest push, review or comment
  Given a PR whose latest commit push, latest review and latest comment have different times
  When a sync runs
  Then its last activity is the latest of the three
  And a label, title or description edit does not change it

Scenario: AC-004.4 Data survives a restart
  Given synced PRs
  When the engine restarts
  Then the inbox serves the stored PRs before the first sync of the new launch finishes

Scenario: AC-004.5 Push time approximates with commit and force-push times
  Given a PR whose head commit was committed at 10:00 and force-pushed at 10:20
  When a sync runs
  Then its push time is 10:20
  But with no force push its push time is 10:00

Scenario: AC-004.7 A PR with no commits takes its creation time
  Given a PR created at 09:00 that has no commits and no force pushes
  When a sync runs
  Then its push time is 09:00
  And the sync succeeds

Scenario: AC-004.6 A pending draft review does not count
  Given a PR with a submitted review at 10:00 and your pending draft review started later
  When a sync runs
  Then its review time is 10:00
```

### R-005: Stack position

A PR is in a stack when its base branch is the head branch of another open PR in the same repository, or another open PR's base is its head branch. Every open PR in that repository counts, not only those in your inbox. A repository's list of open PRs may be up to 10 min old, but it is read again at the next sync once one of your inbox PRs in that repository is missing from it. A stacked PR's position is shown as `n of m`.

**Acceptance:**

```gherkin
Scenario: AC-005.1 Linear stack
  Given open PRs #1 (base main), #2 (base = #1's head) and #3 (base = #2's head) in one repo
  And only #2 is in your inbox
  When a sync runs
  Then #2's stack position is "2 of 3"

Scenario: AC-005.2 Standalone PR
  Given an open PR whose base is not another open PR's head and whose head is no open PR's base
  When a sync runs
  Then it has no stack position

Scenario: AC-005.3 Branching stack
  Given a PR with more than one open child PR
  When stack positions are computed
  Then n counts from the bottom PR (n = 1)
  And m is n plus the longest chain of descendants above the PR

Scenario: AC-005.4 Cross-repository bases do not stack
  Given a PR opened from a fork
  When stack positions are computed
  Then only branches in the base repository are followed

Scenario: AC-005.5 The open-PR list is reused for 10 min
  Given a repository's open PRs were listed at 10:00
  And every inbox PR in it is in that list
  When syncs run at 10:01 and at 10:09
  Then neither lists that repository's open PRs again
  And a sync at 10:10 or later lists them again

Scenario: AC-005.6 A new inbox PR refreshes the list
  Given a repository's open PRs were listed at 10:00
  When a sync at 10:03 finds an inbox PR in that repository that is not in the list
  Then that sync lists the repository's open PRs again
  And the PR's stack position comes from the new list
```

### R-006: Domain events from sync

Sync compares each PR with its stored state and records ReviewRequested, PullRequestPushed, ChangesRequested and PullRequestClosed in the outbox, in the same transaction as the PR change (SB-1.1 R-005).

**Acceptance:**

```gherkin
Scenario Outline: AC-006.1 Changes emit events
  Given a stored PullRequest
  When a sync finds <change>
  Then the outbox receives <event> with the PR's PrRef

  Examples:
    | change                                                       | event              |
    | your review is now requested and was not at the last sync    | ReviewRequested    |
    | a head SHA different from the stored one                     | PullRequestPushed  |
    | a review with state CHANGES_REQUESTED submitted since the last sync | ChangesRequested |
    | the PR is now merged or closed                               | PullRequestClosed  |

Scenario: AC-006.2 Event payloads
  Given an emitted event
  When its payload is read
  Then PullRequestPushed carries the previous and new head SHA
  And ChangesRequested carries the reviewer login and the GitHub review ID
  And PullRequestClosed carries whether the PR was merged

Scenario: AC-006.3 First sight of a PR
  Given a PR that has never been stored
  When a sync stores it
  Then it emits ReviewRequested only if a request from you is pending
  And it emits no other event

Scenario: AC-006.4 No change, no event
  Given a PR whose relevant fields have not changed since the last sync
  When a sync runs
  Then no event is emitted for it

Scenario: AC-006.5 Missed changes collapse to one event per kind
  Given a PR that received three pushes while the engine was not running
  When the catch-up sync runs
  Then it emits one PullRequestPushed whose new SHA is the latest head

Scenario: AC-006.6 Only a newer changes-requested review emits
  Given a stored PR whose latest changes-requested review is r2, submitted at 10:10, after r1 at 10:00
  When r2 is dismissed and a sync finds r1 as the latest changes-requested review
  Then no ChangesRequested is emitted
  But a changes-requested review r3 submitted at 10:20 emits ChangesRequested for r3 at the next sync
```

### R-007: Events in order

Events from one sync pass are committed in ascending order of the GitHub time each change happened: request time, push time, review submission time, or merge or close time. The request time is the time of the latest review request for you or for a team you belong to; requests for other reviewers do not count. Only the PR's last 100 review requests are searched, and only teams whose membership GitHub lets the token read count. When no matching request is found, the request time is the time of the sync.

**Acceptance:**

```gherkin
Scenario: AC-007.1 Catch-up replays missed events in order
  Given while the engine was not running PR A was pushed at 10:00, PR B was closed at 10:05 and PR A got a changes-requested review at 10:10
  When the catch-up sync runs
  Then subscribers receive PullRequestPushed(A), PullRequestClosed(B), ChangesRequested(A) in that order

Scenario: AC-007.2 Event time is the GitHub time
  Given an emitted event
  When its occurredAt is read
  Then it is the GitHub time of the change, not the time of the sync

Scenario: AC-007.3 Request time is your request
  Given a PR where your review was requested at 09:00, a team of yours at 09:30 and another reviewer at 10:00
  When a sync emits ReviewRequested
  Then its occurredAt is 09:30

Scenario Outline: AC-007.4 Request time falls back to the sync time
  Given a PR where your review is requested and <case>
  When a sync at 11:00 emits ReviewRequested
  Then its occurredAt is <time>

  Examples:
    | case                                                                     | time  |
    | your request at 09:00 is followed by 100 requests for other reviewers    | 11:00 |
    | only a team of yours was requested, at 09:30, and GitHub hides that team's membership from the token | 11:00 |
    | your request at 09:00 is followed by 99 requests for other reviewers     | 09:00 |
```

### R-008: Leaving the inbox

A stored open PR that no longer matches any membership search is either merged or closed, or you have left it. A merged or closed PR stays in a "Recently closed" section for 24 h. A PR you left goes from the inbox at once.

**Acceptance:**

```gherkin
Scenario: AC-008.1 Merged or closed PR is recently closed
  Given a stored open PR
  When a sync finds it merged or closed
  Then it is stored with its new state and its merged or closed time
  And PullRequestClosed is emitted (R-006)

Scenario: AC-008.2 Recently closed lasts 24 hours
  Given a PR merged or closed at time T
  When the inbox is read at T + 23 h 59 m
  Then it appears in Recently closed
  But when read at T + 24 h it does not appear at all

Scenario: AC-008.3 Leaving removes a PR at once
  Given a stored open PR where your review was requested and you never reviewed it
  When the request is removed and a sync runs
  Then the PR no longer appears in the inbox
  And no event is emitted for it

Scenario: AC-008.4 A PR GitHub no longer shows is removed
  Given a stored open PR that no longer matches any membership search
  When the follow-up read finds it deleted or no longer visible to you
  Then it is removed from the inbox without an event
  And the sync still succeeds
```

### R-009: Sync failures

A failed sync leaves the stored data as it is and is reported in the sync status. The engine keeps running and keeps polling. After a sync fails with "gh token rejected", the engine runs the gh login check again before each following sync and, if it succeeds for the same account, syncs with the new token. A PR GitHub refuses to return inside an otherwise successful query (for example, from an organization whose SAML SSO the token isn't authorized for) is skipped; it does not fail the query.

**Acceptance:**

```gherkin
Scenario Outline: AC-009.1 Failure reasons
  Given a running engine with synced PRs
  When a sync fails because <cause>
  Then the stored PRs are unchanged
  And the sync status shows reason "<reason>" and the time of the last successful sync
  And the engine does not exit or restart

  Examples:
    | cause                                      | reason              |
    | GitHub cannot be reached or times out      | GitHub unreachable  |
    | GitHub rate-limits the request             | rate limited        |
    | GitHub answers 401                         | gh token rejected   |

Scenario: AC-009.2 Rate limit waits for reset
  Given a sync rate-limited with a reset time R
  When the next sync is scheduled
  Then it does not start before R

Scenario Outline: AC-009.5 Reset time
  Given a rate-limited response with headers <headers>
  When its reset time is read
  Then it is <reset>

  Examples:
    | headers                                                              | reset                         |
    | retry-after: 60, x-ratelimit-remaining: 4000, x-ratelimit-reset: T   | 60 s from now                 |
    | x-ratelimit-remaining: 0, x-ratelimit-reset: T                       | T                             |
    | none of these                                                        | none (the normal poll applies) |

Scenario: AC-009.6 A PR GitHub refuses is skipped
  Given a search where GitHub returns most PRs but refuses one with a node-level error
  When the sync runs
  Then the returned PRs are stored and the sync succeeds
  And a query-level error still fails the sync (AC-009.4)

Scenario: AC-009.3 Recovery clears the failure
  Given the sync status shows a failure
  When a later sync succeeds
  Then the sync status shows no failure and the new last-synced time

Scenario Outline: AC-009.7 A rejected token recovers without restart
  Given the engine started as account "octocat" and the last sync failed with "gh token rejected"
  When <gh state> and the next sync is due
  Then <outcome>
  And the engine does not exit or restart

  Examples:
    | gh state                                        | outcome                                                                     |
    | gh is logged in again as "octocat"              | the gh check runs before the sync, the sync uses the new token and succeeds |
    | gh is logged out, not installed or unreachable  | the sync status still shows "gh token rejected"                             |
    | gh is logged in as another account "hubber"     | the sync status still shows "gh token rejected"                             |

Scenario: AC-009.4 Partial results are not applied
  Given a sync where one of its queries fails
  When the sync ends
  Then no PR change from that sync is stored and no event is emitted
```

### R-010: Jira link detection

A PR's Jira key comes from the first match of either a Jira browse URL (`https://<site>.atlassian.net/browse/<KEY-123>`) in the title or description, or a bare `<KEY-123>` in the title. Title matches come before description matches.

**Acceptance:**

```gherkin
Scenario Outline: AC-010.1 Key detection
  Given a PR with title "<title>" and description "<description>"
  When the Jira key is detected
  Then it is "<key>"

  Examples:
    | title                    | description                                         | key     |
    | ABC-123: Fix leak        |                                                     | ABC-123 |
    | Fix leak                 | See https://acme.atlassian.net/browse/OTT-42        | OTT-42  |
    | ABC-1 Fix leak           | https://acme.atlassian.net/browse/OTT-42            | ABC-1   |
    | Fix leak                 | Uses SHA-256 and UTF-8, part of OTT-42              | (none)  |

Scenario: AC-010.2 Changed link follows the PR
  Given a PR linked to ABC-1
  When its title changes to reference ABC-2
  Then after the next sync it is linked to ABC-2
```

### R-011: Jira lookup

The jira-mcp adapter implements `IssueTracker` with a headless `claude -p` call that uses the claude.ai Atlassian connector (its `getAccessibleAtlassianResources`, `getJiraIssue` and `searchJiraIssuesUsingJql` tools) and returns JSON. The engine validates the JSON, and a found issue's URL must be an absolute `https:` URL. `claude` may be the native `claude.exe` or, on Windows, an npm `claude.cmd` shim. A lookup returns the issue key, summary, URL and acceptance criteria. The AC comes from a field named Acceptance Criteria if the issue has one, else from the description section headed Acceptance Criteria, else it is empty. It is returned as plain text.

**Acceptance:**

```gherkin
Scenario: AC-011.1 Successful lookup
  Given a PR linked to an existing Jira issue
  When the lookup runs
  Then the PR's Jira link holds that issue's key, summary, URL and AC as plain text

Scenario: AC-011.2 Issue without AC
  Given an issue with neither an Acceptance Criteria field nor such a description section
  When the lookup runs
  Then the link holds the key, summary and URL, with no AC

Scenario Outline: AC-011.3 Lookup failures
  Given a PR linked to a Jira key
  When the lookup <cause>
  Then the link has status "<status>" and keeps the detected key
  And the reason is logged
  And GitHub sync is unaffected

  Examples:
    | cause                                               | status           |
    | reports the issue does not exist                    | not found        |
    | cannot run claude                                   | Jira unavailable |
    | gets an MCP error                                   | Jira unavailable |
    | returns output that fails validation                | Jira unavailable |
    | does not finish within 120 s                        | Jira unavailable |

Scenario: AC-011.4 One lookup at a time
  Given several issues waiting for lookup
  When lookups run
  Then only one claude process runs at a time

Scenario: AC-011.5 Lookups are read only
  Given the claude -p invocation
  When its allowed tools are inspected
  Then it can only read from Jira

Scenario Outline: AC-011.6 Issue URL must be https
  Given a lookup that reports the issue found with URL "<url>"
  When the output is validated
  Then the link has status "Jira unavailable"

  Examples:
    | url                                     |
    | acme.atlassian.net/browse/ABC-1         |
    | http://acme.atlassian.net/browse/ABC-1  |

Scenario: AC-011.7 npm install on Windows
  Given Windows with only an npm `claude.cmd` shim on PATH
  When a lookup runs
  Then claude receives every argument unchanged and the lookup succeeds
```

### R-012: Jira cache

Jira data is cached per issue key and shared by every PR linked to that key. Only open or recently closed PRs, the ones the inbox shows, queue lookups. A successful lookup is refreshed when it is older than 24 h. A failed lookup is retried after 15 min.

**Acceptance:**

```gherkin
Scenario: AC-012.1 First sight triggers a lookup
  Given a sync that detects a key with no cached entry
  When the sync finishes
  Then a lookup for that key is queued

Scenario: AC-012.2 Fresh entries are reused
  Given a cached successful lookup 23 h old
  When a sync sees a PR linked to that key
  Then no lookup runs

Scenario: AC-012.3 Stale entries are refreshed
  Given a cached successful lookup 24 h old
  When the next sync finishes
  Then a lookup for that key is queued
  And the old data is shown until the new lookup succeeds

Scenario: AC-012.4 Failures retry after 15 minutes
  Given a lookup that failed at time T
  When time reaches T + 15 min
  Then the lookup is queued again

Scenario: AC-012.5 Shared per key
  Given two PRs linked to the same key
  When both are synced
  Then one lookup runs, and both show its result

Scenario: AC-012.6 Cache survives a restart
  Given cached Jira data
  When the engine restarts
  Then the cached data is served without a new lookup until it is due

Scenario: AC-012.7 Only shown PRs drive lookups
  Given a key linked only from a PR closed more than 24 h ago
  When the next sync finishes
  Then no lookup for that key is queued
```

### R-013: Inbox API

`GET /inbox` returns the inbox and the sync status. The engine broadcasts an `inbox.changed` wire event whenever the inbox or the sync status changes. Both shapes are zod schemas in `@sb/api-contract`, and `@sb/api-client` exposes the route.

**Acceptance:**

```gherkin
Scenario: AC-013.1 Inbox response
  Given an authenticated client
  When it sends GET /inbox
  Then it gets 200 with every open PR and every PR in Recently closed, with the R-004 fields and its Jira link
  And the sync status: last successful sync time (or null), whether a sync is running, and the current failure reason (or null)

Scenario: AC-013.2 Same security as SB-1.1
  Given GET /inbox without the token or with a non-localhost Host
  When it is sent
  Then the engine responds 401 or 403 as in SB-1.1 AC-007.3 and AC-007.4

Scenario: AC-013.3 Changes are pushed
  Given a connected client
  When a sync, a Jira lookup or a sync status change alters the inbox
  Then the client receives an inbox.changed wire event

Scenario: AC-013.4 Contract
  Given the /inbox response and the inbox.changed event
  When they are validated against @sb/api-contract
  Then they pass
```

### R-014: Inbox tabs

When the engine is running, the window shows the inbox with three tabs: Needs review, My PRs and Waiting on others. Each tab shows a count of its open PRs, and rows are sorted by last activity, newest first.

**Acceptance:**

```gherkin
Scenario Outline: AC-014.1 Each PR is in one tab by role
  Given an open PR with role "<role>"
  When the inbox is shown
  Then it appears only in the <tab> tab

  Examples:
    | role             | tab               |
    | review requested | Needs review      |
    | author           | My PRs            |
    | reviewed         | Waiting on others |

Scenario: AC-014.2 Tab counts
  Given 5 open PRs with role review requested and 1 recently closed one
  When the inbox is shown
  Then the Needs review tab shows the count 5

Scenario: AC-014.3 Sort order
  Given open PRs in a tab with different last activity times
  When the tab is shown
  Then the rows are ordered by last activity, newest first

Scenario: AC-014.4 Recently closed section
  Given a PR that was in a tab and was merged or closed within 24 h
  When that tab is shown
  Then the PR appears muted in a Recently closed section below the open rows, labelled Merged or Closed

Scenario: AC-014.5 Other engine states keep the SB-1.1 views
  Given the engine is starting, waiting for GitHub, reconnecting or in an error state
  When the window is open
  Then it shows the SB-1.1 view for that state (AC-016.4, AC-016.7, AC-016.8, AC-016.9)

Scenario: AC-014.6 Live updates
  Given an open inbox
  When an inbox.changed event arrives
  Then the inbox updates without a reload

Scenario: AC-014.7 Empty tab
  Given a tab with no PRs
  When it is shown
  Then it shows "Nothing here"

Scenario: AC-014.8 Loading and load failure
  Given the engine is running and the inbox has not loaded yet
  When the window is shown
  Then it shows "Loading inbox…"
  But if GET /inbox fails before any data arrives it shows "Couldn’t load the inbox"
```

### R-015: Inbox row

Each row shows the PR title, `repo #number`, author, role, CI state, stack position, last activity and the Jira link.

**Acceptance:**

```gherkin
Scenario: AC-015.1 Row content
  Given a stacked, linked open PR
  When its row is shown
  Then it shows the title, "owner/repo #number", the author login, the role, the CI state, "n of m", the last activity and "KEY-123 Summary"

Scenario Outline: AC-015.2 Last activity is relative
  Given a PR whose last activity was <age> ago
  When its row is shown
  Then the last activity reads "<label>"

  Examples:
    | age        | label |
    | 30 seconds | <1m   |
    | 25 minutes | 25m   |
    | 26 hours   | 26h   |
    | 3 days     | 3d    |

Scenario: AC-015.3 Draft PRs
  Given a draft PR
  When its row is shown
  Then the row is dimmed and tagged "draft"

Scenario: AC-015.4 Title opens the PR
  Given a row
  When the user activates its title
  Then the PR's GitHub page opens in the default browser

Scenario: AC-015.5 Jira link opens the issue
  Given a row with a looked-up Jira link
  When the user activates the key
  Then the issue's Jira page opens in the default browser

Scenario Outline: AC-015.6 Jira link states
  Given a row whose Jira link is <state>
  When its row is shown
  Then the Jira cell shows "<text>"

  Examples:
    | state                     | text                       |
    | not detected              | (empty)                    |
    | waiting for first lookup  | KEY-123                    |
    | not found                 | KEY-123 · not found        |
    | Jira unavailable          | KEY-123 · Jira unavailable |
```

### R-016: Acceptance criteria on expand

Expanding a row shows the linked story's AC as plain text.

**Acceptance:**

```gherkin
Scenario: AC-016.1 Expand by click or keyboard
  Given a row with a looked-up Jira link
  When the user clicks the row, or focuses it and presses Enter
  Then the row expands and shows the AC as plain text
  And doing it again collapses the row

Scenario: AC-016.2 No AC
  Given a row whose linked issue has no AC
  When it is expanded
  Then it shows "No acceptance criteria"

Scenario: AC-016.3 Rows without a looked-up link
  Given a row whose Jira link is not detected, waiting, not found or unavailable
  When the user tries to expand it
  Then it does not expand
```

### R-017: Sync status footer

The inbox footer shows the sync status, the GitHub login and the database schema version.

**Acceptance:**

```gherkin
Scenario Outline: AC-017.1 Footer text
  Given the sync status is <status>
  When the inbox is shown
  Then the footer reads "<text>"

  Examples:
    | status                                      | text                                                  |
    | no sync has finished yet                    | Syncing…                                              |
    | last sync 42 s ago, no failure              | Synced 42s ago                                        |
    | failing with reason R, last success 3 m ago | Sync failing: R · last synced 3m ago                  |
    | failing with reason R, never succeeded      | Sync failing: R                                       |

Scenario: AC-017.2 Footer keeps the SB-1.1 status
  Given a running engine
  When the inbox is shown
  Then the footer also shows the GitHub login and the database schema version (SB-1.1 AC-016.2)

Scenario: AC-017.3 Relative time stays current
  Given the footer shows "Synced 10s ago"
  When 20 s pass without a sync
  Then it reads "Synced 30s ago" without a new event
```

### R-018: Renderer UI stack

The renderer adopts Tailwind CSS v4, shadcn/ui, TanStack Query and TanStack Table, as the architecture specifies. It still talks to the engine only through `@sb/api-client`.

**Acceptance:**

```gherkin
Scenario: AC-018.1 Inbox reads go through TanStack Query
  Given the inbox screen
  When it loads data
  Then it reads /inbox through a TanStack Query query that uses @sb/api-client
  And an inbox.changed event invalidates that query

Scenario: AC-018.2 Table and components
  Given the inbox screen
  When its source is inspected
  Then rows are rendered with TanStack Table into shadcn Table components styled with Tailwind CSS v4

Scenario: AC-018.3 Renderer boundary unchanged
  Given the renderer
  When pnpm lint runs
  Then it imports no workspace package other than @sb/api-client and @sb/api-contract (SB-1.1 AC-016.6)
```

## Global constraints

- TypeScript strict, `~6.0`; Prettier style per AGENTS.md; packages named `@sb/<name>`.
- New packages: `@sb/tracking` (`packages/contexts/tracking`), `@sb/github-poller` (`packages/adapters/driving/github-poller`) and `@sb/jira-mcp` (`packages/adapters/driven/jira-mcp`). `github-octokit` gains the `GitHubReader` implementation, and `sqlite` gains the `PullRequestRepository` and Jira cache tables and migrations. Each new package has a README.md and a CLAUDE.md stub.
- GitHub: github.com only, Octokit GraphQL, using the token from the SB-1.1 login check. Poll interval 60 s.
- Jira: `claude` (native `claude.exe`, or an npm `claude.cmd` shim on Windows) on PATH, signed in to claude.ai with the Atlassian connector. A lookup times out after 120 s. One lookup at a time.
- Time values: recently closed 24 h; Jira refresh 24 h; Jira failure retry 15 min; open-PR list for stack positions 10 min.
- The architecture's dependency rules apply to every new package.
- Tests follow the architecture's three layers. The `GitHubReader` and `IssueTracker` contract tests run against the in-memory fake and the real adapter: GitHub against recorded GraphQL responses, Jira against recorded `claude -p` output.
- Done means `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test` all pass.

## Open questions

## Decisions

- 2026-11-28: One spec covers both GitHub sync and Jira lookup, as the design sizes SB-1.2. (source: interview)
- 2026-11-28: Membership is `author:@me`, `review-requested:@me` and `reviewed-by:@me`. `involves:@me` from the design's sync component is dropped, because the SB-1.2 AC names only author, requested reviewer and prior reviewer. (source: interview, design)
- 2026-11-28: Team review requests count as review requested, with no separate label. (source: interview)
- 2026-11-28: Every github.com repository counts, with no allow-list. (source: interview)
- 2026-11-28: Poll with GraphQL search every 60 s. The design's "conditional requests" are dropped, because GitHub's GraphQL API does not support them. (source: interview, code)
- 2026-11-28: Search only, with no direct refresh of known PRs. The design's "within 2 minutes" target is dropped, because GitHub search index lag is outside Switchboard's control. (source: interview)
- 2026-11-28: PullRequest is a standalone aggregate in `@sb/tracking`, keyed by PrRef. SB-1.4 links it to a WorkItem. (source: interview, architecture)
- 2026-11-28: Emit ReviewRequested, PullRequestPushed, ChangesRequested and PullRequestClosed, derived by diffing snapshots and ordered by GitHub time. This meets the "catch-up replays missed events in order" obligation handed over from SB-1.1. ThreadAdded waits for E4. The design's "approved" event is not emitted, because the architecture defines no such event. (source: interview, architecture, SB-1.1 spec)
- 2026-11-28: First sight of a PR emits ReviewRequested only when a request is pending, and no other event. Changes missed offline collapse to one event per kind per PR. (source: assumption confirmed in interview summary)
- 2026-11-28: Stack position follows base→head branches across all open PRs in the repository, shown as "n of m". (source: interview)
- 2026-11-28: Three tabs, as in the mockup: Needs review, My PRs, Waiting on others. Rows are sorted by last activity until SB-1.3 adds priority. Drafts are dimmed and tagged. (source: interview, mockup)
- 2026-11-28: Merged or closed PRs stay in a Recently closed section for 24 h. PRs you drop out of disappear at once. (source: interview)
- 2026-11-28: Last activity is the latest push, review or comment. (source: interview)
- 2026-11-28: Jira key detection uses a browse URL anywhere in the title or description, or a bare key in the title. (source: interview)
- 2026-11-28: The lookup finds the AC: the Acceptance Criteria field, else the description section with that heading, else none. (source: interview)
- 2026-11-28: The Jira cache is per key. A successful lookup is refreshed after 24 h, and a failure retries after 15 min. (source: interview)
- 2026-11-28: The row shows the key and summary, and expanding it shows the AC as plain text. (source: interview)
- 2026-11-28: A failed sync keeps the stored data and shows it as stale. A mid-session 401 shows "gh token rejected" and keeps polling, with no engine restart. A rate limit waits for its reset. (source: interview)
- 2026-11-28: The renderer adopts Tailwind CSS v4, shadcn/ui, TanStack Query and TanStack Table. TanStack Router waits until a second screen needs it. (source: interview, architecture)
- 2026-11-28: A Jira lookup times out after 120 s. Lookups run one at a time and are read-only. (source: assumption, approved)
- 2026-11-28: When the engine runs, the inbox replaces the SB-1.1 status view. The login and schema version move to the inbox footer, so SB-1.1 AC-016.2 still holds. (source: assumption, approved)
- 2026-11-28: A sync is all or nothing. If any query fails, nothing from that sync is stored. (source: assumption, approved)
- 2026-11-28: A stored open PR that no longer matches the searches is read once more, to tell whether it was merged or closed or you dropped out. This one read is outside the search queries and is not used for freshness. (source: assumption, approved)
- 2026-11-29: Push time is the later of the head commit's commit time and the latest force push, because GitHub GraphQL has no reliable push time (`pushedDate` is deprecated). (source: validation, user)
- 2026-11-29: Review time ignores pending draft reviews, and ReviewRequested's time is the latest request for you or a team of yours. Both fix validation findings against AC-004.3 and AC-007.2. (source: validation)
- 2026-11-29: A PR GitHub refuses inside a successful query (a node-level GraphQL error such as SAML SSO) is skipped instead of failing the sync; AC-009.4 still covers query-level failures. A rate limit waits for `retry-after` first, and uses `x-ratelimit-reset` only when the remaining quota is 0. (source: validation)
- 2026-11-29: A stored PR GitHub no longer shows (deleted or access revoked) is removed without an event, and the sync succeeds. (source: drift, user)
- 2026-11-29: Only open or recently closed PRs queue Jira lookups. (source: drift, user)
- 2026-11-29: Before inbox data arrives the window shows "Loading inbox…", or "Couldn’t load the inbox" if the request fails. (source: drift, user)
- 2026-11-29: A found Jira issue's URL must be https, else the lookup is Jira unavailable, which keeps non-https links out of the external-link handler. (source: drift, user)
- 2026-11-29: "Your Jira MCP" means the claude.ai Atlassian connector; its three read tools are the only ones allowed. (source: validation, user)
- 2026-11-29: `claude` may be the native exe or an npm `claude.cmd` shim on Windows; the adapter runs the shim through cmd.exe with escaped arguments. (source: validation, user)
- 2026-11-29: If saving a Jira lookup result or notifying the change listener throws, the error is logged and the key can be queued again. This is internal robustness and needs no requirement. (source: drift, user)
- 2026-11-29 (v3): ChangesRequested fires only for a review submitted after the stored latest one, so dismissing the newest review doesn't announce an older one again (AC-006.6). This fixes a validation finding against AC-006.1. (source: validation, user)
- 2026-11-29 (v3): The request time searches the PR's last 100 review requests and only the teams whose membership the token can read. A team that can't be read doesn't fail the sync (as in AC-009.6), and when no request matches, the time is the sync time (AC-007.4). This replaces the 10-request bound, which the GraphQL cost fix made unnecessary. (source: validation, user)
- 2026-11-29 (v3): After "gh token rejected", the gh check runs before each following sync. If the check fails or finds another account, the status stays "gh token rejected" until gh is back on the original account or Switchboard restarts, which keeps the footer login, the inbox and the events tied to one identity (AC-009.7). (source: validation, user)
- 2026-11-29 (v4): A PR with no commits and no force pushes takes its creation time as its push time (AC-004.7). GitHub auto-closes a PR whose head is force-pushed onto its base, leaving no commits, and the reader threw on it, so every later sync failed. (source: validation, user)
- 2026-11-29 (v4): Each repository's open-PR list for stack positions is reused for up to 10 min, and read again early when an inbox PR in that repository is missing from it (AC-005.5, AC-005.6). Listing every inbox repository every 60 s cost about 30% of the shared 5,000-point hourly GraphQL limit with 15 repositories. Stack positions of PRs outside your inbox may be up to 10 min old. (source: validation, user)
- 2026-11-29 (v4): Accepted limit: team review requests match only the first 100 organizations and the first 100 teams per organization. (source: validation, user)
- 2026-11-29 (v4): Accepted limit: PR rows saved before migration 0002 have no stored review time, so after the upgrade dismissing a PR's newest review can announce an older one as ChangesRequested once. (source: validation, user)
