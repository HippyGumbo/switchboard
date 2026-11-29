# AGENTS.md

Guidance for AI coding agents working in this repository.

## Project

Switchboard is a TypeScript pnpm + Turborepo monorepo for a local-only Electron app. The design lives in [docs/architecture.md](docs/architecture.md); read it before structural changes. Most folders are placeholders (`.gitkeep`) for packages the design plans; only `apps/desktop` and `packages/config` hold code today.

## Commands

Run from the repo root:

- `pnpm install`: install dependencies, download the Electron binary, install git hooks
- `pnpm dev`: run the desktop app with hot reload
- `pnpm build`, `pnpm typecheck`: through Turborepo
- `pnpm lint`, `pnpm format:check`, `pnpm format`

Before calling a change done, run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm build`. The pre-commit hook runs lint and the format check; never bypass it with `--no-verify`.

## Architecture rules

These come from the design and will be enforced by dependency-cruiser:

- One engine owns all state and every external call. The desktop renderer, CLI and Neovim plugin are clients of its localhost API and hold no business logic. The renderer talks only to `@sb/api-client`.
- `packages/contexts/*/domain` imports only `packages/kernel`: no Node built-ins, no zod, no other context.
- `packages/contexts/*/application` imports its own domain and ports, and the kernel.
- Adapters import context ports and public `index.ts`, the kernel and outside libraries, never other adapters or another context's internals.
- Contexts never import each other. They share IDs from the kernel and react to domain events.
- `apps/engine` is the composition root; nothing imports it.
- Use type names from the design (WorkItem, ReviewRound, Finding, Disposition, Workspace). New domain terms go in `docs/glossary.md` before code.

## Conventions

- TypeScript strict everywhere; shared base config in `packages/config/tsconfig.base.json`.
- Prettier style: no semicolons, single quotes, no trailing commas, 100-column lines.
- Workspace packages are named `@sb/<name>`.
- TypeScript is pinned to `~6.0` because typescript-eslint does not support TypeScript 7 yet.
- Electron 45 does not download its binary on install; `apps/desktop` runs `install-electron` in `postinstall` for that. Keep it.
- The renderer runs sandboxed with context isolation; expose anything it needs through the preload.

## Code Simplicity & Complexity Limits

All code is checked by ESLint (`pnpm lint`, the pre-commit hook, and a Claude Code PostToolUse hook in `.claude/settings.json` that lints each edited `.ts`/`.tsx` file): cyclomatic complexity ≤ 10, cognitive complexity ≤ 15, at most 65 lines per function (tests exempt), and no comments inside function bodies. Write code that passes on the first try:

- **Flatten control flow with guard clauses:** Validate inputs and return/throw/continue early. Never wrap the main body of a function in an `if` block.
- **Cap nesting at 2 levels:** If you need a third level of indentation (`if` inside a `for` inside an `if`), extract the inner block into a named helper function.
- **Replace branching chains with data:** Use lookup maps, strategy objects, or polymorphism instead of long `if / else if` chains or multi-case `switch` statements.
- **Name complex conditions:** Extract compound boolean expressions (`a && b || c`) into descriptive helper functions or `const` booleans (e.g., `const isEligibleForDiscount = ...`).
- **One level of abstraction per function:** Keep orchestration functions high-level; delegate parsing, validation, and formatting to small, focused helpers.
- **No comments inside function bodies:** Express intent through names. Put a terse `/** */` comment on the function, class or declaration instead. Only lint/TS directives and `TODO`/`FIXME` are allowed inline.
- **Disable only with a reason:** When splitting would make the code worse (e.g. a composition root), use `// eslint-disable-next-line <rule> -- <reason>`.

## Documentation

- `docs/architecture.md` is the source of truth for the design; `docs/adr/` records decisions; `docs/glossary.md` defines domain terms.
- Every package with a `package.json` has a `README.md` (purpose, boundaries, invariants, ADR links; template in `docs/package-readme-template.md`) and a `CLAUDE.md` containing only `@./README.md`, so agents load it when working there. Put module knowledge in the README, not the stub.
- Update the README, ADRs and glossary in the same change that alters a boundary, invariant or term.
- Gemini CLI reads `CLAUDE.md` through `.gemini/settings.json`; keep agent instructions in `AGENTS.md`.
