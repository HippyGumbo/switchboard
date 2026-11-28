import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Octokit } from '@octokit/core'
import { err, ok, type Result } from '@sb/kernel'

export type GhAuthFailureReason = 'gh not installed' | 'gh not logged in' | 'token rejected'
export type GitHubCheckFailure = GhAuthFailureReason | 'unreachable'

/** An authenticated GitHub client. The token stays inside the Octokit instance. */
export interface GitHubSession {
  readonly login: string
  readonly octokit: Octokit
}

/**
 * Runs `gh` with the given args. Rejects with `{ code: 'ENOENT' }` if gh is missing, or with
 * `{ killed: true }` if it times out.
 */
export type ExecGh = (args: string[]) => Promise<{ code: number; stdout: string }>

const GH_TIMEOUT_MS = 10_000
const GITHUB_TIMEOUT_MS = 15_000

const execGh: ExecGh = (args) =>
  promisify(execFile)('gh', args, { timeout: GH_TIMEOUT_MS }).then(
    ({ stdout }) => ({ code: 0, stdout }),
    (error: { code?: unknown; stdout?: string }) => {
      if (typeof error.code === 'number') return { code: error.code, stdout: error.stdout ?? '' }
      throw error
    }
  )

/**
 * Creates a check that reads the gh CLI token and confirms it with GitHub by fetching the
 * viewer login.
 */
export function createGitHubLoginCheck(
  deps: { exec?: ExecGh; fetch?: typeof fetch; timeoutMs?: number } = {}
): () => Promise<Result<GitHubSession, GitHubCheckFailure>> {
  const exec = deps.exec ?? execGh
  return async () => {
    let gh
    try {
      gh = await exec(['auth', 'token'])
    } catch (error) {
      // A hung gh (e.g. a keyring prompt) may recover, so keep waiting rather than fail.
      return err((error as { killed?: unknown }).killed ? 'unreachable' : 'gh not installed')
    }
    const token = gh.stdout.trim()
    if (gh.code !== 0 || token === '') return err('gh not logged in')

    const octokit = new Octokit({ auth: token, request: { fetch: deps.fetch } })
    try {
      const { viewer } = await octokit.graphql<{ viewer: { login: string } }>(
        'query { viewer { login } }',
        { request: { signal: AbortSignal.timeout(deps.timeoutMs ?? GITHUB_TIMEOUT_MS) } }
      )
      return ok({ login: viewer.login, octokit })
    } catch (error) {
      const { status, response } = error as {
        status?: unknown
        response?: { headers?: Record<string, string | undefined> }
      }
      // A 403 without rate-limit headers means GitHub refuses this token (SSO, revoked access);
      // a rate-limited 403 is transient, so keep waiting.
      const rateLimited =
        response?.headers?.['x-ratelimit-remaining'] === '0' ||
        response?.headers?.['retry-after'] !== undefined
      return err(
        status === 401 || (status === 403 && !rateLimited) ? 'token rejected' : 'unreachable'
      )
    }
  }
}
