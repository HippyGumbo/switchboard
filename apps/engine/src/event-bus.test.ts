import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Clock, DomainEvent, Logger } from '@sb/kernel'
import { createOutbox, migrate, migrationsFolder, openDatabase, type Db } from '@sb/sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEventBus } from './event-bus'

const clock: Clock = { now: () => new Date('2026-01-02T00:00:00.000Z') }

function event(type: string): DomainEvent {
  return { type, occurredAt: '2026-01-01T00:00:00.000Z', payload: {} }
}

function fakeLogger(): Logger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function open(file: string): Db {
  const db = openDatabase(file)
  migrate(db, migrationsFolder)
  return db
}

describe('event bus', () => {
  let dir: string
  let file: string
  let db: Db

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sb-bus-'))
    file = join(dir, 'test.db')
    db = open(file)
  })

  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })

  it('delivers events in commit order', async () => {
    const outbox = createOutbox(db, clock)
    const bus = createEventBus(outbox, fakeLogger())
    const received: string[] = []
    bus.subscribe((e) => {
      received.push(e.type)
    })
    for (const type of ['A', 'B', 'C']) db.transaction(() => outbox.append(event(type)))

    await bus.deliverPending()

    expect(received).toEqual(['A', 'B', 'C'])
    expect(outbox.pending()).toEqual([])
  })

  it('delivers events left over from a previous run', async () => {
    const first = createOutbox(db, clock)
    createEventBus(first, fakeLogger())
    db.transaction(() => first.append(event('A')))
    db.close()

    db = open(file)
    const bus = createEventBus(createOutbox(db, clock), fakeLogger())
    const received: string[] = []
    bus.subscribe((e) => {
      received.push(e.type)
    })
    await bus.deliverPending()

    expect(received).toEqual(['A'])
  })

  it('a throwing subscriber does not block others', async () => {
    const outbox = createOutbox(db, clock)
    const logger = fakeLogger()
    const bus = createEventBus(outbox, logger)
    const received: string[] = []
    bus.subscribe((e) => {
      if (e.type === 'A') throw new Error('boom')
    })
    bus.subscribe((e) => {
      received.push(e.type)
    })
    db.transaction(() => outbox.append(event('A')))
    db.transaction(() => outbox.append(event('B')))

    await bus.deliverPending()

    expect(received).toEqual(['A', 'B'])
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error).toHaveBeenCalledWith(
      'event handler failed',
      expect.objectContaining({ error: expect.stringContaining('event-bus.test.ts') })
    )
    expect(outbox.pending()).toEqual([])
  })

  it('concurrent deliverPending calls deliver each event once', async () => {
    const outbox = createOutbox(db, clock)
    const bus = createEventBus(outbox, fakeLogger())
    const received: string[] = []
    bus.subscribe(async (e) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      received.push(e.type)
    })
    db.transaction(() => {
      outbox.append(event('A'))
      outbox.append(event('B'))
    })

    await Promise.all([bus.deliverPending(), bus.deliverPending(), bus.deliverPending()])

    expect(received).toEqual(['A', 'B'])
  })
})
