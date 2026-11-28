import type { Logger } from '@sb/kernel'
import type { Outbox, StoredEvent } from '@sb/sqlite'

export type EventHandler = (event: StoredEvent) => void | Promise<void>

export interface EventBus {
  /** Adds a handler; returns a function that removes it. */
  subscribe(handler: EventHandler): () => void
  /** Delivers every pending outbox event to all handlers in order; overlapping calls run one after another. */
  deliverPending(): Promise<void>
}

/** Creates an in-process bus that drains the outbox, logging handler errors without blocking delivery. */
export function createEventBus(outbox: Outbox, logger: Logger): EventBus {
  const handlers: EventHandler[] = []
  let queue = Promise.resolve()

  async function drain(): Promise<void> {
    for (const event of outbox.pending()) {
      for (const handler of [...handlers]) {
        try {
          await handler(event)
        } catch (error) {
          logger.error('event handler failed', {
            seq: event.seq,
            type: event.type,
            error: error instanceof Error ? (error.stack ?? error.message) : String(error)
          })
        }
      }
      outbox.markDelivered(event.seq)
    }
  }

  return {
    subscribe: (handler) => {
      handlers.push(handler)
      return () => {
        const index = handlers.indexOf(handler)
        if (index >= 0) handlers.splice(index, 1)
      }
    },
    deliverPending: () => {
      const run = queue.then(drain)
      queue = run.catch(() => {})
      return run
    }
  }
}
