import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const outbox = sqliteTable('outbox', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  type: text('type').notNull(),
  occurredAt: text('occurred_at').notNull(),
  payload: text('payload').notNull(),
  deliveredAt: text('delivered_at')
})

export const pullRequests = sqliteTable(
  'pull_requests',
  {
    repo: text('repo').notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    url: text('url').notNull(),
    author: text('author').notNull(),
    isDraft: integer('is_draft', { mode: 'boolean' }).notNull(),
    state: text('state').notNull(),
    baseRef: text('base_ref').notNull(),
    headRef: text('head_ref').notNull(),
    headSha: text('head_sha').notNull(),
    role: text('role').notNull(),
    reviewRequested: integer('review_requested', { mode: 'boolean' }).notNull(),
    ciState: text('ci_state').notNull(),
    stackIndex: integer('stack_index'),
    stackSize: integer('stack_size'),
    lastActivityAt: text('last_activity_at').notNull(),
    closedAt: text('closed_at'),
    jiraKey: text('jira_key'),
    latestChangesRequestedId: text('latest_changes_requested_id'),
    latestChangesRequestedAt: text('latest_changes_requested_at')
  },
  (table) => [primaryKey({ columns: [table.repo, table.number] })]
)

export const jiraCache = sqliteTable('jira_cache', {
  key: text('key').primaryKey(),
  issue: text('issue'),
  failure: text('failure'),
  lastSuccessAt: text('last_success_at'),
  lastAttemptAt: text('last_attempt_at').notNull()
})
