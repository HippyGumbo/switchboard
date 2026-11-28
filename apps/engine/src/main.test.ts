import { execFileSync, fork } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EXIT_GH_AUTH } from './engine'

const root = fileURLToPath(new URL('..', import.meta.url))

let dataDir: string | undefined

beforeAll(() => {
  execFileSync(process.execPath, ['build.mjs'], { cwd: root })
}, 30_000)

afterEach(() => {
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

describe('bundled main', () => {
  it('delivers gh-auth-failed over fork IPC before exiting with EXIT_GH_AUTH', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'sb-main-'))
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH')
    )
    const child = fork(join(root, 'dist', 'main.cjs'), {
      env: { ...env, PATH: '', SB_DATA_DIR: dataDir, SB_APP_VERSION: '0.0.0' },
      stdio: 'ignore'
    })
    const messages: unknown[] = []
    child.on('message', (msg) => messages.push(msg))

    const code = await new Promise<number | null>((resolve) => child.on('exit', resolve))

    expect(messages).toEqual([{ type: 'gh-auth-failed', reason: 'gh not installed' }])
    expect(code).toBe(EXIT_GH_AUTH)
  }, 10_000)
})
