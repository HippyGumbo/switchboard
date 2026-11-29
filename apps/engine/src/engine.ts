import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GhAuthFailureReason, Health } from '@sb/api-contract'
import type { GitHubCheckFailure, GitHubSession } from '@sb/github-octokit'
import { createGitHubPoller } from '@sb/github-poller'
import { startHttpApi, type HttpApi } from '@sb/http-api'
import { systemClock, type Result } from '@sb/kernel'
import {
  createJiraCache,
  createOutbox,
  createPullRequestRepository,
  migrate,
  openDatabase,
  schemaVersion
} from '@sb/sqlite'
import {
  createGetInbox,
  createLinkIssues,
  createSyncGitHub,
  type GitHubReader,
  type IssueTracker,
  type SyncOutcome
} from '@sb/tracking'
import { createCatchUp, type CatchUpJob } from './catch-up'
import { createEventBus, type EventHandler } from './event-bus'
import { createWaker, waitForGitHub, type Waker } from './github-wait'
import { toInboxResponse } from './inbox-dto'
import { createFileLogger } from './logger'
import type { ParentChannel } from './parent-channel'

export const EXIT_GH_AUTH = 78

export interface EngineOptions {
  dataDir: string
  version: string
  migrationsFolder: string
  channel: ParentChannel
  checkGitHub: () => Promise<Result<GitHubSession, GitHubCheckFailure>>
  githubReader: (session: GitHubSession) => GitHubReader
  issueTracker: IssueTracker
  waker?: Waker
  catchUpJobs?: CatchUpJob[]
  /** Registered before the startup drain, so they receive events left over from the last run. */
  subscribers?: EventHandler[]
}

export type StartResult =
  { ok: true; engine: RunningEngine } | { ok: false; reason: GhAuthFailureReason }

export interface RunningEngine {
  readonly port: number
  stop(): Promise<void>
}

/**
 * Starts the engine: migrates the database, waits for GitHub, then serves the localhost API and
 * reports `ready` to main. Throws if migration fails; resolves `{ ok: false }` on a gh-auth failure
 * without serving.
 */
// eslint-disable-next-line max-lines-per-function -- composition root: one ordered startup sequence
export async function startEngine(opts: EngineOptions): Promise<StartResult> {
  mkdirSync(opts.dataDir, { recursive: true })
  const logger = createFileLogger(join(opts.dataDir, 'logs', 'engine.log'))
  const logFailure = (msg: string) => (error: unknown) =>
    logger.error(msg, { error: error instanceof Error ? (error.stack ?? error.message) : error })

  /** A previous run's port and token are stale, even if that run crashed before removing them. */
  const connectionFile = join(opts.dataDir, 'engine.json')
  rmSync(connectionFile, { force: true })

  const db = openDatabase(join(opts.dataDir, 'switchboard.db'))
  try {
    migrate(db, opts.migrationsFolder)
  } catch (error) {
    logFailure('migration failed')(error)
    db.close()
    throw error
  }

  const outbox = createOutbox(db, systemClock)
  const bus = createEventBus(outbox, logger)
  for (const subscriber of opts.subscribers ?? []) bus.subscribe(subscriber)
  bus.deliverPending().catch(logFailure('event delivery failed'))

  const waker = opts.waker ?? createWaker()
  const catchUp = createCatchUp(logger)
  for (const job of opts.catchUpJobs ?? []) catchUp.register(job)

  let api: HttpApi | undefined = undefined
  let login = ''
  let lastCatchUpAt: string | null = null
  let catchingUp = Promise.resolve()
  const health = (): Health => ({
    version: opts.version,
    db: { status: 'ok', schemaVersion: schemaVersion(db) },
    github: { login },
    lastCatchUpAt
  })
  const runCatchUp = () => {
    catchingUp = catchUp
      .run()
      .then(() => {
        lastCatchUpAt = new Date().toISOString()
        api?.broadcast({ type: 'engine.health', health: health() })
      })
      .catch(logFailure('catch-up failed'))
  }

  opts.channel.onMessage((msg) => {
    waker.wake()
    if (msg.type === 'resume' && api) runCatchUp()
  })

  const github = await waitForGitHub(opts.checkGitHub, {
    waker,
    onWaiting: (nextRetryInMs) => opts.channel.send({ type: 'waiting-for-github', nextRetryInMs })
  })
  if (!github.ok) {
    logger.warn('gh auth failed', { reason: github.error })
    opts.channel.send({ type: 'gh-auth-failed', reason: github.error })
    db.close()
    return { ok: false, reason: github.error }
  }
  login = github.value.login

  const repository = createPullRequestRepository(db, outbox)
  const cache = createJiraCache(db)
  const inboxChanged = () => api?.broadcast({ type: 'inbox.changed' })
  /** Replaced after a "gh token rejected" sync once the gh check passes again for the same account. */
  let reader = opts.githubReader(github.value)
  /** True when the reader now has a token for the starting account. */
  const recheckGitHub = async (): Promise<boolean> => {
    const check = await opts.checkGitHub()
    if (check.ok && check.value.login === login) {
      reader = opts.githubReader(check.value)
      return true
    }
    logger.warn(
      'gh recheck failed',
      check.ok ? { login: check.value.login } : { reason: check.error }
    )
    return false
  }
  const syncGitHub = createSyncGitHub({
    reader: {
      searchInbox: () => reader.searchInbox(),
      readPullRequest: (ref) => reader.readPullRequest(ref),
      listOpenPullRequests: (repo) => reader.listOpenPullRequests(repo)
    },
    repository,
    clock: systemClock,
    onChange: inboxChanged
  })
  const linkIssues = createLinkIssues({
    tracker: opts.issueTracker,
    repository,
    cache,
    clock: systemClock,
    logger,
    onChange: inboxChanged
  })
  const getInbox = createGetInbox({ repository, cache, clock: systemClock })
  const poller = createGitHubPoller({
    /** The old token is known to be rejected, so without a new one the status stays as it is. */
    sync: async () => {
      const outcome: SyncOutcome =
        syncGitHub.status().failure === 'gh token rejected' && !(await recheckGitHub())
          ? { ok: false, failure: { reason: 'gh token rejected' } }
          : await syncGitHub.run()
      await bus.deliverPending()
      linkIssues.queueDue()
      return outcome
    },
    clock: systemClock,
    logger
  })
  catchUp.register({ name: 'github-sync', run: () => poller.syncNow() })

  const token = randomBytes(32).toString('hex')
  const server = await startHttpApi({
    token,
    getHealth: health,
    getInbox: () => toInboxResponse(getInbox(), syncGitHub.status()),
    logger
  })
  api = server
  writeFileSync(connectionFile, JSON.stringify({ port: server.port, token }), {
    mode: 0o600
  })
  opts.channel.send({ type: 'ready', port: server.port, token, login })
  runCatchUp()

  return {
    ok: true,
    engine: {
      port: server.port,
      stop: async () => {
        await poller.stop()
        await linkIssues.stop()
        await catchingUp
        await server.close()
        rmSync(connectionFile, { force: true })
        db.close()
      }
    }
  }
}
