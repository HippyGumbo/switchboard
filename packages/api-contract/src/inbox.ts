import { z } from 'zod'

export const INBOX_PATH = '/inbox'

export const JiraLinkSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('waiting'), key: z.string() }),
  z.object({
    status: z.literal('found'),
    key: z.string(),
    summary: z.string(),
    url: z.url(),
    acceptanceCriteria: z.string().nullable()
  }),
  z.object({ status: z.literal('not found'), key: z.string() }),
  z.object({ status: z.literal('Jira unavailable'), key: z.string() })
])

export const InboxPullRequestSchema = z.object({
  repo: z.string(),
  number: z.number().int(),
  title: z.string(),
  url: z.url(),
  author: z.string(),
  isDraft: z.boolean(),
  state: z.enum(['open', 'merged', 'closed']),
  baseRef: z.string(),
  headRef: z.string(),
  headSha: z.string(),
  role: z.enum(['author', 'review requested', 'reviewed']),
  ciState: z.enum(['passing', 'failing', 'pending', 'none']),
  stack: z.object({ index: z.number().int(), size: z.number().int() }).nullable(),
  lastActivityAt: z.iso.datetime(),
  closedAt: z.iso.datetime().nullable(),
  jira: JiraLinkSchema.nullable()
})

export const SyncStatusSchema = z.object({
  lastSyncedAt: z.iso.datetime().nullable(),
  running: z.boolean(),
  failure: z.enum(['GitHub unreachable', 'rate limited', 'gh token rejected']).nullable()
})

export const InboxResponseSchema = z.object({
  pullRequests: z.array(InboxPullRequestSchema),
  sync: SyncStatusSchema
})

export type JiraLink = z.infer<typeof JiraLinkSchema>
export type InboxPullRequest = z.infer<typeof InboxPullRequestSchema>
export type SyncStatus = z.infer<typeof SyncStatusSchema>
export type InboxResponse = z.infer<typeof InboxResponseSchema>
