# @sb/desktop

The Electron shell: main process, preload and React renderer. It is a client of the engine's localhost API and holds no business logic. Status: hello-world window; the engine connection is not built yet.

## Boundaries

- **Main** (`src/main`) hosts the window and, later, the tray, the `sb://` link scheme and supervision of the engine `utilityProcess`. It is not part of the engine hexagon.
- **Preload** (`src/preload`) is the only bridge into the renderer. It will hand the renderer the engine port and per-launch token.
- **Renderer** (`src/renderer`) may import only `@sb/api-client`, `@sb/api-contract` and `@sb/ui`, never a context or adapter (to be enforced by dependency-cruiser).

## Invariants

- The renderer runs with `sandbox: true` and `contextIsolation: true`. Anything it needs goes through the preload.
- The window never opens another Electron window: its open handler denies every request and hands only `https` URLs to the default browser.
- `postinstall` runs `install-electron`, because Electron 45 does not download its binary on install. Keep it.

## Key decisions

- [Architecture: Tech stack](../../docs/architecture.md#tech-stack), [Data flow and IPC](../../docs/architecture.md#data-flow-and-ipc)

## Entry points

`src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/main.tsx`; build config in `electron.vite.config.ts`.
