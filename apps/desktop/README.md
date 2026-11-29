# @sb/desktop

The Electron shell: main process, preload and React renderer. It is a client of the engine's localhost API and holds no business logic. Main launches and supervises the engine; the renderer shows the engine status views and, once connected, the three-tab PR inbox.

## Boundaries

- **Main** (`src/main`) hosts the window, launches and supervises the engine `utilityProcess`, and opens external links. Later: the tray and the `sb://` link scheme. It is not part of the engine hexagon.
- **Preload** (`src/preload`) is the only bridge into the renderer. It hands the renderer the engine connection state, including the port and per-launch token once the engine is ready, and a retry action.
- **Renderer** (`src/renderer`) may import from packages only `@sb/api-client` and `@sb/api-contract`, never a context or adapter (`renderer-only-client`, enforced by dependency-cruiser). It reads the API through TanStack Query and renders with TanStack Table, Tailwind CSS v4 and shadcn/ui; the shadcn primitives live in `src/renderer/src/components/ui/`, added with the shadcn CLI (`components.json`).

## Invariants

- The renderer runs with `sandbox: true` and `contextIsolation: true`. Anything it needs goes through the preload.
- The window never opens another Electron window: its open handler denies every request and hands only `https` URLs to the default browser.
- `postinstall` runs `install-electron`, because Electron 45 does not download its binary on install. Keep it.

## Key decisions

- [Architecture: Tech stack](../../docs/architecture.md#tech-stack), [Data flow and IPC](../../docs/architecture.md#data-flow-and-ipc)
- Specs: `docs/specs/sb-1-1-app-shell-and-engine/`, `docs/specs/sb-1-2-github-and-jira-sync/` (R-014 to R-018).

## Entry points

`src/main/index.ts`, `src/preload/index.ts`, `src/renderer/src/main.tsx`; build config in `electron.vite.config.ts`.
