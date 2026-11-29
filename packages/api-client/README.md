# @sb/api-client

The typed client for the engine's localhost API, used by the desktop renderer (and later the CLI and Neovim plugin). It wraps `fetch` and `WebSocket` and validates everything it receives against `@sb/api-contract`. It holds no business logic.

## Boundaries

- May import: `@sb/api-contract`.
- Must not import: `@sb/kernel`, any context, adapter or Node built-in; it runs in the sandboxed renderer. (`@sb/http-api` is a dev dependency for tests only.)

## Invariants

- Every request carries the per-launch bearer token; the events socket carries it as `?token=`.
- Responses are parsed with the contract schemas, and a non-2xx response throws. Events that fail validation are dropped, not thrown.
- `subscribe`'s `onClose` fires only when the socket closes on its own, not after the caller unsubscribes.

## Key decisions

- [Architecture: Data flow and IPC](../../docs/architecture.md#data-flow-and-ipc)

## Entry points

`src/index.ts`: the only public surface.
