import { execFile } from 'node:child_process'
import { err, ok, type Result } from '@sb/kernel'
import type { IssueLookupFailure, IssueTracker, JiraIssue } from '@sb/tracking'
import { z } from 'zod'

/** Rejects with { code: 'ENOENT' } when claude is missing and { killed: true } on timeout or abort. */
export type RunClaude = (
  args: string[],
  opts: { timeoutMs: number; signal: AbortSignal }
) => Promise<{ code: number; stdout: string }>

export const JIRA_TIMEOUT_MS = 120_000

export const JIRA_READ_TOOLS = [
  'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
  'mcp__claude_ai_Atlassian__getJiraIssue',
  'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
]

const MAX_BUFFER = 10 * 1024 * 1024

const lookupOutput = z.object({
  status: z.enum(['found', 'not found', 'error']),
  summary: z.string().optional(),
  url: z.url({ protocol: /^https$/ }).optional(),
  acceptanceCriteria: z.string().nullable().optional(),
  error: z.string().optional()
})

const envelope = z.object({
  is_error: z.boolean().optional(),
  structured_output: z.unknown()
})

const LOOKUP_SCHEMA = z.toJSONSchema(lookupOutput, { target: 'draft-7' })

const prompt = (key: string): string =>
  `Look up the Jira issue \`${key}\` with the Atlassian tools. Do not change anything. ` +
  'Reply with `status` "found", "not found" (the issue does not exist or you cannot see it) or ' +
  '"error" (a tool failed, with `error` saying why). For "found", give `summary`, the browse ' +
  '`url`, and `acceptanceCriteria`: the value of a field named Acceptance Criteria if the issue ' +
  'has one, else the description section headed Acceptance Criteria, else null. Give ' +
  'acceptanceCriteria as plain text with no markup.'

const runClaude: RunClaude = (args, { timeoutMs, signal }) =>
  new Promise((resolve, reject) => {
    execFile(
      'claude',
      args,
      { timeout: timeoutMs, signal, maxBuffer: MAX_BUFFER, windowsHide: true },
      (error, stdout) => {
        if (!error) return resolve({ code: 0, stdout })
        const failure = error as NodeJS.ErrnoException & { killed?: boolean }
        if (failure.code === 'ENOENT' || failure.killed || failure.name === 'AbortError') {
          return reject(failure.code === 'ENOENT' ? failure : { killed: true })
        }
        resolve({ code: typeof failure.code === 'number' ? failure.code : 1, stdout })
      }
    )
  })

const unavailable = (detail: string): Result<never, IssueLookupFailure> =>
  err({ status: 'Jira unavailable', detail })

const describe = (error: unknown): string => {
  if (typeof error === 'object' && error !== null) {
    const { code, killed } = error as { code?: unknown; killed?: unknown }
    if (code === 'ENOENT') return 'claude is not installed or not on PATH'
    if (killed) return 'claude timed out or was aborted'
    if (error instanceof Error) return error.message
  }
  return 'claude failed'
}

const parse = (stdout: string, key: string): Result<JiraIssue, IssueLookupFailure> => {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return unavailable('claude output was not JSON')
  }
  const outer = envelope.safeParse(raw)
  if (!outer.success) return unavailable('claude output had an unexpected shape')
  if (outer.data.is_error) return unavailable('claude reported an error')
  const inner = lookupOutput.safeParse(outer.data.structured_output)
  if (!inner.success) return unavailable('claude output did not match the lookup schema')
  const out = inner.data
  if (out.status === 'error') return unavailable(out.error || 'Jira lookup failed')
  if (out.status === 'not found') return err({ status: 'not found', detail: `${key} not found` })
  if (out.summary === undefined || out.url === undefined) {
    return unavailable('claude found the issue but omitted its summary or url')
  }
  return ok({
    key,
    summary: out.summary,
    url: out.url,
    acceptanceCriteria: out.acceptanceCriteria ?? null
  })
}

/**
 * Looks up Jira issues by running headless `claude -p` with the claude.ai Atlassian connector,
 * restricted to read-only tools. Always resolves with a Result; every failure is `Jira unavailable`
 * except a missing issue.
 */
export function createJiraMcpTracker(
  deps: { run?: RunClaude; timeoutMs?: number } = {}
): IssueTracker {
  const run = deps.run ?? runClaude
  const timeoutMs = deps.timeoutMs ?? JIRA_TIMEOUT_MS
  return {
    async lookup(key, signal) {
      const args = [
        '-p',
        prompt(key),
        '--output-format',
        'json',
        '--json-schema',
        JSON.stringify(LOOKUP_SCHEMA),
        '--tools',
        '',
        '--allowedTools',
        JIRA_READ_TOOLS.join(','),
        '--permission-mode',
        'dontAsk'
      ]
      try {
        const { code, stdout } = await run(args, { timeoutMs, signal })
        if (code !== 0) return unavailable(`claude exited with code ${code}`)
        return parse(stdout, key)
      } catch (error) {
        return unavailable(describe(error))
      }
    }
  }
}
