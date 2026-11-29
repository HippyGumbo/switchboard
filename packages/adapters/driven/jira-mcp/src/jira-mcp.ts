import { execFile, type ExecFileException, type ExecFileOptions } from 'node:child_process'
import { join } from 'node:path'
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

type ExecFailure = ExecFileException | null
type ClaudeExecOptions = ExecFileOptions & { timeout: number; signal: AbortSignal }

const exec = (file: string, args: string[], opts: ExecFileOptions) =>
  new Promise<{ error: ExecFailure; stdout: string }>((resolve) =>
    execFile(file, args, { ...opts, encoding: 'utf8' }, (error, stdout) =>
      resolve({ error, stdout })
    )
  )

/** Quotes an argument for cmd.exe: MSVCRT quoting, then ^-escapes cmd metacharacters. */
const cmdQuote = (arg: string): string =>
  `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`.replace(
    /([()\][%!^"`<>&|;, *?])/g,
    '^$1'
  )

/**
 * Runs cmd.exe like exec, but a timeout or abort kills its whole process tree: killing cmd.exe
 * alone would leave the claude process under it running.
 */
const execTree = (file: string, args: string[], { timeout, signal, ...opts }: ClaudeExecOptions) =>
  new Promise<{ error: ExecFailure; stdout: string }>((resolve) => {
    let killed = false
    const kill = () => {
      killed = true
      const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
      execFile(taskkill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {})
    }
    const timer = setTimeout(kill, timeout)
    const child = execFile(file, args, { ...opts, encoding: 'utf8' }, (error, stdout) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      resolve({ error: error && killed ? Object.assign(error, { killed }) : error, stdout })
    })
    if (signal.aborted) kill()
    else signal.addEventListener('abort', kill, { once: true })
  })

/** cmd.exe's exit code for a command it cannot find. */
const CMD_NOT_FOUND = 9009

/**
 * On Windows execFile finds only claude.exe; an npm install puts a claude.cmd shim on PATH, which
 * only cmd.exe can run.
 */
async function execClaudeShim(args: string[], opts: ClaudeExecOptions) {
  const line = `"claude ${args.map(cmdQuote).join(' ')}"`
  const shell = process.env.ComSpec ?? 'cmd.exe'
  const result = await execTree(shell, ['/d', '/s', '/c', line], {
    ...opts,
    windowsVerbatimArguments: true
  })
  if (result.error?.code === CMD_NOT_FOUND) throw { code: 'ENOENT' }
  return result
}

const runClaude: RunClaude = async (args, { timeoutMs, signal }) => {
  const opts = { timeout: timeoutMs, signal, maxBuffer: MAX_BUFFER, windowsHide: true }
  let { error, stdout } = await exec('claude', args, opts)
  if (process.platform === 'win32' && error?.code === 'ENOENT') {
    ;({ error, stdout } = await execClaudeShim(args, opts))
  }
  return exitOf(error, stdout)
}

function exitOf(error: ExecFailure, stdout: string): { code: number; stdout: string } {
  if (!error) return { code: 0, stdout }
  if (error.code === 'ENOENT' || error.killed || error.name === 'AbortError') {
    throw error.code === 'ENOENT' ? error : { killed: true }
  }
  return { code: typeof error.code === 'number' ? error.code : 1, stdout }
}

const unavailable = (detail: string): Result<never, IssueLookupFailure> =>
  err({ status: 'Jira unavailable', detail })

type LookupOutput = z.infer<typeof lookupOutput>

const describe = (error: unknown): string => {
  if (typeof error === 'object' && error !== null) {
    const { code, killed } = error as { code?: unknown; killed?: unknown }
    if (code === 'ENOENT') return 'claude is not installed or not on PATH'
    if (killed) return 'claude timed out or was aborted'
    if (error instanceof Error) return error.message
  }
  return 'claude failed'
}

const parseOutput = (stdout: string): Result<LookupOutput, IssueLookupFailure> => {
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
  return ok(inner.data)
}

const parse = (stdout: string, key: string): Result<JiraIssue, IssueLookupFailure> => {
  const parsed = parseOutput(stdout)
  if (!parsed.ok) return parsed
  const out = parsed.value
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
