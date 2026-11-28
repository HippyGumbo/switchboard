# SB-1.1 Electron app shell and engine — Spec

- **Status:** Approved
- **Version:** 1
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

Acceptance criteria use Gherkin style: **Given** a starting state, **When** an action happens, **Then** an observable outcome.

### R-001: Shared kernel package

`@sb/kernel` provides the value types and ports every context shares, and imports nothing outside itself.

**Acceptance:**

- AC-001.1: **Given** the built `@sb/kernel` package **When** a consumer imports it **Then** it can use `WorkItemId`, `PrRef` (repo and number), `Sha`, `FilePosition` (path, line range, side), the `DomainEvent` base type, `Result`, and the `Clock` and `IdGenerator` ports.
- AC-001.2: **Given** the `@sb/kernel` package **When** its dependencies and imports are inspected **Then** it has no runtime dependencies and imports no Node built-in module.

### R-002: Architecture rules enforced

dependency-cruiser checks the layer rules from the architecture, and a violation fails `pnpm lint`.

**Acceptance:**

- AC-002.1: **Given** the repo **When** `pnpm lint` runs **Then** it runs dependency-cruiser in addition to ESLint.
- AC-002.2: **Given** an import that breaks a rule from AGENTS.md (`contexts/*/domain` importing anything but `@sb/kernel`, including Node built-ins, zod or another context; `contexts/*/application` importing anything but its own domain and ports and the kernel; an adapter importing another adapter or another context's internals; any package importing `apps/engine`; the desktop renderer importing a context or adapter) **When** `pnpm lint` runs **Then** it reports the violation and exits non-zero.
- AC-002.3: **Given** a deliberately added import from the renderer into `apps/engine` **When** `pnpm lint` runs **Then** it exits non-zero. This is verified once during implementation, then the import is removed.

### R-003: Test runner

The repo has a Vitest setup that `pnpm test` runs through Turborepo.

**Acceptance:**

- AC-003.1: **Given** a package with a failing Vitest test **When** `pnpm test` runs at the repo root **Then** it runs every package's tests and exits non-zero.
- AC-003.2: **Given** the engine test suite **When** it runs **Then** it runs in plain Node without starting Electron.

### R-004: Database and migrations

The engine opens a SQLite database in the OS app-data folder and applies pending migrations automatically at startup.

**Acceptance:**

- AC-004.1: **Given** a fresh install **When** the engine starts **Then** it creates the database file under Electron's `app.getPath('userData')` folder and nothing inside the repo.
- AC-004.2: **Given** a database with pending migrations **When** the engine starts **Then** it applies every pending migration before the API accepts requests.
- AC-004.3: **Given** an up-to-date database containing data **When** the engine starts **Then** no migration is applied and the data is unchanged.
- AC-004.4: **Given** a pending migration that fails **When** the engine starts **Then** the database stays at its previous schema version and the engine exits with a non-zero code, which main treats as a crash (R-011).
- AC-004.5: **Given** all SB-1.1 migrations applied **When** the schema is inspected **Then** the outbox (R-005) is the only table besides migration bookkeeping.
- AC-004.6: **Given** the workspace source **When** imports are inspected **Then** only the SQLite adapter imports Drizzle or better-sqlite3.
- AC-004.7: **Given** a packaged build after `pnpm install` **When** the app starts **Then** better-sqlite3 loads under Electron's Node ABI, and `docs/adr/` holds an ADR that records the decision and the rebuild command.

### R-005: Transactional outbox and event bus

Domain events are stored in the outbox in the same transaction as the change that produced them, and an in-process bus delivers them to subscribers after commit.

**Acceptance:**

- AC-005.1: **Given** a transaction that writes an event **When** the transaction rolls back **Then** the event is never delivered.
- AC-005.2: **Given** events committed in the order A, B, C **When** the bus delivers them **Then** each subscriber receives A, then B, then C.
- AC-005.3: **Given** an event committed but not delivered when the engine stops **When** the engine starts again **Then** the event is delivered (delivery is at least once).
- AC-005.4: **Given** two subscribers, one of which throws on an event **When** that event and a later one are delivered **Then** the other subscriber receives both events and the failure is logged.

### R-006: GitHub login check

At startup the engine reads the token from `gh auth token` and confirms it works by querying the GitHub viewer through Octokit. If the check fails, the engine does not start.

**Acceptance:**

- AC-006.1: **Given** a valid `gh` login **When** the engine starts **Then** startup succeeds and `/health` reports the GitHub login name.
- AC-006.2: **Given** `gh` is not installed **When** the engine starts **Then** it exits before serving the API and reports a gh-auth failure with reason "gh not installed" to main.
- AC-006.3: **Given** `gh` is installed but not logged in **When** the engine starts **Then** it exits before serving the API and reports a gh-auth failure with reason "gh not logged in" to main.
- AC-006.4: **Given** `gh` returns a token that GitHub rejects **When** the engine starts **Then** it exits before serving the API and reports a gh-auth failure with reason "token rejected" to main.
- AC-006.5: **Given** a running engine with a valid token **When** the app-data files, logs, API responses and renderer state are inspected **Then** the token appears in none of them.

### R-007: Localhost API transport and security

The engine serves HTTP and WebSocket on `127.0.0.1` with a random port and rejects any request without the per-launch token and a localhost Host header.

**Acceptance:**

- AC-007.1: **Given** the engine has started **When** its listening sockets are inspected **Then** it listens only on `127.0.0.1`, on a port the OS chose for this launch.
- AC-007.2: **Given** an engine launch **When** startup completes **Then** a file in the app-data folder holds `{ port, token }` with a token newly generated for this launch, and on macOS and Linux the file mode is `0600`.
- AC-007.3: **Given** a running engine **When** an HTTP request or WebSocket upgrade arrives without the correct token **Then** the engine responds `401`.
- AC-007.4: **Given** a running engine **When** an HTTP request or WebSocket upgrade with the correct token has a `Host` header other than `127.0.0.1:<port>` or `localhost:<port>` **Then** the engine responds `403`.
- AC-007.5: **Given** any API route or wire event **When** its request, response or payload shape is looked up **Then** it is defined as a zod schema in `@sb/api-contract`.

### R-008: Health endpoint

`GET /health` reports whether the engine is ready.

**Acceptance:**

- AC-008.1: **Given** a running engine **When** a client sends an authenticated `GET /health` **Then** it gets `200` with the app version, the database status including the current schema version, and the GitHub login name.

### R-009: Event stream

Clients subscribe to a WebSocket that pushes typed wire events from the engine.

**Acceptance:**

- AC-009.1: **Given** an authenticated client connected to the WebSocket **When** the engine publishes a wire event **Then** the client receives it.
- AC-009.2: **Given** a connected client **When** the engine's health changes (for example after a catch-up run) **Then** the client receives a health wire event that carries the new health.
- AC-009.3: **Given** any wire event the engine sends **When** it is validated against its `@sb/api-contract` schema **Then** it passes.

### R-010: Engine process

In the packaged app and in `pnpm dev`, Electron main starts the engine (`apps/engine`, the composition root) as a utility process, separate from the UI.

**Acceptance:**

- AC-010.1: **Given** the packaged app or `pnpm dev` **When** the app starts **Then** the engine runs in an Electron `utilityProcess`, not in main or the renderer.
- AC-010.2: **Given** a package that imports `apps/engine` **When** `pnpm lint` runs **Then** it fails (enforced by R-002).
- AC-010.3: **Given** a test **When** it starts the engine **Then** the engine runs as a plain Node process without Electron.

### R-011: Engine supervision

Main restarts a crashed engine with limits, and does not restart it after a gh-auth failure.

**Acceptance:**

- AC-011.1: **Given** a running engine **When** it exits unexpectedly **Then** main restarts it.
- AC-011.2: **Given** the engine has been restarted 3 times within the last 60 seconds **When** it exits unexpectedly again **Then** main does not restart it and shows the error state (R-012, R-016).
- AC-011.3: **Given** the engine reports a gh-auth failure (R-006) **When** it exits **Then** main does not restart it and shows the error state with the failure reason and a Retry action.
- AC-011.4: **Given** main is in an error state after a gh-auth failure or the restart limit **When** the user chooses Retry, or the machine wakes from sleep **Then** main starts the engine again.
- AC-011.5: **Given** an open window **When** the engine starts with a new port and token **Then** the renderer reconnects without a manual reload.

### R-012: Tray and window lifecycle

Switchboard lives in the system tray. Closing the window hides it, and only Quit stops the app and the engine.

**Acceptance:**

- AC-012.1: **Given** a running engine **When** the user opens the tray menu **Then** it shows Open Switchboard, Start at login (checkbox) and Quit.
- AC-012.2: **Given** main is in an error state **When** the user opens the tray menu **Then** it also shows Retry.
- AC-012.3: **Given** the window is open **When** the user closes it **Then** the window hides and the engine and tray keep running.
- AC-012.4: **Given** the window is hidden **When** the user chooses Open Switchboard or clicks the tray icon **Then** the window shows and takes focus.
- AC-012.5: **Given** a running app **When** the user chooses Quit **Then** the engine stops and the app exits.
- AC-012.6: **Given** any engine state **When** the user hovers the tray icon **Then** the tooltip shows that state: running (with the GitHub login), starting, or the error reason.

### R-013: Start at login

In packaged builds Switchboard registers itself to start at login by default, and the tray toggle controls it.

**Acceptance:**

- AC-013.1: **Given** a packaged build that has never run **When** it runs for the first time **Then** it registers as a login item and Start at login is checked.
- AC-013.2: **Given** a dev run (`pnpm dev`) **When** the app starts **Then** it does not register as a login item.
- AC-013.3: **Given** Start at login is checked **When** the user unchecks it and restarts the app **Then** the app is not registered as a login item and the box stays unchecked.
- AC-013.4: **Given** Start at login is unchecked **When** the user checks it **Then** the app registers as a login item again.
- AC-013.5: **Given** the app is registered as a login item **When** the OS launches it at login **Then** it starts in the tray with the window hidden.
- AC-013.6: **Given** the app is not running **When** the user launches it manually **Then** the window shows.

### R-014: Single instance

Only one Switchboard runs per user.

**Acceptance:**

- AC-014.1: **Given** Switchboard is running with its window hidden **When** the user launches Switchboard again **Then** the new process exits and the running instance shows and focuses its window.

### R-015: Catch-up hook on start and wake

The engine runs every registered catch-up job when it starts and when the machine wakes from sleep.

**Acceptance:**

- AC-015.1: **Given** the production composition root **When** the engine starts **Then** no catch-up job is registered, and the engine exposes a way to register one.
- AC-015.2: **Given** a registered catch-up job **When** the engine starts **Then** the job runs once, after the API is serving.
- AC-015.3: **Given** a running engine with a registered job **When** the OS reports resume from sleep **Then** the job runs again.
- AC-015.4: **Given** jobs A, B and C registered in that order **When** catch-up runs **Then** they run one at a time in the order A, B, C.
- AC-015.5: **Given** registered jobs A and B where A fails **When** catch-up runs **Then** A's failure is logged and B still runs.

### R-016: Desktop window shows engine status

The renderer connects to the engine only through `@sb/api-client` and shows live engine status.

**Acceptance:**

- AC-016.1: **Given** the renderer **When** it inspects what the preload exposes **Then** it finds only the engine's port and token, or the current error state, and no other Node or Electron API.
- AC-016.2: **Given** a running engine **When** the window is open **Then** it shows the connection state, database status and GitHub login.
- AC-016.3: **Given** an open window **When** the engine publishes a health event **Then** the window updates without a reload.
- AC-016.4: **Given** main is in an error state (gh-auth failure or restart limit reached) **When** the window is open **Then** it shows the reason and a Retry button.
- AC-016.5: **Given** the window shows a Retry button **When** the user clicks it **Then** main starts the engine again, the same as the tray's Retry.
- AC-016.6: **Given** a renderer import from any workspace package other than `@sb/api-client` or `@sb/api-contract` **When** `pnpm lint` runs **Then** it fails (enforced by R-002).

## Global constraints

- TypeScript strict, `~6.0`; Prettier style per AGENTS.md; packages named `@sb/<name>`.
- Electron 45; keep `install-electron` in `apps/desktop` `postinstall`.
- Engine API: Hono, zod schemas. Database: SQLite through Drizzle with better-sqlite3. GitHub: Octokit authenticated with `gh auth token`.
- Renderer stays sandboxed with context isolation.
- Platforms: Windows and macOS through cross-platform Electron APIs (`app.getPath`, `app.setLoginItemSettings`, `powerMonitor`). Verified on Windows 11.
- User data (database, token file, logs) lives under the app-data folder, never in the repo.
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
- 2026-11-28: Acceptance criteria are written in Gherkin style (Given/When/Then). Compound criteria were split into one scenario each, so some AC sub-IDs were added or reassigned; no requirement changed. The spec was still a Draft, so the version stays 1. (source: user request)
