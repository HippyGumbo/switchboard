import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Clock, DomainEvent } from '@sb/kernel'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createOutbox,
  migrate,
  migrationsFolder,
  openDatabase,
  type Db,
  type Outbox
} from './index'

const clock: Clock = { now: () => new Date('2026-01-02T00:00:00.000Z') }

function event(type: string, payload: unknown = {}): DomainEvent {
  return { type, occurredAt: '2026-01-01T00:00:00.000Z', payload }
}

describe('outbox', () => {
  let dir: string
  let db: Db
  let outbox: Outbox

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sb-outbox-'))
    db = openDatabase(join(dir, 'test.db'))
    migrate(db, migrationsFolder)
    outbox = createOutbox(db, clock)
  })

  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('rolled-back event is never pending', () => {
    expect(() =>
      db.transaction(() => {
        outbox.append(event('A'))
        throw new Error('rollback')
      })
    ).toThrow('rollback')
    expect(outbox.pending()).toEqual([])
  })

  it('pending returns committed events in seq order', () => {
    db.transaction(() => {
      outbox.append(event('A', { n: 1 }))
      outbox.append(event('B', { n: 2 }))
    })
    db.transaction(() => outbox.append(event('C')))

    const pending = outbox.pending()

    expect(pending.map((e) => e.type)).toEqual(['A', 'B', 'C'])
    expect(pending[0]).toEqual({ ...event('A', { n: 1 }), seq: pending[0]?.seq })
    expect(pending.map((e) => e.seq)).toEqual([...pending.map((e) => e.seq)].sort((a, b) => a - b))
  })

  it('markDelivered removes from pending', () => {
    db.transaction(() => {
      outbox.append(event('A'))
      outbox.append(event('B'))
    })
    const [first] = outbox.pending()

    outbox.markDelivered(first!.seq)

    expect(outbox.pending().map((e) => e.type)).toEqual(['B'])
  })
})
