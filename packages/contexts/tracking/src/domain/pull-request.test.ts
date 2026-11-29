import { Sha } from '@sb/kernel'
import { describe, expect, it } from 'vitest'
import {
  isRecentlyClosed,
  lastActivityOf,
  observe,
  roleOf,
  type Observation,
  type PullRequest,
  type PullRequestSnapshot
} from './pull-request'

const ref = { repo: 'acme/app', number: 7 }
const NOW = new Date('2026-11-02T12:00:00.000Z')

function snapshot(overrides: Partial<PullRequestSnapshot> = {}): PullRequestSnapshot {
  return {
    ref,
    title: 'Add thing',
    body: 'body',
    url: 'https://github.com/acme/app/pull/7',
    author: 'bob',
    isDraft: false,
    state: 'open',
    baseRef: 'main',
    headRef: 'feat/thing',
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

function observation(snap: PullRequestSnapshot, overrides: Partial<Observation> = {}): Observation {
  return { snapshot: snap, role: 'author', reviewRequested: false, stack: null, ...overrides }
}

function stored(overrides: Partial<PullRequest> = {}): PullRequest {
  return { ...observe(undefined, observation(snapshot()), NOW).pr, ...overrides }
}

describe('roleOf', () => {
  it('author wins over review requested, which wins over reviewed', () => {
    expect(roleOf({ author: true, reviewRequested: true, reviewedBy: true })).toBe('author')
    expect(roleOf({ author: false, reviewRequested: true, reviewedBy: true })).toBe(
      'review requested'
    )
    expect(roleOf({ author: false, reviewRequested: false, reviewedBy: true })).toBe('reviewed')
    expect(roleOf({ author: false, reviewRequested: false, reviewedBy: false })).toBeNull()
  })
})

describe('lastActivityOf', () => {
  it('is the latest push, review or comment', () => {
    const times = {
      lastPushAt: '2026-11-01T10:00:00.000Z',
      lastReviewAt: '2026-11-01T10:20:00.000Z',
      lastCommentAt: '2026-11-01T10:10:00.000Z'
    }
    expect(lastActivityOf(snapshot(times))).toBe('2026-11-01T10:20:00.000Z')
    expect(lastActivityOf(snapshot({ ...times, title: 'Other', body: 'other' }))).toBe(
      '2026-11-01T10:20:00.000Z'
    )
  })
})

describe('observe', () => {
  it('first sight emits ReviewRequested only when a request is pending', () => {
    const pending = observe(undefined, observation(snapshot(), { reviewRequested: true }), NOW)
    expect(pending.events.map((e) => e.type)).toEqual(['ReviewRequested'])

    const quiet = observe(
      undefined,
      observation(
        snapshot({
          state: 'closed',
          closedAt: '2026-11-01T11:00:00.000Z',
          latestChangesRequested: {
            reviewId: 'R1',
            reviewer: 'alice',
            submittedAt: '2026-11-01T10:30:00.000Z'
          }
        })
      ),
      NOW
    )
    expect(quiet.events).toEqual([])
  })

  it('review newly requested emits ReviewRequested at the request time', () => {
    const at = '2026-11-01T10:00:00.000Z'
    const withTime = observe(
      stored({ reviewRequested: false }),
      observation(snapshot({ reviewRequestedAt: at }), { reviewRequested: true }),
      NOW
    )
    expect(withTime.events).toEqual([
      { type: 'ReviewRequested', occurredAt: at, payload: { pr: ref } }
    ])

    const withoutTime = observe(
      stored({ reviewRequested: false }),
      observation(snapshot({ reviewRequestedAt: null }), { reviewRequested: true }),
      NOW
    )
    expect(withoutTime.events[0]?.occurredAt).toBe(NOW.toISOString())
  })

  it('new head SHA emits PullRequestPushed with both SHAs at the push time', () => {
    const push = '2026-11-02T09:00:00.000Z'
    const { events } = observe(
      stored({ headSha: Sha('a1') }),
      observation(snapshot({ headSha: Sha('b2'), lastPushAt: push })),
      NOW
    )
    expect(events).toEqual([
      {
        type: 'PullRequestPushed',
        occurredAt: push,
        payload: { pr: ref, previousSha: 'a1', headSha: 'b2' }
      }
    ])
  })

  it('a new changes-requested review emits ChangesRequested', () => {
    const submittedAt = '2026-11-02T08:00:00.000Z'
    const review = { reviewId: 'R2', reviewer: 'alice', submittedAt }
    const { events } = observe(
      stored({ latestChangesRequestedId: 'R1' }),
      observation(snapshot({ latestChangesRequested: review })),
      NOW
    )
    expect(events).toEqual([
      {
        type: 'ChangesRequested',
        occurredAt: submittedAt,
        payload: { pr: ref, reviewer: 'alice', reviewId: 'R2' }
      }
    ])

    const same = observe(
      stored({ latestChangesRequestedId: 'R1' }),
      observation(snapshot({ latestChangesRequested: { ...review, reviewId: 'R1' } })),
      NOW
    )
    expect(same.events).toEqual([])
  })

  it('a dismissed newest review does not re-announce the older one', () => {
    const { events } = observe(
      stored({
        latestChangesRequestedId: 'r2',
        latestChangesRequestedAt: '2026-11-02T10:10:00.000Z'
      }),
      observation(
        snapshot({
          latestChangesRequested: {
            reviewId: 'r1',
            reviewer: 'alice',
            submittedAt: '2026-11-02T10:00:00.000Z'
          }
        })
      ),
      NOW
    )
    expect(events).toEqual([])
  })

  it('a review newer than the stored one emits ChangesRequested', () => {
    const submittedAt = '2026-11-02T10:20:00.000Z'
    const { pr, events } = observe(
      stored({
        latestChangesRequestedId: 'r2',
        latestChangesRequestedAt: '2026-11-02T10:10:00.000Z'
      }),
      observation(
        snapshot({ latestChangesRequested: { reviewId: 'r3', reviewer: 'alice', submittedAt } })
      ),
      NOW
    )
    expect(events).toEqual([
      {
        type: 'ChangesRequested',
        occurredAt: submittedAt,
        payload: { pr: ref, reviewer: 'alice', reviewId: 'r3' }
      }
    ])
    expect(pr.latestChangesRequestedAt).toBe(submittedAt)
  })

  it('a stored PR without a review time emits for a different review', () => {
    const { events } = observe(
      stored({ latestChangesRequestedId: 'r1', latestChangesRequestedAt: null }),
      observation(
        snapshot({
          latestChangesRequested: {
            reviewId: 'r2',
            reviewer: 'alice',
            submittedAt: '2026-11-02T09:00:00.000Z'
          }
        })
      ),
      NOW
    )
    expect(events.map((e) => e.type)).toEqual(['ChangesRequested'])
  })

  it('merge or close emits PullRequestClosed at the close time', () => {
    const closedAt = '2026-11-02T07:00:00.000Z'
    const merged = observe(stored(), observation(snapshot({ state: 'merged', closedAt })), NOW)
    expect(merged.events).toEqual([
      { type: 'PullRequestClosed', occurredAt: closedAt, payload: { pr: ref, merged: true } }
    ])

    const closed = observe(stored(), observation(snapshot({ state: 'closed', closedAt })), NOW)
    expect(closed.events).toEqual([
      { type: 'PullRequestClosed', occurredAt: closedAt, payload: { pr: ref, merged: false } }
    ])

    const already = observe(
      stored({ state: 'closed', closedAt }),
      observation(snapshot({ state: 'closed', closedAt })),
      NOW
    )
    expect(already.events).toEqual([])
  })

  it('no change, no event', () => {
    const snap = snapshot()
    const first = observe(undefined, observation(snap), NOW)
    expect(observe(first.pr, observation(snap), NOW).events).toEqual([])
  })

  it('three missed pushes collapse to one event with the latest head', () => {
    const { events } = observe(
      stored({ headSha: Sha('a1') }),
      observation(snapshot({ headSha: Sha('c3') })),
      NOW
    )
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      type: 'PullRequestPushed',
      payload: { previousSha: 'a1', headSha: 'c3' }
    })
  })

  it('stores every R-004 field', () => {
    const snap = snapshot({ closedAt: null })
    const { pr } = observe(
      undefined,
      observation(snap, { role: 'reviewed', stack: { index: 2, size: 3 } }),
      NOW
    )
    expect(pr).toMatchObject({
      ref,
      title: 'Add thing',
      url: snap.url,
      author: 'bob',
      isDraft: false,
      state: 'open',
      baseRef: 'main',
      headRef: 'feat/thing',
      headSha: 'a1',
      role: 'reviewed',
      ciState: 'passing',
      stack: { index: 2, size: 3 },
      lastActivityAt: '2026-11-01T10:00:00.000Z',
      closedAt: null
    })
  })
})

describe('isRecentlyClosed', () => {
  it('lasts 24 hours', () => {
    const closedAt = '2026-11-01T12:00:00.000Z'
    const pr = stored({ state: 'merged', closedAt })
    const t = new Date(closedAt).getTime()
    expect(isRecentlyClosed(pr, new Date(t + (24 * 60 - 1) * 60_000))).toBe(true)
    expect(isRecentlyClosed(pr, new Date(t + 24 * 60 * 60_000))).toBe(false)
    expect(isRecentlyClosed(stored(), NOW)).toBe(false)
  })
})
