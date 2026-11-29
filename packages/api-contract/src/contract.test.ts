import { describe, expect, it } from 'vitest'
import {
  EngineToMainSchema,
  GhAuthFailureReasonSchema,
  InboxResponseSchema,
  WireEventSchema
} from './index'

const health = {
  version: '1.0.0',
  db: { status: 'ok', schemaVersion: 3 },
  github: { login: 'octocat' },
  lastCatchUpAt: null
}

const basePr = {
  repo: 'acme/web',
  number: 7,
  title: 'Add thing',
  url: 'https://github.com/acme/web/pull/7',
  author: 'octocat',
  isDraft: false,
  state: 'open',
  baseRef: 'main',
  headRef: 'feat/thing',
  headSha: 'abc123',
  role: 'author',
  ciState: 'passing',
  stack: { index: 1, size: 2 },
  lastActivityAt: '2026-01-01T00:00:00.000Z',
  closedAt: null
}

const jiraLinks = [
  null,
  { status: 'waiting', key: 'SB-1' },
  {
    status: 'found',
    key: 'SB-2',
    summary: 'A thing',
    url: 'https://example.atlassian.net/browse/SB-2',
    acceptanceCriteria: null
  },
  { status: 'not found', key: 'SB-3' },
  { status: 'Jira unavailable', key: 'SB-4' }
]

describe('api contract', () => {
  it('inbox response round-trips', () => {
    const response = {
      pullRequests: jiraLinks.map((jira, i) => ({ ...basePr, number: i + 1, jira })),
      sync: { lastSyncedAt: '2026-01-01T00:00:00.000Z', running: false, failure: null }
    }
    expect(InboxResponseSchema.parse(response)).toEqual(response)
  })

  it('inbox.changed event round-trips', () => {
    const event = { type: 'inbox.changed' }
    expect(WireEventSchema.parse(event)).toEqual(event)
  })

  it('rejects an inbox PR with an unknown role', () => {
    const result = InboxResponseSchema.safeParse({
      pullRequests: [{ ...basePr, role: 'bystander', jira: null }],
      sync: { lastSyncedAt: null, running: false, failure: null }
    })
    expect(result.success).toBe(false)
  })

  it('health event round-trips', () => {
    const event = { type: 'engine.health', health }
    expect(WireEventSchema.parse(event)).toEqual(event)
  })

  it('rejects a health event missing db.schemaVersion', () => {
    const result = WireEventSchema.safeParse({
      type: 'engine.health',
      health: { ...health, db: { status: 'ok' } }
    })
    expect(result.success).toBe(false)
  })

  it('engine IPC rejects unknown message type', () => {
    expect(EngineToMainSchema.safeParse({ type: 'shutdown' }).success).toBe(false)
  })

  it('gh-auth-failed accepts exactly the three reasons', () => {
    const reasons = ['gh not installed', 'gh not logged in', 'token rejected']
    for (const reason of reasons) {
      expect(GhAuthFailureReasonSchema.safeParse(reason).success).toBe(true)
    }
    expect(GhAuthFailureReasonSchema.safeParse('network down').success).toBe(false)
    expect(GhAuthFailureReasonSchema.options).toHaveLength(3)
  })
})
