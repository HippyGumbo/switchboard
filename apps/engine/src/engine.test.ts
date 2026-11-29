import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  InboxResponseSchema,
  type EngineToMain,
  type InboxResponse,
  type MainToEngine,
  type WireEvent
} from '@sb/api-contract'
import {
  createGitHubLoginCheck,
  type GitHubCheckFailure,
  type GitHubSession
} from '@sb/github-octokit'
import { err, ok, Sha, systemClock, type Result } from '@sb/kernel'
import { createOutbox, migrate, migrationsFolder, openDatabase, type StoredEvent } from '@sb/sqlite'
import type { GitHubReadFailure, PullRequestSnapshot, SearchHit } from '@sb/tracking'
import { createFakeGitHubReader, createFakeIssueTracker } from '@sb/tracking/testing'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CatchUpJob } from './catch-up'
import { startEngine, type EngineOptions, type RunningEngine } from './engine'
import { createWaker, type Waker } from './github-wait'
import type { ParentChannel } from './parent-channel'

const brokenMigrations = fileURLToPath(
  new URL(
    '../../../packages/adapters/driven/sqlite/test/fixtures/broken-migrations',
    import.meta.url
  )
)

type Check = () => Promise<Result<GitHubSession, GitHubCheckFailure>>

interface FakeChannel extends ParentChannel {
  sent: EngineToMain[]
  emit(msg: MainToEngine): void
  next(type: EngineToMain['type']): Promise<EngineToMain>
}

function fakeChannel(): FakeChannel {
  const sent: EngineToMain[] = []
  const handlers: ((msg: MainToEngine) => void)[] = []
  const waiters: (() => void)[] = []
  return {
    sent,
    send: (msg) => {
      sent.push(msg)
      for (const waiter of waiters.splice(0)) waiter()
    },
    onMessage: (cb) => {
      handlers.push(cb)
    },
    close: () => {},
    emit: (msg) => {
      for (const handler of handlers) handler(msg)
    },
    next: (type) =>
      new Promise((resolve) => {
        const look = () => {
          const found = sent.find((m) => m.type === type)
          if (found) resolve(found)
          else waiters.push(look)
        }
        look()
      })
  }
}

const fakeWaker: Waker = { sleep: async () => {}, wake: () => {} }

const session = { login: 'octocat' } as GitHubSession

function checkSequence(...results: Result<GitHubSession, GitHubCheckFailure>[]): Check {
  let calls = 0
  return async () => results[Math.min(calls++, results.length - 1)]!
}

function wireEvents(
  port: number,
  token: string,
  type: WireEvent['type']
): Promise<{ events: WireEvent[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/events?token=${token}`)
  sockets.push(ws)
  const received = { events: [] as WireEvent[] }
  ws.addEventListener('message', (e) => {
    const event: WireEvent = JSON.parse(String(e.data))
    if (event.type === type) received.events.push(event)
  })
  return new Promise((resolve) => ws.addEventListener('open', () => resolve(received)))
}

function healthEvents(port: number, token: string): Promise<{ events: WireEvent[] }> {
  return wireEvents(port, token, 'engine.health')
}

function snapshot(
  number: number,
  overrides: Partial<PullRequestSnapshot> = {}
): PullRequestSnapshot {
  return {
    ref: { repo: 'acme/api', number },
    title: `SB-${number} Add thing`,
    body: '',
    url: `https://github.com/acme/api/pull/${number}`,
    author: 'octocat',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: `feat/${number}`,
    isCrossRepository: false,
    headSha: Sha('a1'),
    ciState: 'passing',
    lastPushAt: '2026-11-01T09:00:00.000Z',
    lastReviewAt: null,
    lastCommentAt: null,
    reviewRequestedAt: null,
    latestChangesRequested: null,
    closedAt: null,
    ...overrides
  }
}

function hit(snap: PullRequestSnapshot): SearchHit {
  return { snapshot: snap, membership: { author: true, reviewRequested: false, reviewedBy: false } }
}

async function until(condition: () => boolean): Promise<void> {
  while (!condition()) await new Promise((resolve) => setTimeout(resolve, 5))
}

let dataDir: string
let channel: FakeChannel
const engines: RunningEngine[] = []
const sockets: WebSocket[] = []

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'sb-engine-'))
  channel = fakeChannel()
})

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.close()
  await Promise.all(engines.splice(0).map((engine) => engine.stop()))
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 })
})

async function start(overrides: Partial<EngineOptions> = {}) {
  const result = await startEngine({
    dataDir,
    version: '1.2.3',
    migrationsFolder,
    channel,
    checkGitHub: checkSequence(ok(session)),
    waker: fakeWaker,
    githubReader: () => createFakeGitHubReader(),
    issueTracker: createFakeIssueTracker(),
    ...overrides
  })
  if (result.ok) engines.push(result.engine)
  return result
}

async function startOk(overrides: Partial<EngineOptions> = {}): Promise<RunningEngine> {
  const result = await start(overrides)
  if (!result.ok) throw new Error(`engine did not start: ${result.reason}`)
  return result.engine
}

function ready(): Extract<EngineToMain, { type: 'ready' }> {
  const msg = channel.sent.find((m) => m.type === 'ready')
  if (msg?.type !== 'ready') throw new Error('no ready message')
  return msg
}

async function getHealth(): Promise<{ status: number; text: string }> {
  const { port, token } = ready()
  const res = await fetch(`http://127.0.0.1:${port}/health`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  return { status: res.status, text: await res.text() }
}

async function getInbox(): Promise<InboxResponse> {
  const { port, token } = ready()
  const res = await fetch(`http://127.0.0.1:${port}/inbox`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  expect(res.status).toBe(200)
  return InboxResponseSchema.parse(await res.json())
}

async function untilInbox(condition: (inbox: InboxResponse) => boolean): Promise<InboxResponse> {
  for (;;) {
    const inbox = await getInbox()
    if (condition(inbox)) return inbox
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function relaunch(overrides: Partial<EngineOptions> = {}): Promise<RunningEngine> {
  await Promise.all(engines.splice(0).map((engine) => engine.stop()))
  channel = fakeChannel()
  return startOk(overrides)
}

describe('engine', () => {
  it('runs in plain Node', () => {
    expect(process.versions.electron).toBeUndefined()
  })

  it('creates the database in the data dir and migrates before serving', async () => {
    await startOk()

    expect(existsSync(join(dataDir, 'switchboard.db'))).toBe(true)
    expect(JSON.parse((await getHealth()).text).db).toEqual({ status: 'ok', schemaVersion: 3 })
  })

  it('migration failure throws before any ready message', async () => {
    await expect(start({ migrationsFolder: brokenMigrations })).rejects.toThrow()

    expect(channel.sent.some((m) => m.type === 'ready')).toBe(false)
  })

  it('valid login: ready message and /health login', async () => {
    await startOk()

    expect(ready().login).toBe('octocat')
    expect(JSON.parse((await getHealth()).text).github).toEqual({ login: 'octocat' })
  })

  it('gh-auth failure: no API and reason reported', async () => {
    const result = await start({ checkGitHub: checkSequence(err('token rejected')) })

    expect(result).toEqual({ ok: false, reason: 'token rejected' })
    expect(channel.sent).toEqual([{ type: 'gh-auth-failed', reason: 'token rejected' }])
    expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
  })

  it('unreachable: reports waiting, then serves once reachable', async () => {
    await startOk({
      checkGitHub: checkSequence(err('unreachable'), err('unreachable'), ok(session))
    })

    expect(channel.sent.map((m) => m.type)).toEqual([
      'waiting-for-github',
      'waiting-for-github',
      'ready'
    ])
  })

  it.each(['retry-now', 'resume'] as const)('%s wakes the GitHub wait', async (type) => {
    const starting = start({
      checkGitHub: checkSequence(err('unreachable'), ok(session)),
      waker: createWaker()
    })
    await channel.next('waiting-for-github')
    const woke = Date.now()

    channel.emit({ type })
    await channel.next('ready')

    expect(Date.now() - woke).toBeLessThan(200)
    expect((await starting).ok).toBe(true)
  })

  it('writes engine.json with port and a fresh token', async () => {
    const first = await startOk()
    const file = join(dataDir, 'engine.json')
    const written = JSON.parse(readFileSync(file, 'utf8'))

    expect(written).toEqual({ port: first.port, token: ready().token })
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)

    await first.stop()
    engines.splice(0)
    channel = fakeChannel()
    await startOk()
    expect(JSON.parse(readFileSync(file, 'utf8')).token).not.toBe(written.token)
  })

  it('removes engine.json from a previous run before waiting for GitHub', async () => {
    const file = join(dataDir, 'engine.json')
    writeFileSync(file, JSON.stringify({ port: 1, token: 'stale' }))

    await start({ checkGitHub: checkSequence(err('token rejected')) })

    expect(existsSync(file)).toBe(false)
  })

  it('stop removes engine.json', async () => {
    const engine = await startOk()
    engines.splice(0)

    await engine.stop()

    expect(existsSync(join(dataDir, 'engine.json'))).toBe(false)
  })

  it('gh token never leaves the engine', async () => {
    const secret = 'gho_SECRET123'
    const authorizations: (string | null)[] = []
    const checkGitHub = createGitHubLoginCheck({
      exec: async () => ({ code: 0, stdout: `${secret}\n` }),
      fetch: async (_url: string | URL | Request, init?: RequestInit) => {
        authorizations.push(new Headers(init?.headers).get('authorization'))
        return new Response(JSON.stringify({ data: { viewer: { login: 'octocat' } } }), {
          headers: { 'content-type': 'application/json' }
        })
      }
    })
    await startOk({ checkGitHub })
    const health = await getHealth()

    expect(authorizations).toEqual([`token ${secret}`])

    const files = readdirSync(dataDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'latin1'))
    for (const text of [...files, health.text, JSON.stringify(channel.sent)]) {
      expect(text).not.toContain(secret)
    }
  })

  it('runs catch-up jobs after the API is serving', async () => {
    const statuses: number[] = []
    let events: { events: WireEvent[] } | undefined
    const job: CatchUpJob = {
      name: 'probe',
      run: async () => {
        const { port, token } = ready()
        events ??= await healthEvents(port, token)
        statuses.push((await getHealth()).status)
      }
    }

    await startOk({ catchUpJobs: [job] })
    await until(() => (events?.events.length ?? 0) > 0)

    expect(statuses).toEqual([200])
    const event = events!.events[0]!
    expect(event.type).toBe('engine.health')
    if (event.type !== 'engine.health') throw new Error('unexpected event')
    expect(event.health.lastCatchUpAt).not.toBeNull()
  })

  it('resume runs catch-up again', async () => {
    let runs = 0
    let events: { events: WireEvent[] } | undefined
    const job: CatchUpJob = {
      name: 'count',
      run: async () => {
        const { port, token } = ready()
        events ??= await healthEvents(port, token)
        runs++
      }
    }
    await startOk({ catchUpJobs: [job] })
    await until(() => (events?.events.length ?? 0) === 1)

    channel.emit({ type: 'resume' })
    await until(() => events!.events.length === 2)

    expect(runs).toBe(2)
  })

  it('delivers events left over from a previous run to subscribers passed at start', async () => {
    const db = openDatabase(join(dataDir, 'switchboard.db'))
    migrate(db, migrationsFolder)
    createOutbox(db, systemClock).append({
      type: 'test.leftover',
      occurredAt: '2026-01-01T00:00:00.000Z',
      payload: { n: 1 }
    })
    db.close()
    const received: StoredEvent[] = []

    await startOk({ subscribers: [(event) => void received.push(event)] })
    await until(() => received.length === 1)

    expect(received[0]).toMatchObject({ type: 'test.leftover', payload: { n: 1 } })
  })

  /** The network goes down after the rejection, so a sync on the old token would say unreachable. */
  it.each([
    ['logged in again as the same account', ok(session), null],
    ['logged out', err('gh not logged in' as const), 'gh token rejected'],
    ['unreachable', err('unreachable' as const), 'gh token rejected'],
    ['logged in as another account', ok({ ...session, login: 'hubber' }), 'gh token rejected']
  ] as const)('a rejected token recovers after the gh recheck: %s', async (_, recheck, failure) => {
    const rejected = createFakeGitHubReader()
    rejected.fail.searchInbox = { reason: 'gh token rejected' }
    const readers = [rejected]
    const caughtUpAt = async (): Promise<string | null> =>
      JSON.parse((await getHealth()).text).lastCatchUpAt
    let made = 0
    await startOk({
      checkGitHub: checkSequence(ok(session), recheck),
      githubReader: () => {
        const reader = readers.length
          ? readers.shift()!
          : createFakeGitHubReader({ hits: [hit(snapshot(1))] })
        made++
        return reader
      }
    })
    await untilInbox((i) => i.sync.failure === 'gh token rejected')
    let before: string | null = null
    while (before === null) before = await caughtUpAt()
    rejected.fail.searchInbox = { reason: 'GitHub unreachable' }

    channel.emit({ type: 'resume' })
    let after = before
    while (after === before) after = (await caughtUpAt())!
    const inbox = await getInbox()

    expect(inbox.sync.failure).toBe(failure)
    if (failure === null) expect(inbox.pullRequests).toHaveLength(1)
    if (recheck.ok && recheck.value.login !== session.login) expect(made).toBe(1)
    expect(channel.sent.some((m) => m.type === 'gh-auth-failed')).toBe(false)
  })

  it('github sync runs as a catch-up job on start and on resume', async () => {
    const reader = createFakeGitHubReader()
    const searches = () => reader.calls.filter((c) => c.method === 'searchInbox').length
    await startOk({ githubReader: () => reader })
    await until(() => searches() === 1)

    channel.emit({ type: 'resume' })
    await until(() => searches() === 2)

    expect(searches()).toBe(2)
  })

  it('GET /inbox returns the synced PRs and sync status', async () => {
    const issue = {
      key: 'SB-1',
      summary: 'Thing',
      url: 'https://example.atlassian.net/browse/SB-1',
      acceptanceCriteria: null
    }
    await startOk({
      githubReader: () => createFakeGitHubReader({ hits: [hit(snapshot(1))] }),
      issueTracker: createFakeIssueTracker({ 'SB-1': issue })
    })

    const inbox = await untilInbox((i) => i.pullRequests[0]?.jira?.status === 'found')

    expect(inbox.pullRequests).toHaveLength(1)
    expect(inbox.pullRequests[0]).toMatchObject({
      repo: 'acme/api',
      number: 1,
      jira: { status: 'found', key: 'SB-1', summary: 'Thing', url: issue.url }
    })
    expect(inbox.sync.lastSyncedAt).not.toBeNull()
    expect(inbox.sync).toMatchObject({ running: false, failure: null })
  })

  it('serves stored PRs before the first sync of a new launch', async () => {
    await startOk({
      githubReader: () => createFakeGitHubReader({ hits: [hit(snapshot(1))] })
    })
    await untilInbox((i) => i.pullRequests.length === 1)
    const hanging = createFakeGitHubReader()
    let release: (result: Result<SearchHit[], GitHubReadFailure>) => void = () => {}
    hanging.searchInbox = () => new Promise((resolve) => (release = resolve))

    await relaunch({ githubReader: () => hanging })
    try {
      const inbox = await getInbox()

      expect(inbox.pullRequests.map((pr) => pr.number)).toEqual([1])
      expect(inbox.sync.running).toBe(true)
    } finally {
      release(err({ reason: 'GitHub unreachable' }))
    }
  })

  it('subscribers receive missed events in GitHub time order', async () => {
    await startOk({
      githubReader: () => createFakeGitHubReader({ hits: [hit(snapshot(1)), hit(snapshot(2))] })
    })
    await untilInbox((i) => i.pullRequests.length === 2)
    const pushed = snapshot(1, {
      headSha: Sha('a2'),
      lastPushAt: '2026-11-02T10:00:00.000Z',
      latestChangesRequested: {
        reviewId: 'r1',
        reviewer: 'alice',
        submittedAt: '2026-11-02T10:10:00.000Z'
      }
    })
    const closed = snapshot(2, { state: 'closed', closedAt: '2026-11-02T10:05:00.000Z' })
    const reader = createFakeGitHubReader({
      hits: [hit(pushed)],
      pullRequests: new Map([['acme/api#2', closed]])
    })
    const received: string[] = []

    await relaunch({
      githubReader: () => reader,
      subscribers: [(event) => void received.push(event.type)]
    })
    await until(() => received.length === 3)

    expect(received).toEqual(['PullRequestPushed', 'PullRequestClosed', 'ChangesRequested'])
  })

  it('a failing sync keeps serving and reports the reason', async () => {
    const reader = createFakeGitHubReader()
    reader.fail.searchInbox = { reason: 'gh token rejected' }
    await startOk({ githubReader: () => reader })

    const inbox = await untilInbox((i) => i.sync.failure !== null)

    expect(inbox.sync.failure).toBe('gh token rejected')
    expect(channel.sent.some((m) => m.type === 'gh-auth-failed')).toBe(false)
  })

  it('a failing Jira lookup leaves GitHub sync unaffected', async () => {
    await startOk({
      githubReader: () => createFakeGitHubReader({ hits: [hit(snapshot(1))] }),
      issueTracker: createFakeIssueTracker({
        'SB-1': { status: 'Jira unavailable', detail: 'down' }
      })
    })

    const inbox = await untilInbox((i) => i.pullRequests[0]?.jira?.status === 'Jira unavailable')

    expect(inbox.sync.failure).toBeNull()
    expect(inbox.sync.lastSyncedAt).not.toBeNull()
  })

  it('sync and lookups broadcast inbox.changed', async () => {
    const tracker = createFakeIssueTracker({
      'SB-1': {
        key: 'SB-1',
        summary: 'Thing',
        url: 'https://example.atlassian.net/browse/SB-1',
        acceptanceCriteria: null
      }
    })
    let open: () => void = () => {}
    tracker.gate = new Promise((resolve) => (open = resolve))
    const reader = createFakeGitHubReader({ hits: [hit(snapshot(1))] })
    const searches = () => reader.calls.filter((c) => c.method === 'searchInbox').length
    await startOk({ githubReader: () => reader, issueTracker: tracker })
    const { port, token } = ready()
    const changes = await wireEvents(port, token, 'inbox.changed')
    await until(() => tracker.calls.length === 1)

    channel.emit({ type: 'resume' })
    await until(() => searches() === 2)
    await untilInbox((i) => !i.sync.running)
    await until(() => changes.events.length >= 2)
    const afterSync = changes.events.length
    open()
    await until(() => changes.events.length > afterSync)

    expect((await getInbox()).pullRequests[0]?.jira?.status).toBe('found')
    expect(tracker.calls).toEqual(['SB-1'])
  })

  it('production main registers no catch-up jobs', () => {
    const source = readFileSync(fileURLToPath(new URL('./main.ts', import.meta.url)), 'utf8')

    expect(source).not.toContain('catchUpJobs')
  })
})
