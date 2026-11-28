# SB-1.1 Electron app shell and engine — Spec

- **Status:** Approved
- **Version:** 3
- **Updated:** 2026-11-28
- **Sources:**
  - [Switchboard: Project Design](https://claude.ai/artifact/3PLRU7pSFm4igfdVx8rUHb) — E1, SB-1.1; Architecture; Front ends
  - [Switchboard: High-Level Architecture](https://claude.ai/artifact/WSKQsgSCHqZLwegiJWp3Vk) — Tech stack; Domain model; Repo structure; Data flow and IPC; Open questions
  - `apps/desktop/src/main/index.ts`, `apps/desktop/src/preload/index.ts`, `pnpm-workspace.yaml`, `AGENTS.md`

## Goal

Give Switchboard a running backbone for E1. A tray app starts at login and supervises a background engine. The engine owns a migrated SQLite database, checks your `gh` login, and serves an authenticated localhost API that the desktop window already uses. Later stories add contexts, tables, routes and catch-up jobs to this backbone without changing it.

## Non-goals

- GitHub sync, Jira lookup, or any bounded-context tables and use cases (SB-1.2 onward).
- Tables for the full entity model. Each context adds its tables in the story that first needs them.
- `sb://` link scheme, OS notifications, the `sb` CLI, the Neovim plugin.
- A CI workflow (GitHub Actions).
- Verifying behavior on macOS. The code uses cross-platform Electron APIs, but only Windows is verified in this story.
- Signing or notarizing packaged builds.

## Requirements

### R-001: Shared kernel package

`@sb/kernel` provides the value types and ports every context shares, and imports nothing outside itself.

**Acceptance:**

```gherkin
Scenario: AC-001.1 Kernel exports shared types and ports
  Given the built @sb/kernel package
  When a consumer imports it
  Then it can use WorkItemId, PrRef (repo and number), Sha, FilePosition (path, line range, side)
  And the DomainEvent base type and Result
  And the Clock and IdGenerator ports

Scenario: AC-001.2 Kernel has no outside dependencies
  Given the @sb/kernel package
  When its dependencies and imports are inspected
  Then it has no runtime dependencies
  And it imports no Node built-in module
```

### R-002: Architecture rules enforced

dependency-cruiser checks the layer rules from the architecture, and a violation fails `pnpm lint`.

**Acceptance:**

```gherkin
Scenario: AC-002.1 Lint runs dependency-cruiser
  Given the repo
  When pnpm lint runs
  Then it runs dependency-cruiser in addition to ESLint

Scenario Outline: AC-002.2 A layer violation fails lint
  Given an import where <importer> imports <target>
  When pnpm lint runs
  Then it reports the violation and exits non-zero

  Examples:
    | importer                  | target                                        |
    | contexts/*/domain         | anything but @sb/kernel (incl. Node, zod)     |
    | contexts/*/domain         | another context                               |
    | contexts/*/application    | anything but its own domain, ports and kernel |
    | an adapter                | another adapter                               |
    | an adapter                | another context's internals                   |
    | any package               | apps/engine                                   |
    | the desktop renderer      | a context or adapter                          |

Scenario: AC-002.3 A deliberate violation is caught
  Given a deliberately added import from the renderer into apps/engine
  When pnpm lint runs
  Then it exits non-zero
  # Verified once during implementation, then the import is removed.
```

### R-003: Test runner

The repo has a Vitest setup that `pnpm test` runs through Turborepo.

**Acceptance:**

```gherkin
Scenario: AC-003.1 Failing test fails the run
  Given a package with a failing Vitest test
  When pnpm test runs at the repo root
  Then it runs every package's tests
  And it exits non-zero

Scenario: AC-003.2 Engine tests run in plain Node
  Given the engine test suite
  When it runs
  Then it runs in plain Node without starting Electron
```

### R-004: Database and migrations

The engine opens a SQLite database in the OS app-data folder and applies pending migrations automatically at startup.

**Acceptance:**

```gherkin
Scenario: AC-004.1 Database lives in app data
  Given a fresh install
  When the engine starts
  Then it creates the database file under Electron's app.getPath('userData') folder
  And it creates nothing inside the repo
  And on Windows that folder is %APPDATA%/Switchboard when packaged and %APPDATA%/@sb/desktop in pnpm dev, so the two keep separate databases

Scenario: AC-004.2 Pending migrations apply before the API serves
  Given a database with pending migrations
  When the engine starts
  Then it applies every pending migration before the API accepts requests

Scenario: AC-004.3 Up-to-date database is untouched
  Given an up-to-date database containing data
  When the engine starts
  Then no migration is applied
  And the data is unchanged

Scenario: AC-004.4 Failed migration rolls back and exits
  Given a pending migration that fails
  When the engine starts
  Then the database stays at its previous schema version
  And the engine exits with a non-zero code, which main treats as a crash (R-011)

Scenario: AC-004.5 Outbox is the only table
  Given all SB-1.1 migrations applied
  When the schema is inspected
  Then the outbox (R-005) is the only table besides migration bookkeeping

Scenario: AC-004.6 Only the SQLite adapter touches the database library
  Given the workspace source
  When imports are inspected
  Then only the SQLite adapter imports Drizzle or better-sqlite3

Scenario: AC-004.7 Packaged app loads better-sqlite3 under Electron
  Given a packaged build
  When the app starts
  Then better-sqlite3 loads under Electron's Node ABI, rebuilt for it at packaging time
  And docs/adr/ holds an ADR that records the decision and the rebuild step

Scenario: AC-004.8 Install keeps the Node build for dev and tests
  Given a fresh pnpm install
  When pnpm test and pnpm dev run
  Then both load better-sqlite3 under plain Node without a rebuild
```

### R-005: Transactional outbox and event bus

Domain events are stored in the outbox in the same transaction as the change that produced them, and an in-process bus delivers them to subscribers after commit.

**Acceptance:**

```gherkin
Scenario: AC-005.1 Rolled-back events are never delivered
  Given a transaction that writes an event
  When the transaction rolls back
  Then the event is never delivered

Scenario: AC-005.2 Events arrive in commit order
  Given events committed in the order A, B, C
  When the bus delivers them
  Then each subscriber receives A, then B, then C

Scenario: AC-005.3 Undelivered events survive a restart
  Given an event committed but not delivered when the engine stops
  When the engine starts again
  Then the event is delivered
  # Delivery is at least once.

Scenario: AC-005.4 A failing subscriber does not block others
  Given two subscribers, one of which throws on an event
  When that event and a later one are delivered
  Then the other subscriber receives both events
  And the failure is logged
```

### R-006: GitHub login check

At startup the engine reads the token from `gh auth token` and confirms it works by querying the GitHub viewer through Octokit. If the check fails because of the login, the engine does not start. If GitHub is unreachable, the engine waits and retries.

**Acceptance:**

```gherkin
Scenario: AC-006.1 Valid login starts the engine
  Given a valid gh login
  When the engine starts
  Then startup succeeds
  And /health reports the GitHub login name

Scenario Outline: AC-006.2 Login failure stops the engine
  Given <condition>
  When the engine starts
  Then it exits before serving the API
  And it reports a gh-auth failure with reason "<reason>" to main

  Examples:
    | condition                                | reason           |
    | gh is not installed                      | gh not installed |
    | gh is installed but not logged in        | gh not logged in |
    | gh returns a token that GitHub rejects with 401, or with 403 and no rate-limit headers | token rejected |

# removed v2: merged into the AC-006.2 Scenario Outline (gh not logged in)
@removed
Scenario: AC-006.3 gh not logged in stops the engine

# removed v2: merged into the AC-006.2 Scenario Outline (token rejected)
@removed
Scenario: AC-006.4 Rejected token stops the engine

Scenario: AC-006.5 Token stays in engine memory
  Given a running engine with a valid token
  When the app-data files, logs, API responses and renderer state are inspected
  Then the token appears in none of them

Scenario: AC-006.6 Unreachable GitHub waits with backoff
  Given gh returns a token
  And GitHub cannot be reached
  When the engine starts
  Then it does not serve the API and does not exit
  And it reports a "waiting for GitHub" state to main
  And it retries the check after 5 s, 10 s and 30 s, then every 60 s, without limit
  And main does not count this as a crash

Scenario: AC-006.7 Waiting engine continues once GitHub is reachable
  Given the engine is waiting for GitHub
  When a retry reaches GitHub with a valid token
  Then startup continues and the engine serves the API

Scenario: AC-006.8 Retry now and wake skip the wait
  Given the engine is waiting for GitHub
  When the user chooses Retry now, or the machine wakes from sleep
  Then the engine retries the check immediately
  And a Retry now or wake that arrives while a check is in progress makes the next retry immediate

Scenario Outline: AC-006.9 Timeouts and rate limits count as unreachable
  Given <condition>
  When the engine runs the login check
  Then it treats GitHub as unreachable and waits as in AC-006.6

  Examples:
    | condition                                          |
    | gh auth token does not finish within 10 s          |
    | the GitHub viewer query does not answer within 15 s |
    | GitHub answers 403 with rate-limit headers         |
```

### R-007: Localhost API transport and security

The engine serves HTTP and WebSocket on `127.0.0.1` with a random port and rejects any request without the per-launch token and a localhost Host header.

**Acceptance:**

```gherkin
Scenario: AC-007.1 Loopback only, OS-chosen port
  Given the engine has started
  When its listening sockets are inspected
  Then it listens only on 127.0.0.1, on a port the OS chose for this launch

Scenario: AC-007.2 Endpoint file with a fresh token
  Given an engine launch
  When startup completes
  Then a file in the app-data folder holds { port, token } with a token newly generated for this launch
  And on macOS and Linux the file mode is 0600

Scenario: AC-007.3 Missing or wrong token is rejected
  Given a running engine
  When an HTTP request or WebSocket upgrade arrives without the correct token
  Then the engine responds 401

Scenario: AC-007.4 Non-localhost Host header is rejected
  Given a running engine
  When an HTTP request or WebSocket upgrade with the correct token has a Host header other than 127.0.0.1:<port> or localhost:<port>
  Then the engine responds 403

Scenario: AC-007.5 Shapes are defined in the contract package
  Given any API route or wire event
  When its request, response or payload shape is looked up
  Then it is defined as a zod schema in @sb/api-contract

Scenario: AC-007.6 Stale endpoint file is removed
  Given an endpoint file left by a previous launch
  When the engine starts
  Then it removes the file before the GitHub login check
  And the engine removes its own endpoint file when it stops

Scenario: AC-007.7 CORS preflight needs no token
  Given a running engine
  When a CORS preflight OPTIONS request arrives without a token
  Then the engine responds 204 with Access-Control-Allow-Origin: *
  And every other request still needs the token (AC-007.3)

Scenario: AC-007.8 Token transport
  Given a client with the token
  When it calls the API
  Then it sends the token as Authorization: Bearer <token>
  But the /events WebSocket upgrade also accepts ?token=<token>, because browsers cannot set headers on a WebSocket
  And no other route accepts ?token=
```

### R-008: Health endpoint

`GET /health` reports whether the engine is ready.

**Acceptance:**

```gherkin
Scenario: AC-008.1 Health reports version, database and login
  Given a running engine
  When a client sends an authenticated GET /health
  Then it gets 200 with the app version
  And the database status including the current schema version
  And the GitHub login name
  And lastCatchUpAt, the time the last catch-up run finished, or null before the first
```

### R-009: Event stream

Clients subscribe to a WebSocket that pushes typed wire events from the engine.

**Acceptance:**

```gherkin
Scenario: AC-009.1 Connected clients receive published events
  Given an authenticated client connected to the WebSocket
  When the engine publishes a wire event
  Then the client receives it

Scenario: AC-009.2 Health changes are pushed
  Given a connected client
  When the engine's health changes (for example after a catch-up run)
  Then the client receives a health wire event that carries the new health

Scenario: AC-009.3 Every wire event matches the contract
  Given any wire event the engine sends
  When it is validated against its @sb/api-contract schema
  Then it passes
```

### R-010: Engine process

Electron main starts the engine (`apps/engine`, the composition root) in its own process, separate from the UI: a utility process in the packaged app, and a plain Node child process in `pnpm dev`.

**Acceptance:**

```gherkin
Scenario: AC-010.1 Packaged app runs the engine in a utility process
  Given the packaged app
  When the app starts
  Then the engine runs in an Electron utilityProcess, not in main or the renderer

Scenario: AC-010.2 Nothing imports the engine
  Given a package that imports apps/engine
  When pnpm lint runs
  Then it fails (enforced by R-002)

Scenario: AC-010.3 Tests run the engine in plain Node
  Given a test
  When it starts the engine
  Then the engine runs as a plain Node process without Electron

Scenario: AC-010.4 Dev runs the engine as a Node child process
  Given pnpm dev
  When the app starts
  Then main starts the engine as a plain Node child process, not in main or the renderer
  And supervision, tray and window behave as in the packaged app
```

### R-011: Engine supervision

Main restarts a crashed engine with limits, and does not restart it after a gh-auth failure.

**Acceptance:**

```gherkin
Scenario: AC-011.1 A crashed engine restarts
  Given a running engine
  When it exits unexpectedly
  Then main restarts it

Scenario: AC-011.2 Restart limit
  Given the engine has been restarted 3 times within the last 60 seconds
  When it exits unexpectedly again
  Then main does not restart it
  And main shows the error state (R-012, R-016)

Scenario: AC-011.3 No restart after a gh-auth failure
  Given the engine reports a gh-auth failure (R-006)
  When it exits
  Then main does not restart it
  And main shows the error state with the failure reason and a Retry action

Scenario: AC-011.4 Retry and wake restart from an error state
  Given main is in an error state after a gh-auth failure or the restart limit
  When the user chooses Retry, or the machine wakes from sleep
  Then main starts the engine again

Scenario: AC-011.5 Renderer reconnects to a new engine
  Given an open window
  When the engine starts with a new port and token
  Then the renderer reconnects without a manual reload
```

### R-012: Tray and window lifecycle

Switchboard lives in the system tray. Closing the window hides it, and only Quit stops the app and the engine.

**Acceptance:**

```gherkin
Scenario: AC-012.1 Tray menu
  Given a running engine
  When the user opens the tray menu
  Then it shows Open Switchboard, Start at login (checkbox) and Quit

Scenario: AC-012.2 Retry in error and waiting states
  Given main is in an error state or the engine is waiting for GitHub
  When the user opens the tray menu
  Then it also shows Retry (error state) or Retry now (waiting state)

Scenario: AC-012.3 Closing the window hides it
  Given the window is open
  When the user closes it
  Then the window hides
  And the engine and tray keep running

Scenario: AC-012.4 Reopening the window
  Given the window is hidden
  When the user chooses Open Switchboard or clicks the tray icon
  Then the window shows and takes focus

Scenario: AC-012.5 Quit stops everything
  Given a running app
  When the user chooses Quit
  Then the engine stops and the app exits

Scenario: AC-012.6 Tooltip shows engine state
  Given any engine state
  When the user hovers the tray icon
  Then the tooltip shows that state: running (with the GitHub login), starting, waiting for GitHub, or the error reason
```

### R-013: Start at login

In packaged builds Switchboard registers itself to start at login by default, and the tray toggle controls it.

**Acceptance:**

```gherkin
Scenario: AC-013.1 First run registers a login item
  Given a packaged build that has never run
  When it runs for the first time
  Then it registers as a login item
  And Start at login is checked

Scenario: AC-013.2 Dev never registers
  Given a dev run (pnpm dev)
  When the app starts
  Then it does not register as a login item

Scenario: AC-013.3 Unchecking persists
  Given Start at login is checked
  When the user unchecks it and restarts the app
  Then the app is not registered as a login item
  And the box stays unchecked

Scenario: AC-013.4 Checking registers again
  Given Start at login is unchecked
  When the user checks it
  Then the app registers as a login item again

Scenario: AC-013.5 Launch at login starts hidden
  Given the app is registered as a login item
  When the OS launches it at login
  Then it starts in the tray with the window hidden
  And on Windows the login item passes --hidden to mark a launch at login

Scenario: AC-013.6 Manual launch shows the window
  Given the app is not running
  When the user launches it manually
  Then the window shows

Scenario: AC-013.7 Later launches leave the login item alone
  Given a packaged build that has run before
  When it starts
  Then it does not change the login item registration
  And an opt-out made in the OS's startup settings stays in effect
```

### R-014: Single instance

Only one Switchboard runs per user.

**Acceptance:**

```gherkin
Scenario: AC-014.1 Second launch focuses the running instance
  Given Switchboard is running with its window hidden
  When the user launches Switchboard again
  Then the new process exits
  And the running instance shows and focuses its window
```

### R-015: Catch-up hook on start and wake

The engine runs every registered catch-up job when it starts and when the machine wakes from sleep.

**Acceptance:**

```gherkin
Scenario: AC-015.1 No production jobs, but registration exists
  Given the production composition root
  When the engine starts
  Then no catch-up job is registered
  And the engine exposes a way to register one

Scenario: AC-015.2 Jobs run after start
  Given a registered catch-up job
  When the engine starts
  Then the job runs once, after the API is serving

Scenario: AC-015.3 Jobs run on wake
  Given a running engine with a registered job
  When the OS reports resume from sleep
  Then the job runs again

Scenario: AC-015.4 Jobs run in order, one at a time
  Given jobs A, B and C registered in that order
  When catch-up runs
  Then they run one at a time in the order A, B, C

Scenario: AC-015.5 A failing job does not stop the rest
  Given registered jobs A and B where A fails
  When catch-up runs
  Then A's failure is logged
  And B still runs
```

### R-016: Desktop window shows engine status

The renderer connects to the engine only through `@sb/api-client` and shows live engine status.

**Acceptance:**

```gherkin
Scenario: AC-016.1 Preload exposes only engine connection state
  Given the renderer
  When it inspects what the preload exposes
  Then it finds only the engine's port and token, or the current error or waiting state
  And no other Node or Electron API

Scenario: AC-016.2 Window shows engine status
  Given a running engine
  When the window is open
  Then it shows the connection state, database status and GitHub login

Scenario: AC-016.3 Window updates live
  Given an open window
  When the engine publishes a health event
  Then the window updates without a reload

Scenario: AC-016.4 Window shows the error state
  Given main is in an error state (gh-auth failure or restart limit reached)
  When the window is open
  Then it shows the reason and a Retry button

Scenario: AC-016.5 Window Retry matches the tray
  Given the window shows a Retry button
  When the user clicks it
  Then main starts the engine again, the same as the tray's Retry

Scenario: AC-016.6 Renderer imports only the client packages
  Given a renderer import from any workspace package other than @sb/api-client or @sb/api-contract
  When pnpm lint runs
  Then it fails (enforced by R-002)

Scenario: AC-016.7 Window shows the waiting state
  Given the engine is waiting for GitHub
  When the window is open
  Then it shows "Waiting for GitHub" and a Retry now button that does the same as the tray's Retry now

Scenario: AC-016.8 Window shows the starting state
  Given main is starting the engine, or the window has not yet received the engine's health
  When the window is open
  Then it shows "Starting engine…"

Scenario: AC-016.9 Window reconnects to the same engine
  Given the window is connected to a running engine
  When the event stream closes or a health request fails while main still reports the same port and token
  Then the window shows "Reconnecting…"
  And it retries after 1 s, doubling each time up to 30 s, until it reconnects or main reports a new engine
  And a health response that arrives after a newer event does not replace it
```

## Global constraints

- TypeScript strict, `~6.0`; Prettier style per AGENTS.md; packages named `@sb/<name>`.
- Electron 45; keep `install-electron` in `apps/desktop` `postinstall`.
- Engine API: Hono, zod schemas. Database: SQLite through Drizzle with better-sqlite3. GitHub: Octokit authenticated with `gh auth token`.
- Engine runtime: Electron `utilityProcess` in the packaged app; plain Node in `pnpm dev` and tests.
- Renderer stays sandboxed with context isolation.
- Platforms: Windows and macOS through cross-platform Electron APIs (`app.getPath`, `app.setLoginItemSettings`, `powerMonitor`). Verified on Windows 11.
- User data (database, token file, logs, `settings.json` holding `{ startAtLogin }`) lives under the app-data folder, never in the repo.
- The engine logs JSON lines to `<userData>/logs/engine.log`, without rotation.
- Done means `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test` all pass.

## Open questions

## Decisions

- 2026-11-28: Support Windows and macOS through cross-platform APIs; verify on Windows only. The design assumed macOS, but development is on Windows 11. (source: interview)
- 2026-11-28: SB-1.1 provides only the catch-up trigger on start and wake. SB-1.2 adds GitHub sync as a job and owns "missed events in order". (source: interview)
- 2026-11-28: The schema in SB-1.1 is migration infrastructure plus the outbox. Each context adds its tables later, which avoids guessing at designs not yet made. (source: interview)
- 2026-11-28: API in SB-1.1 is `/health` plus a WebSocket event stream, with token and Host-header security. (source: interview, architecture)
- 2026-11-28: Confirm the `gh` login at startup with an Octokit viewer query. This settles the architecture's open token-source question in favour of Octokit with `gh auth token`. (source: interview, architecture)
- 2026-11-28: If the gh check fails, the engine refuses to start. Main does not auto-restart it, shows the reason, and offers Retry; waking also retries. (source: interview)
- 2026-11-28: Build the kernel, outbox, bus, dependency-cruiser rules and Vitest in this story. No CI workflow yet. (source: interview)
- 2026-11-28: Add `@sb/api-contract` and `@sb/api-client`; the window shows live engine status. (source: interview)
- 2026-11-28: Start at login is on by default in packaged builds, with a tray toggle. Dev runs never register. (source: interview)
- 2026-11-28: After a crash, auto-restart the engine up to 3 times in 60 seconds, then show an error. (source: interview)
- 2026-11-28: Single instance: a second launch focuses the running window. (source: interview)
- 2026-11-28: The outbox delivers at least once and subscribers must be idempotent. (source: assumption confirmed in interview summary)
- 2026-11-28: Acceptance criteria are written in Gherkin style (Given/When/Then). Compound criteria were split into one scenario each. (source: user request)
- 2026-11-28 (v2): The engine runs as a plain Node child process in `pnpm dev` and tests, and as a `utilityProcess` only in the packaged app. better-sqlite3 is rebuilt for Electron at packaging time, not on install. One installed better-sqlite3 binary cannot serve both Electron's Node in dev and plain Node in tests, and this matches the architecture's "plain Node in dev and tests". Changed R-010, AC-010.1 and AC-004.7; added AC-010.4 and AC-004.8. (source: planning, interview)
- 2026-11-28 (v2): When GitHub is unreachable during the startup login check, the engine waits and retries after 5 s, 10 s and 30 s, then every 60 s without limit. It shows "Waiting for GitHub" with Retry now, and wake retries immediately. This is never a crash or an error, because a laptop is often offline at login. Added AC-006.6, AC-006.7, AC-006.8 and AC-016.7; changed AC-012.2 and AC-012.6. (source: planning, interview)
- 2026-11-28 (v2): Acceptance criteria moved to fenced `gherkin` Scenario blocks, per the spec skill's format. AC-006.2 to AC-006.4 merged into the AC-006.2 Scenario Outline; IDs AC-006.3 and AC-006.4 are retired, not reused. (source: skill format)
- 2026-11-28 (v3): Spec catches up with behavior found by drift and validation. Changed AC-004.1 (separate dev and packaged app-data folders), AC-006.2 (a 403 without rate-limit headers is a rejected token), AC-006.8 (a wake during a check is not lost), AC-008.1 (`lastCatchUpAt`) and AC-013.5 (`--hidden`). Added AC-006.9 (timeouts and rate-limited 403 count as unreachable), AC-007.6 (stale endpoint file removed at start and on stop), AC-007.7 (CORS preflight), AC-007.8 (token transport), AC-013.7 (register the login item only on first run and on toggle, so an OS opt-out sticks), AC-016.8 and AC-016.9 (Starting and Reconnecting window states). Added `settings.json` and the engine log to the global constraints. (source: drift, validation, user)
- 2026-11-28 (v3): Accepted as built, with no spec change: the engine gets `SB_DATA_DIR` and `SB_APP_VERSION` and inherits main's environment; a gh-auth failure exits with code 78, with a 1 s forced-exit fallback; IPC message names, and main ignoring `waiting-for-github.nextRetryInMs`; the utilityProcess `serviceName` "Switchboard Engine"; the dev engine's `stdio: 'inherit'`; the renderer CSP `connect-src http://127.0.0.1:* ws://127.0.0.1:*`; and any `gh` failure other than a timeout reporting "gh not installed". (source: drift, user)
