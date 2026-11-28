# Switchboard

A local-only Electron desktop app for reviewing GitHub pull requests with AI agents. A background engine owns all state and every external call. The desktop UI, the `sb` CLI and the Neovim plugin are all clients of the engine's localhost API.

Status: scaffold. The desktop app shows a hello-world window; the engine, CLI and Neovim plugin are not built yet.

## Requirements

- Node.js 22.12 or later
- pnpm 12 (run `corepack enable` to get the version pinned in `package.json`)

## Getting started

```sh
pnpm install   # also downloads the Electron binary and installs git hooks
pnpm dev       # run the desktop app with hot reload
```

## Scripts

| Command                             | What it does                                      |
| ----------------------------------- | ------------------------------------------------- |
| `pnpm dev`                          | Run the desktop app in dev mode                   |
| `pnpm --filter @sb/desktop start`   | Build and run the production output               |
| `pnpm --filter @sb/desktop package` | Package the app unpacked into `apps/desktop/dist` |
| `pnpm build`                        | Build every package (Turborepo)                   |
| `pnpm typecheck`                    | Type-check every package                          |
| `pnpm lint`                         | ESLint across the repo                            |
| `pnpm format` / `format:check`      | Prettier: write, or check without writing         |

A Husky pre-commit hook runs `pnpm lint && pnpm format:check`.

## Repository layout

```
apps/
  desktop/      Electron app: main, preload, React renderer
  engine/       composition root for the background engine (planned)
  cli/          the `sb` CLI (planned)
packages/
  config/       shared tsconfig
  kernel/       shared kernel: IDs and value types (planned)
  contexts/     one package per bounded context (planned)
  adapters/     driving/ and driven/ adapters (planned)
  api-contract/ zod DTOs and wire events (planned)
  api-client/   typed API client (planned)
  contracts/    sb.review/v1 JSON Schema (planned)
  ui/           shared UI components (planned)
nvim/           Neovim plugin (planned)
docs/           ADRs and glossary
e2e/            Playwright end-to-end tests (planned)
```

## Architecture

See [Switchboard: High-Level Architecture](https://claude.ai/artifact/WSKQsgSCHqZLwegiJWp3Vk). In short, the engine follows ports and adapters around a domain-driven core: domain code imports no framework, SDK or database, and every external system sits behind a port.

## License

[MIT](LICENSE)
