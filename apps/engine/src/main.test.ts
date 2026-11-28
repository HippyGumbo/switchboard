import { type ChildProcess, execFileSync, fork } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { EXIT_GH_AUTH } from './engine'

const root = fileURLToPath(new URL('..', import.meta.url))

let outDir: string
let dataDir: string | undefined
let child: ChildProcess | undefined

beforeAll(() => {
  outDir = mkdtempSync(join(tmpdir(), 'sb-main-build-'))
  execFileSync(process.execPath, ['build.mjs', '--outdir', outDir], { cwd: root })
}, 30_000)

afterEach(() => {
  if (child && child.exitCode === null && child.signalCode === null) child.kill()
  if (dataDir) rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
})

afterAll(() => {
  rmSync(outDir, { recursive: true, force: true, maxRetries: 5 })
})

describe('bundled main', () => {
  it('delivers gh-auth-failed over fork IPC before exiting with EXIT_GH_AUTH', async () => {
    dataDir = mkdtempSync(join(tmpdir(), 'sb-main-'))
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH')
    )
    const proc = fork(join(outDir, 'main.cjs'), {
      env: {
        ...env,
        PATH: '',
        NODE_PATH: join(root, 'node_modules'),
        SB_DATA_DIR: dataDir,
        SB_APP_VERSION: '0.0.0'
      },
      stdio: 'pipe'
    })
    child = proc
    const messages: unknown[] = []
    let stderr = ''
    proc.on('message', (msg) => messages.push(msg))
    proc.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString()))

    const code = await new Promise<number | null>((resolve) => proc.on('exit', resolve))

    expect(messages, stderr).toEqual([{ type: 'gh-auth-failed', reason: 'gh not installed' }])
    expect(code, stderr).toBe(EXIT_GH_AUTH)
  }, 10_000)
})
