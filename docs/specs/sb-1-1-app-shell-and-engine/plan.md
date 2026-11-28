# SB-1.1 Electron app shell and engine Implementation Plan

> **For agentic workers:** Execute with the spec-implement skill. Steps use checkbox (- [ ]) syntax.

**Goal:** A tray app that supervises a background engine with a migrated SQLite database, a verified `gh` login and an authenticated localhost API, with the desktop window showing live engine status.

**Architecture:** Internal packages export TypeScript source (no per-package build). `apps/engine` is the composition root, bundled by esbuild to `apps/engine/dist/main.cjs` with only `better-sqlite3` external. Electron main forks that bundle as a Node child process in dev and as a `utilityProcess` when packaged, talks to it over a typed message channel, and relays a `ConnectionState` to the renderer through the preload. The renderer reaches the engine only through `@sb/api-client` over HTTP and WebSocket.

**Tech Stack:** pnpm + Turborepo, TypeScript ~6.0, Vitest, dependency-cruiser, zod 4, Hono (`@hono/node-server`, `@hono/node-ws`), Drizzle ORM + drizzle-kit + better-sqlite3, `@octokit/core`, esbuild, Electron 45 + electron-vite + electron-builder, React 19, Testing Library + jsdom.

**Spec:** `docs/specs/sb-1-1-app-shell-and-engine/spec.md`
**Spec version:** 2

## Global Constraints

- TypeScript strict, `~6.0`; Prettier style per AGENTS.md (no semicolons, single quotes, no trailing commas, 100 columns); packages named `@sb/<name>`.
- Electron 45; keep `install-electron` in `apps/desktop` `postinstall`.
- Engine API: Hono, zod schemas. Database: SQLite through Drizzle with better-sqlite3. GitHub: Octokit authenticated with `gh auth token`.
- Engine runtime: Electron `utilityProcess` in the packaged app; plain Node in `pnpm dev` and tests.
- Renderer stays sandboxed with context isolation.
- Platforms: Windows and macOS through cross-platform Electron APIs (`app.getPath`, `app.setLoginItemSettings`, `powerMonitor`). Verified on Windows 11.
- User data (database, token file, logs) lives under the app-data folder, never in the repo.
- Done means `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test` all pass.
- Add dependencies with `pnpm add` at their latest version at implementation time; don't hand-pin.

## Review Focus

1. **CORS preflight from the renderer.** The renderer origin is `null` (file://) when packaged and `http://localhost:5173` in dev. A fetch with an `Authorization` header sends an `OPTIONS` preflight without the token, and the browser blocks the real request unless the preflight gets CORS headers. Expected: `OPTIONS` returns 204 with `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Headers: Authorization`, and every other request still needs the token. Test in Task 8.
2. **`gh auth token` output.** It prints the token with a trailing newline and may write warnings to stderr. Expected: the token is trimmed, and stderr noise with exit code 0 is still success. Test in Task 6.
3. **Wake during a catch-up run.** Expected: no concurrent runs. A trigger during a run queues exactly one more run after it. Test in Task 9.
4. **Retry or wake while the engine is starting.** Expected: no second engine process is launched. Test in Task 11.
5. **Quit while the engine is starting or waiting for GitHub.** Expected: the exit isn't treated as a crash, nothing restarts, and the app exits. Test in Task 11.

---

## File map

```
package.json, turbo.json                         test task, lint runs depcruise
packages/config/dependency-cruiser.cjs           layer rules (R-002)
packages/config/test/                            rule tests + fixture trees
packages/kernel/src/                             ids, result, events, ports (R-001)
packages/api-contract/src/                       zod schemas: health, wire events, engine IPC, connection state, bridge
packages/adapters/driven/sqlite/                 @sb/sqlite: open, migrate, schemaVersion, outbox; drizzle/ migrations
packages/adapters/driven/github-octokit/         @sb/github-octokit: gh token + viewer check
packages/adapters/driving/http-api/              @sb/http-api: Hono server, auth, /health, /events
packages/api-client/src/                         @sb/api-client: getHealth, subscribe
apps/engine/src/                                 @sb/engine: event bus, github wait, catch-up, startEngine, main.ts, parent channel
apps/engine/build.mjs                            esbuild bundle + copy migrations
apps/desktop/src/main/                           launcher, supervisor, tray model, login item, app controller, index wiring
apps/desktop/src/preload/index.ts                SwitchboardBridge
apps/desktop/src/renderer/src/                   useEngineStatus, StatusView, App
apps/desktop/electron-builder.yml, resources/    packaging, tray icon
docs/adr/0001-better-sqlite3-native-builds.md    ADR
```

Test files sit next to their source as `*.test.ts(x)`. Each package's `package.json` has `"test": "vitest run"` and `"typecheck": "tsc --noEmit"`, plus a `tsconfig.json` extending `@sb/config/tsconfig.base.json`. Library packages set `"exports": { ".": "./src/index.ts" }`.

---

### Task 1: Kernel package and test runner

**Covers:** R-001, AC-001.1, AC-001.2 (dependencies half), R-003, AC-003.1

**Files:**

- Modify: `package.json` (add `"test": "turbo run test"`, devDependency `vitest`), `turbo.json` (add `"test": {}`)
- Create: `packages/kernel/package.json` (no `dependencies` field), `packages/kernel/tsconfig.json`, `packages/kernel/src/{ids,result,events,ports,index}.ts`
- Test: `packages/kernel/src/kernel.test.ts`

**Interfaces:**

- Produces (`@sb/kernel`):

  ```ts
  type WorkItemId = string & { readonly __brand: 'WorkItemId' }
  const WorkItemId: (raw: string) => WorkItemId
  type Sha = string & { readonly __brand: 'Sha' }
  const Sha: (raw: string) => Sha
  interface PrRef {
    readonly repo: string
    readonly number: number
  } // repo = "owner/name"
  type Side = 'LEFT' | 'RIGHT'
  interface FilePosition {
    readonly path: string
    readonly startLine: number
    readonly endLine: number
    readonly side: Side
  }
  interface DomainEvent<T extends string = string, P = unknown> {
    readonly type: T
    readonly occurredAt: string
    readonly payload: P
  }
  type Result<T, E> = { ok: true; value: T } | { ok: false; error: E }
  const ok: <T>(value: T) => Result<T, never>
  const err: <E>(error: E) => Result<never, E>
  interface Clock {
    now(): Date
  }
  interface IdGenerator {
    next(): string
  }
  interface Logger {
    info(msg: string, data?: object): void
    warn(msg: string, data?: object): void
    error(msg: string, data?: object): void
  }
  const systemClock: Clock
  const uuidGenerator: IdGenerator // globalThis.crypto.randomUUID(), no import
  ```

- [ ] **Step 1: Write the failing tests** in `kernel.test.ts`:
  - `exports shared types and ports`: build a `FilePosition` and a `PrRef`, call `ok(1)`, `err('x')`, `systemClock.now()` and `uuidGenerator.next()`. Assert `ok(1)` equals `{ ok: true, value: 1 }`, `err('x')` equals `{ ok: false, error: 'x' }`, `now()` is a `Date`, and two `next()` calls differ.
  - `has no runtime dependencies`: read `../package.json` and assert `dependencies` is undefined or empty.
- [ ] **Step 2: Run** `pnpm --filter @sb/kernel test`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** the files listed under Interfaces. They contain no imports except between the kernel's own files.
- [ ] **Step 4: Run** `pnpm test` from the root. Expected: Turborepo runs `@sb/kernel#test` and it passes.
- [ ] **Step 5: Verify AC-003.1.** Temporarily add `it('fails', () => expect(1).toBe(2))` and run `pnpm test`. Expected: non-zero exit. Remove the test.
- [ ] **Step 6: Commit** `Add kernel package and Vitest test task`.

### Task 2: Architecture rules with dependency-cruiser

**Covers:** R-002, AC-002.1, AC-002.2, AC-002.3, AC-001.2 (imports half), AC-004.6, AC-010.2, AC-016.6

**Files:**

- Create: `packages/config/dependency-cruiser.cjs`, `packages/config/test/rules.test.ts`, fixture trees under `packages/config/test/fixtures/`
- Modify: `packages/config/package.json` (devDeps `dependency-cruiser`, `vitest`; `test` script), root `package.json` lint script: `eslint . && depcruise apps packages --config packages/config/dependency-cruiser.cjs --exclude "fixtures|node_modules|dist|out"`

**Interfaces:**

- Produces: forbidden-rule names that later tasks' fixtures and reviewers rely on: `kernel-is-pure`, `domain-only-kernel`, `no-cross-context`, `application-boundary`, `adapter-isolation`, `adapter-no-context-internals`, `nothing-imports-engine`, `renderer-only-client`, `only-sqlite-touches-db`.

- [ ] **Step 1: Write the failing tests.** `rules.test.ts` runs `cruise()` from `dependency-cruiser` over one fixture tree per case, with the rule set loaded from `../dependency-cruiser.cjs` and `validate: true`. Each test asserts that `output.summary.violations` contains the named rule. The fixture trees mirror repo paths, for example `fixtures/domain-imports-node/packages/contexts/review/src/domain/x.ts` with `import 'node:fs'`. Rule regexes are unanchored (`(^|/)packages/contexts/…`) so fixtures match. One `it` per row:
  - `domain importing node built-in → domain-only-kernel`
  - `domain importing zod → domain-only-kernel`
  - `domain importing another context → no-cross-context`
  - `application importing outside its context → application-boundary`
  - `adapter importing another adapter → adapter-isolation`
  - `adapter importing context domain internals → adapter-no-context-internals`
  - `package importing apps/engine → nothing-imports-engine`
  - `renderer importing kernel → renderer-only-client`
  - `kernel importing node built-in → kernel-is-pure`
  - `non-sqlite package importing drizzle-orm → only-sqlite-touches-db`
  - `allowed: renderer importing api-client has no violations`
- [ ] **Step 2: Run** `pnpm --filter @sb/config test`. Expected: FAIL, config missing.
- [ ] **Step 3: Implement** `dependency-cruiser.cjs` with those `forbidden` rules (severity `error`; set `options.tsPreCompilationDeps: true`). Rule semantics:
  - `kernel-is-pure`: no core modules and nothing outside `packages/kernel`.
  - `domain-only-kernel`: no core modules, no `node_modules`, and no workspace path except `packages/kernel` and its own domain folder.
  - `no-cross-context`: `contexts/([^/]+)` may not import `contexts/(?!$1)`.
  - `application-boundary`: only its own `domain|application|ports` and `packages/kernel`.
  - `adapter-isolation`: an adapter may not import a different adapter folder.
  - `adapter-no-context-internals`: no `contexts/*/src/(domain|application)/`.
  - `nothing-imports-engine`: anything outside `apps/engine` importing `apps/engine`.
  - `renderer-only-client`: `apps/desktop/src/renderer` may import from `packages/` only `api-client|api-contract`, and nothing from `apps/`.
  - `only-sqlite-touches-db`: `drizzle-orm|better-sqlite3` imported from outside `packages/adapters/driven/sqlite`.
- [ ] **Step 4: Run** `pnpm --filter @sb/config test`, then `pnpm lint`. Expected: tests PASS; lint exits 0 on the real repo.
- [ ] **Step 5: Verify AC-002.3.** Add `import '../../../../engine/src/main'` to `apps/desktop/src/renderer/src/main.tsx` (after Task 10 exists, or point it at any file under `apps/engine`) and run `pnpm lint`. Expected: non-zero exit naming `nothing-imports-engine`. Revert.
- [ ] **Step 6: Commit** `Enforce architecture rules with dependency-cruiser`.

### Task 3: API contract package

**Covers:** AC-007.5, AC-009.3 (schema side)

**Files:**

- Create: `packages/api-contract/{package.json,tsconfig.json}` (dep `zod`), `src/{health,wire-events,engine-ipc,connection-state,bridge,index}.ts`
- Test: `packages/api-contract/src/contract.test.ts`

**Interfaces:**

- Produces (`@sb/api-contract`, each schema with its `z.infer` type of the same name minus `Schema`):

  ```ts
  const HEALTH_PATH = '/health',
    EVENTS_PATH = '/events'
  GhAuthFailureReasonSchema = z.enum(['gh not installed', 'gh not logged in', 'token rejected'])
  HealthSchema = z.object({
    version: z.string(),
    db: z.object({ status: z.literal('ok'), schemaVersion: z.number().int().nonnegative() }),
    github: z.object({ login: z.string() }),
    lastCatchUpAt: z.iso.datetime().nullable()
  })
  WireEventSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('engine.health'), health: HealthSchema })
  ])
  EngineToMainSchema = z.discriminatedUnion('type', [
    z.object({
      type: z.literal('ready'),
      port: z.number().int(),
      token: z.string(),
      login: z.string()
    }),
    z.object({ type: z.literal('waiting-for-github'), nextRetryInMs: z.number().int() }),
    z.object({ type: z.literal('gh-auth-failed'), reason: GhAuthFailureReasonSchema })
  ])
  MainToEngineSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('resume') }),
    z.object({ type: z.literal('retry-now') })
  ])
  ConnectionStateSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('starting') }),
    z.object({
      kind: z.literal('running'),
      port: z.number().int(),
      token: z.string(),
      login: z.string()
    }),
    z.object({ kind: z.literal('waiting') }),
    z.object({ kind: z.literal('error'), reason: z.string() })
  ])
  interface SwitchboardBridge {
    getState(): Promise<ConnectionState>
    onState(cb: (s: ConnectionState) => void): () => void
    retry(): void
  }
  ```

- [ ] **Step 1: Write the failing tests:** `health event round-trips` (a valid `engine.health` event parses; one missing `db.schemaVersion` fails), `engine IPC rejects unknown message type`, `gh-auth-failed accepts exactly the three reasons`.
- [ ] **Step 2: Run** `pnpm --filter @sb/api-contract test`. Expected: FAIL.
- [ ] **Step 3: Implement** the schemas above.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add API contract package`.

### Task 4: SQLite adapter with migrations and outbox

**Covers:** AC-004.2, AC-004.3, AC-004.4, AC-004.5, AC-004.6 (sole importer), AC-004.8 (tests half), AC-005.1

**Files:**

- Create: `packages/adapters/driven/sqlite/{package.json,tsconfig.json,drizzle.config.ts}` (deps `drizzle-orm`, `better-sqlite3`, `@sb/kernel`; devDeps `drizzle-kit`, `@types/better-sqlite3`, `vitest`; script `"db:generate": "drizzle-kit generate"`), `src/{schema,database,outbox,index}.ts`, generated `drizzle/0000_*.sql` and `drizzle/meta/`
- Test: `src/database.test.ts`, `src/outbox.test.ts`, fixture `test/fixtures/broken-migrations/` (a copy of the real `0000` plus a `0001` with invalid SQL and a matching journal)

**Interfaces:**

- Consumes: `DomainEvent`, `Clock` from `@sb/kernel`.
- Produces (`@sb/sqlite`):
  ```ts
  interface Db {
    transaction<T>(fn: () => T): T
    close(): void
  }
  function openDatabase(file: string): Db // WAL mode
  function migrate(db: Db, migrationsFolder: string): void // drizzle better-sqlite3 migrator; throws on failure
  function schemaVersion(db: Db): number // rows in __drizzle_migrations, 0 if absent
  const migrationsFolder: string // absolute path to this package's drizzle/
  interface StoredEvent extends DomainEvent {
    readonly seq: number
  }
  interface Outbox {
    append(event: DomainEvent): void // call inside db.transaction
    pending(): StoredEvent[] // undelivered, ascending seq
    markDelivered(seq: number): void
  }
  function createOutbox(db: Db, clock: Clock): Outbox
  ```
- Outbox table (`schema.ts`): `outbox(seq integer primary key autoincrement, type text not null, occurred_at text not null, payload text not null /* JSON */, delivered_at text)`.

- [ ] **Step 1: Write the failing tests** (temporary directory per test):
  - `database.test.ts`:
    - `applies pending migrations`: open a fresh file, `migrate`, then assert `schemaVersion` is 1 and the `outbox` table exists.
    - `leaves an up-to-date database untouched`: migrate, insert an outbox row, migrate again; the row count and `schemaVersion` are unchanged.
    - `failed migration keeps previous schema version`: migrate with the real folder, then `migrate` with the broken fixture throws and `schemaVersion` is still 1.
    - `creates only the outbox table`: `sqlite_master` tables, excluding `sqlite_%` and `__drizzle_migrations`, equal `['outbox']`.
    - `loads better-sqlite3 in plain Node`: `process.versions.electron` is undefined and `openDatabase` succeeds.
  - `outbox.test.ts`:
    - `rolled-back event is never pending`: `db.transaction(() => { outbox.append(e); throw new Error() })` throws, and `pending()` is `[]`.
    - `pending returns committed events in seq order`.
    - `markDelivered removes from pending`.
- [ ] **Step 2: Run** `pnpm --filter @sb/sqlite test`. Expected: FAIL.
- [ ] **Step 3: Implement** `schema.ts`, then run `pnpm --filter @sb/sqlite db:generate` to produce `drizzle/0000_*.sql`, then `database.ts` and `outbox.ts`. `transaction` wraps better-sqlite3's `db.transaction(fn)()`. Drizzle queries go through the same connection, so they take part in it.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add SQLite adapter with migrations and outbox`.

### Task 5: Engine package and event bus

**Covers:** AC-005.2, AC-005.3, AC-005.4

**Files:**

- Create: `apps/engine/{package.json,tsconfig.json}` (deps `@sb/kernel`, `@sb/api-contract`, `@sb/sqlite`; devDep `vitest`), `apps/engine/src/{event-bus,logger}.ts`
- Test: `apps/engine/src/event-bus.test.ts`

**Interfaces:**

- Consumes: `Outbox`, `StoredEvent`, `openDatabase`, `migrate`, `createOutbox`, `migrationsFolder` from `@sb/sqlite`; `Logger` from `@sb/kernel`.
- Produces:

  ```ts
  type EventHandler = (event: StoredEvent) => void | Promise<void>
  interface EventBus {
    subscribe(handler: EventHandler): () => void
    deliverPending(): Promise<void>
  }
  function createEventBus(outbox: Outbox, logger: Logger): EventBus
  function createFileLogger(file: string): Logger // JSON lines, appends, mkdir -p
  ```

  `deliverPending` loops over `outbox.pending()`. For each event it awaits every handler in subscription order, catches and logs each handler's error, then calls `markDelivered(seq)`. Calls that overlap are serialized.

- [ ] **Step 1: Write the failing tests** against a real temp database:
  - `delivers events in commit order`: append A, B, C in three transactions; the handler records `['A','B','C']`.
  - `delivers events left over from a previous run`: append with bus 1 without delivering, close, reopen the file with bus 2, `deliverPending`; the handler receives the event.
  - `a throwing subscriber does not block others`: handler 1 throws on A; handler 2 receives A and B; the logger's `error` was called once.
  - `concurrent deliverPending calls deliver each event once`.
- [ ] **Step 2: Run** `pnpm --filter @sb/engine test`. Expected: FAIL.
- [ ] **Step 3: Implement** `event-bus.ts` and `logger.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add engine event bus over the outbox`.

### Task 6: GitHub login check adapter

**Covers:** AC-006.1 (check side), AC-006.2 (classification), AC-006.5 (adapter keeps the token), Review Focus 2

**Files:**

- Create: `packages/adapters/driven/github-octokit/{package.json,tsconfig.json}` (deps `@octokit/core`, `@sb/kernel`), `src/{gh-login,index}.ts`
- Test: `src/gh-login.test.ts`

**Interfaces:**

- Consumes: `Result`, `ok`, `err` from `@sb/kernel`.
- Produces (`@sb/github-octokit`):

  ```ts
  type GhAuthFailureReason = 'gh not installed' | 'gh not logged in' | 'token rejected'
  type GitHubCheckFailure = GhAuthFailureReason | 'unreachable'
  interface GitHubSession {
    readonly login: string
    readonly octokit: Octokit
  } // token never exposed
  type ExecGh = (args: string[]) => Promise<{ code: number; stdout: string }> // rejects with { code: 'ENOENT' } if gh is missing
  function createGitHubLoginCheck(deps?: {
    exec?: ExecGh
    fetch?: typeof fetch
  }): () => Promise<Result<GitHubSession, GitHubCheckFailure>>
  ```

  Classification:
  - exec rejects with `ENOENT` → `gh not installed`.
  - Non-zero exit or empty trimmed stdout → `gh not logged in`.
  - GraphQL `query { viewer { login } }` returns HTTP 401 → `token rejected`.
  - Any network error, or a 5xx → `unreachable`.

- [ ] **Step 1: Write the failing tests** with a fake `exec` and fake `fetch`:
  - `valid token returns viewer login`
  - `missing gh → gh not installed`
  - `gh exit 1 → gh not logged in`
  - `GitHub 401 → token rejected`
  - `network error → unreachable`
  - `GitHub 503 → unreachable`
  - `trims trailing newline from gh token`: the fake fetch asserts the header is `token gho_abc`, not `token gho_abc\n`.
  - `session does not expose the token`: `JSON.stringify(Object.keys(session))` doesn't contain `token`.
- [ ] **Step 2: Run** `pnpm --filter @sb/github-octokit test`. Expected: FAIL.
- [ ] **Step 3: Implement** `gh-login.ts`. The default `exec` uses `execFile('gh', ['auth', 'token'])`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add GitHub login check adapter`.

### Task 7: Wait for GitHub with backoff

**Covers:** AC-006.6, AC-006.7, AC-006.8 (engine side)

**Files:**

- Create: `apps/engine/src/github-wait.ts`
- Test: `apps/engine/src/github-wait.test.ts`

**Interfaces:**

- Consumes: `GitHubCheckFailure`, `GhAuthFailureReason` from `@sb/github-octokit`.
- Produces:

  ```ts
  const RETRY_DELAYS_MS = [5_000, 10_000, 30_000] as const,
    STEADY_DELAY_MS = 60_000
  interface Waker {
    sleep(ms: number): Promise<void>
    wake(): void
  } // wake resolves the current sleep early
  function createWaker(): Waker
  function waitForGitHub<T>(
    check: () => Promise<Result<T, GitHubCheckFailure>>,
    opts: { waker: Waker; onWaiting: (nextRetryInMs: number) => void }
  ): Promise<Result<T, GhAuthFailureReason>> // loops while 'unreachable'; never resolves with 'unreachable'
  ```

- [ ] **Step 1: Write the failing tests** using a fake waker that records `sleep` arguments and resolves immediately:
  - `retries after 5s, 10s, 30s then every 60s`: the check returns `unreachable` six times, then succeeds. Sleeps are `[5000, 10000, 30000, 60000, 60000, 60000]`, `onWaiting` is called six times with the same values, and the result is ok.
  - `returns gh-auth failure without waiting`: `token rejected` on the first call returns that error with no sleeps.
  - `wake skips the current wait`: with the real `createWaker`, `wake()` during `sleep(60_000)` resolves within 50 ms.
- [ ] **Step 2: Run** `pnpm --filter @sb/engine test`. Expected: FAIL.
- [ ] **Step 3: Implement** `github-wait.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add GitHub wait with backoff`.

### Task 8: HTTP and WebSocket API adapter

**Covers:** R-007, AC-007.1, AC-007.3, AC-007.4, R-008, AC-008.1, AC-009.1, AC-009.3, Review Focus 1

**Files:**

- Create: `packages/adapters/driving/http-api/{package.json,tsconfig.json}` (deps `hono`, `@hono/node-server`, `@hono/node-ws`, `@sb/api-contract`, `@sb/kernel`), `src/{server,index}.ts`
- Test: `src/server.test.ts`

**Interfaces:**

- Consumes: `Health`, `WireEvent`, `WireEventSchema`, `HEALTH_PATH`, `EVENTS_PATH` from `@sb/api-contract`; `Logger` from `@sb/kernel`.
- Produces (`@sb/http-api`):

  ```ts
  interface HttpApi {
    readonly port: number
    broadcast(event: WireEvent): void
    close(): Promise<void>
  }
  function startHttpApi(opts: {
    token: string
    getHealth: () => Health
    logger: Logger
  }): Promise<HttpApi>
  ```
  - Listens on `127.0.0.1` with port `0`.
  - Middleware order: CORS (`origin: '*'`, `allowHeaders: ['Authorization']`, `OPTIONS` answered without auth), then the token check (`Authorization: Bearer <token>`, or the `?token=` query on `EVENTS_PATH` only, otherwise 401), then the Host check (`127.0.0.1:<port>` or `localhost:<port>`, otherwise 403).
  - `broadcast` parses with `WireEventSchema` before sending; on a parse failure it throws.

- [ ] **Step 1: Write the failing tests** against a started server, with raw `fetch` and Node's global `WebSocket`:
  - `binds to 127.0.0.1 on an OS-chosen port`: the server address is `127.0.0.1` and `port > 0`. Two servers get different ports.
  - `GET /health without token → 401`, `with wrong token → 401`, `WebSocket upgrade without token → 401` (the upgrade fails; assert the HTTP status with `http.request` and an `Upgrade` header).
  - `correct token with Host evil.com:<port> → 403` for both HTTP and the upgrade (send the request through `http.request` so `Host` can be set).
  - `GET /health returns version, db status and login`: 200, and the body parses with `HealthSchema` and equals `getHealth()`.
  - `OPTIONS preflight without token → 204 with CORS headers`.
  - `connected client receives broadcast events`: open `ws://127.0.0.1:<port>/events?token=…`, call `broadcast(healthEvent)`, and the received JSON equals it.
  - `broadcast rejects events that do not match the contract`.
- [ ] **Step 2: Run** `pnpm --filter @sb/http-api test`. Expected: FAIL.
- [ ] **Step 3: Implement** `server.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add localhost HTTP and WebSocket API adapter`.

### Task 9: Catch-up runner

**Covers:** AC-015.4, AC-015.5, Review Focus 3

**Files:**

- Create: `apps/engine/src/catch-up.ts`
- Test: `apps/engine/src/catch-up.test.ts`

**Interfaces:**

- Produces:

  ```ts
  interface CatchUpJob {
    readonly name: string
    run(): Promise<void>
  }
  interface CatchUp {
    register(job: CatchUpJob): void
    run(): Promise<void>
  }
  function createCatchUp(logger: Logger): CatchUp
  ```

  `run` executes the jobs one at a time in registration order, logging a failure and continuing. A `run` called while another is in progress resolves after one more full pass, and only one extra pass is queued however many calls arrive.

- [ ] **Step 1: Write the failing tests:**
  - `runs jobs one at a time in registration order`: each job records its start and end; the record is `A+,A-,B+,B-,C+,C-`.
  - `a failing job is logged and later jobs still run`.
  - `triggers during a run coalesce into one more pass`: three `run()` calls during a slow pass give exactly 2 passes.
- [ ] **Step 2: Run** `pnpm --filter @sb/engine test`. Expected: FAIL.
- [ ] **Step 3: Implement** `catch-up.ts`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add catch-up runner`.

### Task 10: Engine composition root and bundle

**Covers:** AC-003.2, AC-004.1, AC-004.2 (before API), AC-004.4 (exit), AC-006.1, AC-006.2 (exit before API), AC-006.5, AC-006.6 (no API, waiting reported), AC-006.7, AC-006.8 (resume and retry-now), AC-007.2, AC-009.2, AC-010.3, AC-015.1, AC-015.2, AC-015.3

**Files:**

- Create: `apps/engine/src/{engine,parent-channel,main}.ts`, `apps/engine/build.mjs`
- Modify: `apps/engine/package.json` (deps `@sb/http-api`, `@sb/github-octokit`; devDep `esbuild`; scripts `"build": "node build.mjs"`, `"dev": "node build.mjs --watch"`), `turbo.json` (`dev` gets `"dependsOn": ["^build"]`)
- Test: `apps/engine/src/engine.test.ts`

**Interfaces:**

- Consumes: Tasks 4–9.
- Produces:
  ```ts
  interface ParentChannel {
    send(msg: EngineToMain): void
    onMessage(cb: (msg: MainToEngine) => void): void
  }
  function createParentChannel(): ParentChannel // process.parentPort (utilityProcess) → process.send (fork) → no-op; validates with the schemas
  interface EngineOptions {
    dataDir: string
    version: string
    migrationsFolder: string
    channel: ParentChannel
    checkGitHub: () => Promise<Result<GitHubSession, GitHubCheckFailure>>
    waker?: Waker
    catchUpJobs?: CatchUpJob[] // production passes none
  }
  type StartResult =
    { ok: true; engine: RunningEngine } | { ok: false; reason: GhAuthFailureReason }
  interface RunningEngine {
    readonly port: number
    stop(): Promise<void>
  }
  function startEngine(opts: EngineOptions): Promise<StartResult> // throws if migration fails
  const EXIT_GH_AUTH = 78
  ```
- Startup order in `startEngine`:
  1. `mkdir dataDir`, then the logger at `dataDir/logs/engine.log`.
  2. `openDatabase(dataDir/switchboard.db)`, then `migrate`.
  3. `bus.deliverPending()`.
  4. `waitForGitHub`, with `onWaiting` sending `waiting-for-github`. On failure, send `gh-auth-failed` and return `{ ok: false }`.
  5. Generate the token: `randomBytes(32).toString('hex')`.
  6. `startHttpApi`.
  7. Write `dataDir/engine.json` as `{ port, token }` with `mode: 0o600`.
  8. Send `ready` with `{ port, token, login }`.
  9. `catchUp.run()`, then set `lastCatchUpAt` and `broadcast` `engine.health`.
- `channel.onMessage`: `resume` → `waker.wake()` and `catchUp.run()` (+ broadcast); `retry-now` → `waker.wake()`.
- `main.ts`: reads `SB_DATA_DIR` and `SB_APP_VERSION` from env, uses `migrationsFolder = join(__dirname, 'migrations')`, and calls `createGitHubLoginCheck()`. Exit codes: `{ ok: false }` → `process.exit(EXIT_GH_AUTH)`; a thrown error → log and `process.exit(1)`.
- `build.mjs`: esbuild `src/main.ts` → `dist/main.cjs` (`platform: 'node'`, `format: 'cjs'`, `target: 'node22'`, `external: ['better-sqlite3']`), then copy `packages/adapters/driven/sqlite/drizzle` → `dist/migrations`. `--watch` uses an esbuild context.

- [ ] **Step 1: Write the failing tests** in `engine.test.ts`. Each uses a temp `dataDir`, a recording fake channel, a fake waker and a fake `checkGitHub` (unless stated otherwise):
  - `runs in plain Node`: `process.versions.electron` is undefined.
  - `creates the database in the data dir and migrates before serving`: after start, `switchboard.db` exists in `dataDir`, and `GET /health` shows `schemaVersion: 1`.
  - `migration failure throws before any ready message`: point `migrationsFolder` at the Task 4 broken fixture; the call rejects and the channel received no `ready`.
  - `valid login: ready message and /health login`: the channel got `ready` with `login: 'octocat'`, and `/health` `github.login` is `'octocat'`.
  - `gh-auth failure: no API and reason reported`: the check returns `token rejected`; the result is `{ ok: false, reason: 'token rejected' }`, the channel got `gh-auth-failed`, and `engine.json` doesn't exist.
  - `unreachable: reports waiting, then serves once reachable`: the check returns `unreachable` twice, then ok. The channel got two `waiting-for-github` messages before `ready`.
  - `retry-now and resume wake the GitHub wait`: with the real `createWaker`, `unreachable` once, then ok; sending `retry-now` after the first `waiting-for-github` gives `ready` within 200 ms. Repeat with `resume`.
  - `writes engine.json with port and a fresh token`: it parses to `{ port, token }`, `port` matches the API, and two starts give different tokens. On non-Windows, `stat.mode & 0o777` is `0o600`.
  - `gh token never leaves the engine`: use the real `createGitHubLoginCheck` with fake exec `gho_SECRET123` and a fake fetch. Grep every file under `dataDir` (database included), the `/health` body, and every channel message: none contains `gho_SECRET123`.
  - `runs catch-up jobs after the API is serving`: a job that calls `GET /health` succeeds, and a WebSocket client receives an `engine.health` event with a non-null `lastCatchUpAt`.
  - `resume runs catch-up again`: send `resume`; the job count is 2 and a second health event arrives.
  - `production main registers no catch-up jobs`: a static check that `main.ts` passes no `catchUpJobs`. Assert by reading the source and checking it doesn't contain `catchUpJobs`.
- [ ] **Step 2: Run** `pnpm --filter @sb/engine test`. Expected: FAIL.
- [ ] **Step 3: Implement** `parent-channel.ts`, `engine.ts`, `main.ts` and `build.mjs`.
- [ ] **Step 4: Run** `pnpm --filter @sb/engine test`, then `pnpm --filter @sb/engine build`. Expected: tests PASS; `apps/engine/dist/main.cjs` and `dist/migrations/` exist. Add `dist/` to the engine's lint and format ignores if they aren't already covered (root `.gitignore` already ignores `dist/`).
- [ ] **Step 5: Commit** `Add engine composition root and bundle`.

### Task 11: Engine launcher and supervisor in Electron main

**Covers:** AC-010.1 (packaged launcher path), AC-010.4, R-011, AC-011.1, AC-011.2, AC-011.3, AC-011.4 (supervisor), Review Focus 4, Review Focus 5

**Files:**

- Create: `apps/desktop/src/main/{engine-launcher,supervisor}.ts`
- Modify: `apps/desktop/package.json` (deps `@sb/api-contract`; devDeps `vitest`, `@sb/engine: workspace:*` for build order only; `test` script)
- Test: `apps/desktop/src/main/supervisor.test.ts`

**Interfaces:**

- Consumes: `EngineToMain`, `MainToEngine`, `ConnectionState`, `EngineToMainSchema` from `@sb/api-contract`.
- Produces:
  ```ts
  interface EngineHandle {
    onMessage(cb: (m: EngineToMain) => void): void
    onExit(cb: (code: number) => void): void
    send(m: MainToEngine): void
    kill(): void
  }
  function launchEngine(opts: {
    entry: string
    env: Record<string, string>
    packaged: boolean
  }): EngineHandle
  // packaged: utilityProcess.fork(entry, [], { env, serviceName: 'Switchboard Engine' })
  // dev: child_process.fork(entry, [], { env, execPath: 'node', stdio: 'inherit' })
  interface Supervisor {
    start(): void
    retry(): void
    resume(): void
    stop(): Promise<void>
    readonly state: ConnectionState
  }
  function createSupervisor(deps: {
    launch: () => EngineHandle
    now: () => number
    onState: (s: ConnectionState) => void
  }): Supervisor
  const RESTART_LIMIT = 3,
    RESTART_WINDOW_MS = 60_000
  const CRASH_REASON = 'Engine stopped after repeated crashes'
  ```
- Transitions:

  | Event                              | Result                                                                                        |
  | ---------------------------------- | --------------------------------------------------------------------------------------------- |
  | `start`                            | `starting`                                                                                    |
  | `ready` message                    | `running`                                                                                     |
  | `waiting-for-github` message       | `waiting`                                                                                     |
  | `gh-auth-failed` message           | remember the reason; on exit → `error { reason }`, no restart                                 |
  | other exit while not stopping      | restart if fewer than 3 restarts in the last 60 s, otherwise `error { reason: CRASH_REASON }` |
  | `retry` in `error`                 | clear restart history, `start`                                                                |
  | `retry` in `waiting`               | send `retry-now`                                                                              |
  | `retry` in other states            | ignored                                                                                       |
  | `resume` in `error`                | `retry`                                                                                       |
  | `resume` in `running` or `waiting` | send `resume`                                                                                 |
  | `resume` in `starting`             | ignored                                                                                       |
  | `stop`                             | mark stopping, `kill`, resolve on exit                                                        |

- [ ] **Step 1: Write the failing tests** with a fake `launch` that returns controllable handles and a fake clock:
  - `ready message → running state`
  - `waiting message → waiting state, and retry sends retry-now`
  - `unexpected exit restarts the engine`
  - `fourth crash within 60s → error, no relaunch`: three crashes cause three relaunches; the fourth sets `error` with `CRASH_REASON` and the launch count stays 4.
  - `crashes spread over more than 60s keep restarting`
  - `gh-auth failure → error with reason, no restart`
  - `retry from error relaunches`, `resume from error relaunches`
  - `resume while running sends resume to the engine`
  - `retry or resume while starting launches nothing`
  - `stop while starting or waiting does not restart`: `stop()`, then the handle exits; the launch count is unchanged and `stop` resolves.
- [ ] **Step 2: Run** `pnpm --filter @sb/desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement** `supervisor.ts` and `engine-launcher.ts`. The launcher has no unit test; Task 14's manual checks M1 and M2 cover it.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Add engine launcher and supervisor`.

### Task 12: Tray, window lifecycle, start at login and single instance

**Covers:** R-012, AC-012.1–AC-012.6, R-013, AC-013.1–AC-013.6, R-014, AC-014.1, AC-011.4 (wake wiring)

**Files:**

- Create: `apps/desktop/src/main/{tray-model,login-item,app-controller}.ts`, `apps/desktop/resources/tray.png` (32×32 PNG glyph)
- Modify: `apps/desktop/src/main/index.ts` (replace the `window-all-closed` quit with controller wiring)
- Test: `apps/desktop/src/main/tray-model.test.ts`, `login-item.test.ts`, `app-controller.test.ts`

**Interfaces:**

- Produces:
  ```ts
  type TrayItemId = 'open' | 'start-at-login' | 'retry' | 'retry-now' | 'quit'
  interface TrayItem {
    id: TrayItemId
    label: string
    checked?: boolean
  }
  function trayMenu(state: ConnectionState, startAtLogin: boolean): TrayItem[]
  //   always: Open Switchboard, Start at login (checkbox), Quit; error adds 'Retry'; waiting adds 'Retry now'
  function trayTooltip(state: ConnectionState): string
  //   running: `Switchboard — signed in as ${login}`; starting: 'Switchboard — starting'
  //   waiting: 'Switchboard — waiting for GitHub'; error: `Switchboard — ${reason}`
  interface Settings {
    startAtLogin?: boolean
  } // userData/settings.json
  function effectiveStartAtLogin(settings: Settings, isPackaged: boolean): boolean // packaged && (settings.startAtLogin ?? true)
  function launchedAtLogin(argv: string[], wasOpenedAtLogin: boolean): boolean // argv includes '--hidden' || wasOpenedAtLogin
  interface ControllerDeps {
    window: { show(): void; hide(): void; focus(): void }
    tray: { render(items: TrayItem[], tooltip: string): void }
    loginItem: { set(enabled: boolean): void } // setLoginItemSettings({ openAtLogin, args: ['--hidden'], openAsHidden: true })
    settings: { read(): Settings; write(s: Settings): void }
    supervisor: Supervisor
    sendStateToRenderer(s: ConnectionState): void
    isPackaged: boolean
    launchedAtLogin: boolean
    exit(): void
  }
  interface AppController {
    init(): void
    onState(s: ConnectionState): void
    onWindowClose(): 'hide' | 'allow'
    onTrayClick(): void
    onMenu(id: TrayItemId): void
    onSecondInstance(): void
    onResume(): void
    quit(): Promise<void>
  }
  function createAppController(deps: ControllerDeps): AppController
  ```
- `index.ts` wiring:
  - `app.requestSingleInstanceLock()` returns false → `app.quit()`.
  - `second-instance` → `onSecondInstance`.
  - `BrowserWindow({ show: false })`, shown after `ready-to-show` unless `launchedAtLogin`.
  - `close` event: `preventDefault()` when `onWindowClose()` returns `'hide'`.
  - `powerMonitor.on('resume')` → `onResume`.
  - `ipcMain.handle('engine:get-state')`, `ipcMain.on('engine:retry')` → `onMenu('retry')`.
  - `before-quit` → `preventDefault`, then await `quit()`, then `app.exit()`.
  - Engine entry: `join(app.getAppPath(), '../engine/dist/main.cjs')` in dev and `join(app.getAppPath(), 'engine/main.cjs')` when packaged. Env passed: `SB_DATA_DIR = app.getPath('userData')` and `SB_APP_VERSION = app.getVersion()`.

- [ ] **Step 1: Write the failing tests:**
  - `tray-model.test.ts`:
    - `running menu has Open, Start at login, Quit`
    - `error menu adds Retry`
    - `waiting menu adds Retry now`
    - `tooltip per state` (all four strings exactly as above)
  - `login-item.test.ts`:
    - `first packaged run defaults to start at login`
    - `dev never starts at login`
    - `stored false stays false`
    - `--hidden or wasOpenedAtLogin means launched at login`
  - `app-controller.test.ts` (fakes for every dependency):
    - `init registers the login item on first packaged run and checks the box`
    - `init in dev does not register`
    - `unchecking start at login unregisters and persists false`
    - `checking start at login registers again`
    - `launched at login keeps the window hidden`
    - `manual launch shows the window`
    - `closing the window hides it while the supervisor keeps running`: `onWindowClose()` returns `'hide'` and `supervisor.stop` isn't called.
    - `tray click and Open show and focus the window`
    - `Quit stops the supervisor then exits`
    - `second instance shows and focuses the window`
    - `resume forwards to the supervisor`
    - `state change re-renders tray and notifies the renderer`
    - `Retry and Retry now menu items call supervisor.retry`
- [ ] **Step 2: Run** `pnpm --filter @sb/desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement** `tray-model.ts`, `login-item.ts` and `app-controller.ts`, then wire `index.ts`. Electron calls stay in `index.ts`; the controller imports no `electron`.
- [ ] **Step 4: Run** `pnpm --filter @sb/desktop test`, then `pnpm --filter @sb/desktop typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Add tray, window lifecycle, start at login and single instance`.

### Task 13: API client, preload bridge and status window

**Covers:** R-016, AC-016.1–AC-016.5, AC-016.7, AC-011.5, AC-008.1 (client side)

**Files:**

- Create: `packages/api-client/{package.json,tsconfig.json}` (dep `@sb/api-contract`), `packages/api-client/src/{client,index}.ts`, `apps/desktop/src/renderer/src/{engine-status.ts,StatusView.tsx,App.tsx}`
- Modify: `apps/desktop/src/preload/index.ts`, `apps/desktop/src/renderer/src/main.tsx` (render `<App />`), `apps/desktop/src/renderer/index.html` (CSP adds `connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*`), `apps/desktop/package.json` (deps `@sb/api-client`; devDeps `jsdom`, `@testing-library/react`)
- Test: `packages/api-client/src/client.test.ts`, `apps/desktop/src/preload/preload.test.ts`, `apps/desktop/src/renderer/src/engine-status.test.tsx`, `apps/desktop/src/renderer/src/StatusView.test.tsx` (renderer tests start with `/** @vitest-environment jsdom */`)

**Interfaces:**

- Consumes: `SwitchboardBridge`, `ConnectionState`, `Health`, `WireEvent` from `@sb/api-contract`; `startHttpApi` from `@sb/http-api` (client tests only, as a devDependency of `@sb/api-client`).
- Produces:

  ```ts
  // @sb/api-client
  interface ApiClient {
    getHealth(): Promise<Health>
    subscribe(onEvent: (e: WireEvent) => void, onClose?: () => void): () => void
  }
  function createApiClient(conn: { port: number; token: string }): ApiClient
  //   fetch http://127.0.0.1:<port>/health with Authorization: Bearer; WebSocket ws://127.0.0.1:<port>/events?token=; validates with the schemas
  // preload: contextBridge.exposeInMainWorld('switchboard', bridge: SwitchboardBridge) — keys exactly getState, onState, retry
  // renderer
  type EngineView =
    | { kind: 'starting' }
    | { kind: 'waiting' }
    | { kind: 'error'; reason: string }
    | { kind: 'connected'; health: Health }
    | { kind: 'reconnecting' }
  function useEngineStatus(
    bridge: SwitchboardBridge,
    makeClient?: typeof createApiClient
  ): EngineView
  function StatusView(props: { view: EngineView; onRetry: () => void }): JSX.Element
  ```
  - Copy: `Starting engine…`, `Waiting for GitHub` + button `Retry now`, error shows `reason` + button `Retry`, connected shows `Connected`, `Database: schema v{n}` and `GitHub: {login}`, and reconnecting shows `Reconnecting…`.
  - On each `running` state with a new `port` or `token`, the hook closes the old subscription and builds a new client.

- [ ] **Step 1: Write the failing tests:**
  - `client.test.ts` (against a real `startHttpApi`):
    - `getHealth returns parsed health`
    - `subscribe receives broadcast events`
    - `getHealth rejects on 401 with a wrong token`
  - `preload.test.ts` (`vi.mock('electron')` capturing `exposeInMainWorld`):
    - `exposes only getState, onState and retry under 'switchboard'`
    - `retry sends engine:retry`
  - `engine-status.test.tsx` (fake bridge, fake client factory):
    - `running state fetches health and shows connected`
    - `health event updates the view without reload`
    - `new port and token after restart creates a new client and closes the old one`
    - `waiting state maps to waiting`
    - `error state maps to error with reason`
  - `StatusView.test.tsx`:
    - `connected shows connection, schema version and login`: text `Connected`, `Database: schema v1`, `GitHub: octocat`.
    - `error shows reason and Retry button that calls onRetry`
    - `waiting shows Waiting for GitHub and Retry now that calls onRetry`
- [ ] **Step 2: Run** `pnpm --filter @sb/api-client test`, then `pnpm --filter @sb/desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement** the client, preload, hook, `StatusView`, `App` (`useEngineStatus(window.switchboard)` → `StatusView` with `onRetry={() => window.switchboard.retry()}`) and the CSP change. Declare `window.switchboard: SwitchboardBridge` in a renderer `env.d.ts`.
- [ ] **Step 4: Run** both test commands, then `pnpm lint`. Expected: PASS. depcruise confirms the renderer imports only the client packages.
- [ ] **Step 5: Commit** `Add API client, preload bridge and engine status window`.

### Task 14: Packaging, ADR and Windows verification

**Covers:** AC-004.7, AC-004.8 (after-packaging half), AC-010.1, AC-013.1, AC-013.5, AC-014.1, and the end-to-end checks for AC-010.4, AC-011.5, AC-012.\*, AC-016.\*

**Files:**

- Create: `apps/desktop/electron-builder.yml`, `docs/adr/0001-better-sqlite3-native-builds.md`
- Modify: `apps/desktop/package.json` (dep `better-sqlite3`, so electron-builder packs and rebuilds it; devDep `electron-builder`; script `"package": "electron-vite build && electron-builder --dir && pnpm rebuild better-sqlite3"`), `README.md` scripts table (add `pnpm --filter @sb/desktop package`)

**Interfaces:**

- `electron-builder.yml`:
  - `appId: dev.switchboard.app`, `productName: Switchboard`, `directories.output: dist`.
  - `files: ['out/**', { from: '../engine/dist', to: 'engine' }, 'resources/**']`.
  - `asarUnpack: ['**/node_modules/better-sqlite3/**']`, `npmRebuild: true`.
- The final `pnpm rebuild better-sqlite3` restores the Node build that electron-builder's rebuild replaced in place, which keeps AC-004.8 true after packaging.
- ADR content:
  - Context: one installed binary can't serve both runtimes.
  - Decision: Node build on install; Electron rebuild at packaging time through electron-builder; restore afterwards.
  - Consequences: dev never exercises `utilityProcess`. Packaging needs the platform's native build tools when no Electron prebuild exists. If electron-builder can't collect pnpm's dependencies, fall back to `node-linker=hoisted` in `apps/desktop/.npmrc`.

- [ ] **Step 1: Write the ADR** and `electron-builder.yml`, and add the script and dependencies.
- [ ] **Step 2: Run** `pnpm build`, then `pnpm --filter @sb/desktop package`. Expected: `apps/desktop/dist/win-unpacked/Switchboard.exe` exists.
- [ ] **Step 3: Run** `pnpm test`. Expected: PASS (AC-004.8 after packaging).
- [ ] **Step 4: Manual checks on Windows 11.** Record each result in the implementation notes for spec-validate.
  - **M1 (AC-010.1, AC-004.7):** Run `Switchboard.exe`. The window shows `Connected`, the schema version and your login. Task Manager shows a `Switchboard Engine` utility process.
  - **M2 (AC-010.4):** `pnpm dev` shows the same window. A `node.exe` child process runs `engine/dist/main.cjs`.
  - **M3 (AC-012.3, AC-012.4, AC-012.5):** Close the window; the tray stays and `curl` to `/health` with the token from `engine.json` still returns 200. Clicking the tray icon shows the window. Quit removes the tray icon and the engine process.
  - **M4 (AC-011.1, AC-011.5):** Kill the engine process in Task Manager. The window shows `Reconnecting…`, then `Connected` again with no reload.
  - **M5 (AC-006.2, AC-011.3, AC-016.4):** Run `gh auth logout`, then Retry. The window and tooltip show `gh not logged in`. Run `gh auth login`, then Retry → `Connected`.
  - **M6 (AC-006.6, AC-016.7, AC-012.2):** Disable the network adapter and restart the app. The window shows `Waiting for GitHub`, and the tray has `Retry now`. Re-enable the network and click Retry now → `Connected`.
  - **M7 (AC-013.1, AC-013.5):** First run of the packaged exe → Task Manager › Startup apps lists Switchboard. Sign out and back in → the app is in the tray with no window.
  - **M8 (AC-013.3, AC-013.4):** Uncheck Start at login and restart the exe; it's gone from Startup apps and the box stays unchecked. Check it again and it reappears.
  - **M9 (AC-014.1):** With the app running and its window hidden, launch the exe again. No second tray icon appears and the existing window shows.
  - **M10 (AC-015.3, AC-011.4):** Put the machine to sleep and wake it. `engine.log` shows a catch-up run after the resume.
- [ ] **Step 5: Run** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build` and `pnpm test`. Expected: all exit 0.
- [ ] **Step 6: Commit** `Add packaging config and better-sqlite3 ADR`.

---

## Traceability

| Requirement | Tasks        | Tests                                                                                                                                                                                                                                                                           |
| ----------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-001.1    | 1            | `packages/kernel/src/kernel.test.ts::exports shared types and ports`                                                                                                                                                                                                            |
| AC-001.2    | 1, 2         | `packages/kernel/src/kernel.test.ts::has no runtime dependencies`; `packages/config/test/rules.test.ts::kernel importing node built-in → kernel-is-pure`                                                                                                                        |
| AC-002.1    | 2            | `pnpm lint` runs depcruise (Task 2 Step 4)                                                                                                                                                                                                                                      |
| AC-002.2    | 2            | `packages/config/test/rules.test.ts` — one test per outline row (domain ×3, application, adapter ×2, engine, renderer)                                                                                                                                                          |
| AC-002.3    | 2            | Task 2 Step 5 (manual, once)                                                                                                                                                                                                                                                    |
| AC-003.1    | 1            | Task 1 Step 5 (manual, once)                                                                                                                                                                                                                                                    |
| AC-003.2    | 10           | `apps/engine/src/engine.test.ts::runs in plain Node`                                                                                                                                                                                                                            |
| AC-004.1    | 10           | `engine.test.ts::creates the database in the data dir and migrates before serving`                                                                                                                                                                                              |
| AC-004.2    | 4, 10        | `database.test.ts::applies pending migrations`; `engine.test.ts::creates the database in the data dir and migrates before serving`                                                                                                                                              |
| AC-004.3    | 4            | `database.test.ts::leaves an up-to-date database untouched`                                                                                                                                                                                                                     |
| AC-004.4    | 4, 10, 11    | `database.test.ts::failed migration keeps previous schema version`; `engine.test.ts::migration failure throws before any ready message`; `supervisor.test.ts::unexpected exit restarts the engine`                                                                              |
| AC-004.5    | 4            | `database.test.ts::creates only the outbox table`                                                                                                                                                                                                                               |
| AC-004.6    | 2            | `rules.test.ts::non-sqlite package importing drizzle-orm → only-sqlite-touches-db`                                                                                                                                                                                              |
| AC-004.7    | 14           | Manual M1                                                                                                                                                                                                                                                                       |
| AC-004.8    | 4, 14        | `database.test.ts::loads better-sqlite3 in plain Node`; Task 14 Step 3; manual M2                                                                                                                                                                                               |
| AC-005.1    | 4            | `outbox.test.ts::rolled-back event is never pending`                                                                                                                                                                                                                            |
| AC-005.2    | 5            | `event-bus.test.ts::delivers events in commit order`                                                                                                                                                                                                                            |
| AC-005.3    | 5            | `event-bus.test.ts::delivers events left over from a previous run`                                                                                                                                                                                                              |
| AC-005.4    | 5            | `event-bus.test.ts::a throwing subscriber does not block others`                                                                                                                                                                                                                |
| AC-006.1    | 6, 10        | `gh-login.test.ts::valid token returns viewer login`; `engine.test.ts::valid login: ready message and /health login`                                                                                                                                                            |
| AC-006.2    | 6, 10        | `gh-login.test.ts::missing gh → gh not installed`, `::gh exit 1 → gh not logged in`, `::GitHub 401 → token rejected`; `engine.test.ts::gh-auth failure: no API and reason reported`                                                                                             |
| AC-006.3    | —            | removed in v2 (merged into AC-006.2)                                                                                                                                                                                                                                            |
| AC-006.4    | —            | removed in v2 (merged into AC-006.2)                                                                                                                                                                                                                                            |
| AC-006.5    | 6, 10        | `gh-login.test.ts::session does not expose the token`; `engine.test.ts::gh token never leaves the engine`                                                                                                                                                                       |
| AC-006.6    | 6, 7, 10, 11 | `gh-login.test.ts::network error → unreachable`; `github-wait.test.ts::retries after 5s, 10s, 30s then every 60s`; `engine.test.ts::unreachable: reports waiting, then serves once reachable`; `supervisor.test.ts::waiting message → waiting state, and retry sends retry-now` |
| AC-006.7    | 7, 10        | `github-wait.test.ts::retries after 5s, 10s, 30s then every 60s`; `engine.test.ts::unreachable: reports waiting, then serves once reachable`                                                                                                                                    |
| AC-006.8    | 7, 10, 11    | `github-wait.test.ts::wake skips the current wait`; `engine.test.ts::retry-now and resume wake the GitHub wait`; `supervisor.test.ts::waiting message → waiting state, and retry sends retry-now`                                                                               |
| AC-007.1    | 8            | `server.test.ts::binds to 127.0.0.1 on an OS-chosen port`                                                                                                                                                                                                                       |
| AC-007.2    | 10           | `engine.test.ts::writes engine.json with port and a fresh token`                                                                                                                                                                                                                |
| AC-007.3    | 8            | `server.test.ts::GET /health without token → 401`, `::with wrong token → 401`, `::WebSocket upgrade without token → 401`                                                                                                                                                        |
| AC-007.4    | 8            | `server.test.ts::correct token with Host evil.com:<port> → 403`                                                                                                                                                                                                                 |
| AC-007.5    | 3            | `contract.test.ts::health event round-trips`, `::engine IPC rejects unknown message type`                                                                                                                                                                                       |
| AC-008.1    | 8, 13        | `server.test.ts::GET /health returns version, db status and login`; `client.test.ts::getHealth returns parsed health`                                                                                                                                                           |
| AC-009.1    | 8, 13        | `server.test.ts::connected client receives broadcast events`; `client.test.ts::subscribe receives broadcast events`                                                                                                                                                             |
| AC-009.2    | 10           | `engine.test.ts::runs catch-up jobs after the API is serving`, `::resume runs catch-up again`                                                                                                                                                                                   |
| AC-009.3    | 3, 8         | `contract.test.ts::health event round-trips`; `server.test.ts::broadcast rejects events that do not match the contract`                                                                                                                                                         |
| AC-010.1    | 11, 14       | Manual M1                                                                                                                                                                                                                                                                       |
| AC-010.2    | 2            | `rules.test.ts::package importing apps/engine → nothing-imports-engine`                                                                                                                                                                                                         |
| AC-010.3    | 10           | `engine.test.ts::runs in plain Node`                                                                                                                                                                                                                                            |
| AC-010.4    | 11, 14       | Manual M2                                                                                                                                                                                                                                                                       |
| AC-011.1    | 11           | `supervisor.test.ts::unexpected exit restarts the engine`, `::crashes spread over more than 60s keep restarting`; manual M4                                                                                                                                                     |
| AC-011.2    | 11           | `supervisor.test.ts::fourth crash within 60s → error, no relaunch`                                                                                                                                                                                                              |
| AC-011.3    | 11           | `supervisor.test.ts::gh-auth failure → error with reason, no restart`; manual M5                                                                                                                                                                                                |
| AC-011.4    | 11, 12       | `supervisor.test.ts::retry from error relaunches`, `::resume from error relaunches`; `app-controller.test.ts::resume forwards to the supervisor`                                                                                                                                |
| AC-011.5    | 13           | `engine-status.test.tsx::new port and token after restart creates a new client and closes the old one`; manual M4                                                                                                                                                               |
| AC-012.1    | 12           | `tray-model.test.ts::running menu has Open, Start at login, Quit`                                                                                                                                                                                                               |
| AC-012.2    | 12           | `tray-model.test.ts::error menu adds Retry`, `::waiting menu adds Retry now`; `app-controller.test.ts::Retry and Retry now menu items call supervisor.retry`                                                                                                                    |
| AC-012.3    | 12           | `app-controller.test.ts::closing the window hides it while the supervisor keeps running`; manual M3                                                                                                                                                                             |
| AC-012.4    | 12           | `app-controller.test.ts::tray click and Open show and focus the window`                                                                                                                                                                                                         |
| AC-012.5    | 12           | `app-controller.test.ts::Quit stops the supervisor then exits`; manual M3                                                                                                                                                                                                       |
| AC-012.6    | 12           | `tray-model.test.ts::tooltip per state`                                                                                                                                                                                                                                         |
| AC-013.1    | 12, 14       | `login-item.test.ts::first packaged run defaults to start at login`; `app-controller.test.ts::init registers the login item on first packaged run and checks the box`; manual M7                                                                                                |
| AC-013.2    | 12           | `login-item.test.ts::dev never starts at login`; `app-controller.test.ts::init in dev does not register`                                                                                                                                                                        |
| AC-013.3    | 12           | `login-item.test.ts::stored false stays false`; `app-controller.test.ts::unchecking start at login unregisters and persists false`; manual M8                                                                                                                                   |
| AC-013.4    | 12           | `app-controller.test.ts::checking start at login registers again`; manual M8                                                                                                                                                                                                    |
| AC-013.5    | 12, 14       | `login-item.test.ts::--hidden or wasOpenedAtLogin means launched at login`; `app-controller.test.ts::launched at login keeps the window hidden`; manual M7                                                                                                                      |
| AC-013.6    | 12           | `app-controller.test.ts::manual launch shows the window`                                                                                                                                                                                                                        |
| AC-014.1    | 12, 14       | `app-controller.test.ts::second instance shows and focuses the window`; manual M9                                                                                                                                                                                               |
| AC-015.1    | 10           | `engine.test.ts::production main registers no catch-up jobs`                                                                                                                                                                                                                    |
| AC-015.2    | 10           | `engine.test.ts::runs catch-up jobs after the API is serving`                                                                                                                                                                                                                   |
| AC-015.3    | 10, 14       | `engine.test.ts::resume runs catch-up again`; manual M10                                                                                                                                                                                                                        |
| AC-015.4    | 9            | `catch-up.test.ts::runs jobs one at a time in registration order`                                                                                                                                                                                                               |
| AC-015.5    | 9            | `catch-up.test.ts::a failing job is logged and later jobs still run`                                                                                                                                                                                                            |
| AC-016.1    | 13           | `preload.test.ts::exposes only getState, onState and retry under 'switchboard'`                                                                                                                                                                                                 |
| AC-016.2    | 13           | `StatusView.test.tsx::connected shows connection, schema version and login`; `engine-status.test.tsx::running state fetches health and shows connected`                                                                                                                         |
| AC-016.3    | 13           | `engine-status.test.tsx::health event updates the view without reload`                                                                                                                                                                                                          |
| AC-016.4    | 13           | `StatusView.test.tsx::error shows reason and Retry button that calls onRetry`; manual M5                                                                                                                                                                                        |
| AC-016.5    | 13           | `StatusView.test.tsx::error shows reason and Retry button that calls onRetry`; `preload.test.ts::retry sends engine:retry`                                                                                                                                                      |
| AC-016.6    | 2            | `rules.test.ts::renderer importing kernel → renderer-only-client`                                                                                                                                                                                                               |
| AC-016.7    | 13           | `StatusView.test.tsx::waiting shows Waiting for GitHub and Retry now that calls onRetry`; manual M6                                                                                                                                                                             |
