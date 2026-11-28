import { describe, expect, it } from 'vitest'
import { EngineToMainSchema, GhAuthFailureReasonSchema, WireEventSchema } from './index'

const health = {
  version: '1.0.0',
  db: { status: 'ok', schemaVersion: 3 },
  github: { login: 'octocat' },
  lastCatchUpAt: null
}

describe('api contract', () => {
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
