import { describe, expect, it } from 'vitest'
import { createGitHubLoginCheck, type ExecGh } from './index'

const loggedIn: ExecGh = async () => ({ code: 0, stdout: 'gho_abc\n' })

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const viewer = async () => json(200, { data: { viewer: { login: 'octocat' } } })

describe('createGitHubLoginCheck', () => {
  it('valid token returns viewer login', async () => {
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch: viewer })()
    expect(result.ok && result.value.login).toBe('octocat')
  })

  it('missing gh → gh not installed', async () => {
    const exec: ExecGh = () =>
      Promise.reject(Object.assign(new Error('spawn gh'), { code: 'ENOENT' }))
    const result = await createGitHubLoginCheck({ exec, fetch: viewer })()
    expect(result).toEqual({ ok: false, error: 'gh not installed' })
  })

  it('gh exit 1 → gh not logged in', async () => {
    const exec: ExecGh = async () => ({ code: 1, stdout: '' })
    const result = await createGitHubLoginCheck({ exec, fetch: viewer })()
    expect(result).toEqual({ ok: false, error: 'gh not logged in' })
  })

  it('GitHub 401 → token rejected', async () => {
    const fetch = async () => json(401, { message: 'Bad credentials' })
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result).toEqual({ ok: false, error: 'token rejected' })
  })

  it('GitHub 403 (e.g. SSO) → token rejected', async () => {
    const fetch = async () => json(403, { message: 'Resource protected by organization SAML' })
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result).toEqual({ ok: false, error: 'token rejected' })
  })

  it('GitHub 403 rate limit → unreachable', async () => {
    const fetch = async () =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' }
      })
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result).toEqual({ ok: false, error: 'unreachable' })
  })

  it('network error → unreachable', async () => {
    const fetch = () => Promise.reject(new TypeError('fetch failed'))
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result).toEqual({ ok: false, error: 'unreachable' })
  })

  it('gh timing out → unreachable', async () => {
    const exec: ExecGh = () => Promise.reject(Object.assign(new Error('timeout'), { killed: true }))
    const result = await createGitHubLoginCheck({ exec, fetch: viewer })()
    expect(result).toEqual({ ok: false, error: 'unreachable' })
  })

  it('GitHub not answering within the timeout → unreachable', async () => {
    const fetch = (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      )
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch, timeoutMs: 20 })()
    expect(result).toEqual({ ok: false, error: 'unreachable' })
  })

  it('GitHub 503 → unreachable', async () => {
    const fetch = async () => json(503, { message: 'Service Unavailable' })
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result).toEqual({ ok: false, error: 'unreachable' })
  })

  it('trims trailing newline from gh token', async () => {
    const fetch = async (_url: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('token gho_abc')
      return viewer()
    }
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch })()
    expect(result.ok).toBe(true)
  })

  it('session does not expose the token', async () => {
    const result = await createGitHubLoginCheck({ exec: loggedIn, fetch: viewer })()
    if (!result.ok) throw new Error(result.error)
    expect(JSON.stringify(Object.keys(result.value))).not.toContain('token')
    expect(JSON.stringify(Object.values(result.value))).not.toContain('gho_abc')
  })
})
