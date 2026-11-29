import { Sha, type Clock } from '@sb/kernel'
import { describe, expect, it } from 'vitest'
import { observe, type PullRequest } from '../index'
import { createFakeStore } from '../testing'
import { createGetInbox } from './get-inbox'

const T = new Date('2026-11-02T12:00:00.000Z')
const HOUR = 60 * 60 * 1000

function seed(
  store: ReturnType<typeof createFakeStore>,
  number: number,
  overrides: Partial<PullRequest> = {}
) {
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
  store.repository.commitSync({ upserts: [{ ...pr, ...overrides }], removals: [] }, [])
}

function setup(now: Date) {
  const store = createFakeStore()
  const clock: Clock = { now: () => now }
  const getInbox = createGetInbox({ repository: store.repository, cache: store.cache, clock })
  return { store, getInbox }
}

describe('GetInbox', () => {
  it('recently closed lasts 24 hours', () => {
    const closedAt = T.toISOString()
    const early = setup(new Date(T.getTime() + 24 * HOUR - 60_000))
    seed(early.store, 1, { state: 'merged', closedAt })
    expect(early.getInbox()).toHaveLength(1)
    const late = setup(new Date(T.getTime() + 24 * HOUR))
    seed(late.store, 1, { state: 'merged', closedAt })
    expect(late.getInbox()).toHaveLength(0)
  })

  it('entries are newest last activity first', () => {
    const { store, getInbox } = setup(T)
    seed(store, 1, { lastActivityAt: '2026-11-02T09:00:00.000Z' })
    seed(store, 2, { lastActivityAt: '2026-11-02T11:00:00.000Z' })
    seed(store, 3, { lastActivityAt: '2026-11-02T10:00:00.000Z' })
    expect(getInbox().map((entry) => entry.pr.ref.number)).toEqual([2, 3, 1])
  })

  it('each entry carries its Jira link', () => {
    const { store, getInbox } = setup(T)
    seed(store, 1, { jiraKey: 'ABC-1' })
    seed(store, 2, { jiraKey: null, lastActivityAt: '2026-11-01T00:00:00.000Z' })
    const [withKey, withoutKey] = getInbox()
    expect(withKey!.jira).toEqual({ status: 'waiting', key: 'ABC-1' })
    expect(withoutKey!.jira).toBeNull()
  })
})
