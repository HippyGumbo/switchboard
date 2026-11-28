import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  err,
  ok,
  Sha,
  systemClock,
  uuidGenerator,
  WorkItemId,
  type DomainEvent,
  type FilePosition,
  type PrRef
} from './index'

describe('kernel', () => {
  it('exports shared types and ports', () => {
    const position: FilePosition = { path: 'a.ts', startLine: 1, endLine: 2, side: 'RIGHT' }
    const pr: PrRef = { repo: 'owner/name', number: 1 }
    const id: WorkItemId = WorkItemId('wi-1')
    const sha: Sha = Sha('abc123')
    const event: DomainEvent<'work.created', { id: WorkItemId }> = {
      type: 'work.created',
      occurredAt: '2026-01-01T00:00:00.000Z',
      payload: { id }
    }
    expect(position.side).toBe('RIGHT')
    expect(pr.repo).toBe('owner/name')
    expect(sha).toBe('abc123')
    expect(event.payload.id).toBe('wi-1')
    expect(ok(1)).toEqual({ ok: true, value: 1 })
    expect(err('x')).toEqual({ ok: false, error: 'x' })
    expect(systemClock.now()).toBeInstanceOf(Date)
    expect(uuidGenerator.next()).not.toBe(uuidGenerator.next())
  })

  it('has no runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    expect(Object.keys(pkg.dependencies ?? {})).toHaveLength(0)
  })
})
