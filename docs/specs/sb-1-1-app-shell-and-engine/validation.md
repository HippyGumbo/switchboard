# Validation — sb-1-1-app-shell-and-engine

- **Date:** 2026-11-28 · **HEAD:** 55add65 (855adc0 validation, updated by hand for 8613b8f and 64673be; gates 3–5 not re-run) · **Spec:** v2
- **Verdict:** NO-GO

| Gate             | Result | Evidence                                                                                                                                                                                                                                          |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build/lint/tests | PASS   | `pnpm lint` → exit 0, "no dependency violations found (107 modules)"; `pnpm format:check` → exit 0; `pnpm typecheck --force` → 10/10, 0 cached; `pnpm build --force` → 2/2, 0 cached; `pnpm test --force` → 9/9 tasks, 124 tests passed, 0 cached |
| Spec conformance | FAIL   | 61/68 Met (3 Untested, 4 Partial), 17 unspecified behaviors — see drift.md                                                                                                                                                                        |
| Bugs             | FAIL   | 10 findings: 4 confirmed important (1 fixed), 1 plausible important, 5 nits                                                                                                                                                                       |
| Security         | PASS   | 0 findings (no candidate reached confidence 8)                                                                                                                                                                                                    |
| Quality          | FAIL   | 1 Critical, 2 Important (Critical and 1 Important fixed)                                                                                                                                                                                          |

## Blockers

1. **Fixed in 8613b8f.** [Quality, Spec] dependency-cruiser could not resolve `@sb/*` imports, so the layer rules skipped them. `enhancedResolveOptions` now resolves them to `packages/*/src`, `rules.test.ts` fails if any `@sb/*` import in the workspace stays unresolved, and a renderer import of `@sb/engine/src/engine` is flagged. AC-002.2, AC-010.2 and AC-016.6 are Met.
2. [Quality, Spec] `apps/engine/src/engine.ts:55-56`, `apps/engine/src/event-bus.ts:19-31` — the startup drain runs before any subscriber can register (`EngineOptions` has no subscriber hook), and `drain` marks events delivered with zero handlers. Leftover events are lost to every future subscriber (AC-005.3 Partial at engine level). — Accept subscribers in `EngineOptions` and register them before the first drain (or don't mark delivered with no handlers); add an engine-level leftover-event test.
3. **Fixed in 64673be.** [Bugs, Quality] In dev, the forked engine outlived main with the DB open. `apps/engine/src/main.ts` now exits on `disconnect`; verified by hand (before: still running 2 s after disconnect; after: exits 0).
4. [Bugs] `apps/engine/src/github-wait.ts:15-31,40-46` — `wake()` is a no-op while `check()` is in flight, so Retry now / resume during a slow check is dropped and the next retry can wait up to 60 s (AC-006.8); the Octokit check and `gh auth token` (`gh-login.ts:18-25`) have no timeout, so a hung request or keyring prompt stalls indefinitely. — Keep a pending-wake flag that makes the next `sleep()` return immediately; add timeouts to the GitHub request and `execFile`.
5. [Bugs] `apps/desktop/src/renderer/src/engine-status.ts:41-59` — after a WebSocket close or failed `getHealth` with the same port/token, the window shows "Reconnecting…" forever; nothing retries. — Retry subscribe/getHealth with backoff while the supervisor state stays running.
6. [Bugs] `apps/desktop/src/renderer/src/engine-status.ts:52-55` — the initial `getHealth()` result is applied whenever it resolves: it can overwrite a newer `engine.health` event, or flip a closed socket back to "Connected". — Ignore the `getHealth` result once a WS event or close has been shown.
7. [Spec] AC-004.7, AC-010.1, AC-010.4 are Untested and AC-004.8 is Partial: manual checks M1–M10 (`.superpowers/sdd/plan/task-14-report.md:36-45`) are all PENDING. — Run M1–M10 on Windows and record results.
8. [Spec] AC-001.1 Partial (`packages/kernel/src/kernel.test.ts` never references WorkItemId, Sha, DomainEvent); AC-007.1 Partial (`server.test.ts:58-68` never asserts the 127.0.0.1 bind address). — Extend both tests.
9. [Spec] 18 unspecified behaviors need an update-spec / update-code / accept decision (drift.md). Two looked like code bugs rather than spec gaps:
   - `apps/desktop/src/main/app-controller.ts:59-60`: re-registers the login item on every packaged launch, so a disable made in Windows Startup apps is undone. The fix direction is to register only on first run or when the box is toggled.
   - **Fixed in 64673be.** `gh-login.ts`: a 403 without rate-limit headers is now `token rejected`; a rate-limited 403 still waits as `unreachable`. Tested both ways. Logging the cause of an `unreachable` wait is still open.

## Non-blocking

- [Bugs, plausible, not confirmed] `apps/desktop/src/main/supervisor.ts:65-69` — the auth-failure decision depends on the IPC message alone. If `gh-auth-failed` arrives after `exit` under utilityProcess, it would count as a crash and trigger 3 restarts. The ordering can't be confirmed from code; M5 will show it. The engine already exits with 78 (`EXIT_GH_AUTH`), so treating that exit code as an auth failure is cheap insurance.
- [Bugs nit] `apps/desktop/src/main/index.ts:110` — the `second-instance` listener is registered only after `whenReady`, so a second launch during startup is lost.
- [Bugs nit] `apps/desktop/src/main/index.ts:77` — `hide()` before ready-to-show doesn't clear `showWhenReady`.
- [Bugs nit] `packages/adapters/driven/github-octokit/src/gh-login.ts:23,40` — every exec rejection (EACCES, signal, maxBuffer) reports `gh not installed`, not only ENOENT.
- [Bugs nit / Quality minor] `apps/engine/src/engine.ts:102` — `mode: 0o600` applies only when the file is created, and a stale `engine.json` is never removed.
- [Bugs nit] `packages/kernel/src/ids.ts:8` — AGENTS.md says new domain terms go in `docs/glossary.md` before code, but `docs/glossary.md` doesn't exist (PrRef, Sha, Side, FilePosition).
- [Quality minor] `packages/adapters/driven/sqlite/src/outbox.ts:28` — `payload: undefined` violates NOT NULL.
- [Quality minor] Delivered outbox rows are never pruned.
- [Quality minor] `packages/adapters/driven/sqlite/src/database.ts:16` — the exported `migrationsFolder` gives a meaningless path inside the bundle.
- [Quality minor] AGENTS.md is stale: it says only `apps/desktop` and `packages/config` hold code, and it doesn't mention `pnpm test`.
- [Security hardening] The window has no `will-navigate` or `setWindowOpenHandler` deny handlers. On Windows, `0600` relies on the user-profile ACL instead.
- [Spec] `docs/adr/0001` and AC-004.7 call for a "rebuild at packaging time", but better-sqlite3 13's Node-API prebuild makes that a no-op (R21). The spec still states the outdated premise.

### Findings dropped or reclassified

- Gate 3 #3 (supervisor exit code) was moved to non-blocking as **plausible**. Whether the order of the `message` and `exit` events is guaranteed under utilityProcess can't be shown from code, and main.test.ts proves the order under fork.
- Gate 3 #1 (dev orphan) and Gate 5 #3 are the same issue and were merged into Blocker 3. Gate 3 #4 and Gate 5 #6 (Reconnecting) were merged into Blocker 5. Gate 5 #4/#5 and Gate 3's gh-login nit were folded into Blockers 4 and 9 and the non-blocking list.
- Drift statuses for AC-002.2, AC-010.2, AC-016.6 and AC-005.3 went from Met to Partial after Gate 5 #1 and #2 were verified.
