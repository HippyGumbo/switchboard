import { join } from 'node:path'
import { createGitHubLoginCheck } from '@sb/github-octokit'
import { EXIT_GH_AUTH, startEngine } from './engine'
import { createParentChannel } from './parent-channel'

/** Reads a required environment variable. */
function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/** Entry point of the bundled engine process forked by Electron main. */
async function main(): Promise<void> {
  const result = await startEngine({
    dataDir: env('SB_DATA_DIR'),
    version: env('SB_APP_VERSION'),
    migrationsFolder: join(__dirname, 'migrations'),
    channel: createParentChannel(),
    checkGitHub: createGitHubLoginCheck()
  })
  if (!result.ok) process.exit(EXIT_GH_AUTH)
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
