import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const outbox = sqliteTable('outbox', {
  seq: integer('seq').primaryKey({ autoIncrement: true }),
  type: text('type').notNull(),
  occurredAt: text('occurred_at').notNull(),
  payload: text('payload').notNull(),
  deliveredAt: text('delivered_at')
})
