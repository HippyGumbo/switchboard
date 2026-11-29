import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Sha, type Clock } from '@sb/kernel'
import type { JiraCacheEntry, PullRequest, TrackingEvent } from '@sb/tracking'
import { describeRepositoryContract } from '@sb/tracking/testing'
import { afterAll, describe, expect, it } from 'vitest'
import {
  createJiraCache,
  createOutbox,
  createPullRequestRepository,
  migrate,
  migrationsFolder,
  openDatabase,
  type Db
} from './index'

const clock: Clock = { now: () => new Date('2026-01-02T00:00:00.000Z') }
const dirs: string[] = []
const dbs: Db[] = []

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'sb-tracking-'))
  dirs.push(dir)
  return join(dir, 'test.db')
}

function openMigrated(file: string): Db {
  const db = openDatabase(file)
  dbs.push(db)
  migrate(db, migrationsFolder)
  return db
}

afterAll(() => {
  for (const db of dbs) {
    try {
      db.close()
    } catch {
      continue
    }
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

describeRepositoryContract('sqlite', () => {
  const db = openMigrated(tempFile())
  const outbox = createOutbox(db, clock)
  return {
    repository: createPullRequestRepository(db, outbox),
    cache: createJiraCache(db),
    events: () =>
      outbox
        .pending()
        .map(({ type, occurredAt, payload }) => ({ type, occurredAt, payload }) as TrackingEvent)
  }
})

describe('tracking store', () => {
  it('stored PRs and cache entries survive reopening the database', () => {
    const file = tempFile()
    const pr: PullRequest = {
      ref: { repo: 'acme/api', number: 7 },
      title: 'PR 7',
      url: 'https://github.com/acme/api/pull/7',
      author: 'octo',
      isDraft: true,
      state: 'open',
      baseRef: 'main',
      headRef: 'feat/7',
      headSha: Sha('a'.repeat(40)),
      role: 'review requested',
      reviewRequested: true,
      ciState: 'failing',
      stack: { index: 2, size: 3 },
      lastActivityAt: '2026-11-01T10:00:00.000Z',
      closedAt: '2026-11-02T10:00:00.000Z',
      jiraKey: 'ABC-1',
      latestChangesRequestedId: 'r1',
      latestChangesRequestedAt: '2026-11-01T09:00:00.000Z'
    }
    const entry: JiraCacheEntry = {
      key: 'ABC-1',
      issue: {
        key: 'ABC-1',
        summary: 'Do it',
        url: 'https://acme.atlassian.net/browse/ABC-1',
        acceptanceCriteria: null
      },
      failure: 'Jira unavailable',
      lastSuccessAt: '2026-11-01T09:00:00.000Z',
      lastAttemptAt: '2026-11-01T10:00:00.000Z'
    }
    const first = openMigrated(file)
    createPullRequestRepository(first, createOutbox(first, clock)).commitSync(
      { upserts: [pr], removals: [] },
      []
    )
    createJiraCache(first).save(entry)
    first.close()

    const second = openMigrated(file)
    expect(createPullRequestRepository(second, createOutbox(second, clock)).all()).toEqual([pr])
    expect(createJiraCache(second).get('ABC-1')).toEqual(entry)
  })
})
