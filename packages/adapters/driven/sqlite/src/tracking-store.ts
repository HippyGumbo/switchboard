import { Sha } from '@sb/kernel'
import type { JiraCache, JiraCacheEntry, PullRequest, PullRequestRepository } from '@sb/tracking'
import { and, eq } from 'drizzle-orm'
import { ormOf, type Db } from './database'
import type { Outbox } from './outbox'
import { jiraCache, pullRequests } from './schema'

type PullRequestRow = typeof pullRequests.$inferSelect

function toRow(pr: PullRequest): PullRequestRow {
  return {
    repo: pr.ref.repo,
    number: pr.ref.number,
    title: pr.title,
    url: pr.url,
    author: pr.author,
    isDraft: pr.isDraft,
    state: pr.state,
    baseRef: pr.baseRef,
    headRef: pr.headRef,
    headSha: pr.headSha,
    role: pr.role,
    reviewRequested: pr.reviewRequested,
    ciState: pr.ciState,
    stackIndex: pr.stack?.index ?? null,
    stackSize: pr.stack?.size ?? null,
    lastActivityAt: pr.lastActivityAt,
    closedAt: pr.closedAt,
    jiraKey: pr.jiraKey,
    latestChangesRequestedId: pr.latestChangesRequestedId,
    latestChangesRequestedAt: pr.latestChangesRequestedAt
  }
}

function fromRow(row: PullRequestRow): PullRequest {
  return {
    ref: { repo: row.repo, number: row.number },
    title: row.title,
    url: row.url,
    author: row.author,
    isDraft: row.isDraft,
    state: row.state as PullRequest['state'],
    baseRef: row.baseRef,
    headRef: row.headRef,
    headSha: Sha(row.headSha),
    role: row.role as PullRequest['role'],
    reviewRequested: row.reviewRequested,
    ciState: row.ciState as PullRequest['ciState'],
    stack:
      row.stackIndex !== null && row.stackSize !== null
        ? { index: row.stackIndex, size: row.stackSize }
        : null,
    lastActivityAt: row.lastActivityAt,
    closedAt: row.closedAt,
    jiraKey: row.jiraKey,
    latestChangesRequestedId: row.latestChangesRequestedId,
    latestChangesRequestedAt: row.latestChangesRequestedAt
  }
}

/** Stores PullRequests in the pull_requests table; each commitSync is one transaction with its outbox events. */
export function createPullRequestRepository(db: Db, outbox: Outbox): PullRequestRepository {
  const orm = ormOf(db)
  return {
    all: () => orm.select().from(pullRequests).all().map(fromRow),
    commitSync: (change, events) =>
      db.transaction(() => {
        for (const pr of change.upserts) {
          const row = toRow(pr)
          orm
            .insert(pullRequests)
            .values(row)
            .onConflictDoUpdate({ target: [pullRequests.repo, pullRequests.number], set: row })
            .run()
        }
        for (const ref of change.removals) {
          orm
            .delete(pullRequests)
            .where(and(eq(pullRequests.repo, ref.repo), eq(pullRequests.number, ref.number)))
            .run()
        }
        for (const event of events) outbox.append(event)
      })
  }
}

/** Stores Jira lookups in the jira_cache table, keyed by issue key. */
export function createJiraCache(db: Db): JiraCache {
  const orm = ormOf(db)
  return {
    get: (key) => {
      const row = orm.select().from(jiraCache).where(eq(jiraCache.key, key)).get()
      if (!row) return undefined
      return {
        key: row.key,
        issue: row.issue === null ? null : (JSON.parse(row.issue) as JiraCacheEntry['issue']),
        failure: row.failure as JiraCacheEntry['failure'],
        lastSuccessAt: row.lastSuccessAt,
        lastAttemptAt: row.lastAttemptAt
      }
    },
    save: (entry) => {
      const row = {
        key: entry.key,
        issue: entry.issue === null ? null : JSON.stringify(entry.issue),
        failure: entry.failure,
        lastSuccessAt: entry.lastSuccessAt,
        lastAttemptAt: entry.lastAttemptAt
      }
      orm
        .insert(jiraCache)
        .values(row)
        .onConflictDoUpdate({ target: jiraCache.key, set: row })
        .run()
    }
  }
}
