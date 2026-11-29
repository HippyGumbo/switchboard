# @sb/engine

The composition root and the process that owns all state and every external call. It opens and migrates the database, waits for a working `gh` login, wires the contexts to their adapters (SQLite, Octokit, jira-mcp, the GitHub poller), serves the localhost API and supervises catch-up jobs. Desktop main runs it as a `utilityProcess`; it reports to main over the parent channel.

## Boundaries

- May import: every package it composes.
- Must not be imported by anything (`nothing-imports-engine`, enforced by dependency-cruiser).
- Holds wiring only. Business rules live in the contexts; mapping domain types to the wire contract lives in `src/inbox-dto.ts`.

## Invariants

- Nothing is served before the migration succeeds and GitHub answers; a gh-auth failure exits with `EXIT_GH_AUTH` without serving.
- `engine.json` (port and per-launch token, mode 0600) is removed at start and on stop, so a stale file never points at a dead engine.
- Catch-up jobs run after start and on every `resume`; the GitHub sync is one of them.
- After a sync fails with "gh token rejected", the gh check runs again before each following sync. Only a session for the account the engine started with replaces the reader; anything else keeps the failure (spec AC-009.7).
- Stop order: poller, Jira lookups, catch-up, HTTP server, `engine.json`, database. Nothing writes to the database after it closes.

## Key decisions

- [Architecture: System components](../../docs/architecture.md#system-components), [Data flow and IPC](../../docs/architecture.md#data-flow-and-ipc)
- [ADR 0001: better-sqlite3 native builds](../../docs/adr/0001-better-sqlite3-native-builds.md)
- Specs: `docs/specs/sb-1-1-app-shell-and-engine/`, `docs/specs/sb-1-2-github-and-jira-sync/`.

## Entry points

`src/main.ts` (process entry), `src/engine.ts` (`startEngine`).
