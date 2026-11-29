import { join } from 'node:path'
import { createGitHubLoginCheck, createGitHubReader } from '@sb/github-octokit'
import { createJiraMcpTracker } from '@sb/jira-mcp'
import { EXIT_GH_AUTH, startEngine } from './engine'
import { createParentChannel } from './parent-channel'

/** Reads a required environment variable. */
function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}

/**
 * Entry point of the bundled engine process forked by Electron main. Under a plain fork (dev) it
 * exits when main goes away instead of outliving it with the DB open.
 */
async function main(): Promise<void> {
  process.on('disconnect', () => process.exit(0))
  const channel = createParentChannel()
  const result = await startEngine({
    dataDir: env('SB_DATA_DIR'),
    version: env('SB_APP_VERSION'),
    migrationsFolder: join(__dirname, 'migrations'),
    channel,
    checkGitHub: createGitHubLoginCheck(),
    githubReader: createGitHubReader,
    issueTracker: createJiraMcpTracker()
  })
  if (!result.ok) {
    channel.close()
    process.exitCode = EXIT_GH_AUTH
    setTimeout(() => process.exit(EXIT_GH_AUTH), 1_000).unref()
  }
}

main().catch((error: unknown) => {
  console.error(error)
  process.exit(1)
})
