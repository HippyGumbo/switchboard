import { Sha, type Clock, type Logger } from '@sb/kernel'
import { describe, expect, it, vi } from 'vitest'
import {
  jiraLinkFor,
  observe,
  type JiraCacheEntry,
  type JiraIssue,
  type PullRequest
} from '../index'
import { createFakeIssueTracker, createFakeStore } from '../testing'
import { createLinkIssues } from './link-issues'

const T = new Date('2026-11-02T12:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const issue = (key: string, overrides: Partial<JiraIssue> = {}): JiraIssue => ({
  key,
  summary: `${key} summary`,
  url: `https://acme.atlassian.net/browse/${key}`,
  acceptanceCriteria: 'it works',
  ...overrides
})

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function setup(issues: Parameters<typeof createFakeIssueTracker>[0] = {}) {
  const tracker = createFakeIssueTracker(issues)
  const store = createFakeStore()
  let now = T
  const clock: Clock = { now: () => now }
  const logger: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const onChange = vi.fn()
  const linkIssues = createLinkIssues({
    tracker,
    repository: store.repository,
    cache: store.cache,
    clock,
    logger,
    onChange
  })
  let number = 0
  const seed = (jiraKey: string | null, overrides: Partial<PullRequest> = {}) => {
    number++
    const { pr } = observe(
      undefined,
      {
        snapshot: {
          ref: { repo: 'acme/api', number },
          title: 'Add thing',
          body: '',
          url: `https://github.com/acme/api/pull/${number}`,
          author: 'bob',
          isDraft: false,
          state: 'open',
          baseRef: 'main',
          headRef: `feat/${number}`,
          isCrossRepository: false,
          headSha: Sha('a1'),
          ciState: 'passing',
          lastPushAt: '2026-11-01T10:00:00.000Z',
          lastReviewAt: null,
          lastCommentAt: null,
          reviewRequestedAt: null,
          latestChangesRequested: null,
          closedAt: null
        },
        role: 'author',
        reviewRequested: false,
        stack: null
      },
      T
    )
    store.repository.commitSync({ upserts: [{ ...pr, jiraKey, ...overrides }], removals: [] }, [])
  }
  const gate = () => {
    let open!: () => void
    tracker.gate = new Promise<void>((resolve) => (open = resolve))
    return open
  }
  const link = (key: string) => jiraLinkFor(key, store.cache.get(key))
  const setNow = (d: Date) => (now = d)
  return { tracker, store, logger, onChange, linkIssues, seed, gate, link, setNow }
}

describe('LinkIssues', () => {
  it('found issue is cached and linked', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1') })
    t.seed('ABC-1')
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.link('ABC-1')).toEqual({ status: 'found', key: 'ABC-1', issue: issue('ABC-1') })
    expect(t.onChange).toHaveBeenCalled()
  })

  it('issue without AC is linked with no AC', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1', { acceptanceCriteria: null }) })
    t.seed('ABC-1')
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.link('ABC-1')).toMatchObject({ status: 'found', issue: { acceptanceCriteria: null } })
  })

  it.each(['not found', 'Jira unavailable'] as const)(
    'a failed lookup keeps the key, records the status and logs the reason (%s)',
    async (status) => {
      const t = setup({ 'ABC-1': { status, detail: 'because' } })
      t.seed('ABC-1')
      t.linkIssues.queueDue()
      await t.linkIssues.idle()
      expect(t.link('ABC-1')).toEqual({ status, key: 'ABC-1' })
      expect(t.logger.warn).toHaveBeenCalledWith('jira lookup failed', {
        key: 'ABC-1',
        status,
        detail: 'because'
      })
    }
  )

  it('a cache that throws is logged and the key can be queued again', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1') })
    t.seed('ABC-1')
    const save = t.store.cache.save
    t.store.cache.save = () => {
      throw new Error('disk full')
    }
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.logger.error).toHaveBeenCalledWith('jira lookup could not be recorded', {
      key: 'ABC-1',
      error: 'Error: disk full'
    })
    t.store.cache.save = save
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.link('ABC-1')).toMatchObject({ status: 'found' })
  })

  it('runs one lookup at a time', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1'), 'ABC-2': issue('ABC-2'), 'ABC-3': issue('ABC-3') })
    t.seed('ABC-1')
    t.seed('ABC-2')
    t.seed('ABC-3')
    const open = t.gate()
    t.linkIssues.queueDue()
    await tick()
    open()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
    expect(t.tracker.maxConcurrent).toBe(1)
  })

  it('a new key is queued', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1') })
    t.seed('ABC-1')
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toEqual(['ABC-1'])
  })

  it('a 23 h old success is not looked up again', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1') })
    t.seed('ABC-1')
    const at = new Date(T.getTime() - 23 * HOUR).toISOString()
    t.store.cache.save({
      key: 'ABC-1',
      issue: issue('ABC-1'),
      failure: null,
      lastSuccessAt: at,
      lastAttemptAt: at
    })
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toEqual([])
  })

  it('a 24 h old success is refreshed and shown until it succeeds', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1', { summary: 'new summary' }) })
    t.seed('ABC-1')
    const at = new Date(T.getTime() - 24 * HOUR).toISOString()
    const old: JiraCacheEntry = {
      key: 'ABC-1',
      issue: issue('ABC-1', { summary: 'old summary' }),
      failure: null,
      lastSuccessAt: at,
      lastAttemptAt: at
    }
    t.store.cache.save(old)
    const open = t.gate()
    t.linkIssues.queueDue()
    await tick()
    expect(t.tracker.calls).toEqual(['ABC-1'])
    expect(t.link('ABC-1')).toMatchObject({ status: 'found', issue: { summary: 'old summary' } })
    open()
    await t.linkIssues.idle()
    expect(t.link('ABC-1')).toMatchObject({ status: 'found', issue: { summary: 'new summary' } })
  })

  it('a failure is retried after 15 minutes', async () => {
    const t = setup({ 'ABC-1': { status: 'Jira unavailable', detail: 'down' } })
    t.seed('ABC-1')
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toHaveLength(1)
    t.setNow(new Date(T.getTime() + 14 * MINUTE))
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toHaveLength(1)
    t.setNow(new Date(T.getTime() + 15 * MINUTE))
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toHaveLength(2)
  })

  it('one lookup serves every PR with the key', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1') })
    t.seed('ABC-1')
    t.seed('ABC-1')
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toEqual(['ABC-1'])
  })

  it('only open or recently closed PRs drive lookups', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1'), 'ABC-2': issue('ABC-2') })
    t.seed('ABC-1', {
      state: 'merged',
      closedAt: new Date(T.getTime() - 24 * HOUR).toISOString()
    })
    t.seed('ABC-2', {
      state: 'closed',
      closedAt: new Date(T.getTime() - 23 * HOUR).toISOString()
    })
    t.linkIssues.queueDue()
    await t.linkIssues.idle()
    expect(t.tracker.calls).toEqual(['ABC-2'])
  })

  it('stop aborts the lookup in flight and saves nothing', async () => {
    const t = setup({ 'ABC-1': issue('ABC-1'), 'ABC-2': issue('ABC-2') })
    t.seed('ABC-1')
    t.seed('ABC-2')
    t.gate()
    t.linkIssues.queueDue()
    await tick()
    await t.linkIssues.stop()
    expect(t.tracker.signals[0]!.aborted).toBe(true)
    expect(t.tracker.calls).toEqual(['ABC-1'])
    expect(t.store.cache.get('ABC-1')).toBeUndefined()
    expect(t.logger.warn).not.toHaveBeenCalled()
  })
})
