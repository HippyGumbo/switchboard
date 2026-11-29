# @sb/jira-mcp

The driven Jira adapter. It implements the Work Tracking `IssueTracker` port (`createJiraMcpTracker`) by running headless `claude -p` with the claude.ai Atlassian connector and mapping the result to a `JiraIssue`. It only reads: it never changes Jira and holds no state of its own.

## Boundaries

- May import: `@sb/kernel`, `@sb/tracking` (public index; `@sb/tracking/testing` in tests only), `zod`, Node built-ins.
- Must not import: another adapter, another context, or `@sb/tracking` internals (enforced by dependency-cruiser).

## Invariants

- Read-only: built-in tools are disabled (`--tools ''`), only `JIRA_READ_TOOLS` are allowed and `--permission-mode dontAsk` denies everything else (spec AC-011.5).
- `claude` is run directly, so the native `claude.exe` works as is. On Windows, if that is not found, it falls back to `cmd.exe /d /s /c` with cmd-escaped arguments so an npm `claude.cmd` shim also works; cmd's exit code 9009 means claude is missing. A timeout or abort in that fallback kills the whole process tree with `taskkill /t /f`, so the claude process under `cmd.exe` stops too.
- Each lookup has a 120 s timeout and passes the caller's abort signal to the claude process.
- `lookup` always resolves with a Result and never rejects. A missing claude, a timeout or abort, a non-zero exit, `is_error`, unparsable or invalid output, and a reported tool error are all `Jira unavailable` with a `detail`; only a missing or invisible issue is `not found`.
- zod is the anti-corruption layer: the structured output of `claude --output-format json` (`structured_output`) is validated before it becomes a `JiraIssue`. The JSON Schema given to `--json-schema` is generated from the same zod object, as draft-07 because the CLI rejects draft 2020-12.
- A found issue's `url` must be an absolute `https:` URL, else the lookup is `Jira unavailable`, so a bad answer never reaches the wire contract's `z.url()`.
- Acceptance criteria are plain text, or `null` when the issue has none.

## Key decisions

- Spec: `docs/specs/sb-1-2-github-and-jira-sync/spec.md` (R-011).
- `docs/architecture.md`: jira-mcp as `IssueTracker`.
- Tests run the shared `describeIssueTrackerContract` against fixtures in `test/fixtures/` that follow Claude Code's `--output-format json` envelope and encode `issueContract`.

## Entry points

`src/index.ts`: the only public surface.
