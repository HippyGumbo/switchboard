# @sb/http-api

The driving adapter that serves the engine's localhost API with Hono: `GET /health`, `GET /inbox` and the `/events` WebSocket for broadcasts. Handlers only call the functions the engine passes in; the adapter holds no business logic.

## Boundaries

- May import: `@sb/api-contract`, `@sb/kernel`, `hono` and its Node server/WebSocket packages.
- Must not import: another adapter, any context's internals (enforced by dependency-cruiser).

## Invariants

- Listens on `127.0.0.1` only, on a port the OS chooses.
- Every request except a CORS preflight needs the per-launch token (bearer header, or `?token=` on `/events`) and a loopback `Host` header (`127.0.0.1:<port>` or `localhost:<port>`). Wrong token is 401, wrong host is 403. Tokens are compared in constant time.
- Broadcast events are validated with `WireEventSchema` before they are sent.
- `close()` terminates open sockets and connections so shutdown never hangs on a client.

## Key decisions

- [Architecture: Data flow and IPC](../../../../docs/architecture.md#data-flow-and-ipc)
- Specs: `docs/specs/sb-1-1-app-shell-and-engine/`, `docs/specs/sb-1-2-github-and-jira-sync/` (R-013).

## Entry points

`src/index.ts`: the only public surface.
