# @sb/sqlite

The driven adapter for the local SQLite database (better-sqlite3 + Drizzle): opening and migrating the file, the transactional outbox, and the Work Tracking stores (`PullRequestRepository` over `pull_requests`, `JiraCache` over `jira_cache`). It is the only package that touches the database.

## Boundaries

- May import: `@sb/kernel`, `@sb/tracking` (public index and ports), `better-sqlite3`, `drizzle-orm`.
- Must not import: another adapter, any context's domain or application internals (enforced by dependency-cruiser). No other package may import `better-sqlite3` or `drizzle-orm` (`only-sqlite-touches-db`).

## Invariants

- The database runs in WAL mode. Migrations apply in one transaction; a failed migration rolls back and keeps the previous schema version.
- The schema version is the number of applied migrations. Migrations under `drizzle/` are generated with `pnpm db:generate`; never edit an applied one.
- Always name a migration for what it does: `pnpm db:generate --name <snake_case_summary>` (for example `add_latest_changes_requested_at`). Without `--name`, drizzle-kit picks a random name.
- Events are appended to the outbox inside the same `db.transaction` as the change that caused them, so they commit or roll back together.
- `commitSync` writes a whole GitHub sync (upserts, removals, then its events in order) in one transaction: the deliberate exception to one aggregate per transaction (SB-1.2 spec R-009).

## Key decisions

- [ADR 0001: better-sqlite3 native builds](../../../../docs/adr/0001-better-sqlite3-native-builds.md)
- [Architecture: Tech stack](../../../../docs/architecture.md#tech-stack)

## Entry points

`src/index.ts`: the only public surface. `migrationsFolder` points at `drizzle/`.
