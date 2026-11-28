# @sb/config

Shared build configuration for every workspace package. It holds no runtime code. Today it ships only `tsconfig.base.json`; the design also places the ESLint, dependency-cruiser and Tailwind presets here.

## Boundaries

- Imported only as a dev dependency (`"@sb/config": "workspace:*"`), through `extends` in each package's tsconfig.
- Imports nothing.

## Invariants

- `strict` and `noUncheckedIndexedAccess` stay on. Packages may add options but not loosen these.
- `noEmit: true`: type-checking only. Bundlers (electron-vite, Vite) do the emitting.
- TypeScript is pinned to `~6.0` across the repo because typescript-eslint does not support TypeScript 7 yet.

## Key decisions

- [Architecture: Repo structure](../../docs/architecture.md#repo-structure)

## Entry points

`tsconfig.base.json`.
