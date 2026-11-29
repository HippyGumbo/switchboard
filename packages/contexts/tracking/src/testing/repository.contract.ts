import { Sha, type PrRef } from '@sb/kernel'
import { describe, expect, it } from 'vitest'
import { prKey, type JiraCacheEntry, type PullRequest, type TrackingEvent } from '../index'
import type { JiraCache } from '../ports/jira-cache'
import type { PullRequestRepository } from '../ports/pull-request-repository'

const pullRequest = (number: number, overrides: Partial<PullRequest> = {}): PullRequest => ({
  ref: { repo: 'acme/api', number },
  title: `PR ${number}`,
  url: `https://github.com/acme/api/pull/${number}`,
  author: 'octo',
  isDraft: false,
  state: 'open',
  baseRef: 'main',
  headRef: `feat/${number}`,
  headSha: Sha(`${number}`.repeat(40).slice(0, 40)),
  role: 'author',
  reviewRequested: false,
  ciState: 'passing',
  stack: null,
  lastActivityAt: '2026-11-01T10:00:00.000Z',
  closedAt: null,
  jiraKey: null,
  latestChangesRequestedId: null,
  latestChangesRequestedAt: null,
  ...overrides
})

const requested = (pr: PrRef): TrackingEvent => ({
  type: 'ReviewRequested',
  occurredAt: '2026-11-01T10:00:00.000Z',
  payload: { pr }
})

const sorted = (prs: PullRequest[]): PullRequest[] =>
  [...prs].sort((a, b) => prKey(a.ref).localeCompare(prKey(b.ref)))

/** The behaviour every PullRequestRepository and JiraCache pair must show. */
export function describeRepositoryContract(
  name: string,
  make: () => { repository: PullRequestRepository; cache: JiraCache; events(): TrackingEvent[] }
): void {
  describe(name, () => {
    it('two upserts of the same PrRef are one PullRequest', () => {
      const { repository } = make()
      repository.commitSync({ upserts: [pullRequest(1)], removals: [] }, [])
      repository.commitSync({ upserts: [pullRequest(1, { title: 'Renamed' })], removals: [] }, [])
      expect(repository.all()).toEqual([pullRequest(1, { title: 'Renamed' })])
    })

    it('commitSync applies upserts and removals and appends events in order', () => {
      const store = make()
      const [one, two, three] = [pullRequest(1), pullRequest(2), pullRequest(3)]
      store.repository.commitSync({ upserts: [one, two], removals: [] }, [requested(one.ref)])
      const closed: TrackingEvent = {
        type: 'PullRequestClosed',
        occurredAt: '2026-11-01T11:00:00.000Z',
        payload: { pr: one.ref, merged: true }
      }
      store.repository.commitSync({ upserts: [three], removals: [one.ref] }, [
        closed,
        requested(three.ref)
      ])
      expect(sorted(store.repository.all())).toEqual([two, three])
      expect(store.events()).toEqual([requested(one.ref), closed, requested(three.ref)])
    })

    it('an unserialisable event rolls back the whole change', () => {
      const store = make()
      const one = pullRequest(1)
      store.repository.commitSync({ upserts: [one], removals: [] }, [requested(one.ref)])
      const unserialisable = {
        type: 'PullRequestClosed',
        occurredAt: '2026-11-01T11:00:00.000Z',
        payload: { pr: one.ref, merged: BigInt(1) }
      } as unknown as TrackingEvent
      expect(() =>
        store.repository.commitSync(
          { upserts: [pullRequest(2), pullRequest(1, { title: 'Renamed' })], removals: [one.ref] },
          [requested(one.ref), unserialisable]
        )
      ).toThrow()
      expect(store.repository.all()).toEqual([one])
      expect(store.events()).toEqual([requested(one.ref)])
    })

    it('the Jira cache returns saved entries by key', () => {
      const { cache } = make()
      const entry = (key: string, lastAttemptAt: string): JiraCacheEntry => ({
        key,
        issue: null,
        failure: 'not found',
        lastSuccessAt: null,
        lastAttemptAt
      })
      cache.save(entry('ABC-1', '2026-11-01T10:00:00.000Z'))
      cache.save(entry('ABC-2', '2026-11-01T10:00:00.000Z'))
      cache.save(entry('ABC-1', '2026-11-01T11:00:00.000Z'))
      expect(cache.get('ABC-1')).toEqual(entry('ABC-1', '2026-11-01T11:00:00.000Z'))
      expect(cache.get('ABC-2')).toEqual(entry('ABC-2', '2026-11-01T10:00:00.000Z'))
      expect(cache.get('ABC-3')).toBeUndefined()
    })
  })
}
