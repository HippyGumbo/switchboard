import type { Clock, DomainEvent } from '@sb/kernel'
import { asc, eq, isNull } from 'drizzle-orm'
import { ormOf, type Db } from './database'
import { outbox } from './schema'

export interface StoredEvent extends DomainEvent {
  readonly seq: number
}

export interface Outbox {
  /** Records the event; call inside db.transaction so it commits or rolls back with the change. */
  append(event: DomainEvent): void
  /** Undelivered events in ascending seq order. */
  pending(): StoredEvent[]
  markDelivered(seq: number): void
}

/** Creates a transactional outbox stored in the outbox table. */
export function createOutbox(db: Db, clock: Clock): Outbox {
  const orm = ormOf(db)
  return {
    append: (event) => {
      orm
        .insert(outbox)
        .values({
          type: event.type,
          occurredAt: event.occurredAt,
          payload: JSON.stringify(event.payload)
        })
        .run()
    },
    pending: () =>
      orm
        .select()
        .from(outbox)
        .where(isNull(outbox.deliveredAt))
        .orderBy(asc(outbox.seq))
        .all()
        .map((row) => ({
          seq: row.seq,
          type: row.type,
          occurredAt: row.occurredAt,
          payload: JSON.parse(row.payload) as unknown
        })),
    markDelivered: (seq) => {
      orm
        .update(outbox)
        .set({ deliveredAt: clock.now().toISOString() })
        .where(eq(outbox.seq, seq))
        .run()
    }
  }
}
