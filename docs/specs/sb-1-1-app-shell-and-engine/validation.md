# Validation — sb-1-1-app-shell-and-engine

- **Date:** 2026-11-28 · **HEAD:** 4403084 plus the working tree (engine.json fix, spec v3, StatusView test). The 855adc0 validation was updated by hand for the fixes since; the bug, security and quality reviews (gates 3–5) were not re-run. · **Spec:** v3
- **Verdict:** NO-GO, only because the manual Windows checks M1–M10 have not been run (Blocker 7). Every code blocker is fixed.

| Gate             | Result | Evidence                                                                                                                                                                                                      |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build/lint/tests | PASS   | `pnpm lint` → exit 0, "no dependency violations found (101 modules)"; `pnpm format:check` → exit 0; `pnpm typecheck` → 10/10; `pnpm build` → 2/2; `pnpm test --force` → 9/9 tasks, 137 tests passed, 0 cached |
| Spec conformance | FAIL   | 71/75 Met (3 Untested, 1 Partial), 0 unspecified behaviors — see drift.md. The 4 open ACs all wait on manual checks M1–M10                                                                                    |
| Bugs             | PASS   | The 4 confirmed important findings are fixed (64673be, 4403084). Open: 1 plausible important and 4 nits, all non-blocking below                                                                               |
| Security         | PASS   | 0 findings (no candidate reached confidence 8)                                                                                                                                                                |
| Quality          | PASS   | The Critical and both Important findings are fixed (8613b8f, 64673be, 4403084). Minor items below                                                                                                             |

## Blockers

1. **Fixed in 8613b8f.** [Quality, Spec] dependency-cruiser could not resolve `@sb/*` imports, so the layer rules skipped them. `enhancedResolveOptions` now resolves them to `packages/*/src`, `rules.test.ts` fails if any `@sb/*` import in the workspace stays unresolved, and a renderer import of `@sb/engine/src/engine` is flagged. AC-002.2, AC-010.2 and AC-016.6 are Met.
2. **Fixed in 4403084.** [Quality, Spec] Leftover outbox events were drained before any subscriber could register. `EngineOptions.subscribers` are now registered before the startup drain, with an engine-level test (AC-005.3 Met). The bus still marks an event delivered when no handler is registered, which is fine while subscribers are wired at start.
3. **Fixed in 64673be.** [Bugs, Quality] In dev, the forked engine outlived main with the DB open. `apps/engine/src/main.ts` now exits on `disconnect`; verified by hand (before: still running 2 s after disconnect; after: exits 0).
4. **Fixed in 4403084.** [Bugs] A wake during an in-flight GitHub check was dropped, and nothing timed out. The waker now keeps a pending wake; `gh auth token` times out after 10 s and the viewer query after 15 s, both treated as unreachable (AC-006.8, AC-006.9).
5. **Fixed in 4403084.** [Bugs] The window showed "Reconnecting…" forever. It now retries the same engine after 1 s, doubling up to 30 s (AC-016.9).
6. **Fixed in 4403084.** [Bugs] A late initial `getHealth()` could overwrite a newer event. Each connection attempt now ignores its initial health result once an event or failure has been shown.
7. **Open.** [Spec] AC-004.7, AC-010.1, AC-010.4 are Untested and AC-004.8 is Partial: manual checks M1–M10 (`.superpowers/sdd/plan/task-14-report.md:36-45`) are all PENDING. — Run M1–M10 on Windows and record results.
8. **Fixed in 4403084.** [Spec] The kernel test now uses WorkItemId, Sha and DomainEvent (AC-001.1), and the server test checks that a non-loopback connection is refused (AC-007.1).
9. **Resolved.** [Spec] All 17 unspecified behaviors are settled: the login item is registered only on first run and on toggle (4403084), a 403 without rate-limit headers is `token rejected` (64673be), a stale `engine.json` is removed at start and on stop (working tree), eight behaviors were written into spec v3, and seven were accepted as built (spec Decisions log).

## Non-blocking

- [Bugs, plausible, not confirmed] `apps/desktop/src/main/supervisor.ts:65-69` — the auth-failure decision depends on the IPC message alone. If `gh-auth-failed` arrives after `exit` under utilityProcess, it would count as a crash and trigger 3 restarts. The ordering can't be confirmed from code; M5 will show it. The engine already exits with 78 (`EXIT_GH_AUTH`), so treating that exit code as an auth failure is cheap insurance.
- [Bugs nit] `apps/desktop/src/main/index.ts:110` — the `second-instance` listener is registered only after `whenReady`, so a second launch during startup is lost.
- [Bugs nit] `apps/desktop/src/main/index.ts:77` — `hide()` before ready-to-show doesn't clear `showWhenReady`.
- [Bugs nit] `packages/kernel/src/ids.ts:8` — `docs/glossary.md` now exists but doesn't define PrRef, Sha, Side or FilePosition, which AGENTS.md requires before code.
- [Bugs nit] Nothing logs why GitHub counts as unreachable while the engine waits.
- [Quality minor] `packages/adapters/driven/sqlite/src/outbox.ts:28` — `payload: undefined` violates NOT NULL.
- [Quality minor] Delivered outbox rows are never pruned.
- [Quality minor] `packages/adapters/driven/sqlite/src/database.ts:16` — the exported `migrationsFolder` gives a meaningless path inside the bundle.
- [Quality minor] AGENTS.md and `apps/desktop/README.md` are stale: they say only `apps/desktop` and `packages/config` hold code and the engine connection isn't built, and the seven packages added here have no `README.md`/`CLAUDE.md` as AGENTS.md now requires.
- [Quality minor] The tray's Start at login box can show checked after the user turns the app off in Windows Startup apps; the OS setting is not read back.
- [Security hardening] The window has no `will-navigate` or `setWindowOpenHandler` deny handlers. On Windows, `0600` relies on the user-profile ACL instead.
- [Spec] `docs/adr/0001` and AC-004.7 call for a "rebuild at packaging time", but better-sqlite3 13's Node-API prebuild makes that a no-op (R21). The spec still states the outdated premise.

### Findings dropped or reclassified

- Gate 3 #3 (supervisor exit code) was moved to non-blocking as **plausible**. Whether the order of the `message` and `exit` events is guaranteed under utilityProcess can't be shown from code, and main.test.ts proves the order under fork.
- Gate 3 #1 (dev orphan) and Gate 5 #3 are the same issue and were merged into Blocker 3. Gate 3 #4 and Gate 5 #6 (Reconnecting) were merged into Blocker 5. Gate 5 #4/#5 and Gate 3's gh-login nit were folded into Blockers 4 and 9 and the non-blocking list.
- The "every exec rejection reports gh not installed" nit was accepted in spec v3; the "mode 0600 applies only on create" nit is fixed by removing `engine.json` at start.
