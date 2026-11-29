# @sb/api-contract

The wire contract between the engine and its clients: zod schemas and their inferred types for the localhost API (`/health`, `/inbox`), the events socket (`WireEvent`), the engine–main IPC messages, the connection state and the preload bridge. It describes shapes only; it holds no logic and knows nothing of the domain.

## Boundaries

- May import: `zod`.
- Must not import: `@sb/kernel`, any context or adapter. The engine maps domain types to these shapes (`apps/engine/src/inbox-dto.ts`); the contract never imports the domain.

## Invariants

- Both sides validate with these schemas: the server before broadcasting, the client on every response and event. A change here is a change to both ends in the same commit.
- Times on the wire are ISO-8601 datetimes; URLs are validated with `z.url()`.
- A Jira link that was found is flat on the wire (`summary`, `url`, `acceptanceCriteria`), unlike the domain's nested `issue`.

## Key decisions

- [Architecture: Data flow and IPC](../../docs/architecture.md#data-flow-and-ipc)
- Specs: `docs/specs/sb-1-1-app-shell-and-engine/`, `docs/specs/sb-1-2-github-and-jira-sync/` (R-013).

## Entry points

`src/index.ts`: the only public surface.
