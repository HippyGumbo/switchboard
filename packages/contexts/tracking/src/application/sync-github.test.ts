import { Sha, type Clock, type PrRef } from '@sb/kernel'
import { describe, expect, it, vi } from 'vitest'
import {
  observe,
  prKey,
  type Membership,
  type PullRequest,
  type PullRequestSnapshot,
  type SyncFailureReason
} from '../index'
import { createFakeGitHubReader, createFakeStore } from '../testing'
import { createSyncGitHub } from './sync-github'

const T1 = new Date('2026-11-02T12:00:00.000Z')
const T2 = new Date('2026-11-02T13:00:00.000Z')
const none: Membership = { author: false, reviewRequested: false, reviewedBy: false }

function snapshot(ref: PrRef, overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
  return {
    ref,
    title: 'Add thing',
    body: 'body',
    url: `https://github.com/${ref.repo}/pull/${ref.number}`,
    author: 'bob',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: `feat/${ref.number}`,
    isCrossRepository: false,
    headSha: Sha('a1'),
    ciState: 'passing',
    lastPushAt: '2026-11-01T10:00:00.000Z',
    lastReviewAt: null,
    lastCommentAt: null,
    reviewRequestedAt: null,
    latestChangesRequested: null,
    closedAt: null,
    ...overrides
  }
}

function setup() {
  const reader = createFakeGitHubReader()
  const store = createFakeStore()
  let now = T1
  const clock: Clock = { now: () => now }
  const onChange = vi.fn()
  const sync = createSyncGitHub({ reader, repository: store.repository, clock, onChange })
  const seed = (snap: PullRequestSnapshot, overrides: Partial<PullRequest> = {}) => {
    const { pr } = observe(
      undefined,
      { snapshot: snap, role: 'author', reviewRequested: false, stack: null },
      T1
    )
    store.repository.commitSync({ upserts: [{ ...pr, ...overrides }], removals: [] }, [])
  }
  return { reader, store, sync, onChange, seed, setNow: (d: Date) => (now = d) }
}

const a = { repo: 'acme/api', number: 1 }

describe('SyncGitHub', () => {
  it.each([
    ['author', { ...none, author: true }, 'author'],
    ['review requested', { ...none, reviewRequested: true }, 'review requested'],
    ['team review request', { ...none, reviewRequested: true }, 'review requested'],
    ['reviewed only', { ...none, reviewedBy: true }, 'reviewed']
  ])('stores matching PRs with their role: %s', async (_name, membership, role) => {
    const { reader, store, sync } = setup()
    reader.hits = [{ snapshot: snapshot(a), membership }]
    await sync.run()
    const [pr] = store.repository.all()
    expect(pr).toMatchObject({ state: 'open', role })
  })

  it('stores PRs from any repository', async () => {
    const { reader, store, sync } = setup()
    const b = { repo: 'other/lib', number: 5 }
    reader.hits = [
      { snapshot: snapshot(a), membership: { ...none, author: true } },
      { snapshot: snapshot(b), membership: { ...none, reviewedBy: true } }
    ]
    await sync.run()
    expect(store.repository.all().map((p) => prKey(p.ref))).toEqual(['acme/api#1', 'other/lib#5'])
    expect(
      reader.calls.filter((c) => c.method === 'listOpenPullRequests').map((c) => c.arg)
    ).toEqual(['acme/api', 'other/lib'])
  })

  it('a PR matching no search is not stored', async () => {
    const { reader, store, sync } = setup()
    reader.pullRequests.set(prKey(a), snapshot(a))
    await sync.run()
    expect(store.repository.all()).toEqual([])
  })

  it('stores every R-004 field and the stack position', async () => {
    const { reader, store, sync } = setup()
    const ref = { repo: 'acme/api', number: 2 }
    const snap = snapshot(ref, {
      title: 'ABC-9 Second',
      isDraft: true,
      ciState: 'failing',
      baseRef: 'feat/1',
      headRef: 'feat/2',
      headSha: Sha('b2'),
      lastPushAt: '2026-11-01T09:00:00.000Z',
      lastReviewAt: '2026-11-01T11:00:00.000Z'
    })
    reader.hits = [{ snapshot: snap, membership: { ...none, author: true } }]
    reader.openByRepo.set('acme/api', [
      { number: 1, baseRef: 'main', headRef: 'feat/1', isCrossRepository: false },
      { number: 2, baseRef: 'feat/1', headRef: 'feat/2', isCrossRepository: false },
      { number: 3, baseRef: 'feat/2', headRef: 'feat/3', isCrossRepository: false }
    ])
    await sync.run()
    expect(store.repository.all()).toEqual([
      {
        ref,
        title: 'ABC-9 Second',
        url: snap.url,
        author: 'bob',
        isDraft: true,
        state: 'open',
        baseRef: 'feat/1',
        headRef: 'feat/2',
        headSha: 'b2',
        role: 'author',
        reviewRequested: false,
        ciState: 'failing',
        stack: { index: 2, size: 3 },
        lastActivityAt: '2026-11-01T11:00:00.000Z',
        closedAt: null,
        jiraKey: 'ABC-9',
        latestChangesRequestedId: null,
        latestChangesRequestedAt: null
      }
    ])
  })

  it('events are committed in GitHub time order across PRs', async () => {
    const { reader, store, sync, seed } = setup()
    const b = { repo: 'acme/api', number: 2 }
    seed(snapshot(a))
    seed(snapshot(b))
    reader.hits = [
      {
        snapshot: snapshot(a, {
          headSha: Sha('a2'),
          lastPushAt: '2026-11-02T10:00:00.000Z',
          latestChangesRequested: {
            reviewId: 'r1',
            reviewer: 'carol',
            submittedAt: '2026-11-02T10:10:00.000Z'
          }
        }),
        membership: { ...none, author: true }
      }
    ]
    reader.pullRequests.set(
      prKey(b),
      snapshot(b, { state: 'closed', closedAt: '2026-11-02T10:05:00.000Z' })
    )
    await sync.run()
    const events = store.events()
    expect(events.map((e) => e.type)).toEqual([
      'PullRequestPushed',
      'PullRequestClosed',
      'ChangesRequested'
    ])
    expect(events.map((e) => e.payload.pr)).toEqual([a, b, a])
    expect(events.map((e) => e.occurredAt)).toEqual([
      '2026-11-02T10:00:00.000Z',
      '2026-11-02T10:05:00.000Z',
      '2026-11-02T10:10:00.000Z'
    ])
  })

  it('a merged PR stays stored as merged', async () => {
    const { reader, store, sync, seed } = setup()
    seed(snapshot(a))
    reader.pullRequests.set(
      prKey(a),
      snapshot(a, { state: 'merged', closedAt: '2026-11-02T11:00:00.000Z' })
    )
    await sync.run()
    expect(store.repository.all()).toMatchObject([
      { state: 'merged', closedAt: '2026-11-02T11:00:00.000Z' }
    ])
    expect(store.events()).toMatchObject([
      { type: 'PullRequestClosed', payload: { pr: a, merged: true } }
    ])
  })

  it('leaving removes the PR without an event', async () => {
    const { reader, store, sync, seed } = setup()
    seed(snapshot(a), { reviewRequested: true })
    reader.pullRequests.set(prKey(a), snapshot(a))
    await sync.run()
    expect(store.repository.all()).toEqual([])
    expect(store.events()).toEqual([])
  })

  it('a PR GitHub no longer shows is removed', async () => {
    const { store, sync, seed } = setup()
    seed(snapshot(a))
    await expect(sync.run()).resolves.toEqual({ ok: true })
    expect(store.repository.all()).toEqual([])
    expect(store.events()).toEqual([])
  })

  it('a failed query stores nothing', async () => {
    const { reader, store, sync, seed } = setup()
    seed(snapshot(a))
    const before = store.repository.all()
    const failure = { reason: 'GitHub unreachable' as const }
    reader.hits = [
      { snapshot: snapshot(a, { title: 'New' }), membership: { ...none, author: true } }
    ]
    reader.fail.listOpenPullRequests = failure
    await expect(sync.run()).resolves.toEqual({ ok: false, failure })
    expect(store.repository.all()).toEqual(before)
    expect(store.events()).toEqual([])
  })

  it.each<SyncFailureReason>(['GitHub unreachable', 'rate limited', 'gh token rejected'])(
    'failure is reported with the last successful sync time: %s',
    async (reason) => {
      const { reader, sync, setNow } = setup()
      await sync.run()
      setNow(T2)
      reader.fail.searchInbox = { reason, retryAt: '2026-11-02T14:00:00.000Z' }
      await sync.run()
      expect(sync.status()).toEqual({
        lastSyncedAt: T1.toISOString(),
        running: false,
        failure: reason
      })
    }
  )

  it('a later success clears the failure', async () => {
    const { reader, sync, setNow } = setup()
    await sync.run()
    reader.fail.searchInbox = { reason: 'rate limited' }
    await sync.run()
    delete reader.fail.searchInbox
    setNow(T2)
    await sync.run()
    expect(sync.status()).toEqual({
      lastSyncedAt: T2.toISOString(),
      running: false,
      failure: null
    })
  })

  it('running is reported and onChange fires at start and end', async () => {
    const { reader, sync, onChange } = setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const search = reader.searchInbox.bind(reader)
    reader.searchInbox = async () => {
      await gate
      return search()
    }
    const run = sync.run()
    expect(sync.status().running).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
    release()
    await run
    expect(sync.status().running).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('a retitled PR is relinked', async () => {
    const { reader, store, sync, seed } = setup()
    seed(snapshot(a, { title: 'ABC-1 Thing' }))
    reader.hits = [
      { snapshot: snapshot(a, { title: 'ABC-2 Thing' }), membership: { ...none, author: true } }
    ]
    await sync.run()
    expect(store.repository.all()[0]?.jiraKey).toBe('ABC-2')
  })

  describe('open-PR list reuse', () => {
    const T0 = new Date('2026-11-02T10:00:00.000Z')
    const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000)
    const b = { repo: 'acme/api', number: 2 }
    const pr1 = { number: 1, baseRef: 'main', headRef: 'feat/1', isCrossRepository: false }
    const pr2 = { number: 2, baseRef: 'feat/1', headRef: 'feat/2', isCrossRepository: false }

    function setupAtT0() {
      const ctx = setup()
      ctx.setNow(T0)
      const listed = () =>
        ctx.reader.calls.filter((c) => c.method === 'listOpenPullRequests').length
      return { ...ctx, listed }
    }

    it("reuses a repository's open-PR list for 10 min", async () => {
      const { reader, sync, setNow, listed } = setupAtT0()
      reader.hits = [{ snapshot: snapshot(a), membership: { ...none, author: true } }]
      reader.openByRepo.set('acme/api', [pr1])
      for (const minutes of [0, 1, 9]) {
        setNow(at(minutes))
        await sync.run()
      }
      expect(listed()).toBe(1)
      setNow(at(10))
      await sync.run()
      expect(listed()).toBe(2)
    })

    it('an inbox PR missing from the cached list lists the repository again', async () => {
      const { reader, store, sync, setNow, listed } = setupAtT0()
      reader.hits = [{ snapshot: snapshot(a), membership: { ...none, author: true } }]
      reader.openByRepo.set('acme/api', [pr1])
      await sync.run()
      setNow(at(3))
      reader.hits.push({
        snapshot: snapshot(b, { baseRef: 'feat/1', headRef: 'feat/2' }),
        membership: { ...none, author: true }
      })
      reader.openByRepo.set('acme/api', [pr1, pr2])
      await sync.run()
      expect(listed()).toBe(2)
      expect(store.repository.all().find((p) => p.ref.number === 2)?.stack).toEqual({
        index: 2,
        size: 2
      })
    })

    it('a failed listing is not reused', async () => {
      const { reader, sync, setNow, listed } = setupAtT0()
      reader.hits = [{ snapshot: snapshot(a), membership: { ...none, author: true } }]
      reader.openByRepo.set('acme/api', [pr1])
      reader.fail.listOpenPullRequests = { reason: 'GitHub unreachable' }
      await expect(sync.run()).resolves.toMatchObject({ ok: false })
      delete reader.fail.listOpenPullRequests
      setNow(at(1))
      await expect(sync.run()).resolves.toEqual({ ok: true })
      expect(listed()).toBe(2)
    })

    it('a PR this sync reads as merged leaves the cached list', async () => {
      const { reader, store, sync, setNow, listed } = setupAtT0()
      const stored = (n: number) => store.repository.all().find((p) => p.ref.number === n)
      reader.hits = [
        { snapshot: snapshot(a), membership: { ...none, author: true } },
        {
          snapshot: snapshot(b, { baseRef: 'feat/1', headRef: 'feat/2' }),
          membership: { ...none, author: true }
        }
      ]
      reader.openByRepo.set('acme/api', [pr1, pr2])
      await sync.run()
      expect(stored(2)?.stack).toEqual({ index: 2, size: 2 })

      setNow(at(3))
      reader.hits = [reader.hits[1]!]
      reader.pullRequests.set(
        prKey(a),
        snapshot(a, { state: 'merged', closedAt: at(2).toISOString() })
      )
      await sync.run()
      expect(listed()).toBe(1)
      expect(stored(1)?.state).toBe('merged')
      expect(stored(2)?.stack).toBeNull()

      setNow(at(4))
      await sync.run()
      expect(listed()).toBe(1)
      expect(stored(2)?.stack).toBeNull()
    })

    it('an inbox PR retargeted within 10 min takes its position from the new base', async () => {
      const { reader, store, sync, setNow, listed } = setupAtT0()
      const pr3 = { number: 3, baseRef: 'main', headRef: 'feat/3', isCrossRepository: false }
      const pr4 = { number: 4, baseRef: 'feat/3', headRef: 'feat/4', isCrossRepository: false }
      const stack = () => store.repository.all().find((p) => p.ref.number === 2)?.stack
      reader.hits = [
        {
          snapshot: snapshot(b, { baseRef: 'feat/1', headRef: 'feat/2' }),
          membership: { ...none, author: true }
        }
      ]
      reader.openByRepo.set('acme/api', [pr1, pr2, pr3, pr4])
      await sync.run()
      expect(stack()).toEqual({ index: 2, size: 2 })

      setNow(at(4))
      reader.hits = [
        {
          snapshot: snapshot(b, { baseRef: 'feat/4', headRef: 'feat/2' }),
          membership: { ...none, author: true }
        }
      ]
      await sync.run()
      expect(listed()).toBe(1)
      expect(stack()).toEqual({ index: 3, size: 3 })
    })
  })
})
