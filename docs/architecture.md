# Switchboard: High-Level Architecture

## Overview

Switchboard is a TypeScript monorepo for an Electron desktop app. A background engine owns all state and every external call. The React UI, the `sb` CLI and the Neovim plugin all use the engine's localhost API. This document turns the approved [Switchboard: Project Design](https://claude.ai/artifact/3PLRU7pSFm4igfdVx8rUHb) into a stack, components and a repo layout. It covers E1 through E4. E5 (Workbench, spec flow) has a reserved slot but is not designed here.

The constraints below come from the design and shape every choice here:

- **Single user, local only.** No server, no accounts, nothing hosted. SQLite on disk, runs only while the laptop is awake.
- **One engine, many front ends.** The engine is a headless process with a single API. The app window, CLI and Neovim are all clients, so no client holds business logic.
- **Agents are untrusted.** They run as `claude -p` subprocesses with read-only `gh`. Only the Publisher writes to GitHub, and only after an approve action.
- **The contract is the boundary.** The engine trusts only `sb.review/v1` JSON that passes validation. HTML reports are shown in a sandbox and never parsed.

- **Ports and adapters around a domain-driven core.** Domain code and use cases import no framework, SDK or database. Everything external sits behind a port the core owns. Bounded contexts share only IDs and domain events. Rules in CI enforce this, so it doesn't depend on discipline alone.

## Tech stack

**Yes to React, and yes to TanStack. Use Router, Query, Table and Virtual, but not TanStack Start.** This UI is a dense, keyboard-driven client over a local API, which is the case TanStack's client-side libraries were built for. Start is a full-stack SSR framework. An Electron renderer has no server to render on, and the engine already fills the server role.

**Why React.** shadcn/ui is React-only, and it is the look you want. The diff renderers and editors worth reusing are also React-first. Svelte or Solid would ship a smaller bundle, but bundle size barely matters in a desktop app, and you would give up the component ecosystem.

**How each TanStack library earns its place:**

- **Router:** type-safe routes and search params, so `/review/$prId?file=…&finding=…` is a URL you can deep-link from `sb://` links and notifications. Use hash or memory history, because the renderer loads from `file://`.
- **Query:** caches every engine API read. Engine events arrive over a WebSocket and invalidate matching query keys, so screens stay live without polling.
- **Table:** the inbox, run queue and audit log. Headless, so it renders in shadcn's Table components.
- **Virtual:** large diffs, long run logs and the audit log.
- **Skip for now:** Form (the draft editor is a few textareas) and DB (Query plus server-pushed invalidation is enough while the engine owns the state).

| Layer               | Choice                                                                                                                                                                                                                                            | Why                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language            | TypeScript (strict) everywhere, Lua for Neovim                                                                                                                                                                                                    | One language across app, engine and CLI, as the design decided                                                                                                                |
| Monorepo            | pnpm workspaces + Turborepo                                                                                                                                                                                                                       | Cached builds and tests per package                                                                                                                                           |
| Desktop shell       | Electron + electron-vite, packaged with electron-builder                                                                                                                                                                                          | Main, preload and renderer builds from one Vite config                                                                                                                        |
| Engine process      | Electron `utilityProcess` in the app, plain Node in dev and tests                                                                                                                                                                                 | Long runs never block the UI, and the engine is testable without Electron                                                                                                     |
| Engine API          | Hono on `127.0.0.1` (HTTP + WebSocket), schemas in zod                                                                                                                                                                                            | Small and typed. Routes and the client share one schema package                                                                                                               |
| Database            | SQLite through Drizzle ORM (better-sqlite3 driver)                                                                                                                                                                                                | Typed schema and generated migrations. better-sqlite3 is rebuilt for Electron's Node ABI on install. Only the sqlite adapter imports Drizzle, so the domain never sees tables |
| Contract validation | JSON Schema for `sb.review/v1`, validated with Ajv, TS types generated from the schema                                                                                                                                                            | The schema is the source of truth that skills target                                                                                                                          |
| GitHub              | Octokit GraphQL + REST, authenticated with the token from `gh auth token`                                                                                                                                                                         | Your existing login, with no separate token to manage                                                                                                                         |
| Jira                | Headless `claude -p` call through your Jira MCP, behind an adapter interface                                                                                                                                                                      | Matches the design. A REST adapter can replace it later                                                                                                                       |
| Agents              | `claude -p --output-format stream-json` with a tool allow-list                                                                                                                                                                                    | Streams logs and token usage, and keeps skills unchanged                                                                                                                      |
| UI                  | React, TanStack Router/Query/Table/Virtual, shadcn/ui (Radix + Tailwind CSS v4), Lucide icons                                                                                                                                                     | The shadcn look, with GitHub elements built as app components                                                                                                                 |
| Diff and code       | A React diff component (choose in SB-1.6 between `@git-diff-view/react` and `react-diff-view`) + Shiki highlighting                                                                                                                               | The design says reuse a renderer. It needs inline widgets for finding cards                                                                                                   |
| Local state         | Zustand for UI-only state (panel layout, toggles)                                                                                                                                                                                                 | Server state stays in Query                                                                                                                                                   |
| CLI                 | Node + commander, using the shared API client                                                                                                                                                                                                     | Same typed client as the UI                                                                                                                                                   |
| Neovim              | Lua plugin, `vim.system` + curl to the API, `vim.diagnostic` + quickfix                                                                                                                                                                           | No dependency on plenary                                                                                                                                                      |
| Testing             | Vitest in three layers: pure domain tests, use-case tests on in-memory adapters, and port contract tests run against both the fake and the real adapter (GitHub against recorded fixtures). Playwright for Electron covers a few end-to-end flows | Ports make the core testable without I/O, and contract tests keep the fakes honest                                                                                            |
| Architecture rules  | dependency-cruiser in CI, with rules per layer and per context                                                                                                                                                                                    | A build that breaks a layer rule fails, so ports and adapters holds up                                                                                                        |
| Component workshop  | Storybook in packages/ui, run as tests through its Vitest addon, API mocked with MSW                                                                                                                                                              | Every finding, diff and draft state can be built and tested without an engine running                                                                                         |

## Domain model

**There are five bounded contexts, and Review is the core domain.** Each context is one package that holds its domain model, its use cases and the ports it needs. Contexts never import each other. They share IDs from a small shared kernel and react to each other's domain events.

| Context       | Aggregates                                                        | Domain events it publishes                                                                         | Driven ports it owns                                                       |
| ------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Review (core) | ReviewRound, holding its Findings, DraftComments and Dispositions | FindingsIngested, FindingsStaled, FindingDecided, DraftApproved, ReviewSubmitted, RepliesPublished | ReviewPublisher, CommentDrafter, StyleProfileSource, ReviewRoundRepository |
| Work Tracking | WorkItem; PullRequest, holding its Threads                        | ReviewRequested, PullRequestPushed, ThreadAdded, ChangesRequested, PullRequestClosed               | GitHubReader, IssueTracker, WorkItemRepository, PullRequestRepository      |
| Agent Runs    | AgentRun, plus Skill and AgentDefinition as reference data        | RunQueued, RunStarted, RunCompleted, RunFailed                                                     | AgentRunner, AgentRunRepository                                            |
| Workspace     | Workspace, RepoProfile                                            | WorkspaceReady, RestackCompleted, RestackConflicted                                                | GitWorktrees, EditorLauncher, WorkspaceRepository                          |
| Audit         | AuditEvent (append-only)                                          | None: it subscribes to every other context                                                         | AuditStore                                                                 |

The **shared kernel** holds only value types that every context needs: `WorkItemId`, `PrRef` (repo and number), `Sha`, `FilePosition` (path, line range, side), the `DomainEvent` base, `Result`, and the `Clock` and `IdGenerator` ports.

**Rules that keep the model honest:**

- **One aggregate per transaction.** A use case loads one aggregate, calls a method on it and saves it. Effects on other aggregates happen through domain events after commit. For example, Agent Runs queues a run when it sees `ReviewRequested`, and Review stales findings when it sees `PullRequestPushed`.
- **Transactional outbox.** Events are written to SQLite in the same transaction as the aggregate, then delivered by an in-process bus. Audit, the WebSocket stream and the notifier are ordinary subscribers, so a crash never drops an event.
- **Invariants live in aggregates, not in the UI.** ReviewRound refuses `submit` if the head SHA moved, a draft is unapproved, or a finding is undecided. A Finding keeps its decision across update runs by stable ID. Only the `SubmitReview` and `PublishReplies` use cases can reach `ReviewPublisher`.
- **Anti-corruption layers at every edge.** The GitHub, Jira and Claude adapters translate outside formats into domain types before anything reaches the core. `sb.review/v1` is the published language between Agent Runs and Review: the claude-cli adapter validates it, and Review receives domain Findings, never raw JSON.
- **Ubiquitous language.** Type names match the design doc (WorkItem, ReviewRound, Finding, Disposition, Workspace), and `docs/glossary.md` defines each one. A new term goes in the glossary before it goes in code.

## System components

The engine is a hexagon. Driving adapters call use cases. The core holds the five bounded contexts and the ports they own. Driven adapters implement those ports. Agents reach GitHub only through Claude Code's read-only `gh`. The `ReviewPublisher` port, implemented by the Octokit adapter, is the one path that writes.

```mermaid
%% The core imports nothing; every outside system sits behind a port
flowchart TB
  subgraph clients[Clients]
    app[App window<br/>React UI]
    cli[sb CLI<br/>terminal]
    nvim[Neovim plugin<br/>diagnostics]
  end
  subgraph driving[Driving adapters]
    api[Local API<br/>HTTP + WebSocket on 127.0.0.1<br/>serves the app, CLI and Neovim]
    timers[Timers<br/>GitHub poller<br/>run scheduler]
  end
  subgraph core[Core: use cases + domain, imports no framework]
    review[Review<br/>core domain<br/>findings, drafts]
    tracking[Work Tracking<br/>WorkItem, PRs<br/>priority]
    runs[Agent Runs<br/>runs, queue<br/>usage]
    workspace[Workspace<br/>worktrees<br/>restack]
    audit[Audit<br/>append-only<br/>event log]
    events[[Contexts talk only through domain events - outbox, in-process bus]]
    ports[/Ports, owned by the core<br/>GitHubReader · ReviewPublisher · IssueTracker · AgentRunner · GitWorktrees · repositories · Notifier/]
  end
  subgraph driven[Driven adapters]
    gh[GitHub - Octokit<br/>reads, and the one writer]
    claude[Claude CLI<br/>agent runs, drafter]
    jira[Jira via MCP<br/>headless claude -p]
    git[git CLI<br/>worktrees, restack]
    sqlite[SQLite - Drizzle<br/>repositories, outbox]
    notify[Electron notifier<br/>native notices via main]
  end
  app --> api
  cli --> api
  nvim --> api
  driving -- call use cases --> core
  ports -- implemented by --> driven
```

Electron main is not in the hexagon. It hosts the window and the tray and supervises the engine process. Its one link to the core is the notifier adapter, which sends notifications to main over the utilityProcess message port. Each component from the design maps to a layer and a context:

| Design component            | Context                                           | Domain and use cases                                                                       | Adapters                                                             |
| --------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| GitHub sync                 | Work Tracking                                     | `SyncGitHub`; PullRequest records events                                                   | github-poller (driving), github-octokit as `GitHubReader`            |
| Jira lookup                 | Work Tracking                                     | `LinkIssue`                                                                                | jira-mcp as `IssueTracker`                                           |
| Event rules, Run queue      | Agent Runs                                        | `RunQueue` policy (caps, debounce), handlers for `ReviewRequested` and `PullRequestPushed` | none: pure domain                                                    |
| Run executor, Usage monitor | Agent Runs                                        | `StartNextRun`; AgentRun records tokens and budget                                         | run-scheduler (driving), claude-cli as `AgentRunner`                 |
| Output ingester             | Agent Runs → Review                               | `IngestFindings` on ReviewRound                                                            | claude-cli validates `sb.review/v1` (anti-corruption layer)          |
| Drafter                     | Review                                            | `DraftComments`                                                                            | claude-cli as `CommentDrafter`, vault reader as `StyleProfileSource` |
| Publisher                   | Review                                            | `SubmitReview`, `PublishReplies` guard the invariants                                      | github-octokit as `ReviewPublisher`                                  |
| Workspace manager           | Workspace                                         | Workspace lifecycle, `Restack`, `OpenInEditor`                                             | git-cli as `GitWorktrees`, ghostty/tmux as `EditorLauncher`          |
| Audit log                   | Audit                                             | `RecordEvent` subscribes to every event                                                    | sqlite as `AuditStore`                                               |
| Notifier                    | none: an event subscriber in the composition root | none                                                                                       | electron-notify as `Notifier`                                        |

## Repo structure

Use one pnpm monorepo whose layout mirrors the hexagon. There is a package per bounded context, a package per adapter, and one composition root that wires them together. Dependencies point inward: adapters depend on the ports in the contexts, and a context never depends on an adapter.

```text
switchboard/
├─ apps/
│  ├─ engine/                     composition root: builds adapters, injects them into use cases,
│  │                              starts the driving adapters; runs as utilityProcess or plain Node
│  ├─ desktop/                    Electron: main (window, tray, sb://, supervises engine), preload,
│  │  └─ src/renderer/            React UI; routes/ + features/; talks only to @sb/api-client;
│  │                              shadcn primitives in src/components/ui/ (added by the shadcn CLI)
│  └─ cli/                        `sb` CLI, a client of the local API
├─ packages/
│  ├─ kernel/                     shared kernel: IDs, Sha, PrRef, FilePosition, DomainEvent, Result, Clock
│  ├─ contexts/                   one package per bounded context, each with the same shape:
│  │  │                              domain/  aggregates, value objects, policies, events
│  │  │                              application/  use cases (commands, queries), event handlers
│  │  │                              ports/  interfaces the context needs
│  │  │                              index.ts  the only public surface
│  │  ├─ review/                  core: ReviewRound, Finding, DraftComment, Disposition
│  │  ├─ tracking/                WorkItem, PullRequest, Thread, PriorityPolicy
│  │  ├─ runs/                    AgentRun, RunQueue, UsageBudget
│  │  ├─ workspace/               Workspace, RepoProfile, restack
│  │  └─ audit/                   AuditEvent
│  ├─ adapters/
│  │  ├─ driving/
│  │  │  ├─ http-api/             Hono routes + WebSocket, maps DTOs to commands, token check
│  │  │  ├─ github-poller/        timer that calls tracking.SyncGitHub
│  │  │  └─ run-scheduler/        timer that calls runs.StartNextRun
│  │  └─ driven/
│  │     ├─ github-octokit/       GitHubReader, ReviewPublisher (GraphQL → domain)
│  │     ├─ claude-cli/           AgentRunner, CommentDrafter; validates sb.review/v1
│  │     ├─ jira-mcp/             IssueTracker
│  │     ├─ git-cli/              GitWorktrees
│  │     ├─ sqlite/               Drizzle schema, repositories, outbox, AuditStore, migrations
│  │     ├─ vault/                StyleProfileSource, spec and plan reader
│  │     ├─ electron-notify/      Notifier (posts to main)
│  │     └─ in-memory/            a fake for every port, used by use-case tests
│  ├─ api-contract/               zod DTOs and wire events: the published language for clients
│  ├─ api-client/                 typed client for the renderer and the CLI
│  ├─ contracts/                  sb.review/v1 JSON Schema, generated types, fixtures
│  ├─ ui/                         GitHub-style app components, with Storybook stories
│  └─ config/                     tsconfig, eslint, dependency-cruiser rules, tailwind preset
├─ nvim/switchboard.nvim/         Lua plugin, a client of the local API
├─ scripts/                       style-corpus export (SB-3.1)
├─ docs/                          adr/, glossary.md (the ubiquitous language)
└─ e2e/                           Playwright for Electron, against a fake GitHub
```

**Dependency rules (checked by dependency-cruiser in CI):**

| Package                             | May import                                                         | Must not import                                                   |
| ----------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `contexts/*/domain`                 | `kernel`                                                           | everything else, including Node built-ins, zod and other contexts |
| `contexts/*/application`            | its own `domain` and `ports`, `kernel`                             | adapters, other contexts' internals                               |
| `adapters/*`                        | context `ports` and public `index.ts`, `kernel`, outside libraries | other adapters, another context's `domain` internals              |
| `apps/engine`                       | everything                                                         | nothing imports it                                                |
| `apps/desktop` renderer, `apps/cli` | `api-client`, `api-contract`, `ui`                                 | any context or adapter                                            |

User data stays outside the repo. The database, run logs, artifacts and worktrees live under the OS app-data folder (for example `~/Library/Application Support/Switchboard/` on macOS). Repo profiles and the rules file live in `~/.config/switchboard/`, where you can keep them in version control yourself.

## Data flow and IPC

All clients use one API, and every change is pushed back as an event. The app window gets no special access: it uses the same HTTP + WebSocket API as the CLI and Neovim.

**Securing the local API.** The engine binds to `127.0.0.1` on a random port. It writes the port and a per-launch token to a `0600` file in app data. Every request must carry the token and a localhost `Host` header. This blocks other local processes, and web pages trying DNS rebinding, from calling the API, which can post to GitHub. The preload hands the renderer the token. The CLI and Neovim read the file.

**Push model.** The http-api adapter subscribes to domain events and forwards them as typed wire events (`workitem.updated`, `run.progress`, `finding.changed`, `draft.changed`) over a WebSocket. The renderer maps each event to TanStack Query keys and invalidates them. Neovim subscribes the same way to refresh diagnostics, which meets the 2-second sync target in SB-1.7.

**Example: a review request to a submitted review**

1. **github-poller** (driving) calls `tracking.SyncGitHub`. That use case reads through the `GitHubReader` port, and the PullRequest aggregate for #1234 records `ReviewRequested`.
2. After commit, the outbox delivers the event. An Agent Runs handler calls `QueueRun`, and a Workspace handler prepares the Workspace through `GitWorktrees`.
3. **run-scheduler** (driving) calls `runs.StartNextRun`. The claude-cli adapter behind `AgentRunner` writes `threads.json`, spawns `claude -p` with read-only tools, and streams progress back. The AgentRun records its token usage.
4. When the run exits, the adapter validates `findings.json` against `sb.review/v1` and returns domain Findings. The AgentRun records `RunCompleted`. A Review handler calls `IngestFindings`, and the ReviewRound matches stable IDs, sets the in-diff flag and marks duplicates. The notifier subscribes to the resulting `FindingsIngested`.
5. You decide a finding in the app or in Neovim. http-api calls `review.DecideFinding`, and Audit and the WebSocket stream both receive `FindingDecided`.
6. `review.DraftComments` turns accepted findings into DraftComments through the `CommentDrafter` and `StyleProfileSource` ports.
7. You approve, and http-api calls `review.SubmitReview`. The ReviewRound checks its invariants: the head SHA hasn't moved, every draft is approved, and no new thread overlaps a draft. Then the use case calls `ReviewPublisher`. The Octokit adapter creates the pending review, attaches the comments and submits. If any step fails, it deletes the pending review. The round records `ReviewSubmitted` with the GitHub review ID.

If a push lands before step 7, `SyncGitHub` records `PullRequestPushed`. A Review handler marks the round's findings stale, so `SubmitReview` refuses until you re-check. An Agent Runs handler queues an `--update` run from the last reviewed SHA.

## Open questions and next steps

- [x] **SQLite driver:** better-sqlite3. Decided: rebuild it for Electron's Node ABI on install with electron-builder install-app-deps, and record the ADR in SB-1.1.
- [ ] **Diff renderer:** `@git-diff-view/react` or `react-diff-view`? The test is whether inline finding cards and virtualization work on a 3,000-line diff. Decide in SB-1.6.
- [ ] **Token source:** shell out to `gh` for each write, or read `gh auth token` once at start and use Octokit? This plan assumes Octokit. Confirm it works with your gh credential store in SB-1.1.
- [x] **Packaging: Decided:** unsigned local builds are enough for a single-user tool. Notarize only if macOS Gatekeeper gets in the way.

- [x] **Ubiquitous language:** Decided: "Codespace" is renamed Workspace in both docs, so it no longer clashes with GitHub Codespaces. "Worktree" stays the git-level term, used by the GitWorktrees port.

Next step: scaffold the monorepo layout above as part of SB-1.1, and keep [Switchboard: UI Mockups](https://claude.ai/artifact/3FFbp96UbMMTLmrDyV6J4V) next to this doc as the visual reference for E1 to E3.
