import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { issueContract, describeIssueTrackerContract } from '@sb/tracking/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { JIRA_READ_TOOLS, createJiraMcpTracker, type RunClaude } from './index'

const fixture = (name: string): string =>
  readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8')

const serving =
  (name: string): RunClaude =>
  async () => ({ code: 0, stdout: fixture(name) })

const rejecting =
  (error: unknown): RunClaude =>
  async () => {
    throw error
  }

const signal = (): AbortSignal => new AbortController().signal

describeIssueTrackerContract('jira-mcp', (scenario) => {
  const files = {
    found: 'found.json',
    'found without AC': 'found-no-ac.json',
    'not found': 'not-found.json',
    'mcp error': 'mcp-error.json',
    'invalid output': 'invalid.json'
  } as const
  return createJiraMcpTracker({ run: serving(files[scenario]) })
})

describe('jira-mcp failures', () => {
  const unavailable = async (run: RunClaude): Promise<void> => {
    const result = await createJiraMcpTracker({ run }).lookup(issueContract.key, signal())
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.status).toBe('Jira unavailable')
    expect(result.error.detail).not.toBe('')
  }

  it('missing claude → Jira unavailable', () => unavailable(rejecting({ code: 'ENOENT' })))

  it('timeout → Jira unavailable', () => unavailable(rejecting({ killed: true })))

  it('unexpected rejection → Jira unavailable', () => unavailable(rejecting(new Error('boom'))))

  it('non-zero exit → Jira unavailable', () =>
    unavailable(async () => ({ code: 1, stdout: fixture('found.json') })))

  it('unparsable stdout → Jira unavailable', () =>
    unavailable(async () => ({ code: 0, stdout: 'not json' })))

  it.each(['acme.atlassian.net/browse/ABC-1', 'http://acme.atlassian.net/browse/ABC-1'])(
    'found with url %s → Jira unavailable',
    (url) => {
      const output = { status: 'found', summary: 'Fix the session leak', url }
      const stdout = JSON.stringify({ is_error: false, structured_output: output })
      return unavailable(async () => ({ code: 0, stdout }))
    }
  )
})

describe('jira-mcp invocation', () => {
  const capture = async (): Promise<{
    args: string[]
    opts: { timeoutMs: number; signal: AbortSignal }
    given: AbortSignal
  }> => {
    let seen: { args: string[]; opts: { timeoutMs: number; signal: AbortSignal } } | undefined
    const run: RunClaude = async (args, opts) => {
      seen = { args, opts }
      return { code: 0, stdout: fixture('found.json') }
    }
    const given = signal()
    await createJiraMcpTracker({ run }).lookup(issueContract.key, given)
    if (!seen) throw new Error('run was not called')
    return { ...seen, given }
  }

  const after = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1]

  it('uses a 120 s timeout', async () => {
    expect((await capture()).opts.timeoutMs).toBe(120_000)
  })

  it('allows only read-only Jira tools', async () => {
    const { args } = await capture()
    expect(after(args, '--tools')).toBe('')
    expect(after(args, '--permission-mode')).toBe('dontAsk')
    expect(after(args, '--allowedTools')).toBe(JIRA_READ_TOOLS.join(','))
    for (const tool of JIRA_READ_TOOLS) {
      expect(tool).not.toMatch(/create|edit|update|add|transition|delete/i)
    }
  })

  it('passes the abort signal to the claude process', async () => {
    const { opts, given } = await capture()
    expect(opts.signal).toBe(given)
  })
})

describe.runIf(process.platform === 'win32')('jira-mcp on Windows', () => {
  /** The shim npm's cmd-shim writes for a global install, pointed at a script that echoes its args. */
  const shim = [
    '@ECHO off',
    'GOTO start',
    ':find_dp0',
    'SET dp0=%~dp0',
    'EXIT /b',
    ':start',
    'SETLOCAL',
    'CALL :find_dp0',
    'SET "_prog=node"',
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\echo.mjs" %*',
    ''
  ].join('\r\n')
  /** With SB_HANG set it records its pid there and runs until killed, like a slow lookup. */
  const echo = `import { writeFileSync } from 'node:fs'
  if (process.env.SB_HANG) {
    writeFileSync(process.env.SB_HANG, String(process.pid))
    setInterval(() => {}, 1000)
  } else {
    const output = { status: 'found', summary: JSON.stringify(process.argv.slice(2)),
      url: 'https://acme.atlassian.net/browse/ABC-1' }
    process.stdout.write(JSON.stringify({ is_error: false, structured_output: output }))
  }`

  let dir = ''
  let path: string | undefined
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sb-claude-cmd-'))
    writeFileSync(join(dir, 'claude.cmd'), shim)
    writeFileSync(join(dir, 'echo.mjs'), echo)
    path = process.env.PATH
    process.env.PATH = [dir, dirname(process.execPath)].join(delimiter)
  })
  afterAll(() => {
    process.env.PATH = path
    rmSync(dir, { recursive: true, force: true })
  })

  it('runs an npm claude.cmd shim with every argument intact', async () => {
    let expected: string[] = []
    await createJiraMcpTracker({
      run: async (args) => {
        expected = args
        return { code: 0, stdout: fixture('found.json') }
      }
    }).lookup(issueContract.key, signal())
    const result = await createJiraMcpTracker().lookup(issueContract.key, signal())
    if (!result.ok) throw new Error(result.error.detail)
    expect(JSON.parse(result.value.summary)).toEqual(expected)
  })

  it('abort kills the claude process under the claude.cmd shim', async () => {
    const pidFile = join(dir, 'pid.txt')
    process.env.SB_HANG = pidFile
    try {
      const controller = new AbortController()
      const lookup = createJiraMcpTracker().lookup(issueContract.key, controller.signal)
      while (!existsSync(pidFile)) await new Promise((r) => setTimeout(r, 50))
      controller.abort()
      expect(await lookup).toMatchObject({ ok: false, error: { status: 'Jira unavailable' } })
      expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow()
    } finally {
      delete process.env.SB_HANG
    }
  })
})
