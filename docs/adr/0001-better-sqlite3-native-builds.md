# 0001: better-sqlite3 native builds

Status: accepted

## Context

The engine runs under plain Node in `pnpm dev` and tests, and under Electron's `utilityProcess` in the packaged app. A native module compiled against one runtime's ABI does not load in the other, so in general one installed binary can't serve both runtimes.

better-sqlite3 13 narrows this: it is built on Node-API and ships prebuilds in its package (`prebuilds/<platform>-<arch>.node`), and Node-API binaries load in both Node and Electron. Its `binding.gyp` compiles nothing when a prebuild exists for the host.

## Decision

- Install the Node build: `pnpm install` gives the Node runtime a working binary.
- Rebuild for Electron at packaging time through electron-builder (`npmRebuild: true`), with better-sqlite3 unpacked from the asar (`asarUnpack`).
- Restore afterwards: `pnpm --filter @sb/desktop package` ends with `pnpm rebuild better-sqlite3`, so the installed copy is the Node build again and `pnpm test` keeps passing.

With better-sqlite3 13 on Windows x64, the rebuild and restore compile nothing and the prebuild serves both runtimes. They stay in place for a version or platform without a Node-API prebuild.

## Consequences

- `pnpm dev` never exercises `utilityProcess`; only the packaged app does, so the packaged build needs its own check.
- Packaging needs the platform's native build tools (Visual Studio C++ build tools on Windows, Xcode command line tools on macOS) when no prebuild exists for the target.
- If electron-builder can't collect pnpm's dependencies, fall back to `node-linker=hoisted` in `apps/desktop/.npmrc`. It was not needed: electron-builder 26 collects the pnpm tree.
